#!/usr/bin/env node
// Release 16 -- "keep only live roles posted in the last 60 days".
// Unit tests for the ONE place that defines that rule: services/jobs/sources/job-age-policy.js.
// Ingestion, search, the retention sweep and the aggregator filter all call it, so what "too old"
// means can never differ between them.
//
// Pure, offline, no database. Run with: node tests/jobs/job-age-policy.mjs

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { matchesQuery } from '../_support/fake-mongo.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}

const policy = await import('../../services/jobs/sources/job-age-policy.js')
const { hasFallbackPostedAt } = await import('../../services/jobs/sources/job-fingerprint.js')
const {
  DEFAULT_MAX_AGE_DAYS, MIN_MAX_AGE_DAYS, MAX_MAX_AGE_DAYS, resolveMaxAgeDays, windowCutoffMs, windowCutoffIso,
  parseDateMs, isUndatedIngestedJob, classifyIngestedJob, effectiveDate, isWithinWindow,
  outsideWindowFilter, insideWindowFilter, withHonestPostedDate,
} = policy

const DAY = 86400e3
const NOW = Date.parse('2026-11-03T12:00:00.000Z')
const iso = daysAgo => new Date(NOW - daysAgo * DAY).toISOString()

// ---------------------------------------------------------------- 1. the setting
assert(DEFAULT_MAX_AGE_DAYS === 60 && MIN_MAX_AGE_DAYS === 14 && MAX_MAX_AGE_DAYS === 365, 'the window is 60 days by default and can be set between 14 and 365')
for (const [input, expected, why] of [
  [undefined, 60, 'unset'], ['', 60, 'empty'], ['   ', 60, 'blank'], [null, 60, 'null'],
  ['banana', 60, 'text'], ['60days', 60, 'number followed by text'], ['12.5', 60, 'a fraction'], ['1e2', 60, 'exponent notation'], ['-5', 60, 'negative'], ['0', 60, 'zero'], ['NaN', 60, 'NaN'],
  ['30', 30, 'a normal value'], [' 45 ', 45, 'padded value'], ['60', 60, '60 itself'],
  ['14', 14, 'the lower bound'], ['13', 14, 'below the lower bound is raised to 14'], ['1', 14, 'one day is raised to 14'],
  ['365', 365, 'the upper bound'], ['366', 365, 'above the upper bound is lowered to 365'], ['99999', 365, 'a huge value is lowered to 365'],
]) {
  assert(resolveMaxAgeDays({ JOB_MAX_AGE_DAYS: input }) === expected, `JOB_MAX_AGE_DAYS=${JSON.stringify(input)} (${why}) -> ${expected}`)
}
assert(resolveMaxAgeDays({}) === 60, 'with no environment at all the window is 60 days')
{
  const saved = process.env.JOB_MAX_AGE_DAYS
  delete process.env.JOB_MAX_AGE_DAYS
  assert(resolveMaxAgeDays() === 60, 'the default argument reads process.env (unset -> 60)')
  process.env.JOB_MAX_AGE_DAYS = '90'
  assert(resolveMaxAgeDays() === 90, 'the default argument reads process.env (90)')
  assert(windowCutoffMs(NOW) === NOW - 90 * DAY, 'the cutoff helpers use the same setting when no day count is passed')
  if (saved === undefined) delete process.env.JOB_MAX_AGE_DAYS; else process.env.JOB_MAX_AGE_DAYS = saved
}

// ---------------------------------------------------------------- 2. cutoff helpers
assert(windowCutoffMs(NOW, 60) === NOW - 60 * DAY, 'cutoff (ms) = now - 60 days')
assert(windowCutoffIso(NOW, 60) === '2026-09-04T12:00:00.000Z', `cutoff (ISO) is a canonical UTC string: ${windowCutoffIso(NOW, 60)}`)
assert(windowCutoffIso(NOW, 14) === iso(14) && windowCutoffIso(NOW, 365) === iso(365), 'the cutoff moves with the day count')

// ---------------------------------------------------------------- 3. parsing a posting date
const P = parseDateMs
assert(P('2026-10-01T10:00:00.000Z') === Date.parse('2026-10-01T10:00:00.000Z'), 'parses a canonical ISO string')
assert(P('2026-10-01T10:00:00Z') === Date.parse('2026-10-01T10:00:00Z'), 'parses an ISO string without milliseconds')
assert(P('2026-10-01T11:45:46-04:00') === Date.parse('2026-10-01T15:45:46.000Z'), 'parses an offset form (Greenhouse style) to the right instant')
assert(P('2026-10-01') === Date.parse('2026-10-01T00:00:00.000Z'), 'parses a date-only string as UTC midnight')
assert(P(new Date('2026-10-01T10:00:00Z')) === Date.parse('2026-10-01T10:00:00Z'), 'parses a Date object')
assert(P(Date.parse('2026-10-01T10:00:00Z')) === Date.parse('2026-10-01T10:00:00Z'), 'a large number is epoch milliseconds')
assert(P(Math.floor(Date.parse('2026-10-01T10:00:00Z') / 1000)) === Date.parse('2026-10-01T10:00:00Z'), 'a ten-digit number is epoch SECONDS')
for (const bad of [undefined, null, '', '   ', 'N/A', 'banana', 'Posted Today', '0', '12', NaN, Infinity, {}, [], true, new Date('nonsense')]) {
  assert(P(bad) === null, `an unparseable value (${typeof bad === 'object' ? JSON.stringify(bad) ?? String(bad) : JSON.stringify(bad)}) is null, never a date`)
}
assert(P('0001-01-01T00:00:00Z') === null && P('1970-01-01T00:00:00Z') === null && P(0) === null && P('1999-12-31T23:59:59Z') === null,
  'a "zero date" (year 1, 1970, before 2000) is treated as no date at all -- it must never make a live role look ancient')
assert(P('2000-01-01T00:00:00Z') === Date.parse('2000-01-01T00:00:00Z'), 'the year-2000 guard is only for implausible dates')

// ---------------------------------------------------------------- 4. judging a role at ingestion time (adapter output)
const job = (over = {}) => ({ title: 'T', posted_at: iso(5), last_verified_at: new Date(NOW).toISOString(), ...over })
{
  const c = classifyIngestedJob(job(), NOW, 60)
  assert(c.undated === false && c.tooOld === false && c.postedIso === iso(5), 'a role posted 5 days ago is dated and inside the window')
  assert(classifyIngestedJob(job({ posted_at: iso(59.99) }), NOW, 60).tooOld === false, 'posted 59.99 days ago -> kept')
  assert(classifyIngestedJob(job({ posted_at: iso(60) }), NOW, 60).tooOld === false, 'posted EXACTLY 60 days ago -> kept (only strictly older goes)')
  assert(classifyIngestedJob(job({ posted_at: new Date(NOW - 60 * DAY - 1).toISOString() }), NOW, 60).tooOld === true, 'one millisecond older than 60 days -> too old')
  assert(classifyIngestedJob(job({ posted_at: iso(61) }), NOW, 60).tooOld === true && classifyIngestedJob(job({ posted_at: iso(365) }), NOW, 60).tooOld === true, 'posted 61 and 365 days ago -> too old')
  assert(classifyIngestedJob(job({ posted_at: iso(61) }), NOW, 90).tooOld === false, 'the same role is kept when the window is widened to 90 days')
  const future = classifyIngestedJob(job({ posted_at: new Date(NOW + 20 * DAY).toISOString() }), NOW, 60)
  assert(future.undated === false && future.tooOld === false && future.postedIso === new Date(NOW + 20 * DAY).toISOString(), 'a future posting date counts as "now": kept, and the employer\'s own date is what gets stored')
  const offset = classifyIngestedJob(job({ posted_at: '2026-10-30T11:45:46-04:00' }), NOW, 60)
  assert(offset.postedIso === '2026-10-30T15:45:46.000Z', 'the stored date is normalised to canonical UTC ISO')

  // undated: the adapter had no date, so toCanonicalJob() stamped posted_at = last_verified_at = the ingestion instant
  const stamp = new Date(NOW).toISOString()
  const u1 = classifyIngestedJob({ title: 'T', posted_at: stamp, last_verified_at: stamp }, NOW, 60)
  assert(u1.undated === true && u1.tooOld === false && u1.postedIso === null, 'posted_at === last_verified_at is the ingestion-time fallback: undated, never "too old", no date to store')
  assert(classifyIngestedJob({ title: 'T', posted_at: null, last_verified_at: stamp }, NOW, 60).undated === true, 'a null posting date is undated')
  assert(classifyIngestedJob({ title: 'T', posted_at: 'Posted 30+ Days Ago', last_verified_at: stamp }, NOW, 60).undated === true, 'an unparseable posting date is undated')
  assert(classifyIngestedJob({ title: 'T', posted_at: '1970-01-01T00:00:00Z', last_verified_at: stamp }, NOW, 60).undated === true, 'an epoch-zero posting date is undated, not ancient')
  assert(classifyIngestedJob({ title: 'T', last_verified_at: stamp }, NOW, 60).undated === true, 'a missing posting date is undated')
  assert(isUndatedIngestedJob({ posted_at: iso(3), last_verified_at: stamp }) === false && isUndatedIngestedJob({ posted_at: stamp, last_verified_at: stamp }) === true, 'isUndatedIngestedJob() agrees')
  // the definition of "fallback" must be the same one the content hash uses, or hashes and dates would disagree
  for (const j of [{ posted_at: stamp, last_verified_at: stamp }, { posted_at: iso(1), last_verified_at: stamp }, { posted_at: null, last_verified_at: stamp }, { last_verified_at: stamp }]) {
    const fallbackByFingerprint = hasFallbackPostedAt(j)
    const undatedHere = isUndatedIngestedJob(j)
    assert(!fallbackByFingerprint || undatedHere, `whatever job-fingerprint.js calls a fallback date, this module calls undated (${JSON.stringify(j.posted_at)})`)
  }
}

// ---------------------------------------------------------------- 5. reading a STORED row (and an aggregator/legacy-shaped job)
{
  const dated = effectiveDate({ posted_at: iso(10), first_seen_at: iso(2), date_unknown: false }, NOW)
  assert(dated.ms === NOW - 10 * DAY && dated.estimated === false && dated.source === 'posted_at', 'a dated row\'s effective date is its posted_at')
  const undated = effectiveDate({ posted_at: iso(1), first_seen_at: iso(40), date_unknown: true }, NOW)
  assert(undated.ms === NOW - 40 * DAY && undated.estimated === true && undated.source === 'first_seen_at', 'an undated row\'s effective date is when WE first saw it, whatever its stored posted_at placeholder says')
  const legacy = effectiveDate({ posted_at: iso(7), first_seen_at: iso(300) }, NOW)
  assert(legacy.ms === NOW - 7 * DAY && legacy.estimated === false, 'a row from before this release (no date_unknown field) is read by posted_at')
  assert(effectiveDate({ posted_date: iso(4) }, NOW).ms === NOW - 4 * DAY && effectiveDate({ created: iso(9) }, NOW).ms === NOW - 9 * DAY, 'a legacy-shaped job (posted_date / created) is read too')
  assert(effectiveDate({ posted_at: new Date(NOW + 5 * DAY).toISOString() }, NOW).ms === NOW, 'a future date reads as "now"')
  assert(effectiveDate({}, NOW).ms === null && effectiveDate({ posted_at: 'banana' }, NOW).ms === null && effectiveDate({ date_unknown: true }, NOW).ms === null, 'no usable date -> null (and null means "cannot judge")')
  assert(typeof dated.iso === 'string' && dated.iso === iso(10) && effectiveDate({}, NOW).iso === null, 'the ISO form is canonical')

  assert(isWithinWindow({ posted_at: iso(59) }, NOW, 60) === true && isWithinWindow({ posted_at: iso(61) }, NOW, 60) === false, 'isWithinWindow(): 59 days in, 61 days out')
  assert(isWithinWindow({ posted_at: iso(60) }, NOW, 60) === true, 'isWithinWindow(): exactly 60 days is in')
  assert(isWithinWindow({ posted_at: iso(300), first_seen_at: iso(3), date_unknown: true }, NOW, 60) === true && isWithinWindow({ posted_at: iso(1), first_seen_at: iso(80), date_unknown: true }, NOW, 60) === false, 'isWithinWindow(): an undated role is judged by first_seen_at')
  assert(isWithinWindow({}, NOW, 60) === true && isWithinWindow({ posted_at: 'banana' }, NOW, 60) === true, 'isWithinWindow(): a role with no readable date is kept (it cannot be judged old)')
  assert(isWithinWindow({ posted_at: iso(61), posted_date: iso(1) }, NOW, 60) === false, 'isWithinWindow(): posted_at wins over the legacy aliases when both exist')
  assert(isWithinWindow({ posted_at: iso(100) }, NOW) === false && isWithinWindow({ posted_at: iso(30) }, NOW) === true, 'the day count defaults to the configured window')
}

// ---------------------------------------------------------------- 6. the MongoDB filters (search and sweep must agree)
{
  const cutoff = windowCutoffIso(NOW, 60)
  const outside = outsideWindowFilter(cutoff)
  const inside = insideWindowFilter(cutoff)
  assert(JSON.stringify(outside).includes(cutoff) && JSON.stringify(inside).includes(cutoff), 'both filters carry the cutoff string')
  const rows = [
    { id: 'dated-old', posted_at: iso(61), date_unknown: false, first_seen_at: iso(1) },
    { id: 'dated-edge', posted_at: iso(60), date_unknown: false },
    { id: 'dated-new', posted_at: iso(3), date_unknown: false },
    { id: 'legacy-old', posted_at: iso(90) },                                                     // no flag: a pre-release row
    { id: 'legacy-new', posted_at: iso(2) },
    { id: 'undated-old', posted_at: iso(1), date_unknown: true, first_seen_at: iso(75) },        // placeholder stamp is recent, first seen long ago
    { id: 'undated-new', posted_at: iso(300), date_unknown: true, first_seen_at: iso(2) },
    { id: 'undated-edge', posted_at: iso(1), date_unknown: true, first_seen_at: iso(60) },
    { id: 'undated-nofirst', posted_at: iso(400), date_unknown: true },                           // flag but no first_seen_at
    { id: 'nodates' },
    { id: 'null-dates', posted_at: null, first_seen_at: null },
    { id: 'date-typed', posted_at: new Date(NOW - 400 * DAY) },                                   // BSON Date, not an ISO string
    { id: 'number-typed', posted_at: 12345 },
    { id: 'future', posted_at: new Date(NOW + 30 * DAY).toISOString() },
    { id: 'zero-1970', posted_at: '1970-01-01T00:00:00.000Z' },                                     // "zero dates": text sorts below the cutoff, but they are not dates
    { id: 'zero-year1', posted_at: '0001-01-01T00:00:00Z', date_unknown: false },
    { id: 'undated-zero-first', date_unknown: true, first_seen_at: '1970-01-01T00:00:00.000Z' },
  ]
  const out = rows.filter(r => matchesQuery(r, outside)).map(r => r.id).sort().join()
  const inn = rows.filter(r => matchesQuery(r, inside)).map(r => r.id).sort().join()
  assert(out === 'dated-old,legacy-old,undated-old', `the sweep filter selects exactly the rows older than the window: ${out}`)
  assert(rows.every(r => matchesQuery(r, outside) !== matchesQuery(r, inside)), 'the search filter is the exact COMPLEMENT of the sweep filter: no row is both, no row is neither (what search hides, the sweep deletes, and nothing else)')
  assert(inn.split(',').length === rows.length - 3, 'every other row, including rows with no usable date and "zero dates" (1970-01-01, 0001-01-01), stays visible and stays stored')
  assert(['zero-1970', 'zero-year1', 'undated-zero-first'].every(id => !out.split(',').includes(id) && inn.split(',').includes(id)), 'a zero date is never deleted or hidden as "ancient": the text filter and parseDateMs() agree it is not a date')
  // and for rows with canonical ISO dates the JS reader agrees with the string comparison MongoDB does
  for (const r of rows.filter(x => typeof x.posted_at === 'string' || typeof x.first_seen_at === 'string')) {
    if (!/^\d{4}-/.test(String(r.date_unknown ? r.first_seen_at : r.posted_at))) continue
    assert(isWithinWindow(r, NOW, 60) === matchesQuery(r, inside), `isWithinWindow() and the MongoDB filter agree for "${r.id}"`)
  }
  assert(Object.keys(outside).join() === '$or' && Object.keys(inside).join() === '$nor', 'the shapes are $or (sweep) and $nor (search) of the same two clauses')
  assert(outside.$or.every(c => Object.values(c).some(v => v && v.$gte === '2000-01-01T00:00:00.000Z' && v.$lt === cutoff)), 'each clause is bounded below (the year 2000) and above (the cutoff)')
}

// ---------------------------------------------------------------- 7. what a reader is shown
{
  const undated = { title: 'T', posted_at: iso(1), first_seen_at: iso(30), date_unknown: true, last_seen_at: iso(0) }
  const shown = withHonestPostedDate(undated)
  assert(shown.posted_at === iso(30) && shown.posted_date_estimated === true && shown.date_unknown === true, 'an undated role is shown with the date we first listed it, flagged as an estimate -- never "today"')
  assert(undated.posted_at === iso(1), 'the stored row is not mutated')
  const dated = { title: 'T', posted_at: iso(9), first_seen_at: iso(2), date_unknown: false }
  assert(withHonestPostedDate(dated).posted_at === iso(9) && !('posted_date_estimated' in withHonestPostedDate(dated)), 'a dated role is untouched (no new field)')
  const legacy = { title: 'T', posted_at: iso(9), first_seen_at: iso(2) }
  assert(withHonestPostedDate(legacy) === legacy || JSON.stringify(withHonestPostedDate(legacy)) === JSON.stringify(legacy), 'a pre-release row is untouched')
  assert(withHonestPostedDate({ title: 'T', date_unknown: true }).posted_date_estimated === true, 'an undated row with no first_seen_at is still flagged as an estimate')
}

// ---------------------------------------------------------------- 8. the module stays dependency-free
{
  const src = readFileSync(path.join(root, 'services/jobs/sources/job-age-policy.js'), 'utf8')
  assert(!/^\s*import\s/m.test(src) && !/\brequire\(/.test(src), 'job-age-policy.js imports nothing: it is also pulled in by the retention policy table, which public pages import')
  assert(!/Date\.now\(\)/.test(src.replace(/=\s*Date\.now\(\)/g, '')), 'the clock is always a parameter (a default argument at most), never read in the middle of a rule')
}

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
