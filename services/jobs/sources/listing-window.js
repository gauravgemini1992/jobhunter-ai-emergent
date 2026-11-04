// Release 17 (Nov 2026) -- paging a company's job list inside the 60-day window.
//
// WHY THIS FILE EXISTS. Release 16 listed at most 100 roles per Workday / SmartRecruiters company (30 of the 66
// registry companies), so roles beyond position 100 were never stored, and a stored role that slid past position 100
// looked "absent" and was closed after two pulls. Release 17 pages the whole list instead -- but a company can
// have 19,000 listings (CVS Health) and a detail call per listing is what costs, so the adapters must (a) stop paging
// once the 60-day boundary is behind them, (b) skip the detail call for roles we already store, and (c) never claim
// "I saw the whole list" when they did not, because the closure rule closes whatever a "complete" pull did not see.
// Everything here is pure (no network, no clock of its own) so it can be tested exhaustively; the adapters
// (adapters/workday.adapter.js, adapters/smartrecruiters.adapter.js) do the HTTP.
//
// WHAT THE LIVE PROBES SHOWED (4 Nov 2026, ~80 polite requests, 15 Workday tenants and 15 SmartRecruiters companies):
//   * SmartRecruiters lists are strictly newest-first by releasedDate (checked on all 15 first pages and, on four
//     companies, down to the last page, up to position 4,900); the date is in the list item itself.
//   * Workday lists are ONLY MOSTLY newest-first. Visa, Mastercard and CVS are clean to the end, but Adobe is not: its
//     second page runs "30+ days, ... , 30+ days, Today, Today, Yesterday, ..." (a 47-day-old role in front of
//     yesterday's), and T-Mobile's list restarts at "Today" at position 2,000. The label in the list ("Posted 5 Days Ago")
//     is day-coarse and ends at "30+", so the exact date needs the detail call (startDate).
//   => an early stop is only trusted after the order has been CHECKED on what was actually seen (monotonic with a
//   one-day slack) and VERIFIED by sentinel pages far down the list (see sentinelOffsets / checkSentinelPage); any
//   doubt means "keep scanning up to the ceiling" and the pull is then reported as not complete.

export const DAY_MS = 86_400_000

// ------------------------------------------------------------------------------------------------ labels
/**
 * Workday's list label -> { days, older }. "Posted Today" -> 0, "Posted Yesterday" -> 1, "Posted 5 Days Ago" -> 5,
 * "Posted 30+ Days Ago" -> { days: 30, older: true } (at least 30 days). null when it is not a label we know (another
 * language, a changed format): the caller then treats the role as "date unknown, needs the detail call".
 */
export function parsePostedOn(label) {
  if (typeof label !== 'string') return null
  const t = label.trim().toLowerCase()
  if (!t) return null
  if (/\btoday\b/.test(t)) return { days: 0, older: false }
  if (/\byesterday\b/.test(t)) return { days: 1, older: false }
  const m = /(\d+)\s*(\+)?\s*days?\b/.exec(t)
  if (m) return { days: Number(m[1]), older: !!m[2] }
  return null
}

/** The id of a Workday listing: the requisition id the list carries in bulletFields[0] (verified to equal the detail's jobReqId), else the path. */
export function workdayListingId(item) {
  const bullet = item?.bulletFields?.[0]
  if (bullet !== undefined && bullet !== null && String(bullet).trim() !== '') return String(bullet)
  return item?.externalPath ? String(item.externalPath) : null
}

const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
const COLLAPSED_LOCATIONS = /^\d+ locations?$/i // Workday's list shows "3 Locations" for a multi-location role; the detail has the primary one

/**
 * Is the stored copy of a Workday role still what the list says? The detail call is skipped only then.
 * Title must be equal; the location must be equal or the list's collapsed "N Locations" label (the stored location is
 * the detail's primary one, so it cannot be compared); a copy whose detail call failed last time (detail_ok false),
 * or that has no date (detail_ok not known to be true) is never "unchanged": it needs the detail call to heal.
 */
export function workdayKnownMatches(known, item, nowMs, label = parsePostedOn(item?.postedOn)) {
  if (!known) return false
  if (norm(known.title) !== norm(item?.title)) return false
  const listLoc = String(item?.locationsText ?? '').trim()
  if (listLoc && !COLLAPSED_LOCATIONS.test(listLoc) && known.location && norm(known.location) !== norm(listLoc)) return false
  if (known.detail_ok === false) return false
  if (known.date_unknown === true && known.detail_ok !== true) return false
  if (known.date_unknown !== true && label) {
    const posted = Date.parse(known.posted_at)
    if (Number.isFinite(posted)) {
      const age = (nowMs - Math.min(posted, nowMs)) / DAY_MS
      // The label is day-coarse and computed on Workday's side: allow two days either way, but a role the list calls
      // "Posted Today" must not be one we stored 40 days ago (re-posted: the date changed, so fetch the detail again).
      if (label.older ? age < label.days - 2 : Math.abs(age - label.days) > 2) return false
    }
  }
  return true
}

/** Is the stored copy of a SmartRecruiters role still what the list says (title, date, location)? */
export function smartrecruitersKnownMatches(known, item) {
  if (!known) return false
  if (norm(known.title) !== norm(item?.name)) return false
  if (known.detail_ok === false) return false
  const listed = Date.parse(item?.releasedDate)
  const stored = Date.parse(known.posted_at)
  if (Number.isFinite(listed) && known.date_unknown !== true && Number.isFinite(stored) && Math.abs(listed - stored) > 1000) return false
  const loc = item?.location || {}
  const listLoc = String(loc.fullLocation || [loc.city, loc.region, loc.country].filter(Boolean).join(', ')).trim()
  if (listLoc && known.location && norm(known.location) !== norm(listLoc)) return false
  return true
}

/** A stored role's own date, for the window test: its real posted_at, or null when it has none (date_unknown). */
export function knownDateMs(known) {
  if (!known || known.date_unknown === true) return null
  const ms = Date.parse(known.posted_at)
  return Number.isFinite(ms) && ms >= Date.UTC(2000, 0, 1) ? ms : null
}

// ------------------------------------------------------------------------------------------------ the tracker
/**
 * Watches the dates of the listings in list order and answers two questions:
 *   * has the list been newest-first so far? (ordered) -- a listing definitely NEWER than one already seen, by more
 *     than the slack, breaks it for good (Adobe's 47-day-old role before yesterday's);
 *   * has the window boundary been left behind? (stopCandidate) -- `stopAfter` listings in a row that are definitely
 *     older than the window (with the slack as margin), while the order has held.
 * A fact is { ms } (an exact date: detail startDate, releasedDate, a stored posted_at), or { label } (Workday's coarse
 * label), or {} (nothing known: a failed detail call). The clock is a parameter.
 */
export function createWindowTracker({ nowMs, days, slackDays = 1.5, stopAfter = 3 }) {
  let maxAgeMin = -Infinity // the oldest lower bound seen so far
  let ordered = true
  let outsideRun = 0
  let facts = 0
  const bounds = fact => {
    if (fact && Number.isFinite(fact.ms)) {
      const age = (nowMs - Math.min(fact.ms, nowMs)) / DAY_MS
      return { min: age, max: age }
    }
    if (fact?.label) return fact.label.older ? { min: fact.label.days, max: Infinity } : { min: fact.label.days, max: fact.label.days + 1 }
    return null
  }
  return {
    observe(fact) {
      const b = bounds(fact)
      facts++
      if (!b) { outsideRun = 0; return } // nothing known about this one: it cannot extend the run of old listings
      if (b.max + slackDays < maxAgeMin) ordered = false // definitely newer than something older already seen
      if (b.min > maxAgeMin) maxAgeMin = b.min
      if (Number.isFinite(b.max) && b.min === b.max && b.min > days + slackDays) outsideRun++ // an exact date, definitely outside
      else outsideRun = 0
    },
    get ordered() { return ordered },
    get outsideRun() { return outsideRun },
    get observed() { return facts },
    get stopCandidate() { return ordered && outsideRun >= stopAfter },
    /** Order broken on this page: scan to the end (or the ceiling) instead of trusting an early stop. */
    distrust() { ordered = false },
  }
}

// ------------------------------------------------------------------------------------------------ sentinels
/**
 * After a stop candidate at page offset `stopOffset`, which pages far down the list prove (or disprove) that nothing
 * in-window is left behind? The page right after, a few in between (a third and two thirds of the way) and the last
 * one; with few pages left, all of them. `lastOffset` is the offset of the final page (from the reported total).
 */
export function sentinelOffsets({ stopOffset, lastOffset, pageSize, maxPages = 4 }) {
  const first = stopOffset + pageSize
  if (!(lastOffset >= first)) return []
  const pages = Math.floor((lastOffset - first) / pageSize) + 1 // pages strictly after the stop page
  const at = k => first + Math.min(pages - 1, Math.max(0, k)) * pageSize
  const count = Math.max(1, Math.floor(maxPages))
  if (pages <= count) return Array.from({ length: pages }, (_, i) => at(i))
  if (count === 1) return [at(0)]
  // `count` pages spread evenly over the tail, the first and the last included (count 4: the first, a third, two thirds, the last)
  const picks = Array.from({ length: count }, (_, i) => at(Math.round((i * (pages - 1)) / (count - 1))))
  return [...new Set(picks)].sort((a, b) => a - b)
}

/** The offset of the last page of a list of `total` entries (null when the total is not a usable number). */
export function lastPageOffset(total, pageSize) {
  return Number.isFinite(total) && total > 0 ? Math.floor((total - 1) / pageSize) * pageSize : null
}

// ------------------------------------------------------------------------------------------------ budgets
/** A counter shared by every company in a run: take(n) grants up to n units and says how many it granted. */
export function createDetailBudget(limit) {
  let remaining = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : Infinity
  let used = 0
  return {
    take(n = 1) { const g = Math.min(n, remaining); remaining -= g; used += g; return g },
    get remaining() { return remaining },
    get used() { return used },
  }
}

const intEnv = (env, name, { min = 0, max = 1_000_000_000 } = {}) => {
  const raw = env?.[name]
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined
  const text = String(raw).trim()
  if (!/^\d{1,12}$/.test(text)) return undefined
  const n = Number(text)
  return n >= min && n <= max ? n : undefined
}

/** Every Release 17 limit with its default, read from the environment (nothing is cached: a changed variable applies at once). */
export function resolveRunLimits(env = process.env) {
  const companyBudgetMs = intEnv(env, 'COMPANY_SOURCE_COMPANY_BUDGET_MS', { min: 1000 }) ?? 120_000
  return {
    workdayDetailBudget: intEnv(env, 'WORKDAY_DETAIL_BUDGET_PER_RUN') ?? 150,
    smartrecruitersDetailBudget: intEnv(env, 'SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN') ?? 150,
    globalDetailBudget: intEnv(env, 'COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN') ?? 2500,
    workdayMaxListings: intEnv(env, 'WORKDAY_MAX_LISTINGS_PER_COMPANY', { min: 20 }) ?? 2000,
    smartrecruitersMaxListings: intEnv(env, 'SMARTRECRUITERS_MAX_LISTINGS_PER_COMPANY', { min: 100 }) ?? 5000, // Bosch and JYSK list well over 2,000 roles inside the window
    // The old caps keep working as a ceiling on stored roles per company when they are set; unset = no ceiling (Release 16 defaulted them to 100).
    workdayMaxJobs: intEnv(env, 'WORKDAY_MAX_JOBS_PER_COMPANY', { min: 1 }),
    smartrecruitersMaxJobs: intEnv(env, 'SMARTRECRUITERS_MAX_JOBS_PER_COMPANY', { min: 1 }),
    runDeadlineMs: intEnv(env, 'COMPANY_SOURCE_RUN_DEADLINE_MS', { min: 1000 }) ?? 180_000,
    companyBudgetMs,
    // How long the memory guard (memory-guard.js) lets a company wait for the companies of the run that are already in flight,
    // when the process is above its soft ceiling, before it gives up on the rest of the run. Release 16 used 60 s, when a company
    // took seconds. A paging company may now legitimately run for its whole budget (120 s), so a wait that ends sooner opens the
    // circuit for no reason: in the production-sized benchmark that was the reason of every pull that stopped at half of the
    // companies. So: the company budget plus 15 s, never under 60 s. COMPANY_SOURCE_MEMORY_WAIT_MS overrides.
    memoryWaitMs: intEnv(env, 'COMPANY_SOURCE_MEMORY_WAIT_MS', { min: 1000 }) ?? Math.max(60_000, companyBudgetMs + 15_000),
    storeMaxRows: intEnv(env, 'JOB_STORE_MAX_ROWS') ?? 30_000, // 0 turns the guard off
  }
}
