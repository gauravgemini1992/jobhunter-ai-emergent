// Sept 2026 Emergent-exit follow-up — bounded per-source timeout for the
// direct company career-source adapters (greenhouse/lever/ashby).
//
// WHY THIS EXISTS: a real production run of the new ingestion cron (commit
// 89c1f87) failed after exactly 280000ms with "Request timed out after
// 280000ms" -- that is scripts/cron/ingest-company-jobs-production.mjs's OWN
// client-side timeout firing, because the server-side ingestAll() call
// (services/jobs/sources/company-source.service.js) took longer than 280s to
// respond. Root cause, confirmed by reading the code (not guessed): NONE of
// the three adapters' fetch() calls had any timeout at all, and ingestAll()
// processed all 13 enabled registry companies fully SEQUENTIALLY (a plain
// `for (const company of companies) { await this.ingestOne(company) }`). So
// total wall-clock time was both unbounded per company (one slow/unresponsive
// ATS could hang far past any reasonable duration) and additive across
// companies (13 companies back-to-back). This file fixes the "unbounded per
// call" half; company-source.service.js's ingestAll() now runs companies
// concurrently to fix the "additive" half.
//
// A plain `Promise.race([fetch(...), timeoutPromise])` would NOT be enough:
// it bounds how long the CALLER waits, but the underlying fetch() keeps
// running in the background, un-cancelled -- a resource leak, and a risk that
// a very-late response gets processed after the caller has already moved on.
// AbortController gives a real, verifiable cancellation instead.

/** Thrown when fetchWithTimeout's own timer fires (never for any other
 * network/HTTP failure). company-source.service.js's ingestOne() catch block
 * records this exactly like any other adapter error (last_error on the sync
 * document, ok:false in the returned result) -- a timed-out source is
 * reported, never silently dropped from ingestAll()'s result set. */
export class TimeoutError extends Error {
  constructor(message) {
    super(message)
    this.name = 'TimeoutError'
  }
}

/**
 * fetch() with a hard timeout enforced via AbortController.
 *
 * @param {string} url
 * @param {RequestInit} [options] - anything fetch() accepts; an existing
 *   `options.signal`, if the caller passes one, is chained so aborting it
 *   also aborts this request (no call site does this today, but the helper
 *   stays composable rather than silently dropping a future caller's signal).
 * @param {number} timeoutMs - must be a positive, finite number of ms.
 * @returns {Promise<Response>}
 * @throws {TimeoutError} when `timeoutMs` elapses before fetch settles.
 */
export async function fetchWithTimeout(url, options = {}, timeoutMs) {
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) {
    throw new Error(`fetchWithTimeout: timeoutMs must be a positive number, got ${timeoutMs}`)
  }
  const controller = new AbortController()
  const callerSignal = options.signal
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort()
    else callerSignal.addEventListener('abort', () => controller.abort(), { once: true })
  }
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } catch (e) {
    // Only reclassify as a TimeoutError when OUR timer is what fired --
    // never mask a caller-triggered abort or some other fetch failure as a
    // timeout.
    if (timedOut) throw new TimeoutError(`Request to ${url} timed out after ${timeoutMs}ms`)
    throw e
  } finally {
    clearTimeout(timer)
  }
}
