// Release 16 (Nov 2026) -- "keep only LIVE roles posted in the last 60 days".
//
// WHY THIS FILE EXISTS. Gaurav's rule: show only roles that are still open AND were posted in the last
// 60 days, and remove everything older from our data so storage is not wasted. (He first said 30, then
// replaced it after finding roles older than 365 days on the site.) Before this release nothing ever
// looked at a role's age: ACTIVE rows were never deleted, so a role open for three years stayed -- a
// live sample of 12 company boards (2,331 roles) had 44% older than 60 days and 10% older than a year.
//
// The rule is needed in four places -- ingestion (do not store what is already too old), search (hide
// what has just aged out, at once, before the sweep gets to it), the retention sweep (delete it) and
// the aggregator results (live-on-demand, never stored) -- so it lives HERE, once, as pure functions:
//   * no imports at all: the retention policy table imports this file, and that table is also read by
//     public pages, so nothing Node-only (crypto, Mongo) may be pulled in through it;
//   * the clock is always a parameter (a default argument at most), so every rule is testable at any
//     date and search / sweep / ingestion can be given the same "now".
//
// WHAT "POSTED" MEANS.
//   * A role the employer's system gave a real date for: that date (posted_at).
//   * A role with NO date (some Workday boards, a failed detail call): the ingestion pipeline used to
//     stamp "now" into posted_at on EVERY run, so such a role looked "posted today" for ever and could
//     never age out. Now it is stored with date_unknown: true and judged by when WE first saw it
//     (first_seen_at). Honest, if conservative: an undated role we have been listing for 60 days is
//     treated as 60 days old.
//   * A date in the future counts as "now" (an employer's scheduled start date is not a reason to hide
//     or to delete a role).
//   * A date that cannot be read -- or is implausible (before 2000: year 1, 1970 "zero dates") -- is
//     treated as NO date, never as "ancient": a broken field must not make a live role disappear.
//
// AGGREGATOR RESULTS (Adzuna, Remotive, Jooble, ... fetched live for every search, never stored) follow the
// same window, judged by the provider's own date -- but only a date that cannot be misread: an ISO date or
// date-time, an epoch number, a Date. A UK "03/11/2026" is not guessed at (3 November or 11 March?). What
// cannot be judged is kept. Every provider stamps "now" when its source gives no date, so a date within two
// minutes of the request is that fallback and is never shown as a posting date. See keepAggregatorJobsInWindow()
// and withProviderPostedDate() at the end of this file.
//
// WHAT THE TWO MONGODB FILTERS PROMISE. outsideWindowFilter() (used by the sweep) and
// insideWindowFilter() (used by search) are exact complements for every possible row: nothing search
// hides survives the sweep, and the sweep never deletes anything search would still show. A row with no
// readable date is in neither "outside" nor hidden: it is kept and shown. Both compare ISO-8601 STRINGS
// (every timestamp in this codebase is one; there is no TTL index), which sorts in time order for the
// canonical UTC form this release writes; an older offset-form value (Greenhouse's "...-04:00") can be
// off by a few hours at the very edge of the window, which is irrelevant for a 60-day rule and, above
// all, identical for search and sweep.

export const DEFAULT_MAX_AGE_DAYS = 60
export const MIN_MAX_AGE_DAYS = 14 // a typo in the settings can never shrink the window to "delete nearly everything"
export const MAX_MAX_AGE_DAYS = 365
const DAY_MS = 86_400_000
const MIN_PLAUSIBLE_MS = Date.UTC(2000, 0, 1) // no job was ever posted before this; such values are "zero dates"
const MIN_PLAUSIBLE_ISO = new Date(MIN_PLAUSIBLE_MS).toISOString() // the same instant as text, for the MongoDB filters

/** JOB_MAX_AGE_DAYS: a whole number of days, clamped to 14..365; anything unreadable -> 60. */
export function resolveMaxAgeDays(env = process.env) {
  const raw = env?.JOB_MAX_AGE_DAYS
  if (raw === undefined || raw === null) return DEFAULT_MAX_AGE_DAYS
  const text = String(raw).trim()
  if (!/^\d{1,6}$/.test(text)) return DEFAULT_MAX_AGE_DAYS
  const n = Number(text)
  if (!(n > 0)) return DEFAULT_MAX_AGE_DAYS
  return Math.min(MAX_MAX_AGE_DAYS, Math.max(MIN_MAX_AGE_DAYS, n))
}

/** The instant (ms) before which a role counts as too old. A role posted EXACTLY then is kept. */
export function windowCutoffMs(nowMs = Date.now(), days = resolveMaxAgeDays()) {
  return nowMs - days * DAY_MS
}

/** The same instant as a canonical UTC ISO string (what the MongoDB filters compare against). */
export function windowCutoffIso(nowMs = Date.now(), days = resolveMaxAgeDays()) {
  return new Date(windowCutoffMs(nowMs, days)).toISOString()
}

/**
 * A posting date as epoch milliseconds, or null when there is no usable date. Accepts ISO strings
 * (with or without milliseconds or an offset), date-only strings, Date objects and epoch numbers
 * (ten digits or fewer = seconds). Text such as "Posted Today", "0" or "N/A" is not a date, and
 * neither is anything before the year 2000.
 */
export function parseDateMs(value) {
  let ms
  if (value instanceof Date) ms = value.getTime()
  else if (typeof value === 'number') ms = Number.isFinite(value) ? (Math.abs(value) < 1e11 ? value * 1000 : value) : NaN
  else if (typeof value === 'string') {
    const text = value.trim()
    if (!/\d{4}/.test(text)) return null // Date.parse('0') or Date.parse('12') would "work"; those are not dates
    ms = Date.parse(text)
  } else return null
  return Number.isFinite(ms) && ms >= MIN_PLAUSIBLE_MS ? ms : null
}

/**
 * Ingestion time, on what an ADAPTER returned (a canonical job, see canonical-job.js): did the
 * employer's system give a real posting date? toCanonicalJob() falls back to posted_at = "now"
 * (the very instant it also stamps into last_verified_at) when there is none, so those two being
 * equal means "no date". (job-fingerprint.js hasFallbackPostedAt() is the same test; it is repeated
 * here, in one line, because this file may not import anything.)
 */
export function isUndatedIngestedJob(job) {
  const posted = job?.posted_at
  if (parseDateMs(posted) === null) return true
  return posted != null && posted === job.last_verified_at
}

/**
 * Ingestion verdict for one fetched role.
 *   undated  -- no real posting date; never "too old" at first sight (we only know when WE saw it)
 *   tooOld   -- dated, and older than the window: do not store it
 *   postedIso -- the employer's date as canonical UTC ISO (what gets stored), null when undated
 */
export function classifyIngestedJob(job, nowMs = Date.now(), days = resolveMaxAgeDays()) {
  if (isUndatedIngestedJob(job)) return { undated: true, tooOld: false, postedMs: null, postedIso: null }
  const postedMs = parseDateMs(job.posted_at)
  const counted = Math.min(postedMs, nowMs) // a future date counts as "now"
  return { undated: false, tooOld: counted < windowCutoffMs(nowMs, days), postedMs, postedIso: new Date(postedMs).toISOString() }
}

/**
 * Reading time, on a STORED row (or an aggregator / legacy-shaped job): the date the window is judged
 * by. date_unknown: true -> first_seen_at ("estimated"); anything else -> posted_at, then the legacy
 * aliases posted_date / created. ms is null when there is no usable date.
 */
export function effectiveDate(row, nowMs = Date.now()) {
  const estimated = row?.date_unknown === true
  const raw = estimated ? parseDateMs(row.first_seen_at) : parseDateMs(row?.posted_at ?? row?.posted_date ?? row?.created)
  const source = estimated ? 'first_seen_at' : 'posted_at'
  if (raw === null) return { ms: null, iso: null, estimated, source }
  const ms = Math.min(raw, nowMs) // future = now
  return { ms, iso: new Date(ms).toISOString(), estimated, source }
}

/** Is this role inside the window? A role with no readable date is kept: it cannot be judged old. */
export function isWithinWindow(job, nowMs = Date.now(), days = resolveMaxAgeDays()) {
  const { ms } = effectiveDate(job, nowMs)
  return ms === null || ms >= windowCutoffMs(nowMs, days)
}

/**
 * MongoDB filter: the rows OLDER than the window (what the retention sweep deletes).
 * Dated rows (and rows from before this release, which have no date_unknown field) by posted_at;
 * undated rows by first_seen_at. $lt is strict, and, like MongoDB itself, never matches a missing,
 * null or non-string field, so a row without a readable date is never selected. The lower bound
 * ($gte the year 2000) makes the text comparison agree with parseDateMs(): a "zero date" such as
 * 0001-01-01 or 1970-01-01 sorts below the cutoff as text but is NOT a date, so it is neither deleted
 * nor hidden (the next pull of the role repairs it, see undatedFix() in company-source.service.js).
 */
export function outsideWindowFilter(cutoffIso) {
  return {
    $or: [
      { date_unknown: true, first_seen_at: { $gte: MIN_PLAUSIBLE_ISO, $lt: cutoffIso } },
      { date_unknown: { $ne: true }, posted_at: { $gte: MIN_PLAUSIBLE_ISO, $lt: cutoffIso } },
    ],
  }
}

/** MongoDB filter: the rows INSIDE the window (what search may show) -- the exact complement of the above. */
export function insideWindowFilter(cutoffIso) {
  return { $nor: outsideWindowFilter(cutoffIso).$or }
}

/**
 * What a reader (search results, the Jobs page) is shown for a stored row: an undated role carries
 * the date we first listed it -- flagged posted_date_estimated -- instead of the placeholder stamp
 * stored in posted_at. Every other row is returned untouched (same object, no new field), so the API
 * shape only grows for the rows that need the flag. The input is never mutated.
 */
export function withHonestPostedDate(row) {
  if (!row || row.date_unknown !== true) return row
  return { ...row, posted_at: row.first_seen_at || row.posted_at, posted_date_estimated: true }
}

// ----------------------------------------------------------------------------------- aggregator results

/** A provider "posted_at" this close to the request time is the fallback every provider stamps when the source gave no date. */
export const FALLBACK_NOW_TOLERANCE_MS = 2 * 60 * 1000
const ISO_LIKE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

/**
 * An aggregator provider's posting date as epoch ms, or null when it cannot be trusted. Text must be an
 * ISO-8601 date or date-time; numbers (seconds or ms) and Date objects are fine. "03/11/2026", "Posted Today"
 * and a number written as text are not dates. Anything before the year 2000 is not a date either.
 */
export function providerDateMs(value) {
  if (typeof value === 'string' && !ISO_LIKE.test(value.trim())) return null
  return parseDateMs(value)
}

/**
 * Drop the aggregator results the provider itself dated before the window; keep everything else (a role whose
 * date is missing or unreadable cannot be judged old, and a future date counts as "now"). Never mutates.
 * -> { kept, dropped }
 */
export function keepAggregatorJobsInWindow(jobs, nowMs = Date.now(), days = resolveMaxAgeDays()) {
  const cutoff = windowCutoffMs(nowMs, days)
  const kept = []
  for (const job of jobs) {
    const ms = providerDateMs(job?.posted_at ?? job?.posted_date ?? job?.created)
    if (ms !== null && Math.min(ms, nowMs) < cutoff) continue
    kept.push(job)
  }
  return { kept, dropped: jobs.length - kept.length }
}

/**
 * The posting date SHOWN for an aggregator role: the provider's own date when it can be trusted and is not
 * the "now" fallback; otherwise none (the age stays unknown). It becomes `posted_date`, the field the search
 * ages, sorts and badges by. Returns the same object when there is nothing to add; never mutates.
 */
export function withProviderPostedDate(job, nowMs = Date.now()) {
  if (!job || job.posted_date) return job
  const ms = providerDateMs(job.posted_at)
  if (ms === null || Math.abs(nowMs - ms) < FALLBACK_NOW_TOLERANCE_MS) return job
  return { ...job, posted_date: new Date(Math.min(ms, nowMs)).toISOString() }
}
