#!/usr/bin/env node
// Release 17 -- polite, resilient HTTP for the company-source adapters (services/jobs/sources/http-retry.js).
//
// Production evidence behind it: Workday answered HTTP 429 for Fiserv in 11 of the last 18 hourly runs, for
// General Motors in 9, Ingram Micro 8, Humana 2, Nike 1, and Lever's "Outreach" timed out once. Four companies
// were in flight at once and each fired up to 20 detail calls together, against two Workday shards.
//
// What is pinned down here, with NO network and NO wall clock (fetch, sleep, now and random are all injected,
// so minutes of backoff run in milliseconds):
//   * the success path is untouched (one call, no counters)
//   * 429 with Retry-After (seconds and HTTP-date) then success; 429 forever gives up after the retries and
//     hands back the last response (adapters keep saying "returned HTTP 429"); a Retry-After longer than 30 s is
//     not waited for; 502/503/504 are retried, 404 and 500 are not
//   * timeouts are retried once, transient socket errors are retried, permanent errors are not
//   * one call can ask for FEWER retries than configured (Release 25: the optional filtered Workday list request asks for none), never for more
//   * retrying never outlives the company's deadline, and a request is never started past it
//   * the limiter: per-host in-flight never above the policy, Workday tenants on one shard share ONE limit,
//     different shards and hosts are independent, minimum spacing between starts, a shared cooldown after a 429
//   * the numbers that go into every company's result and into the run summary
//
// Run with: node tests/jobs/http-retry.mjs

import {
  RETRYABLE_STATUS, MAX_RETRY_AFTER_MS, MAX_TIMEOUT_RETRIES, DEFAULT_RETRIES, BACKOFF_CAP_MS,
  DeadlineExceededError, resolveHttpConfig, limiterKeyForHost, resolveHostPolicy, parseRetryAfterMs, backoffDelayMs,
  isTransientNetworkError, createHostLimiter, createHttpStats, createPoliteFetch, interleavedOrder, hostGroupOfCompany,
  SLOW_FLOOR_MS, MAX_SLOW_FACTOR, RECOVER_AFTER_OK,
} from '../../services/jobs/sources/http-retry.js'
import { TimeoutError } from '../../services/jobs/sources/fetch-with-timeout.js'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const hop = () => new Promise(resolve => setImmediate(resolve))

// A virtual clock: sleep() advances time instantly, so backoff costs nothing in real time.
function makeClock(start = 1_700_000_000_000) {
  let t = start
  const slept = []
  return { now: () => t, sleep: async ms => { slept.push(ms); t += ms }, slept, get t() { return t } }
}
const res = (status, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: k => headers[String(k).toLowerCase()] ?? null } })
const ok = () => res(200)
const flat = { retries: 3 }
// A scripted fetch: each call takes the next step (a status number, a Response, or an Error to throw).
function scripted(steps, { clock } = {}) {
  const calls = []
  const fetchImpl = async (url, options, timeoutMs) => {
    calls.push({ url, timeoutMs, at: clock?.now() })
    const step = steps[Math.min(calls.length - 1, steps.length - 1)]
    if (step instanceof Error) throw step
    return typeof step === 'number' ? res(step) : step
  }
  fetchImpl.calls = calls
  return fetchImpl
}
const build = ({ steps, clock = makeClock(), config = flat, policy = { maxInFlight: 4, spacingMs: 0 }, random = () => 0.5 }) => {
  const fetchImpl = scripted(steps, { clock })
  const limiter = createHostLimiter({ policyFor: () => policy, now: clock.now, sleep: clock.sleep })
  const politeFetch = createPoliteFetch({ limiter, config: () => config, fetchImpl, now: clock.now, sleep: clock.sleep, random })
  return { politeFetch, fetchImpl, limiter, clock }
}
// What the limiter was told to hold, as { key, ms } (Release 25: a 429/503 puts a shared cooldown on the host whether or not the call that met it retries)
const spyPenalize = limiter => {
  const seen = []
  const real = limiter.penalize.bind(limiter)
  limiter.penalize = (key, ms) => { seen.push({ key, ms }); return real(key, ms) }
  return seen
}
// How long the NEXT caller of a host has to wait before it may start (virtual time): a cooldown seen from the outside
const waitedFor = async (t, key = 'boards-api.greenhouse.io') => {
  const before = t.clock.t
  const release = await t.limiter.acquire(key)
  release()
  return t.clock.t - before
}
const URL_A = 'https://boards-api.greenhouse.io/v1/boards/acme/jobs'

// ---------------------------------------------------------------- 1. pure helpers
{
  const day = Date.UTC(2026, 10, 4, 12, 0, 0)
  assert(parseRetryAfterMs('7', day) === 7000 && parseRetryAfterMs('2.5', day) === 2500 && parseRetryAfterMs('0', day) === 0, 'Retry-After in seconds (whole and fractional) becomes milliseconds')
  const inFive = new Date(day + 5000).toUTCString()
  const parsed = parseRetryAfterMs(inFive, day)
  assert(parsed >= 4000 && parsed <= 5000, `Retry-After as an HTTP date is "date minus now" (got ${parsed} ms, the date has one-second precision)`)
  assert(parseRetryAfterMs(new Date(day - 60000).toUTCString(), day) === 0, 'a Retry-After date in the past means "now", never a negative wait')
  assert(parseRetryAfterMs(undefined) === null && parseRetryAfterMs(null) === null && parseRetryAfterMs('') === null && parseRetryAfterMs('soon') === null, 'a missing or unreadable Retry-After is null')

  assert(backoffDelayMs(0, () => 0) === 500 && backoffDelayMs(0, () => 0.999999) >= 999 && backoffDelayMs(0, () => 0.999999) <= 1000, 'backoff attempt 0 is 0.5..1 s')
  assert(backoffDelayMs(1, () => 0) === 1000 && backoffDelayMs(2, () => 0) === 2000, 'backoff doubles: 1..2 s, 2..4 s (the lower bound is half the ceiling, so it never retries "at once")')
  assert(backoffDelayMs(10, () => 0.999999) <= BACKOFF_CAP_MS && backoffDelayMs(10, () => 0) === BACKOFF_CAP_MS / 2, `backoff is capped (${BACKOFF_CAP_MS} ms)`)

  assert(limiterKeyForHost('visa.wd5.myworkdayjobs.com') === 'wd5.myworkdayjobs.com' && limiterKeyForHost('generalmotors.wd5.myworkdayjobs.com') === 'wd5.myworkdayjobs.com', 'two Workday tenants on wd5 are ONE host to the limiter (they share the edge that throttles us)')
  assert(limiterKeyForHost('mastercard.wd1.myworkdayjobs.com') === 'wd1.myworkdayjobs.com' && limiterKeyForHost('Api.SmartRecruiters.com') === 'api.smartrecruiters.com', 'wd1 is another host; other hosts are keyed by name, lower-cased')

  const base = resolveHttpConfig({})
  assert(base.retries === DEFAULT_RETRIES && base.hostMaxInFlight === undefined && base.hostSpacingMs === undefined, 'defaults: 3 retries, no host override')
  assert(resolveHttpConfig({ COMPANY_SOURCE_HTTP_RETRIES: '0' }).retries === 0, 'COMPANY_SOURCE_HTTP_RETRIES=0 turns retries off')
  assert(resolveHttpConfig({ COMPANY_SOURCE_HTTP_RETRIES: 'lots' }).retries === DEFAULT_RETRIES && resolveHttpConfig({ COMPANY_SOURCE_HTTP_RETRIES: '99' }).retries === DEFAULT_RETRIES, 'a nonsense or out-of-range retry setting falls back to the default (a typo never means "retry forever")')
  const o = resolveHttpConfig({ COMPANY_SOURCE_HOST_MAX_INFLIGHT: '2', COMPANY_SOURCE_HOST_SPACING_MS: '150' })
  assert(o.hostMaxInFlight === 2 && o.hostSpacingMs === 150, 'host overrides are read from the environment')
  assert(resolveHostPolicy('wd5.myworkdayjobs.com', base).maxInFlight === 4 && resolveHostPolicy('wd5.myworkdayjobs.com', base).spacingMs === 100, 'Workday shard default: 4 in flight, 100 ms apart (<= 10 requests per second)')
  assert(resolveHostPolicy('api.smartrecruiters.com', base).maxInFlight === 6 && resolveHostPolicy('api.lever.co', base).spacingMs === 0, 'SmartRecruiters 6 in flight; single-request platforms have no spacing')
  assert(resolveHostPolicy('wd1.myworkdayjobs.com', o).maxInFlight === 2 && resolveHostPolicy('api.lever.co', o).spacingMs === 150, 'the env overrides apply to every host')
  assert(isTransientNetworkError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })) && !isTransientNetworkError(new Error('getaddrinfo ENOTFOUND x')) && !isTransientNetworkError(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })), 'a reset connection is transient; an unknown host is not')
  assert([429, 502, 503, 504].every(s => RETRYABLE_STATUS.has(s)) && ![404, 500, 400, 403].some(s => RETRYABLE_STATUS.has(s)), 'retryable statuses: 429, 502, 503, 504 only')
}

// ---------------------------------------------------------------- 2. retry behaviour
{
  // success path
  const t = build({ steps: [200] })
  const stats = createHttpStats()
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats })
  assert(r.status === 200 && t.fetchImpl.calls.length === 1 && stats.retries === 0 && stats.rate_limited === 0 && stats.backoff_ms === 0 && t.clock.slept.length === 0, 'success path: one call, no counters, no sleeping')
  const noCtx = await build({ steps: [200] }).politeFetch(URL_A, {}, 20000)
  assert(noCtx.status === 200, 'ctx is optional: the adapters\' old call shape (url, options, timeout) still works')
}
{
  // 429 with Retry-After then success
  const stats = createHttpStats()
  const t = build({ steps: [res(429, { 'retry-after': '2' }), 200] })
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats })
  assert(r.status === 200 && t.fetchImpl.calls.length === 2, '429 with Retry-After: 2, then 200: the retry succeeds')
  assert(stats.retries === 1 && stats.rate_limited === 1 && stats.backoff_ms === 2000, 'counters: 1 retry, 1 rate-limited, 2000 ms of backoff')
  assert(t.clock.slept.length === 1 && t.clock.slept[0] === 2000, 'it waited exactly what the server asked for')
}
{
  // 429 forever
  const stats = createHttpStats()
  const t = build({ steps: [429] })
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats })
  assert(r.status === 429 && !r.ok, '429 forever: the LAST response is returned, so adapters still report "returned HTTP 429"')
  assert(t.fetchImpl.calls.length === 1 + DEFAULT_RETRIES && stats.retries === DEFAULT_RETRIES && stats.rate_limited === 1 + DEFAULT_RETRIES, `it stops after ${DEFAULT_RETRIES} retries (${1 + DEFAULT_RETRIES} calls) and counts every 429 it saw`)
  assert(t.clock.slept.length === DEFAULT_RETRIES && t.clock.slept.every(ms => ms > 0), 'it waited between the attempts, with backoff')
  assert(t.clock.slept[0] === 750 && t.clock.slept[1] === 1500 && t.clock.slept[2] === 3000, 'with random 0.5 the three waits are 750, 1500 and 3000 ms (exponential)')
  assert(stats.backoff_ms === 750 + 1500 + 3000, 'backoff_ms is the sum of the waits')
}
{
  // Retry-After as an HTTP date
  const clock = makeClock()
  const date = new Date(clock.now() + 5000).toUTCString()
  const stats = createHttpStats()
  const t = build({ steps: [res(503, { 'retry-after': date }), 200], clock })
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats })
  assert(r.status === 200 && stats.backoff_ms >= 4000 && stats.backoff_ms <= 5000, `Retry-After as an HTTP date is honoured (waited ${stats.backoff_ms} ms)`)
}
{
  // Retry-After longer than we are willing to wait
  const stats = createHttpStats()
  const t = build({ steps: [res(429, { 'retry-after': '120' }), 200] })
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats })
  assert(r.status === 429 && t.fetchImpl.calls.length === 1 && stats.retries === 0 && t.clock.slept.length === 0, `Retry-After above ${MAX_RETRY_AFTER_MS / 1000} s: we do not pretend to wait, the 429 is reported at once`)
  assert(stats.rate_limited === 1, '...and it still counts as a 429')
  const at30 = build({ steps: [res(429, { 'retry-after': '30' }), 200] })
  assert((await at30.politeFetch(URL_A, {}, 20000)).status === 200, 'a Retry-After of exactly 30 s is still honoured')
}
{
  for (const status of [502, 503, 504]) {
    const t = build({ steps: [status, 200] })
    assert((await t.politeFetch(URL_A, {}, 20000)).status === 200 && t.fetchImpl.calls.length === 2, `HTTP ${status} is retried`)
  }
  for (const status of [404, 500, 403, 400]) {
    const stats = createHttpStats()
    const t = build({ steps: [status, 200] })
    const r = await t.politeFetch(URL_A, {}, 20000, { http: stats })
    assert(r.status === status && t.fetchImpl.calls.length === 1 && stats.retries === 0, `HTTP ${status} is NOT retried`)
  }
}
{
  // retries off
  const stats = createHttpStats()
  const t = build({ steps: [429, 200], config: { retries: 0 } })
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats })
  assert(r.status === 429 && t.fetchImpl.calls.length === 1 && stats.retries === 0 && stats.rate_limited === 1, 'COMPANY_SOURCE_HTTP_RETRIES=0: one attempt, the 429 is returned and counted')
}
{
  // Release 25: one call can ask for fewer retries than the configured number (the Workday adapter's optional filtered list request asks for none); it can only LOWER the limit
  const stats = createHttpStats()
  const t = build({ steps: [503, 200] })
  const held503 = spyPenalize(t.limiter)
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats }, { retries: 0 })
  assert(r.status === 503 && t.fetchImpl.calls.length === 1 && stats.retries === 0 && stats.backoff_ms === 0 && t.clock.slept.length === 0, 'policy { retries: 0 }: a 503 is returned after ONE attempt, without waiting (the default would retry it)')
  assert(t.limiter.snapshot()['boards-api.greenhouse.io'].slow_factor === 2, '...and the host is still slowed for everybody: a 503 is a complaint whether or not this call retries')
  // ...and held, not just slowed: the shared cooldown is the backoff this call would have waited (0.5..1 s), not nothing -- seen at the limiter (the arguments of penalize) and from the
  // next caller's side (how long its acquire() has to wait). A mutant that only doubled the slow factor and held the host for 0 ms would pass the slow_factor check above.
  const backoff503 = backoffDelayMs(0, () => 0.5)
  assert(backoff503 > 0 && held503.length === 1 && held503[0].key === 'boards-api.greenhouse.io' && held503[0].ms === backoff503, `...and held for the backoff the call would have waited (${backoff503} ms), not for nothing: the limiter was told ${JSON.stringify(held503)}`)
  const waited503 = await waitedFor(t)
  assert(waited503 >= backoff503, `...and the next caller of that host really waits for it (${waited503} ms; the hold is ${backoff503} ms)`)
  const s429 = createHttpStats()
  const t429 = build({ steps: [res(429, { 'retry-after': '2' }), 200] })
  const held429 = spyPenalize(t429.limiter)
  const r429 = await t429.politeFetch(URL_A, {}, 20000, { http: s429 }, { retries: 0 })
  assert(r429.status === 429 && t429.fetchImpl.calls.length === 1 && s429.retries === 0 && s429.rate_limited === 1 && t429.clock.slept.length === 0, 'policy { retries: 0 }: a 429 (even with a short Retry-After) is returned and counted after ONE attempt')
  assert(held429.length === 1 && held429[0].ms === 2000, `...and the host is held for the Retry-After it asked for (2,000 ms), though this call does not wait: the limiter was told ${JSON.stringify(held429)}`)
  const waited429 = await waitedFor(t429)
  assert(waited429 >= 2000, `...and the next caller of that host waits for it (${waited429} ms)`)
  const longAsk = build({ steps: [res(503, { 'retry-after': '120' }), 200] })
  const heldLong = spyPenalize(longAsk.limiter)
  const rLong = await longAsk.politeFetch(URL_A, {}, 20000, {}, { retries: 0 })
  assert(rLong.status === 503 && longAsk.fetchImpl.calls.length === 1 && heldLong.length === 1 && heldLong[0].ms === MAX_RETRY_AFTER_MS, `...a Retry-After of 120 s holds the host for at most ${MAX_RETRY_AFTER_MS / 1000} s, the same cap as a retried call (the limiter was told ${JSON.stringify(heldLong)})`)
  const timeout = () => new TimeoutError('Request timed out after 10000ms')
  const tt = build({ steps: [timeout(), 200] })
  let thrown = null
  try { await tt.politeFetch(URL_A, {}, 10000, {}, { retries: 0 }) } catch (e) { thrown = e }
  assert(thrown instanceof TimeoutError && tt.fetchImpl.calls.length === 1, 'policy { retries: 0 }: a timeout is thrown after ONE attempt (the default retries it once)')
  const reset = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
  const tr = build({ steps: [reset, 200] })
  thrown = null
  try { await tr.politeFetch(URL_A, {}, 10000, {}, { retries: 0 }) } catch (e) { thrown = e }
  assert(thrown === reset && tr.fetchImpl.calls.length === 1, 'policy { retries: 0 }: a reset connection is thrown after ONE attempt')
  const one = build({ steps: [503, 503, 200] })
  const r1 = await one.politeFetch(URL_A, {}, 20000, {}, { retries: 1 })
  assert(r1.status === 503 && one.fetchImpl.calls.length === 2, 'policy { retries: 1 } against the default 3: one retry, then the answer is returned')
  const capped = build({ steps: [503], config: { retries: 1 } })
  await capped.politeFetch(URL_A, {}, 20000, {}, { retries: 5 })
  assert(capped.fetchImpl.calls.length === 2, 'policy { retries: 5 } against a configured 1: still one retry (a call can only lower the limit)')
  const stillOff = build({ steps: [503, 200], config: { retries: 0 } })
  await stillOff.politeFetch(URL_A, {}, 20000, {}, { retries: 3 })
  assert(stillOff.fetchImpl.calls.length === 1, 'with COMPANY_SOURCE_HTTP_RETRIES=0 a call cannot switch the retries back on')
  const ignored = []
  for (const bad of [-1, 1.5, '0', NaN, Infinity, null, undefined, {}, true]) {
    const tb = build({ steps: [503] })
    await tb.politeFetch(URL_A, {}, 20000, {}, { retries: bad })
    if (tb.fetchImpl.calls.length !== 1 + DEFAULT_RETRIES) ignored.push(String(bad))
  }
  assert(ignored.length === 0, `a retry budget that is not a whole number >= 0 is ignored, the configured retries apply${ignored.length ? ` (honoured by mistake: ${ignored.join(', ')})` : ''}`)
  const none = []
  for (const p of [undefined, null, {}, 'x', 7]) {
    const tn = build({ steps: [503] })
    await tn.politeFetch(URL_A, {}, 20000, {}, p)
    if (tn.fetchImpl.calls.length !== 1 + DEFAULT_RETRIES) none.push(String(p))
  }
  assert(none.length === 0, `a missing, null, empty or nonsensical policy changes nothing${none.length ? ` (changed for: ${none.join(', ')})` : ''}`)
}
{
  // timeouts and socket errors
  const timeout = () => new TimeoutError('Request timed out after 20000ms')
  const stats = createHttpStats()
  const t = build({ steps: [timeout(), 200] })
  assert((await t.politeFetch(URL_A, {}, 20000, { http: stats })).status === 200 && stats.retries === 1, 'a timeout is retried once and then succeeds')
  const t2 = build({ steps: [timeout(), timeout(), 200] })
  let thrown = null
  try { await t2.politeFetch(URL_A, {}, 20000) } catch (e) { thrown = e }
  assert(thrown instanceof TimeoutError && t2.fetchImpl.calls.length === 1 + MAX_TIMEOUT_RETRIES, `a timeout is retried at most ${MAX_TIMEOUT_RETRIES} time, then the TimeoutError is thrown (another 20 s wait is rarely worth it)`)
  const t3 = build({ steps: [new Error('getaddrinfo ENOTFOUND nope.invalid'), 200] })
  thrown = null
  try { await t3.politeFetch(URL_A, {}, 20000) } catch (e) { thrown = e }
  assert(thrown && /ENOTFOUND/.test(thrown.message) && t3.fetchImpl.calls.length === 1, 'a permanent network error is thrown at once, never retried')
  const reset = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
  const t4 = build({ steps: [reset, reset, 200] })
  assert((await t4.politeFetch(URL_A, {}, 20000)).status === 200 && t4.fetchImpl.calls.length === 3, 'a reset connection is retried (up to the normal retry limit)')
  const t5 = build({ steps: [timeout(), 200], config: { retries: 0 } })
  thrown = null
  try { await t5.politeFetch(URL_A, {}, 20000) } catch (e) { thrown = e }
  assert(thrown instanceof TimeoutError && t5.fetchImpl.calls.length === 1, 'with retries off a timeout is thrown at once')
}

// ---------------------------------------------------------------- 3. deadline
{
  const clock = makeClock()
  const stats = createHttpStats()
  const t = build({ steps: [429], clock })
  const r = await t.politeFetch(URL_A, {}, 20000, { http: stats, deadlineAt: clock.now() + 1500 })
  assert(r.status === 429 && t.fetchImpl.calls.length === 2, 'retrying never outlives the deadline: attempt 1 waits 750 ms, attempt 2 would need 1500 more -> gives up with the 429')
  assert(clock.t - 1_700_000_000_000 <= 1500, 'and the virtual clock never passed the deadline')

  const past = build({ steps: [200] })
  let thrown = null
  try { await past.politeFetch(URL_A, {}, 20000, { deadlineAt: past.clock.now() - 1 }) } catch (e) { thrown = e }
  assert(thrown instanceof DeadlineExceededError && past.fetchImpl.calls.length === 0, 'a request is never started once the deadline has passed')

  const near = build({ steps: [200] })
  await near.politeFetch(URL_A, {}, 20000, { deadlineAt: near.clock.now() + 3000 })
  assert(near.fetchImpl.calls[0].timeoutMs === 3000, 'the per-request timeout is cut down to what is left before the deadline')
  const far = build({ steps: [200] })
  await far.politeFetch(URL_A, {}, 20000, { deadlineAt: far.clock.now() + 600000 })
  assert(far.fetchImpl.calls[0].timeoutMs === 20000, 'with plenty of time left the normal timeout applies')
}

// ---------------------------------------------------------------- 4. the limiter
// A fake that keeps each request "in flight" for a few event-loop turns, so the concurrency is real.
async function concurrencyRun({ urls, policy, clock = makeClock(), config = flat }) {
  const live = new Map() // host -> currently in flight
  const peak = new Map()
  let livePeak = 0
  let liveNow = 0
  const starts = []
  const fetchImpl = async (url) => {
    const host = new URL(url).host
    live.set(host, (live.get(host) || 0) + 1)
    peak.set(host, Math.max(peak.get(host) || 0, live.get(host)))
    liveNow++; livePeak = Math.max(livePeak, liveNow)
    starts.push({ host, at: clock.now() })
    for (let i = 0; i < 4; i++) await hop()
    live.set(host, live.get(host) - 1); liveNow--
    return ok()
  }
  const limiter = createHostLimiter({ policyFor: typeof policy === 'function' ? policy : () => policy, now: clock.now, sleep: clock.sleep })
  const politeFetch = createPoliteFetch({ limiter, config: () => config, fetchImpl, now: clock.now, sleep: clock.sleep })
  await Promise.all(urls.map(u => politeFetch(u, {}, 20000)))
  return { peak, livePeak, starts, clock, limiter }
}
{
  const urls = Array.from({ length: 24 }, (_, i) => `https://api.smartrecruiters.com/v1/companies/c/postings/${i}`)
  const r = await concurrencyRun({ urls, policy: { maxInFlight: 2, spacingMs: 0 } })
  assert(r.peak.get('api.smartrecruiters.com') === 2, `24 simultaneous calls to one host: never more than 2 in flight (peak ${r.peak.get('api.smartrecruiters.com')})`)
  assert(r.starts.length === 24, '...and all 24 are eventually served (nothing is dropped or deadlocked)')
}
{
  const urls = [
    ...Array.from({ length: 12 }, (_, i) => `https://visa.wd5.myworkdayjobs.com/wday/cxs/visa/Visa/jobs?i=${i}`),
    ...Array.from({ length: 12 }, (_, i) => `https://generalmotors.wd5.myworkdayjobs.com/wday/cxs/gm/GM/jobs?i=${i}`),
  ]
  const r = await concurrencyRun({ urls, policy: key => (key === 'wd5.myworkdayjobs.com' ? { maxInFlight: 3, spacingMs: 0 } : { maxInFlight: 99, spacingMs: 0 }) })
  assert(r.livePeak === 3, `two Workday tenants on the same shard share ONE limit: 24 calls, never more than 3 in flight across both (peak ${r.livePeak})`)
}
{
  const urls = [
    ...Array.from({ length: 10 }, (_, i) => `https://visa.wd5.myworkdayjobs.com/x/${i}`),
    ...Array.from({ length: 10 }, (_, i) => `https://mastercard.wd1.myworkdayjobs.com/x/${i}`),
    ...Array.from({ length: 10 }, (_, i) => `https://boards-api.greenhouse.io/x/${i}`),
  ]
  const r = await concurrencyRun({ urls, policy: { maxInFlight: 2, spacingMs: 0 } })
  assert(r.peak.get('visa.wd5.myworkdayjobs.com') <= 2 && r.peak.get('mastercard.wd1.myworkdayjobs.com') <= 2 && r.peak.get('boards-api.greenhouse.io') <= 2, 'each host stays within its own limit')
  assert(r.livePeak === 6, `...but different shards and hosts do not hold each other up (6 in flight across 3 hosts, peak ${r.livePeak})`)
}
{
  const clock = makeClock()
  const urls = Array.from({ length: 8 }, (_, i) => `https://api.example.test/p/${i}`)
  const r = await concurrencyRun({ urls, policy: { maxInFlight: 4, spacingMs: 100 }, clock })
  // (The limiter measures the gap itself, at the instant it lets a request start. Reading the virtual clock inside the fake
  // fetch would be wrong: the instant clock moves on while other waiters sleep, before this request's fetch gets to run.)
  const snap = r.limiter.snapshot()
  assert(snap['api.example.test'].min_gap_ms >= 100, `minimum spacing: every request start is >= 100 ms after the previous one on that host (smallest gap ${snap['api.example.test'].min_gap_ms} ms)`)
  assert(clock.t - 1_700_000_000_000 >= 700, 'so 8 requests need at least 700 ms of (virtual) time')
  assert(snap['api.example.test'].started === 8 && snap['api.example.test'].peak_in_flight <= 4, 'the limiter can report how hard each host was pushed')
}
{
  // The same thing with the real clock and real timers (no injection): 6 requests, 4 permits, 40 ms spacing.
  const stamps = []
  const fetchImpl = async () => { stamps.push(Date.now()); await new Promise(resolve => setTimeout(resolve, 5)); return ok() }
  const limiter = createHostLimiter({ policyFor: () => ({ maxInFlight: 4, spacingMs: 40 }) })
  const politeFetch = createPoliteFetch({ limiter, config: () => flat, fetchImpl })
  const t0 = Date.now()
  await Promise.all(Array.from({ length: 6 }, (_, i) => politeFetch(`https://real-clock.example.test/p/${i}`, {}, 20000)))
  const gaps = stamps.slice(1).map((t, i) => t - stamps[i])
  assert(gaps.length === 5 && gaps.every(g => g >= 35), `real timers: starts are >= ~40 ms apart (gaps ${gaps.join(',')} ms)`)
  assert(Date.now() - t0 >= 190, 'so 6 requests take at least ~200 ms of real time')
}
{
  // the shared cooldown: a 429 on host H pauses everyone else on H
  const clock = makeClock()
  const limiter = createHostLimiter({ policyFor: () => ({ maxInFlight: 4, spacingMs: 0 }), now: clock.now, sleep: clock.sleep })
  const startedAt = []
  let first = true
  const fetchImpl = async (url) => {
    startedAt.push({ url, at: clock.now() })
    if (first) { first = false; return res(429, { 'retry-after': '2' }) }
    return ok()
  }
  const politeFetch = createPoliteFetch({ limiter, config: () => flat, fetchImpl, now: clock.now, sleep: clock.sleep })
  const a = politeFetch('https://wd5-like.example.test/a', {}, 20000)
  await hop()
  const b = politeFetch('https://wd5-like.example.test/b', {}, 20000) // arrives after the 429 was seen
  await Promise.all([a, b])
  const bStart = startedAt.find(s => s.url.endsWith('/b'))
  assert(bStart && bStart.at - startedAt[0].at >= 2000, `after a 429 with Retry-After: 2 the NEXT request to that host also waits (started ${bStart.at - startedAt[0].at} ms later), instead of finding out the hard way`)
  const other = createHostLimiter({ policyFor: () => ({ maxInFlight: 4, spacingMs: 0 }), now: clock.now, sleep: clock.sleep })
  other.penalize('h1', 5000)
  const t0 = clock.now()
  const rel = await other.acquire('h2'); rel()
  assert(clock.now() === t0, 'a cooldown on one host does not slow any other host')
}

{
  // The slow-down: a host that complains is asked less often, and eases back after a run of good answers.
  const clock = makeClock()
  const limiter = createHostLimiter({ policyFor: () => ({ maxInFlight: 2, spacingMs: 0 }), now: clock.now, sleep: clock.sleep })
  const starts = []
  const take = async () => { const done = await limiter.acquire('slowhost'); starts.push(clock.now()); done() }
  await take(); await take()
  assert(starts[1] === starts[0] && limiter.snapshot().slowhost.slow_factor === 1, 'a host that never complained is not slowed (spacing 0 means no gap at all)')
  limiter.penalize('slowhost', 0)
  assert(limiter.snapshot().slowhost.slow_factor === 2, 'the first 429 doubles the slow factor')
  await take(); await take()
  assert(starts[2] - starts[1] >= 2 * SLOW_FLOOR_MS && starts[3] - starts[2] >= 2 * SLOW_FLOOR_MS, `after one 429 even a host with no spacing is asked at most every ${2 * SLOW_FLOOR_MS} ms (gaps ${starts[2] - starts[1]}, ${starts[3] - starts[2]})`)
  for (let i = 0; i < 10; i++) limiter.penalize('slowhost', 0)
  assert(limiter.snapshot().slowhost.slow_factor === MAX_SLOW_FACTOR, `a host that keeps complaining is slowed at most ${MAX_SLOW_FACTOR} x`)
  await take(); await take()
  assert(starts[5] - starts[4] === SLOW_FLOOR_MS * MAX_SLOW_FACTOR, `...which is one request every ${SLOW_FLOOR_MS * MAX_SLOW_FACTOR} ms (got ${starts[5] - starts[4]})`)
  for (let i = 0; i < RECOVER_AFTER_OK - 1; i++) limiter.reward('slowhost')
  assert(limiter.snapshot().slowhost.slow_factor === MAX_SLOW_FACTOR, `${RECOVER_AFTER_OK - 1} good answers are not enough to ease off`)
  limiter.reward('slowhost')
  assert(limiter.snapshot().slowhost.slow_factor === MAX_SLOW_FACTOR / 2, `${RECOVER_AFTER_OK} good answers in a row halve it`)
  for (let i = 0; i < RECOVER_AFTER_OK - 1; i++) limiter.reward('slowhost') // 9 good answers since the halving: one short of the next
  limiter.penalize('slowhost', 0)
  for (let i = 0; i < RECOVER_AFTER_OK - 1; i++) limiter.reward('slowhost')
  assert(limiter.snapshot().slowhost.slow_factor === MAX_SLOW_FACTOR, 'a new complaint resets the run of good answers (9 + complaint + 9 does not ease off)')
  limiter.reward('slowhost')
  assert(limiter.snapshot().slowhost.slow_factor === MAX_SLOW_FACTOR / 2, '...but 10 good answers after the complaint do')
  for (let i = 0; i < 3 * RECOVER_AFTER_OK; i++) limiter.reward('slowhost')
  assert(limiter.snapshot().slowhost.slow_factor === 1, 'and with enough good answers the host is back to normal speed')
  limiter.reward('never-slowed'); limiter.reward('never-slowed')
  assert(limiter.snapshot()['never-slowed'].slow_factor === 1, 'rewarding a host that was never slowed changes nothing')
}
{
  // politeFetch feeds the limiter: a 429 is a complaint EVEN when it is the last attempt (retries off); a 2xx is a good answer.
  const t = build({ steps: [res(429, { 'retry-after': '3' }), ok(), ok()], config: { retries: 0 } })
  const first = await t.politeFetch(URL_A, {}, 20000)
  assert(first.status === 429 && t.fetchImpl.calls.length === 1, 'retries off: the 429 is returned as it is')
  assert(t.limiter.snapshot()['boards-api.greenhouse.io'].slow_factor === 2, 'but it still counts as a complaint: the host is slowed')
  await t.politeFetch(URL_A, {}, 20000)
  assert(t.fetchImpl.calls[1].at - t.fetchImpl.calls[0].at >= 3000, `...and the next request to that host waits out its Retry-After (started ${t.fetchImpl.calls[1].at - t.fetchImpl.calls[0].at} ms later)`)
  const many = build({ steps: [res(429), ...Array.from({ length: RECOVER_AFTER_OK }, () => ok())], config: { retries: 0 } })
  for (let i = 0; i <= RECOVER_AFTER_OK; i++) await many.politeFetch(URL_A, {}, 20000)
  assert(many.limiter.snapshot()['boards-api.greenhouse.io'].slow_factor === 1, `${RECOVER_AFTER_OK} good answers after a 429 bring the host back to normal speed`)
}

// ---------------------------------------------------------------- 5. ordering
{
  const mk = (provider, shard) => ({ ats_provider: provider, wd_shard: shard })
  const items = [mk('workday', 'wd5'), mk('workday', 'wd5'), mk('workday', 'wd5'), mk('workday', 'wd1'), mk('workday', 'wd1'), mk('smartrecruiters'), mk('smartrecruiters'), mk('greenhouse')]
  const order = interleavedOrder(items, hostGroupOfCompany)
  assert(order.length === items.length && new Set(order).size === items.length && order.every(i => i >= 0 && i < items.length), 'the execution order is a permutation of the companies')
  assert(order.slice(0, 4).map(i => hostGroupOfCompany(items[i])).join() === 'workday:wd5,workday:wd1,smartrecruiters,greenhouse', 'the first four to START are on four different hosts (not four tenants of the same shard)')
  const wd5 = order.filter(i => hostGroupOfCompany(items[i]) === 'workday:wd5')
  assert(wd5.join() === '0,1,2', 'within one host group the original order is kept')
  assert(interleavedOrder([], hostGroupOfCompany).length === 0, 'an empty registry gives an empty order')
}

// ---------------------------------------------------------------- 6. what the service reports (real adapters, stubbed network)
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0' // spacing is tested above; here it would only slow the test
const { FakeDb } = await import('../_support/fake-mongo.mjs')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const originalFetch = global.fetch
const lines = []
const makeService = () => createCompanySourceService({ getDb: async () => new FakeDb(), log: l => lines.push(l) })
const withHeaders = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: k => headers[String(k).toLowerCase()] ?? null }, json: async () => body })
{
  // one company: a 429 on the first call, then success
  let calls = 0
  global.fetch = async () => (++calls === 1
    ? withHeaders(429, {}, { 'retry-after': '0' })
    : withHeaders(200, { jobs: [{ id: 1, title: 'Role', location: { name: 'Remote' }, absolute_url: 'https://x/1', content: 'd', first_published: new Date(Date.now() - 86400e3).toISOString() }] }))
  const svc = makeService()
  const company = { company: 'FlakyCo', domain: 'flaky.example', careers_url: 'https://flaky.example/careers', ats_provider: 'greenhouse', source_identifier: 'flakyco', ingestion_adapter: 'greenhouse', enabled: true }
  const r = await svc.ingestOne(company)
  assert(r.ok === true && r.job_count === 1 && calls === 2, 'a company whose first call is 429 now succeeds on the retry (it used to fail the whole run for that company)')
  assert(r.retries === 1 && r.rate_limited === 1 && !r.backoff_ms, 'its result reports retries 1, rate_limited 1 (Retry-After: 0 means no wait, so no backoff_ms is reported)')
  global.fetch = async () => withHeaders(200, { jobs: [] })
  const quiet = await svc.ingestOne({ ...company, source_identifier: 'quietco', company: 'QuietCo' })
  assert(!('retries' in quiet) && !('rate_limited' in quiet) && !('backoff_ms' in quiet), 'a company where nothing went wrong carries no counters (keeps the run log short)')

  // failure keeps the counters too
  global.fetch = async () => withHeaders(429, {}, { 'retry-after': '0' })
  const bad = await svc.ingestOne({ ...company, source_identifier: 'badco', company: 'BadCo' })
  assert(bad.ok === false && /HTTP 429/.test(bad.error) && bad.rate_limited === 1 + DEFAULT_RETRIES && bad.retries === DEFAULT_RETRIES, `a company that stays throttled fails with the usual "HTTP 429" error and reports ${1 + DEFAULT_RETRIES} x 429 and ${DEFAULT_RETRIES} retries`)
}
{
  // the whole run: the summary block and the log line
  lines.length = 0
  global.fetch = async (url) => {
    const u = String(url)
    if (u.includes('generalmotors') || u.includes('ingrammicro')) return withHeaders(429, {}, { 'retry-after': '0' })
    return withHeaders(200, { jobs: [], content: [], jobPostings: [], total: 0 })
  }
  const svc = makeService()
  const run = await svc.ingestAll()
  assert(run.http && typeof run.http.retries === 'number' && typeof run.http.rate_limited === 'number' && typeof run.http.backoff_ms === 'number', 'the run result has an http block: retries, rate_limited, backoff_ms')
  const names = run.http.top_rate_limited.map(x => x.company)
  assert(run.http.companies_rate_limited === 2 && names.includes('General Motors') && names.includes('Ingram Micro Inc.'), 'the two throttled Workday tenants are named in top_rate_limited')
  assert(run.http.rate_limited === 2 * (1 + DEFAULT_RETRIES) && run.http.retries === 2 * DEFAULT_RETRIES, `totals add up: ${run.http.rate_limited} x 429, ${run.http.retries} retries`)
  assert(lines.some(l => /ingestion http/.test(l) && /HTTP 429 from 2 companies/.test(l)), 'a greppable "ingestion http" log line says how many 429s from how many companies')
  const registry = svc.listRegistry().filter(c => c.enabled)
  assert(run.companies.length === registry.length && run.companies.every((c, i) => c.company === registry[i].company), 'results are still reported in registry order even though companies START in an interleaved order')
}
global.fetch = originalFetch

// ---------------------------------------------------------------- 7. the small summary kept in the pull-state document
{
  const { summarizeRun } = await import('../../services/jobs/sources/pull-schedule.js')
  const sum = summarizeRun({ companies: [{ ok: true }], http: { retries: 7, rate_limited: 5, backoff_ms: 9100, companies_rate_limited: 2, top_rate_limited: [{ company: 'Fiserv', rate_limited: 4 }] } })
  assert(sum.http && sum.http.retries === 7 && sum.http.rate_limited === 5 && sum.http.backoff_ms === 9100 && sum.http.companies_rate_limited === 2 && !('top_rate_limited' in sum.http), 'the persisted run summary keeps the http totals (plain numbers only, no company list)')
  assert(summarizeRun({ companies: [] }).http === null, 'a result without an http block gives http: null (older results, other callers)')
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed (${passed} passed).`)
  process.exit(1)
}
console.log(`\nAll http-retry assertions passed (${passed}).`)
