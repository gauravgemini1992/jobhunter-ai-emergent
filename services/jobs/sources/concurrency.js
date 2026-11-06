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

/** Like mapWithConcurrencyLimit (same order of picking, same result shape, at most `limit` calls in flight) with one more rule, for the
 * registry's few very large boards (Release 24: `heavy: true`, one answer of about 5.5 MB or more -- the whole board is read into memory
 * and parsed at once, up to ~110 MB of RSS for the biggest): of the items for which `isHeavy(item)` is true only `laneLimit` are in flight
 * at a time, so four of them can never be parsed in the same few seconds (the memory guard only looks at the process when a company
 * STARTS, not at what the ones already started will grow to).
 *
 * A heavy item that finds the lane full does NOT hold a worker. A free worker takes the first pending item that may start now, so the other
 * companies carry on, and the heavy item (it keeps its place at the front of the pending list) is taken as soon as a worker AND a lane place
 * are free. A worker that finds nothing it may start simply ends: every pending item is then a heavy one and the lane is full, so a heavy
 * item is in flight, and the worker running it takes the next heavy item itself the moment it finishes (a lane place is only ever freed by
 * the worker that held it, so a free place always has a worker to fill it and nothing needs to wait or be woken). So a heavy board that is
 * slow, or stalled in the middle of its answer, holds up the heavy boards behind it and nothing else.
 *
 * Returns { results, lane }: `results` is shaped like Promise.allSettled, in the order of `items`; `lane` is { boards: heavy items handed to a
 * worker, passed_over: heavy items that had to be passed over at least once, waited_ms: the time those spent between the first time they
 * were passed over and the moment they were taken, added up }. Never throws itself; a rejection from `fn` is captured per item. `isHeavy` is
 * asked once per item, and an answer other than `true` (or a throw) means "not heavy". The caller's own deadline check stays in `fn`: a heavy
 * item whose turn comes late is handed to `fn` like any other and `fn` returns at once.
 *
 * Cost: every start scans the pending list from its head and removes the item it takes (an array splice), so a run is O(n) per start and O(n^2)
 * over n items. That is nothing for the registry (about 185 companies, a few thousand cheap steps); a list of tens of thousands of items would want
 * an index of the pending heavy items instead. */
export async function mapWithHeavyLane(items, limit, { laneLimit = 1, isHeavy } = {}, fn) {
  const results = new Array(items.length)
  const lane = { boards: 0, passed_over: 0, waited_ms: 0 }
  const places = Math.max(1, Math.floor(Number(laneLimit)) || 1)
  const heavy = items.map(item => { try { return typeof isHeavy === 'function' && isHeavy(item) === true } catch { return false } })
  const pending = items.map((_, i) => i) // indexes not taken yet, in order
  const passedOverAt = new Map()
  let heavyInFlight = 0
  // The first pending item that may start now, or null when there is none: nothing is pending, or every pending item is a heavy one and the lane is full.
  const take = () => {
    for (let p = 0; p < pending.length; p++) {
      const i = pending[p]
      if (heavy[i] && heavyInFlight >= places) {
        if (!passedOverAt.has(i)) { passedOverAt.set(i, Date.now()); lane.passed_over++ }
        continue
      }
      pending.splice(p, 1)
      if (heavy[i]) {
        heavyInFlight++
        lane.boards++
        if (passedOverAt.has(i)) lane.waited_ms += Math.max(0, Date.now() - passedOverAt.get(i))
      }
      return i
    }
    return null
  }
  async function worker() {
    for (let i = take(); i !== null; i = take()) {
      try {
        results[i] = { status: 'fulfilled', value: await fn(items[i], i) }
      } catch (reason) {
        results[i] = { status: 'rejected', reason }
      } finally {
        if (heavy[i]) heavyInFlight-- // this worker asks for its next item right away and finds the place free
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return { results, lane }
}

/** How many heavy boards may be in flight together: 1 by default, COMPANY_SOURCE_HEAVY_LANE=<n> (1-4) changes it, and
 * COMPANY_SOURCE_HEAVY_LANE=off (or 0, false, no) switches the lane off -- heavy boards then run like any other. */
export const HEAVY_LANE_DEFAULT = 1
export function resolveHeavyLaneLimit(env = process.env) {
  const raw = String(env.COMPANY_SOURCE_HEAVY_LANE ?? '').trim().toLowerCase()
  if (raw === '') return HEAVY_LANE_DEFAULT
  if (['off', '0', 'false', 'no'].includes(raw)) return 0
  const n = Math.floor(Number(raw))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 4) : HEAVY_LANE_DEFAULT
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
