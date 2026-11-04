// Release 17 (Nov 2026) -- WHO STARTS FIRST in a pull.
//
// THE PROBLEM. A pull is a queue of companies worked by a few workers. Three things can end a pull before the queue is
// empty: the shared detail-call budget (listing-window.js), the run deadline, and the memory guard (memory-guard.js: when
// the web process is already large it serializes the run and, if the company in flight is slow, stops starting new ones).
// Each of them leaves the companies at the BACK of the queue unpulled. company-source.service.js already moves the start of
// the queue a few places every 3 hours, but that rotation knows nothing about who actually got pulled: on a busy instance
// that stops every pull after about half of the companies, the same companies can land at the back again and again, their
// roles stop being refreshed, and after 48 hours the global backstop (markStaleJobs) would close them.
//
// THE RULE. A company whose last ATTEMPT is older than OVERDUE_AFTER goes to the FRONT of the queue, the one that has waited
// longest first (a company never attempted at all counts as the longest waiting). Everybody else keeps the order they would
// have had. OVERDUE_AFTER is one and a half pull intervals (4.5 hours for the default 3-hourly pull): a company that was
// pulled by the previous run is never overdue, a company that the previous run skipped always is, and a run that starts a
// few minutes late changes nothing. The point is bounded waiting: with a pull that reaches only part of the queue, the
// part it missed goes first next time, so no company waits more than about two pulls (6 hours) instead of for ever.
//
// WHAT "ATTEMPTED" MEANS. The sync state of a company (company_source_sync_state, one small document per company) holds
// last_attempted_sync: written when ingestOne() ran for it, whether it succeeded or failed, and NOT written when the
// company was skipped (memory guard, run deadline). So a skipped company keeps its old timestamp and becomes overdue;
// a company that was tried and failed is not overdue (the next run tries it in its normal turn, as before).
//
// WHAT IT KEEPS. The spreading by host (so that four tenants of one Workday shard are not started together, which is what
// made them answer 429) is kept inside the overdue group too, but without giving up the order: the next company to start is
// the longest-waiting one UNLESS its host is one of the hosts of the last few starts, in which case the next longest-waiting
// company of another host within a short look-ahead goes first. So nobody is overtaken by more than a handful of places, and
// inside one host the longest-waiting always goes first. When nothing is overdue, or nothing is known (first run, unreadable
// sync state), the order is exactly the order the caller passed in. The whole thing is a pure function plus a sync-state read;
// it cannot fail a run (the caller wraps it) and it writes nothing.
//
// SWITCH. COMPANY_SOURCE_OVERDUE_FIRST=off puts the run back to the plain rotated order. COMPANY_SOURCE_OVERDUE_AFTER_MS
// (milliseconds) replaces the default threshold; it exists for the tests and the benchmark, nothing needs it in production.

import { resolveIngestEveryHours } from './pull-schedule.js'

const HOUR_MS = 3_600_000
export const OVERDUE_FACTOR = 1.5
/** How many of the most recent starts a company's host must differ from (the pool runs 4 companies at a time: 3 others in flight). */
export const DEFAULT_AVOID_LAST = 3

/** The age (ms) after which a company's last attempt makes it overdue; 0 = the feature is off. */
export function resolveOverdueAfterMs(env = process.env) {
  const sw = String(env?.COMPANY_SOURCE_OVERDUE_FIRST ?? '').trim().toLowerCase()
  if (sw === 'off' || sw === '0' || sw === 'false') return 0
  const raw = String(env?.COMPANY_SOURCE_OVERDUE_AFTER_MS ?? '').trim()
  if (/^\d+(\.\d+)?$/.test(raw) && Number(raw) > 0) return Number(raw)
  return Math.round(OVERDUE_FACTOR * resolveIngestEveryHours(env) * HOUR_MS)
}

/** The key one company's sync-state document is found under (the same pair ingestOne() writes it with). */
export const syncKeyOfCompany = c => `${c?.ats_provider}:${c?.source_identifier}`

/** One read of the (small) sync-state collection: Map of "<ats_provider>:<source_identifier>" -> last attempt in ms.
 * A document without a readable last_attempted_sync is simply not in the map (= never attempted). */
export async function loadLastAttempts(sync) {
  const docs = await sync.find({}, { projection: { _id: 0, source_identifier: 1, ats_provider: 1, last_attempted_sync: 1 } }).toArray()
  const attempts = new Map()
  for (const d of docs || []) {
    const t = typeof d?.last_attempted_sync === 'string' ? Date.parse(d.last_attempted_sync) : NaN
    if (Number.isFinite(t)) attempts.set(syncKeyOfCompany(d), t)
  }
  return attempts
}

/**
 * Put the overdue companies first.
 *
 * @param {object} o
 * @param {object[]} o.companies         the enabled registry entries (what the indexes below point into)
 * @param {number[]} o.baseOrder         indexes of `companies` in the order they would start if nobody were overdue
 * @param {(index: number) => (number|null)} o.attemptedAtMs   when that company was last attempted (ms); null/undefined = never or unknown
 * @param {number} o.nowMs
 * @param {number} o.overdueAfterMs      0 or less = leave the order alone
 * @param {(company: object) => string} [o.groupOf]  host group, for keeping same-host companies apart among the overdue ones
 * @param {number} [o.avoidLast=3]       a company is not started right after others of its host while one of the last `avoidLast` starts is that host
 * @param {number} [o.lookahead]         how far down the longest-waiting list the spreading may look (default max(8, 2 x (avoidLast + 1)))
 * @returns {{ order: number[], overdue: number, never_attempted: number }}
 */
export function overdueFirstOrder({ companies, baseOrder, attemptedAtMs, nowMs, overdueAfterMs, groupOf, avoidLast = DEFAULT_AVOID_LAST, lookahead }) {
  const unchanged = { order: baseOrder, overdue: 0, never_attempted: 0 }
  if (!Array.isArray(baseOrder) || baseOrder.length === 0) return unchanged
  if (!(overdueAfterMs > 0) || !Number.isFinite(nowMs) || typeof attemptedAtMs !== 'function') return unchanged
  const at = new Map()
  for (const i of baseOrder) {
    let t = null
    try { t = attemptedAtMs(i) } catch { t = null }
    at.set(i, typeof t === 'number' && Number.isFinite(t) ? t : null)
  }
  const late = baseOrder.filter(i => { const t = at.get(i); return t === null || nowMs - t > overdueAfterMs })
  if (late.length === 0) return unchanged
  const never = late.filter(i => at.get(i) === null).length
  const key = i => (at.get(i) === null ? -Infinity : at.get(i))
  // Array.prototype.sort is stable: companies with the same last attempt (all the never-attempted ones) keep their base order.
  const sorted = [...late].sort((a, b) => { const x = key(a); const y = key(b); return x < y ? -1 : x > y ? 1 : 0 })
  // When the overdue companies are already in the order the base order has them in (the first run: nobody was ever attempted),
  // that order is kept as it is: it is already spread.
  const alreadyInOrder = sorted.every((v, k) => v === late[k])
  const lateOrder = alreadyInOrder || typeof groupOf !== 'function'
    ? sorted
    : spreadByHost(sorted, i => groupOf(companies[i]), avoidLast, lookahead)
  const lateSet = new Set(late)
  return { order: [...lateOrder, ...baseOrder.filter(i => !lateSet.has(i))], overdue: late.length, never_attempted: never }
}

/**
 * Keep the order of `items` (indexes, longest-waiting first) except where the next one has the same host as one of the last
 * `avoidLast` that were put out: then the first item within the next `lookahead` whose host is not among them goes first. If
 * there is none, the next item goes anyway. Items of one host never swap places; no item is moved forward by more than
 * `lookahead - 1` places; and the first item of the list is among the first `avoidLast + 1` to go out (a company that is
 * passed over has a host that one of the last `avoidLast` starts had, and that stops being true after `avoidLast` starts).
 */
export function spreadByHost(items, hostOf, avoidLast = DEFAULT_AVOID_LAST, lookahead) {
  const back = Math.max(0, Math.floor(avoidLast))
  const reach = Math.max(1, Math.floor(lookahead ?? Math.max(8, 2 * (back + 1))))
  const rest = [...items]
  const out = []
  const recent = []
  while (rest.length) {
    const limit = Math.min(reach, rest.length)
    let pick = 0
    if (back > 0 && recent.length) {
      for (let k = 0; k < limit; k++) { if (!recent.includes(hostOf(rest[k]))) { pick = k; break } }
    }
    const item = rest.splice(pick, 1)[0]
    out.push(item)
    recent.push(hostOf(item))
    if (recent.length > back) recent.shift()
  }
  return out
}
