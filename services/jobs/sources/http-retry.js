// Release 17 (Nov 2026) -- polite, resilient HTTP for the company-source adapters.
//
// THE PROBLEM (production evidence, Render cron logs, last 18 runs of the hourly ingestion): Workday answered
// HTTP 429 ("too many requests") again and again for some tenants -- Fiserv failed 11 of 18 runs, General Motors
// 9, Ingram Micro 8, Humana 2, Nike 1 -- and the Lever company "Outreach" timed out once. Each failure is a
// whole company missing from that run, and every detail call that 429s leaves a role stored without its date
// or description (the first Release 16 run stored 46 undated Humana roles and 40 undated Fiserv roles).
//
// WHY IT HAPPENED: every company ran its own burst. Four companies are in flight at once and each fired up to
// 20 detail calls at the same moment, so Workday saw dozens of simultaneous requests from our single address,
// spread over just two shards (wd1 and wd5 serve all 15 registered tenants). Nothing slowed down when Workday
// said "slow down", and a failed call was never tried again.
//
// WHAT THIS FILE DOES (all of it is a read-only, idempotent GET or list POST, safe to repeat):
//   1. a per-host limiter shared by the whole ingestion run: at most `maxInFlight` requests on a host at once
//      and at least `spacingMs` between two request starts on it. The host is the shard for Workday
//      (visa.wd5.myworkdayjobs.com and generalmotors.wd5.myworkdayjobs.com are ONE host to the limiter,
//      because they share the edge that throttles us), the host name for everyone else;
//   2. retries for 429, 502, 503, 504 and for network timeouts / transient socket errors: Retry-After is
//      honoured (seconds or an HTTP date, never more than 30 s -- if the server asks for longer we do not
//      pretend to wait, we report the 429), otherwise exponential backoff with "equal jitter" (half fixed,
//      half random: about 1 s, 2 s, 4 s), at most 3 retries (1 for a timeout: another 20 s wait is rarely
//      worth it). Retrying never outlives the company's deadline;
//   3. a shared cooldown and a slow-down: the moment a host says 429 or 503 every other request to it waits out the
//      same delay (instead of each of them finding out the hard way), and its spacing doubles (up to 8 x) until it has
//      answered 10 requests in a row without complaint, then halves again -- the run finds the host's real tolerance;
//   4. counters (retries, rate_limited, backoff_ms) the orchestrator puts in every company's result.
//
// Nothing here changes WHAT is fetched, only how gently and how reliably. Escape hatches (env, read on every
// call, no restart needed):
//   COMPANY_SOURCE_HTTP_RETRIES        0..6, default 3 (0 turns retries off)
//   COMPANY_SOURCE_HOST_MAX_INFLIGHT   >= 1, overrides the per-host default for EVERY host
//   COMPANY_SOURCE_HOST_SPACING_MS     >= 0, overrides the per-host default for EVERY host
//
// Pure of side effects at import time; the clock, the sleeper and the random source are all injectable, which
// is how tests/jobs/http-retry.mjs runs hours of backoff in milliseconds.
import { fetchWithTimeout, TimeoutError } from './fetch-with-timeout.js'

export const RETRYABLE_STATUS = new Set([429, 502, 503, 504])
export const COOLDOWN_STATUS = new Set([429, 503])
export const DEFAULT_RETRIES = 3
export const MAX_RETRIES = 6
export const MAX_TIMEOUT_RETRIES = 1
export const MAX_RETRY_AFTER_MS = 30_000 // the longest we are willing to wait because a server asked us to
export const BACKOFF_BASE_MS = 1_000
export const BACKOFF_CAP_MS = 8_000
export const MIN_ATTEMPT_MS = 250 // never start a request with less than this left before the deadline
export const SLOW_FLOOR_MS = 100 // once a host has complained, never space its requests closer than this (x the slow factor)
export const MAX_SLOW_FACTOR = 8 // a host that keeps complaining is asked at most 8 x less often
export const RECOVER_AFTER_OK = 10 // consecutive good answers that halve the slow factor again

/** Thrown instead of starting a request that could not finish before the company's / run's deadline. */
export class DeadlineExceededError extends Error {
  constructor(message = 'deadline reached before the request could start') {
    super(message)
    this.name = 'DeadlineExceededError'
  }
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// -------------------------------------------------------------------------------------------- configuration

function parseIntIn(raw, { min, max }) {
  if (raw === undefined || raw === null) return undefined
  const text = String(raw).trim()
  if (!/^\d{1,6}$/.test(text)) return undefined
  const n = Number(text)
  return n >= min && n <= max ? n : undefined
}

/** The three env knobs, read now (never cached). Anything unreadable falls back to the built-in default. */
export function resolveHttpConfig(env = process.env) {
  return {
    retries: parseIntIn(env?.COMPANY_SOURCE_HTTP_RETRIES, { min: 0, max: MAX_RETRIES }) ?? DEFAULT_RETRIES,
    hostMaxInFlight: parseIntIn(env?.COMPANY_SOURCE_HOST_MAX_INFLIGHT, { min: 1, max: 1000 }),
    hostSpacingMs: parseIntIn(env?.COMPANY_SOURCE_HOST_SPACING_MS, { min: 0, max: 60_000 }),
  }
}

/** One host as the limiter sees it: a Workday tenant host collapses to its shard (they share the edge that throttles us). */
export function limiterKeyForHost(host) {
  const h = String(host || '').toLowerCase()
  const m = /^[^.]+\.(wd\d+)\.myworkdayjobs\.com(?::\d+)?$/.exec(h)
  return m ? `${m[1]}.myworkdayjobs.com` : h
}

/**
 * How hard one host may be pushed. Defaults come from what the production logs showed:
 *   * Workday shards: 4 in flight, 100 ms apart (<= 10 requests per second per shard, against bursts of ~30 that
 *     produced 429s); a whole shard is shared by about 7 of our tenants;
 *   * SmartRecruiters (one API host for 15 companies, zero 429s so far): 6 in flight, 40 ms apart;
 *   * everyone else (Greenhouse, Lever, Ashby: ONE request per company per run): 4 in flight, no spacing.
 * The env overrides, when set, apply to every host.
 */
export function resolveHostPolicy(key, config = resolveHttpConfig()) {
  let policy
  if (/\.myworkdayjobs\.com$/.test(key)) policy = { maxInFlight: 4, spacingMs: 100 }
  else if (key === 'api.smartrecruiters.com') policy = { maxInFlight: 6, spacingMs: 40 }
  else policy = { maxInFlight: 4, spacingMs: 0 }
  if (config.hostMaxInFlight !== undefined) policy.maxInFlight = config.hostMaxInFlight
  if (config.hostSpacingMs !== undefined) policy.spacingMs = config.hostSpacingMs
  return policy
}

// ------------------------------------------------------------------------------------- Retry-After and backoff

/** Retry-After as milliseconds: delta-seconds ("7", "2.5") or an HTTP date; null when absent or unreadable. */
export function parseRetryAfterMs(value, nowMs = Date.now()) {
  if (value === undefined || value === null) return null
  const text = String(value).trim()
  if (!text) return null
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000)
  const when = Date.parse(text)
  if (!Number.isFinite(when)) return null
  return Math.max(0, when - nowMs)
}

/** Exponential backoff with equal jitter: attempt 0 -> 0.5..1 s, 1 -> 1..2 s, 2 -> 2..4 s, then capped at 8 s. */
export function backoffDelayMs(attempt, random = Math.random) {
  const ceiling = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt)
  return Math.round(ceiling / 2 + random() * (ceiling / 2))
}

const TRANSIENT_NETWORK_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'])

/** A socket-level failure that is worth one more try (a reset connection), as opposed to a permanent one (unknown host). */
export function isTransientNetworkError(err) {
  const code = err?.cause?.code || err?.code
  return typeof code === 'string' && TRANSIENT_NETWORK_CODES.has(code)
}

// -------------------------------------------------------------------------------------------- host limiter

/**
 * A limiter shared by everything that calls fetch in one process.
 * acquire(key) resolves to a release() once the caller may start a request: a permit is free (FIFO) and the
 * minimum spacing since the previous start on that host has passed (starts are serialized per host, so
 * spacing holds even with several permits) and any cooldown has expired.
 */
export function createHostLimiter({ policyFor, now = Date.now, sleep = defaultSleep } = {}) {
  const hosts = new Map()
  const stateOf = key => {
    let s = hosts.get(key)
    if (!s) {
      s = { inFlight: 0, peak: 0, waiters: [], lastStart: -Infinity, cooldownUntil: 0, startChain: Promise.resolve(), started: 0, minGap: Infinity, slow: 1, okStreak: 0 }
      hosts.set(key, s)
    }
    return s
  }
  const release = s => {
    if (s.waiters.length) s.waiters.shift()() // hand the permit straight to the next waiter (inFlight stays as is)
    else s.inFlight--
  }
  return {
    async acquire(key) {
      const policy = policyFor(key)
      const s = stateOf(key)
      if (s.inFlight < policy.maxInFlight) s.inFlight++
      else await new Promise(resolve => s.waiters.push(resolve))
      // From here the caller holds a permit. Wait until the host may be hit again; starts are serialized per host.
      const previous = s.startChain
      let done
      s.startChain = new Promise(resolve => { done = resolve })
      try {
        await previous
        for (;;) {
          const spacing = s.slow > 1 ? Math.max(policy.spacingMs, SLOW_FLOOR_MS) * s.slow : policy.spacingMs
          const wait = Math.max(s.lastStart + spacing - now(), s.cooldownUntil - now(), 0)
          if (wait <= 0) break
          await sleep(wait)
        }
        const startedAt = now()
        if (s.started > 0) s.minGap = Math.min(s.minGap, startedAt - s.lastStart)
        s.lastStart = startedAt
        s.started++
        if (s.inFlight > s.peak) s.peak = s.inFlight
      } catch (e) {
        release(s)
        throw e
      } finally {
        done()
      }
      let released = false
      return () => { if (!released) { released = true; release(s) } }
    },
    /** A host answered 429/503: nobody starts a new request on it for `ms` (a shared, not per-caller, back-off), and it is asked less often from now on. */
    penalize(key, ms) {
      const s = stateOf(key)
      s.cooldownUntil = Math.max(s.cooldownUntil, now() + ms)
      s.slow = Math.min(MAX_SLOW_FACTOR, s.slow * 2)
      s.okStreak = 0
    },
    /** A host answered a request without complaint: after enough of them in a row the slow-down eases off by half. */
    reward(key) {
      const s = stateOf(key)
      if (s.slow > 1 && ++s.okStreak >= RECOVER_AFTER_OK) { s.slow = Math.max(1, s.slow / 2); s.okStreak = 0 }
    },
    /** For tests and the run summary: how hard each host was actually pushed. */
    snapshot() {
      return Object.fromEntries([...hosts].map(([key, s]) => [key, { peak_in_flight: s.peak, started: s.started, min_gap_ms: Number.isFinite(s.minGap) ? s.minGap : null, slow_factor: s.slow }]))
    },
  }
}

export function createHttpStats() {
  return { retries: 0, rate_limited: 0, backoff_ms: 0 }
}

// ------------------------------------------------------------------------------------------- polite fetch

/**
 * fetchWithTimeout() with the limiter, the retries and the deadline. Same call shape as fetchWithTimeout, plus an
 * optional fourth argument `ctx`: { http: stats object to add to, deadlineAt: epoch ms }. It returns the LAST
 * response when the retries run out (so adapters keep reporting "returned HTTP 429" exactly as before) and
 * throws the last error for timeouts and socket failures.
 *
 * Release 25: an optional fifth argument `policy` lets ONE call ask for fewer retries than the configured number
 * ({ retries: 0 } = one attempt, whatever comes back), for a request the caller can do without -- the Workday adapter's
 * optional filtered list request, which falls back to the unfiltered list when it fails: retrying it would only spend
 * time and put a shard-wide cooldown on every other Workday tenant. It can only LOWER the number, never raise it above
 * COMPANY_SOURCE_HTTP_RETRIES, and anything that is not a whole number >= 0 is ignored. A 429 or 503 still slows the
 * host down for everyone, retried or not.
 */
export function createPoliteFetch({ limiter, config = () => resolveHttpConfig(), fetchImpl = fetchWithTimeout, now = Date.now, sleep = defaultSleep, random = Math.random } = {}) {
  return async function politeFetch(url, options = {}, timeoutMs, ctx = {}, policy = {}) {
    const cfg = config()
    const maxRetries = Number.isInteger(policy?.retries) && policy.retries >= 0 ? Math.min(cfg.retries, policy.retries) : cfg.retries
    const stats = ctx?.http || null
    const deadlineAt = Number.isFinite(ctx?.deadlineAt) ? ctx.deadlineAt : Infinity
    const key = limiterKeyForHost(new URL(url).host)
    let attempt = 0
    for (;;) {
      const left = deadlineAt - now()
      if (left < MIN_ATTEMPT_MS) throw new DeadlineExceededError(`deadline reached before ${new URL(url).host} could be asked again`)
      const release = await limiter.acquire(key)
      let res = null
      let err = null
      try { res = await fetchImpl(url, options, Math.min(timeoutMs, Math.max(MIN_ATTEMPT_MS, deadlineAt - now()))) } catch (e) { err = e } finally { release() }

      let delay
      if (err) {
        const timedOut = err instanceof TimeoutError
        const worthRetrying = timedOut || isTransientNetworkError(err)
        const allowed = timedOut ? Math.min(maxRetries, MAX_TIMEOUT_RETRIES) : maxRetries
        if (!worthRetrying || attempt >= allowed) throw err
        delay = backoffDelayMs(attempt, random)
      } else {
        if (res.status === 429 && stats) stats.rate_limited++
        if (res.status >= 200 && res.status < 300) limiter.reward?.(key)
        if (!RETRYABLE_STATUS.has(res.status)) return res
        const retryAfter = parseRetryAfterMs(res.headers?.get?.('retry-after'), now())
        delay = retryAfter !== null ? retryAfter : backoffDelayMs(attempt, random)
        // The host complained: every other caller waits as well, whether or not THIS call is retried.
        if (COOLDOWN_STATUS.has(res.status)) limiter.penalize(key, Math.min(delay, MAX_RETRY_AFTER_MS))
        if (attempt >= maxRetries) return res
        if (retryAfter !== null && retryAfter > MAX_RETRY_AFTER_MS) return res // asked for longer than we will wait: report it
      }
      if (now() + delay + MIN_ATTEMPT_MS >= deadlineAt) { // no time left to wait and try again: report what we have
        if (err) throw err
        return res
      }
      if (res) { try { await res.body?.cancel?.() } catch { /* the body is not needed */ } }
      if (stats) { stats.retries++; stats.backoff_ms += delay }
      await sleep(delay)
      attempt++
    }
  }
}

// ------------------------------------------------------------------------------------------ process-wide use

/** The one limiter every adapter in this process shares (an ingestion run is one process, one set of hosts). */
export const sharedHostLimiter = createHostLimiter({ policyFor: key => resolveHostPolicy(key) })
export const politeFetch = createPoliteFetch({ limiter: sharedHostLimiter })

// ------------------------------------------------------------------------------------------------- ordering

/**
 * An execution order that spreads companies that talk to the same host: round-robin over the groups `keyOf` finds,
 * each group in its original order. Returns the indexes of `items`, not the items, so a caller can run in this
 * order and still report results in the original order.
 */
export function interleavedOrder(items, keyOf) {
  const groups = new Map()
  items.forEach((item, index) => {
    const key = keyOf(item) ?? ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(index)
  })
  const queues = [...groups.values()]
  const order = []
  for (let round = 0; order.length < items.length; round++) {
    for (const q of queues) if (round < q.length) order.push(q[round])
  }
  return order
}

/** The key a registry company is grouped under for interleavedOrder(): Workday by shard, everyone else by platform. */
export function hostGroupOfCompany(company) {
  return company?.ats_provider === 'workday' ? `workday:${company?.wd_shard || ''}` : String(company?.ats_provider || '')
}
