// Bounded-concurrency helper shared by the ingestion orchestrator
// (company-source.service.js) and by every adapter that fans out one request
// per job (workday.adapter.js, smartrecruiters.adapter.js).
//
// Extracted from company-source.service.js (where it was private) in the Oct
// 2026 production-OOM fix, because the SAME unbounded-fan-out mistake the
// Sept 2026 commit d316c90 fixed at the company level was still present one
// level down: each Workday/SmartRecruiters adapter call fired up to 100
// per-job detail requests at once via `Promise.all(items.map(...))`, so with 8
// companies in flight the process could hold ~800 simultaneous sockets and
// ~800 buffered multi-KB job-description bodies. See company-source.service.js
// (COMPANY_SOURCE_INGEST_CONCURRENCY / COMPANY_SOURCE_DETAIL_CONCURRENCY) for
// the measured effect.

/** How many PER-JOB detail requests a single adapter call (one company) may
 * have in flight at once. Workday and SmartRecruiters both need one extra GET
 * per job for the description (up to MAX_JOBS_PER_COMPANY = 100 each), and
 * previously fired all 100 simultaneously. 20 keeps a 100-job company to ~5
 * round-trips deep -- still fast (the live detail endpoints answer in a few
 * hundred ms) -- while capping that company's in-flight sockets/bodies at 20
 * instead of 100. In the offline benchmark (see company-source.service.js) 20
 * made a whole ingestion run ~25% faster than 10 with no measurable change in
 * peak memory, so 20 is the better trade. Env-overridable like this
 * directory's other knobs. */
export const DETAIL_FETCH_CONCURRENCY = Number(process.env.COMPANY_SOURCE_DETAIL_CONCURRENCY) || 20

/** Bounded-concurrency drop-in replacement for
 * `Promise.allSettled(items.map(fn))`: at most `limit` calls to `fn` are
 * in flight at once. Unlike naive sequential batching (await a batch of N,
 * THEN start the next N), this is a real worker pool -- the moment any
 * in-flight call settles, the next queued item starts immediately, so fast
 * items are never held up waiting on an unrelated slow item that happened
 * to land in an earlier "batch". Preserves input order in the returned
 * array (each entry shaped exactly like a Promise.allSettled result), and
 * never throws itself -- a rejection from `fn` is captured per-item, same
 * contract as Promise.allSettled. */
export async function mapWithConcurrencyLimit(items, limit, fn) {
  const results = new Array(items.length)
  let nextIndex = 0
  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++
      try {
        results[i] = { status: 'fulfilled', value: await fn(items[i], i) }
      } catch (reason) {
        results[i] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return results
}

/** Convenience wrapper for call sites whose `fn` already handles its own
 * errors (every per-job detail call in the adapters does: a failed detail
 * request is converted to `{ posting, detail: null }` inside the callback, so
 * it can never reject). Returns the plain values, in input order, exactly
 * like `Promise.all(items.map(fn))` would have -- but with at most `limit`
 * calls in flight. If `fn` DOES reject, that rejection is re-thrown (again
 * matching `Promise.all`), so a programming error is never silently swallowed. */
export async function mapLimit(items, limit, fn) {
  const settled = await mapWithConcurrencyLimit(items, limit, fn)
  return settled.map(r => {
    if (r.status === 'rejected') throw r.reason
    return r.value
  })
}
