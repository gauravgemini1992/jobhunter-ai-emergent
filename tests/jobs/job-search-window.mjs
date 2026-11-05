#!/usr/bin/env node
// Release 16 -- the 60-day rule and honest dates on the side of the search that is NOT stored:
//
//   * aggregator results (Adzuna, Remotive, Jooble, ... fetched live for each search, never kept) drop roles
//     the provider itself dated before the window, and keep everything they cannot judge;
//   * an aggregator role shows the provider's real posting date -- never the "now" that every provider
//     stamps when the source gives no date, and never a "03/11/2026" guessed at (UK or US?);
//   * "Hiring Fast" means "posted in the last 3 days" -- and only when the date is a REAL posting date.
//     A direct role with no date from the employer (we only know when WE first listed it) never earns it;
//   * the Jobs page says "first listed 5d ago" for such a role instead of "5d ago".
//
// The pure helpers are imported directly. jobs.service.js itself needs the '@/' alias (repositories), so its
// wiring is checked on the source text, like the other search tests do.
// Run with: node tests/jobs/job-search-window.mjs

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const DAY = 86400e3
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = rel => readFileSync(path.join(root, rel), 'utf8')

const policy = await import('../../services/jobs/sources/job-age-policy.js')
const helpers = await import('../../services/jobs/search-helpers.js')
const { toLegacySearchShape } = await import('../../services/jobs/sources/canonical-job.js')
const { providerDateMs, keepAggregatorJobsInWindow, withProviderPostedDate, withHonestPostedDate, FALLBACK_NOW_TOLERANCE_MS } = policy
const { daysAgo, isHiringFast, HIRING_FAST_DAYS, applyFilters, applySort } = helpers

const NOW = Date.parse('2026-11-03T12:00:00.000Z')
const ago = d => new Date(NOW - d * DAY).toISOString()

// ---------------------------------------------------------------- 1. which provider dates can be trusted
assert(providerDateMs('2026-10-01') === Date.parse('2026-10-01'), 'an ISO date counts')
assert(providerDateMs('2026-10-01T09:30:00Z') === Date.parse('2026-10-01T09:30:00Z') && providerDateMs('2026-10-01T09:30:00.123+05:30') === Date.parse('2026-10-01T09:30:00.123+05:30'), 'an ISO date-time, with or without milliseconds or an offset, counts')
assert(providerDateMs('2026-10-01 09:30:00') === Date.parse('2026-10-01 09:30:00'), 'a "2026-10-01 09:30:00" date-time counts')
assert(providerDateMs(Date.parse('2026-10-01')) === Date.parse('2026-10-01') && providerDateMs(1790000000) === 1790000000 * 1000 && providerDateMs(new Date('2026-10-01')) === Date.parse('2026-10-01'), 'epoch milliseconds, epoch seconds (Arbeitnow style) and Date objects count')
assert(providerDateMs('03/11/2026') === null && providerDateMs('26/10/2026') === null && providerDateMs('11/03/2026') === null, 'a slash date is NOT guessed at (3 November or 11 March?): no date')
assert(providerDateMs('Posted Today') === null && providerDateMs('3 days ago') === null && providerDateMs('') === null && providerDateMs(null) === null && providerDateMs(undefined) === null && providerDateMs({}) === null, 'text, empty and missing values are no date')
assert(providerDateMs('1790000000') === null, 'a number written as text is no date')
assert(providerDateMs('1999-12-31') === null && providerDateMs('0001-01-01') === null && providerDateMs(0) === null, 'a "zero date" (before 2000) is no date')

// ---------------------------------------------------------------- 2. dropping what the provider dated before the window
const job = (id, posted_at, extra = {}) => ({ source: 'adzuna', external_id: id, title: `Role ${id}`, company: 'Acme', location: 'Pune', posted_at, ...extra })
const list = [
  job('fresh', ago(5)),
  job('edge-in', ago(59.5)),
  job('edge-out', ago(60.5)),
  job('old', ago(400)),
  job('ancient', '2019-05-01T00:00:00Z'),
  job('undated'),
  job('slash', '26/10/2026'),
  job('slash-old', '03/01/2025'),
  job('text', 'Posted Today'),
  job('fallback-now', new Date(NOW - 3000).toISOString()),
  job('future', new Date(NOW + 30 * DAY).toISOString()),
  job('epoch-old', Math.floor((NOW - 200 * DAY) / 1000)),
  job('epoch-new', Math.floor((NOW - 2 * DAY) / 1000)),
  job('legacy-field', undefined, { posted_date: ago(300) }),
]
const snapshot = JSON.stringify(list)
const { kept, dropped } = keepAggregatorJobsInWindow(list, NOW, 60)
const keptIds = kept.map(j => j.external_id)
assert(JSON.stringify(list) === snapshot, 'the input list is not modified')
assert(['old', 'ancient', 'edge-out', 'epoch-old', 'legacy-field'].every(id => !keptIds.includes(id)), 'roles the provider dated before the window are dropped (400 days, 2019, 60.5 days, 200 days as an epoch, a legacy posted_date field)')
assert(['fresh', 'edge-in', 'epoch-new'].every(id => keptIds.includes(id)), 'roles inside the window stay')
assert(['undated', 'slash', 'slash-old', 'text', 'fallback-now', 'future'].every(id => keptIds.includes(id)), 'roles whose date cannot be judged (missing, a slash date, text, the "now" fallback, a future date) stay: a broken field never makes a live role disappear')
assert(dropped === 5 && kept.length === list.length - 5, 'the number dropped is reported (5)')
assert(kept.map(j => j.external_id).join() === list.filter(j => keptIds.includes(j.external_id)).map(j => j.external_id).join(), 'the order is preserved')
assert(keepAggregatorJobsInWindow(list, NOW, 14).kept.map(j => j.external_id).includes('fresh') && !keepAggregatorJobsInWindow(list, NOW, 14).kept.map(j => j.external_id).includes('edge-in'), 'the window size is a parameter (14 days keeps the 5-day-old role, drops the 59-day-old one)')
assert(keepAggregatorJobsInWindow([], NOW, 60).kept.length === 0 && keepAggregatorJobsInWindow([], NOW, 60).dropped === 0, 'an empty list is fine')
assert(keepAggregatorJobsInWindow([null, undefined, 'x', job('ok', ago(1))], NOW, 60).kept.length === 4, 'odd entries are left for the later steps, never thrown on')

// ---------------------------------------------------------------- 3. the date SHOWN for an aggregator role
const shown = withProviderPostedDate(job('a', ago(10)), NOW)
assert(shown.posted_date === new Date(Date.parse(ago(10))).toISOString() && shown.external_id === 'a' && shown.posted_at === ago(10), 'a trustworthy provider date becomes posted_date (the field the search ages, sorts and badges by); posted_at is untouched')
const input = job('b', ago(10))
withProviderPostedDate(input, NOW)
assert(!('posted_date' in input), 'the input object is never mutated')
const now1 = job('c', new Date(NOW - 5000).toISOString())
assert(withProviderPostedDate(now1, NOW) === now1, 'a date within a couple of minutes of "now" is the provider fallback (every provider stamps now when the source has no date): no posted_date, age unknown')
assert(FALLBACK_NOW_TOLERANCE_MS === 2 * 60 * 1000 && withProviderPostedDate(job('d', new Date(NOW - 119000).toISOString()), NOW).posted_date === undefined && withProviderPostedDate(job('e', new Date(NOW - 125000).toISOString()), NOW).posted_date !== undefined, 'the fallback tolerance is 2 minutes')
const slash = job('f', '26/10/2026')
assert(withProviderPostedDate(slash, NOW) === slash && withProviderPostedDate(job('g'), NOW).posted_date === undefined, 'a slash date or a missing date: unchanged, no posted_date')
const has = job('h', ago(10), { posted_date: ago(2) })
assert(withProviderPostedDate(has, NOW) === has, 'a role that already has a posted_date is left alone')
assert(withProviderPostedDate(job('i', new Date(NOW + 10 * DAY).toISOString()), NOW).posted_date === new Date(NOW).toISOString(), 'a future date counts as "now" (same rule as everywhere else)')
assert(withProviderPostedDate(null, NOW) === null && withProviderPostedDate(undefined, NOW) === undefined, 'null and undefined pass through')

// ---------------------------------------------------------------- 4. "Hiring Fast"
assert(HIRING_FAST_DAYS === 3, '"Hiring Fast" = posted within the last 3 days')
const hf = (posted, extra = {}) => isHiringFast({ posted_date: posted, ...extra }, NOW)
assert(hf(ago(0.5)) && hf(ago(2.9)) && hf(ago(3.5)), 'posted 12 hours, 2.9 days or 3.5 days ago (floor = 3): hiring fast')
assert(!hf(ago(4)) && !hf(ago(30)) && !hf(ago(400)), 'posted 4, 30 or 400 days ago: not')
assert(!hf(ago(1), { posted_date_estimated: true }), 'a role whose date is only an estimate (we know when WE first listed it) is NEVER "hiring fast"')
assert(!isHiringFast({}, NOW) && !isHiringFast({ posted_date: null }, NOW) && !isHiringFast({ posted_date: 'soon' }, NOW) && !isHiringFast(null, NOW) && !isHiringFast(undefined, NOW), 'no date, an unreadable date, or no job: not')
assert(isHiringFast({ created: ago(1) }, NOW), 'the legacy "created" field is read when there is no posted_date')
assert(isHiringFast({ posted_date: new Date(NOW + 2 * DAY).toISOString() }, NOW), 'a future date counts as "now": hiring fast')
assert(daysAgo(ago(10), NOW) === 10 && daysAgo(null, NOW) === null && daysAgo('nope', NOW) === null && daysAgo(ago(0.4), NOW) === 0, 'daysAgo() takes the clock as a parameter and keeps its old results')
assert(typeof daysAgo(new Date(Date.now() - 2 * DAY).toISOString()) === 'number' && daysAgo(new Date(Date.now() - 2 * DAY).toISOString()) === 2, 'daysAgo() without a clock still uses the real time')

// the two kinds of direct roles, as the search hands them out
const directRow = (over) => ({
  source: 'direct:greenhouse:acme', source_job_id: '1', title: 'Engineer', company: 'Acme', location: 'Remote', application_url: 'https://acme.example/1', description: '<p>x</p>',
  posted_at: ago(2), first_seen_at: ago(2), last_seen_at: ago(0), last_verified_at: ago(0), status: 'active', ...over,
})
const dated = toLegacySearchShape(withHonestPostedDate(directRow({ date_unknown: false })))
assert(dated.posted_date === ago(2) && dated.posted_date_estimated === undefined && isHiringFast(dated, NOW), 'a direct role with a real date, posted 2 days ago: hiring fast, no estimate flag')
const undated = toLegacySearchShape(withHonestPostedDate(directRow({ date_unknown: true, posted_at: ago(0), first_seen_at: ago(1) })))
assert(undated.posted_date === ago(1) && undated.posted_date_estimated === true, 'an undated direct role carries the date we FIRST LISTED it, flagged as an estimate (not "posted today")')
assert(!isHiringFast(undated, NOW) && daysAgo(undated.posted_date, NOW) === 1, '...so it is not "hiring fast", while its age (since first listed) is still available')
const month = { ...dated, posted_date: ago(30), created: ago(30) }
const newest = applySort([month, dated, undated], 'newest')
assert(newest[0] === undated && newest[1] === dated && newest[2] === month, 'sorting by newest uses the first-listed date for such a role (listed yesterday ranks above posted two days ago)')
assert(applyFilters([undated, { ...dated, posted_date: ago(40), created: ago(40) }], { posted_within_days: 7 }).length === 1, 'the "posted within N days" filter uses the first-listed date for such a role as well')

// ---------------------------------------------------------------- 5. wiring (jobs.service.js needs the '@/' alias, so: source text)
{
  const svc = read('services/jobs/jobs.service.js')
  assert(/import\s*\{[^}]*keepAggregatorJobsInWindow[^}]*\}\s*from\s*'\.\/sources\/job-age-policy\.js'/.test(svc) && /withProviderPostedDate/.test(svc.split('\n').filter(l => /^import/.test(l)).join('\n')), 'jobs.service.js imports the two aggregator helpers from the policy module')
  const start = svc.indexOf('async function fetchProviders')
  const body = svc.slice(start, svc.indexOf('export class JobsService'))
  const iKeep = body.indexOf('keepAggregatorJobsInWindow(')
  const iShow = body.indexOf('withProviderPostedDate')
  const iReturn = body.lastIndexOf('return { jobs:') // the final return (Nov 2026: an earlier one answers a search for a country that is not offered, before any provider is asked)
  assert(iKeep > -1 && iShow > iKeep && iReturn > iShow, 'fetchProviders filters the aggregator results, then dates them, then returns them')
  assert(/jobs:\s*\[\s*\.\.\.directJobs,\s*\.\.\.aggregatorJobs\s*\]/.test(body) && !/\.\.\.res\.jobs/.test(body.slice(iReturn)), 'only the filtered aggregator jobs are returned, after the direct ones (direct still wins ties in dedupeJobs)')
  assert(/aggregator_too_old|tooOld|dropped/.test(body.slice(0, iReturn)) && /t\.ok\(\{[^}]*aggregator_too_old/.test(body), 'the number dropped is part of the diagnostic line')
  const badges = svc.slice(svc.indexOf('function badgesFor'), svc.indexOf('// Personalized match score'))
  assert(/isHiringFast\(job\)/.test(badges) && !/age\s*<=\s*3/.test(badges), 'the "Hiring Fast" badge comes from isHiringFast() (no inline age test left)')
  assert(/posted_age_days:\s*daysAgo\(j\.posted_date \|\| j\.created\)/.test(svc), 'posted_age_days is still computed from posted_date, so it follows the honest date')
  assert(/searchActiveJobs\(\s*\{\s*query/.test(svc), 'the direct-source search still passes the query')
  const page = read('app/(dashboard)/jobs/page.jsx')
  const labelLine = page.split('\n').find(l => /posted_age_days/.test(l)) || ''
  assert(/posted_date_estimated/.test(labelLine) && /first listed/.test(labelLine) && /d ago/.test(labelLine), 'the Jobs page says "first listed Nd ago" when the date is an estimate')
  assert(/typeof j\.posted_age_days === 'number'/.test(labelLine), 'and shows no age at all when there is none')
}

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
