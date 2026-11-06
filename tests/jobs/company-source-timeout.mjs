#!/usr/bin/env node
// Sept 2026 Emergent-exit follow-up — regression test for the cron-timeout
// fix: bounded per-source fetch timeouts (services/jobs/sources/fetch-with-
// timeout.js) plus concurrent (not sequential) company processing in
// company-source.service.js's ingestAll().
//
// Root cause this fix addresses: a real production cron run (commit 89c1f87)
// failed with "Request timed out after 280000ms" — the cron script's own
// client-side timeout — because ingestAll() processed all 13 enabled
// registry companies fully sequentially, and none of the three adapters'
// fetch() calls had any timeout at all, so one slow/unresponsive ATS could
// make the whole run take arbitrarily long.
//
// Section 1 unit-tests fetchWithTimeout() in isolation (fake global.fetch,
// no network). Section 2 integration-tests the REAL ingestAll() against the
// REAL registry.json (13 companies as of this writing — the test reads the
// actual enabled count rather than hardcoding it, so it stays correct if the
// registry grows) with one company's source deliberately made to hang past
// its timeout, proving: every company still gets a result (none silently
// dropped), the hung one is reported as a timeout failure (not a crash, not
// a hang), every other company still succeeds (isolation), and total
// wall-clock time stays small (concurrency — not sum-of-13).
//
// Section 2 needs a SHORT fetch timeout so the test runs fast. The adapters
// read COMPANY_SOURCE_FETCH_TIMEOUT_MS at module-load time (a plain `const`
// evaluated once on import), and ES module static imports are hoisted ahead
// of any top-of-file code — so the env var is set here BEFORE a dynamic
// import() (not a static one) of company-source.service.js, which is the
// first and only place in this process that module graph gets evaluated.
//
// Run with: node tests/jobs/company-source-timeout.mjs

import fs from 'fs'
import path from 'path'
import { fetchWithTimeout, TimeoutError } from '../../services/jobs/sources/fetch-with-timeout.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const originalFetch = global.fetch

// A fake fetch that mimics real fetch()+AbortController semantics: resolves
// after `delayMs` unless its signal is aborted first, in which case it
// rejects with a real-shaped AbortError (name === 'AbortError') — exactly
// what Node's real fetch does, and what fetchWithTimeout's catch block keys
// on to decide whether ITS OWN timer (not some other abort) fired.
function fakeDelayedFetch(delayMs, response = { ok: true, status: 200, json: async () => ({}) }) {
  return (url, opts) => {
    // Real fetch() rejects SYNCHRONOUSLY (well, on next microtask) when
    // called with an already-aborted signal -- it doesn't wait for an
    // 'abort' event that already fired in the past and will never fire
    // again. Replicate that here, or the "caller already aborted" test
    // below would hang until the fake delay elapses instead of rejecting
    // promptly, which is not how the real fetch() this wraps behaves.
    if (opts?.signal?.aborted) {
      const err = new Error('The operation was aborted.')
      err.name = 'AbortError'
      return Promise.reject(err)
    }
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => resolve(response), delayMs)
      opts?.signal?.addEventListener('abort', () => {
        clearTimeout(t)
        const err = new Error('The operation was aborted.')
        err.name = 'AbortError'
        reject(err)
      })
    })
  }
}

async function section1() {
  console.log('\n-- Section 1: fetchWithTimeout() unit tests --')

  // 1) Fast response, generous timeout -> resolves normally, untouched.
  global.fetch = fakeDelayedFetch(5, { ok: true, status: 200, json: async () => ({ hello: 'world' }) })
  const res = await fetchWithTimeout('https://example.invalid/fast', {}, 5000)
  assert(res.ok === true, 'fast response resolves normally well under the timeout')
  assert((await res.json()).hello === 'world', 'the real response body is returned unmodified')

  // 2) Response slower than the timeout -> aborted, rejects with TimeoutError.
  global.fetch = fakeDelayedFetch(5000)
  const start = Date.now()
  let threw = null
  try { await fetchWithTimeout('https://example.invalid/slow', {}, 40) }
  catch (e) { threw = e }
  const elapsed = Date.now() - start
  assert(threw instanceof TimeoutError, 'a response slower than timeoutMs rejects with TimeoutError')
  assert(/timed out after 40ms/.test(threw?.message || ''), 'TimeoutError message names the exact configured timeout')
  assert(elapsed < 1000, `abort actually happens quickly, not after the fake 5000ms delay (took ${elapsed}ms)`)

  // 3) A non-timeout fetch failure propagates as-is, never reclassified.
  global.fetch = async () => { const e = new Error('getaddrinfo ENOTFOUND example.invalid'); throw e }
  threw = null
  try { await fetchWithTimeout('https://example.invalid/dns-fail', {}, 5000) }
  catch (e) { threw = e }
  assert(threw !== null && !(threw instanceof TimeoutError), 'a genuine network error is NOT masked as a TimeoutError')
  assert(/ENOTFOUND/.test(threw?.message || ''), 'the original error message is preserved unmodified')

  // 4) Invalid timeoutMs values fail fast and clearly instead of hanging.
  for (const bad of [0, -5, NaN, undefined, 'ten']) {
    threw = null
    try { await fetchWithTimeout('https://example.invalid/bad-timeout', {}, bad) }
    catch (e) { threw = e }
    assert(threw !== null && !(threw instanceof TimeoutError), `timeoutMs=${bad} rejects immediately with a clear error, not a hang`)
  }

  // 5) A caller-supplied signal that's already aborted short-circuits via
  // that signal, not our timer -- so it must NOT be reported as a TimeoutError.
  global.fetch = fakeDelayedFetch(5000)
  const callerController = new AbortController()
  callerController.abort()
  threw = null
  try { await fetchWithTimeout('https://example.invalid/caller-abort', { signal: callerController.signal }, 5000) }
  catch (e) { threw = e }
  assert(threw !== null && !(threw instanceof TimeoutError), 'an already-aborted caller signal is honored and NOT reported as our timeout')

  global.fetch = originalFetch
}

async function section2() {
  console.log('\n-- Section 2: ingestAll() concurrency + timeout-tolerance (real registry.json) --')

  const TEST_TIMEOUT_MS = 100
  process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS = String(TEST_TIMEOUT_MS)
  // Release 17: the polite HTTP layer (services/jobs/sources/http-retry.js) retries a timed-out call once and spaces
  // requests to Workday / SmartRecruiters. Both are switched off HERE because this section counts calls ("exactly one
  // per company") and checks that dispatch is concurrent; retries and spacing are tested in tests/jobs/http-retry.mjs.
  process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
  process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
  // Dynamic import, AFTER setting the env var above -- see file header for
  // why a static import here would be too late (hoisted ahead of this line).
  const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')

  const registryPath = path.join(process.cwd(), 'services/jobs/sources/registry.json')
  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
  const enabled = registry.companies.filter(c => c.enabled)
  // Release 24: the registry's `heavy` boards (answers of 5.5 MB or more) go through the heavy lane, ONE AT A TIME, so they are not expected to
  // start in the same short window as everyone else. The source that hangs is the FIRST heavy board the run asks for (whichever one the run
  // order puts first): the other heavy boards queue behind it until it times out, and the ordinary companies must not.
  const heavyIds = enabled.filter(c => c.heavy === true).map(c => c.source_identifier)
  assert(heavyIds.length >= 2, `sanity check: the enabled registry has several heavy boards (${heavyIds.length}), so the lane has a queue to work through`)
  const isHeavyCall = url => { try { return new URL(url).pathname.split('/').some(seg => heavyIds.includes(seg)) } catch { return false } }
  const calls = []
  let hungUrl = null
  global.fetch = (url, opts) => {
    const heavy = isHeavyCall(url)
    calls.push({ at: Date.now(), heavy })
    if (heavy && hungUrl === null) hungUrl = url // the first heavy board to be asked never answers
    if (url === hungUrl) {
      // Simulate a genuinely unresponsive ATS: "resolves" long after any
      // sane timeout, unless aborted first -- which fetchWithTimeout must do.
      return fakeDelayedFetch(10_000, { ok: true, status: 200, json: async () => ({ jobs: [] }) })(url, opts)
    }
    // Every other company: fast, shape-correct, empty-jobs response
    // (lever returns a bare array; greenhouse/ashby both return {jobs:[...]}).
    if (url.includes('api.lever.co')) return Promise.resolve({ ok: true, status: 200, json: async () => [] })
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ jobs: [] }) })
  }

  class FakeCollection {
    constructor() { this.docs = [] }
    async findOne(query) { return this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v)) || null }
    async updateOne(query, update, opts = {}) {
      let doc = this.docs.find(d => Object.entries(query).every(([k, v]) => d[k] === v))
      if (!doc) {
        if (!opts.upsert) return { matchedCount: 0, modifiedCount: 0 }
        doc = { ...query }
        this.docs.push(doc)
      }
      Object.assign(doc, update.$set || {})
      return { matchedCount: 1, modifiedCount: 1 }
    }
    async updateMany() { return { modifiedCount: 0 } }
    find() { return { toArray: async () => this.docs } }
    // See tests/jobs/company-source-ingestion.mjs's identical fake for why
    // this exists (ingestOne() now uses bulkWrite(), not per-job round-trips).
    async bulkWrite(ops) {
      let n = 0
      for (const op of ops) {
        if (op.updateOne) {
          const { filter, update, upsert } = op.updateOne
          await this.updateOne(filter, update, { upsert })
          n++
        }
      }
      return { ok: 1, nUpserted: n }
    }
  }
  class FakeDb {
    constructor() { this.collections = {} }
    collection(name) { return (this.collections[name] ||= new FakeCollection()) }
  }
  // The run order rotates with the clock in 3-hour steps (which company is started first depends on the hour), and the heavy lane makes
  // the position of the hung heavy board matter for the timings checked below: the clock is pinned so the test does not depend on the hour
  // it happens to run in. (When it was written it also passed with the clock moved through 40 successive 3-hour windows.)
  const service = createCompanySourceService({ getDb: async () => new FakeDb(), windowNow: () => 1_800_000_000_000 })

  const wallStart = Date.now()
  const result = await service.ingestAll()
  const wallElapsed = Date.now() - wallStart

  assert(result.companies.length === enabled.length, `ingestAll() returns exactly one result per enabled company (${enabled.length}) -- none silently dropped`)

  const failed = result.companies.filter(c => c.ok === false)
  const hungResult = failed[0]
  assert(hungUrl !== null && failed.length === 1, `exactly one company failed, the deliberately-hung heavy board (${failed.length} failed), and it still has an entry in the results (not dropped)`)
  assert(hungResult?.ok === false, 'the hung company is reported as a failure, not a false success')
  assert(/timed out after 100ms/.test(hungResult?.error || ''), `the hung company's error clearly names the timeout (got: ${hungResult?.error})`)

  const others = result.companies.filter(c => c !== hungResult)
  assert(others.length === enabled.length - 1, 'every non-hung company also has a result')
  assert(others.every(c => c.ok === true), 'every OTHER company still succeeds -- one hung source does not cascade failures (isolation)')

  assert(wallElapsed < 2000, `ingestAll() with one hung source still completes quickly (${wallElapsed}ms) -- bounded by the per-source timeout, not by summing all ${enabled.length} companies (the original production bug)`)

  const firstCallTime = Math.min(...calls.map(c => c.at))
  const ordinaryCalls = calls.filter(c => !c.heavy).map(c => c.at)
  const heavyCalls = calls.filter(c => c.heavy).map(c => c.at)
  assert(calls.length === enabled.length, `fetch was invoked exactly once per enabled company (${enabled.length} calls)`)
  assert(heavyCalls.length === heavyIds.length && heavyCalls.length >= 2, `${heavyCalls.length} of the ${enabled.length} companies are heavy boards (more than one, so the lane has a queue to work through)`)
  const lastOrdinaryCall = Math.max(...ordinaryCalls)
  assert((lastOrdinaryCall - firstCallTime) < 100, `all ${ordinaryCalls.length} ordinary companies' fetches started within the same short window (${lastOrdinaryCall - firstCallTime}ms apart) -- proving concurrent, not sequential, dispatch`)
  // the lane, measured: the second heavy board is not asked until the hung first one has timed out (with the lane off all of them start together), and the rest
  // of the heavy boards then follow quickly: the hung one held the lane for its timeout and no longer
  const heavySorted = [...heavyCalls].sort((a, b) => a - b)
  assert(heavySorted[1] - heavySorted[0] >= 0.8 * TEST_TIMEOUT_MS, `the second heavy board waited for the hung first one to time out (${heavySorted[1] - heavySorted[0]}ms after it; the timeout is ${TEST_TIMEOUT_MS}ms)`)
  const lastHeavyCall = heavySorted[heavySorted.length - 1]
  assert((lastHeavyCall - heavySorted[0]) < 3 * TEST_TIMEOUT_MS, `the ${heavyCalls.length} heavy boards passed the lane one after another and the last one started ${lastHeavyCall - heavySorted[0]}ms after the first: the hung one held the lane for its ${TEST_TIMEOUT_MS}ms timeout and no longer`)

  global.fetch = originalFetch
  delete process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS
  delete process.env.COMPANY_SOURCE_HTTP_RETRIES
  delete process.env.COMPANY_SOURCE_HOST_SPACING_MS
}

await section1()
await section2()

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll company-source-timeout assertions passed.')
