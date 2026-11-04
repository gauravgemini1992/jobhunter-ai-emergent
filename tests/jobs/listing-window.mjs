#!/usr/bin/env node
// Release 17 -- the pure rules behind "page the whole in-window list of a Workday / SmartRecruiters company"
// (services/jobs/sources/listing-window.js): label parsing, "is the stored copy still what the list says?", the
// order tracker that decides when the 60-day boundary is behind us, the sentinel pages that verify it, the detail
// budget and the limits read from the environment. No network, no database, no clock (every date is a literal).
//
// Run with: node tests/jobs/listing-window.mjs

const {
  DAY_MS, parsePostedOn, workdayListingId, workdayKnownMatches, smartrecruitersKnownMatches, knownDateMs,
  createWindowTracker, sentinelOffsets, lastPageOffset, createDetailBudget, resolveRunLimits,
} = await import('../../services/jobs/sources/listing-window.js')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const NOW = Date.parse('2026-11-04T12:00:00Z')
const agoIso = days => new Date(NOW - days * DAY_MS).toISOString()

// ---------------------------------------------------------------- 1. Workday's day-coarse label
{
  assert(DAY_MS === 86_400_000, 'DAY_MS is one day')
  assert(same(parsePostedOn('Posted Today'), { days: 0, older: false }), '"Posted Today" -> 0 days')
  assert(same(parsePostedOn('Posted Yesterday'), { days: 1, older: false }), '"Posted Yesterday" -> 1 day')
  assert(same(parsePostedOn('Posted 5 Days Ago'), { days: 5, older: false }), '"Posted 5 Days Ago" -> 5 days')
  assert(same(parsePostedOn('Posted 1 Day Ago'), { days: 1, older: false }), '"Posted 1 Day Ago" (singular) -> 1 day')
  assert(same(parsePostedOn('Posted 30+ Days Ago'), { days: 30, older: true }), '"Posted 30+ Days Ago" -> at least 30 days (older: true)')
  assert(same(parsePostedOn('  POSTED 12 DAYS AGO  '), { days: 12, older: false }), 'case and surrounding spaces do not matter')
  assert(parsePostedOn('') === null && parsePostedOn('   ') === null && parsePostedOn(null) === null && parsePostedOn(undefined) === null && parsePostedOn(5) === null, 'empty / missing / non-text labels are "unknown" (null)')
  assert(parsePostedOn('Vor 3 Tagen veröffentlicht') === null && parsePostedOn('Posted Recently') === null, 'a label in another language or format is "unknown" (null), never guessed')
}

// ---------------------------------------------------------------- 2. the id of a Workday listing
{
  assert(workdayListingId({ bulletFields: ['R-101'], externalPath: '/job/x/Role_R-101' }) === 'R-101', 'the requisition id in bulletFields[0] is the listing id')
  assert(workdayListingId({ bulletFields: [], externalPath: '/job/x/Role_1' }) === '/job/x/Role_1', 'no bullet -> the path')
  assert(workdayListingId({ bulletFields: ['  '], externalPath: '/job/x/Role_2' }) === '/job/x/Role_2', 'a blank bullet -> the path')
  assert(workdayListingId({ bulletFields: [123] }) === '123', 'a numeric bullet becomes text')
  assert(workdayListingId({}) === null && workdayListingId(null) === null && workdayListingId(undefined) === null, 'nothing to identify the listing by -> null')
}

// ---------------------------------------------------------------- 3. Workday: is the stored copy still what the list says?
{
  const item = { title: 'Software Engineer', locationsText: 'Austin, TX', postedOn: 'Posted 3 Days Ago' }
  const known = { title: 'Software Engineer', location: 'Austin, TX', posted_at: agoIso(3), date_unknown: false, detail_ok: true }
  assert(workdayKnownMatches(known, item, NOW) === true, 'same title, location and age: the detail call is skipped')
  assert(workdayKnownMatches(undefined, item, NOW) === false && workdayKnownMatches(null, item, NOW) === false, 'nothing stored -> needs the detail call')
  assert(workdayKnownMatches({ ...known, title: '  software   engineer ' }, item, NOW) === true, 'title comparison ignores case and spacing')
  assert(workdayKnownMatches({ ...known, title: 'Senior Software Engineer' }, item, NOW) === false, 'a different title -> fetch the detail again')
  assert(workdayKnownMatches({ ...known, location: 'Dallas, TX' }, item, NOW) === false, 'a different location -> fetch the detail again')
  assert(workdayKnownMatches(known, { ...item, locationsText: '3 Locations' }, NOW) === true && workdayKnownMatches(known, { ...item, locationsText: '1 Location' }, NOW) === true,
    'the list shows "N Locations" for a multi-location role (the stored location is the primary one): not a change')
  assert(workdayKnownMatches(known, { ...item, locationsText: '' }, NOW) === true && workdayKnownMatches({ ...known, location: '' }, item, NOW) === true, 'a missing location on either side cannot be compared: not a change')
  assert(workdayKnownMatches({ ...known, detail_ok: false }, item, NOW) === false, 'a copy whose detail call failed last time is never "unchanged" (it needs the detail call to heal)')
  assert(workdayKnownMatches({ ...known, detail_ok: undefined }, item, NOW) === true, 'a copy stored before Release 17 (no detail_ok) with a real date is known')
  assert(workdayKnownMatches({ ...known, date_unknown: true, detail_ok: undefined }, item, NOW) === false, 'an undated copy with no proof that its detail was read needs the detail call')
  assert(workdayKnownMatches({ ...known, date_unknown: true, detail_ok: true }, item, NOW) === true, 'an undated copy whose detail WAS read (the employer gives no date) is known')
  // the label is checked against the stored date (two days of slack either way)
  assert(workdayKnownMatches({ ...known, posted_at: agoIso(5) }, item, NOW) === true, 'label 3 days, stored 5 days: within the two-day slack')
  assert(workdayKnownMatches({ ...known, posted_at: agoIso(5.5) }, item, NOW) === false, 'label 3 days, stored 5.5 days: outside the slack -> fetch the detail')
  assert(workdayKnownMatches({ ...known, posted_at: agoIso(40) }, { ...item, postedOn: 'Posted Today' }, NOW) === false, 'a role the list calls "Posted Today" that we stored 40 days ago was re-posted: fetch the detail again')
  assert(workdayKnownMatches({ ...known, posted_at: agoIso(45) }, { ...item, postedOn: 'Posted 30+ Days Ago' }, NOW) === true, '"30+" and stored 45 days ago: consistent')
  assert(workdayKnownMatches({ ...known, posted_at: agoIso(28) }, { ...item, postedOn: 'Posted 30+ Days Ago' }, NOW) === true, '"30+" and stored 28 days ago: inside the slack')
  assert(workdayKnownMatches({ ...known, posted_at: agoIso(10) }, { ...item, postedOn: 'Posted 30+ Days Ago' }, NOW) === false, '"30+" but stored 10 days ago: the date changed -> fetch the detail')
  assert(workdayKnownMatches({ ...known, posted_at: 'not a date' }, item, NOW) === true, 'an unreadable stored date cannot contradict the label')
  assert(workdayKnownMatches(known, { ...item, postedOn: 'Vor 3 Tagen' }, NOW) === true, 'an unreadable label cannot contradict the stored date')
  assert(workdayKnownMatches({ ...known, posted_at: new Date(NOW + 5 * DAY_MS).toISOString() }, { ...item, postedOn: 'Posted Today' }, NOW) === true, 'a stored date in the future counts as now')
}

// ---------------------------------------------------------------- 4. SmartRecruiters: is the stored copy still what the list says?
{
  const item = { id: 'sr-1', name: 'Data Analyst', releasedDate: '2026-10-01T10:00:00.000Z', location: { city: 'Berlin', region: 'BE', country: 'de', fullLocation: 'Berlin, BE, de' } }
  const known = { title: 'Data Analyst', posted_at: '2026-10-01T10:00:00.000Z', location: 'Berlin, BE, de', date_unknown: false, detail_ok: true }
  assert(smartrecruitersKnownMatches(known, item) === true, 'same title, release date and location: the detail call is skipped')
  assert(smartrecruitersKnownMatches(undefined, item) === false, 'nothing stored -> needs the detail call')
  assert(smartrecruitersKnownMatches({ ...known, title: 'Senior Data Analyst' }, item) === false, 'a different title -> fetch the detail again')
  assert(smartrecruitersKnownMatches({ ...known, title: ' data  ANALYST ' }, item) === true, 'title comparison ignores case and spacing')
  assert(smartrecruitersKnownMatches({ ...known, detail_ok: false }, item) === false, 'a copy whose detail call failed last time is not known')
  assert(smartrecruitersKnownMatches({ ...known, posted_at: '2026-10-01T10:00:00.900Z' }, item) === true, 'a difference under a second is the same date')
  assert(smartrecruitersKnownMatches({ ...known, posted_at: '2026-10-02T10:00:00.000Z' }, item) === false, 'a re-released role (new release date) -> fetch the detail again')
  assert(smartrecruitersKnownMatches({ ...known, posted_at: '2026-10-02T10:00:00.000Z', date_unknown: true }, item) === true, 'an undated stored copy has only a placeholder date: it cannot contradict the list')
  assert(smartrecruitersKnownMatches({ ...known, location: 'Munich, BY, de' }, item) === false, 'a different location -> fetch the detail again')
  assert(smartrecruitersKnownMatches(known, { ...item, location: {} }) === true && smartrecruitersKnownMatches({ ...known, location: '' }, item) === true, 'a missing location on either side cannot be compared')
  assert(smartrecruitersKnownMatches({ ...known, location: 'Berlin, BE, de' }, { ...item, location: { city: 'Berlin', region: 'BE', country: 'de' } }) === true, 'no fullLocation in the list: the location is built from city, region, country like the adapter does')
  assert(smartrecruitersKnownMatches(known, { ...item, releasedDate: undefined }) === true, 'a list item with no release date cannot contradict the stored one')
}

// ---------------------------------------------------------------- 5. a stored role's own date
{
  assert(knownDateMs({ posted_at: '2026-10-01T00:00:00Z', date_unknown: false }) === Date.parse('2026-10-01T00:00:00Z'), 'a real stored date is returned in ms')
  assert(knownDateMs({ posted_at: '2026-10-01T00:00:00Z', date_unknown: true }) === null, 'an undated role has no date (its posted_at is only a placeholder)')
  assert(knownDateMs({ posted_at: 'garbage' }) === null && knownDateMs({}) === null && knownDateMs(null) === null && knownDateMs(undefined) === null, 'unreadable or missing -> null')
  assert(knownDateMs({ posted_at: '1970-01-01T00:00:00Z' }) === null && knownDateMs({ posted_at: '0001-01-01T00:00:00Z' }) === null, 'a zero date (before 2000) is not a date')
}

// ---------------------------------------------------------------- 6. the order tracker
{
  const mk = (opts = {}) => createWindowTracker({ nowMs: NOW, days: 60, slackDays: 1.5, stopAfter: 3, ...opts })
  const ms = d => ({ ms: NOW - d * DAY_MS })

  // a clean newest-first list crossing the boundary
  let t = mk()
  for (const d of [1, 10, 30, 59, 60.5]) t.observe(ms(d))
  assert(t.ordered && t.outsideRun === 0 && !t.stopCandidate && t.observed === 5, 'inside the window (or within the slack of its edge) nothing counts as "outside"')
  for (const d of [62, 70]) t.observe(ms(d))
  assert(t.outsideRun === 2 && !t.stopCandidate, 'two roles definitely outside the window are not yet enough to stop')
  t.observe(ms(80))
  assert(t.outsideRun === 3 && t.ordered && t.stopCandidate, 'three in a row definitely outside, in date order -> stop candidate')

  // a role inside the window breaks the run
  t = mk()
  for (const d of [62, 70]) t.observe(ms(d))
  t.observe(ms(61)) // 61 <= 60 + 1.5: not definitely outside
  assert(t.outsideRun === 0, 'a role at the edge of the window resets the run of outside roles')

  // Adobe's pattern: an old role in front of newer ones
  t = mk()
  t.observe(ms(5)); t.observe(ms(47)); t.observe(ms(1))
  assert(t.ordered === false, 'a role 46 days NEWER than one already seen breaks the order for good (Adobe: a 47-day-old role in front of yesterday\'s)')
  for (const d of [90, 91, 92, 93]) t.observe(ms(d))
  assert(t.outsideRun >= 3 && t.stopCandidate === false, 'once the order is broken there is never a stop candidate, however many old roles follow')
  t = mk()
  t.observe(ms(10)); t.observe(ms(11)); t.observe(ms(10.2)); t.observe(ms(9.5))
  assert(t.ordered, 'dates that wobble within the 1.5-day slack keep the order (day-coarse labels, clock skew)')

  // labels: "30+" is "at least 30 days", never "outside the window"
  t = mk()
  for (let i = 0; i < 5; i++) t.observe({ label: { days: 30, older: true } })
  assert(t.ordered && t.outsideRun === 0 && !t.stopCandidate, 'a "30+" label never counts as outside the 60-day window (it could be 31 days old)')
  t.observe({ label: { days: 0, older: false } })
  assert(t.ordered === false, '"Posted Today" after a "30+" breaks the order (T-Mobile restarts at "Today" at position 2,000)')
  t = mk()
  t.observe({ label: { days: 3, older: false } }); t.observe({ label: { days: 3, older: false } }); t.observe({ label: { days: 4, older: false } })
  assert(t.ordered, 'labels in date order keep the order')

  // unknown facts
  t = mk()
  t.observe(ms(70)); t.observe(ms(71)); t.observe({}); t.observe(ms(72))
  assert(t.outsideRun === 1 && t.observed === 4, 'a listing about which nothing is known (failed detail call) resets the run: it cannot extend it')
  t = mk()
  t.observe(null); t.observe(undefined)
  assert(t.observed === 2 && t.ordered && t.outsideRun === 0, 'null / undefined facts are tolerated')

  // future dates count as now, stopAfter and distrust
  t = mk()
  t.observe({ ms: NOW + 3 * DAY_MS }); t.observe(ms(2))
  assert(t.ordered, 'a date in the future counts as now')
  t = mk({ stopAfter: 2 })
  t.observe(ms(70)); t.observe(ms(75))
  assert(t.stopCandidate, 'stopAfter is configurable')
  t.distrust()
  assert(t.ordered === false && t.stopCandidate === false, 'distrust() withdraws the stop candidate (the sentinel pages disagreed)')
  t = mk({ days: 30 })
  t.observe(ms(33)); t.observe(ms(34)); t.observe(ms(35))
  assert(t.stopCandidate, 'the window length is a parameter (30 days here)')
}

// ---------------------------------------------------------------- 7. sentinel pages
{
  assert(lastPageOffset(837, 20) === 820 && lastPageOffset(840, 20) === 820 && lastPageOffset(841, 20) === 840, 'lastPageOffset: the offset of the last page')
  assert(lastPageOffset(20, 20) === 0 && lastPageOffset(1, 20) === 0 && lastPageOffset(21, 20) === 20, 'lastPageOffset: small lists')
  assert(lastPageOffset(0, 20) === null && lastPageOffset(NaN, 20) === null && lastPageOffset(undefined, 20) === null && lastPageOffset(-5, 20) === null, 'lastPageOffset: an unusable total -> null')

  assert(same(sentinelOffsets({ stopOffset: 40, lastOffset: 40, pageSize: 20 }), []), 'no page after the stop page -> nothing to sample')
  assert(same(sentinelOffsets({ stopOffset: 40, lastOffset: 20, pageSize: 20 }), []), 'a last page before the stop page -> nothing to sample')
  assert(same(sentinelOffsets({ stopOffset: 40, lastOffset: 60, pageSize: 20 }), [60]), 'one page left -> that page')
  assert(same(sentinelOffsets({ stopOffset: 40, lastOffset: 120, pageSize: 20 }), [60, 80, 100, 120]), 'up to four pages left -> all of them')
  const big = sentinelOffsets({ stopOffset: 100, lastOffset: 18980, pageSize: 20 })
  assert(same(big, [120, 6400, 12700, 18980]), 'a long tail (CVS, 18,980): the page right after, a third, two thirds and the last page')
  assert(big[0] === 120 && big[big.length - 1] === 18980 && big.every((o, i) => i === 0 || o > big[i - 1]) && big.every(o => o % 20 === 0), 'sentinels are ascending, page aligned, and include the first and the last page of the tail')
  const five = sentinelOffsets({ stopOffset: 0, lastOffset: 100, pageSize: 20 }) // 5 pages left
  assert(five.length === 4 && five[0] === 20 && five[3] === 100, 'five pages left -> four of them, the first and the last included')
  assert(sentinelOffsets({ stopOffset: 0, lastOffset: 1000, pageSize: 100, maxPages: 2 }).length === 2, 'maxPages is configurable')
}

// ---------------------------------------------------------------- 8. the detail budget
{
  const b = createDetailBudget(3)
  assert(b.remaining === 3 && b.used === 0, 'a fresh budget is untouched')
  assert(b.take(2) === 2 && b.remaining === 1 && b.used === 2, 'take(2) grants 2')
  assert(b.take(2) === 1 && b.remaining === 0 && b.used === 3, 'take(2) with 1 left grants only 1')
  assert(b.take() === 0 && b.take(5) === 0 && b.used === 3, 'an empty budget grants nothing and does not count it as used')
  const one = createDetailBudget(2)
  assert(one.take() === 1 && one.take() === 1 && one.take() === 0, 'take() defaults to one unit')
  const zero = createDetailBudget(0)
  assert(zero.take() === 0 && zero.remaining === 0, 'a budget of 0 grants nothing')
  const unlimited = createDetailBudget(undefined)
  assert(unlimited.take(1000) === 1000 && unlimited.remaining === Infinity, 'no limit -> everything is granted')
  assert(createDetailBudget(-4).remaining === Infinity && createDetailBudget(NaN).remaining === Infinity, 'a negative or unreadable limit means no limit')
  assert(createDetailBudget(2.9).remaining === 2, 'a fractional limit is rounded down')
}

// ---------------------------------------------------------------- 9. the limits and their defaults
{
  const d = resolveRunLimits({})
  assert(d.workdayDetailBudget === 150 && d.smartrecruitersDetailBudget === 150 && d.globalDetailBudget === 2500, 'defaults: 150 details per company per run (both platforms), 2,500 per run')
  assert(d.workdayMaxListings === 2000 && d.smartrecruitersMaxListings === 5000, 'defaults: at most 2,000 Workday listings and 5,000 SmartRecruiters listings per company')
  assert(d.workdayMaxJobs === undefined && d.smartrecruitersMaxJobs === undefined, 'the old *_MAX_JOBS_PER_COMPANY ceilings are off unless set (Release 16 defaulted them to 100)')
  assert(d.runDeadlineMs === 180_000 && d.companyBudgetMs === 120_000 && d.storeMaxRows === 30_000, 'defaults: 180 s run deadline, 120 s per company, 30,000 stored roles')
  const o = resolveRunLimits({
    WORKDAY_DETAIL_BUDGET_PER_RUN: '40', SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN: '55', COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN: '900',
    WORKDAY_MAX_LISTINGS_PER_COMPANY: '300', SMARTRECRUITERS_MAX_LISTINGS_PER_COMPANY: '700',
    WORKDAY_MAX_JOBS_PER_COMPANY: '100', SMARTRECRUITERS_MAX_JOBS_PER_COMPANY: '80',
    COMPANY_SOURCE_RUN_DEADLINE_MS: '60000', COMPANY_SOURCE_COMPANY_BUDGET_MS: '30000', JOB_STORE_MAX_ROWS: '12000',
  })
  assert(o.workdayDetailBudget === 40 && o.smartrecruitersDetailBudget === 55 && o.globalDetailBudget === 900, 'env overrides: detail budgets')
  assert(o.workdayMaxListings === 300 && o.smartrecruitersMaxListings === 700 && o.workdayMaxJobs === 100 && o.smartrecruitersMaxJobs === 80, 'env overrides: listing ceilings and the old stored-roles ceilings')
  assert(o.runDeadlineMs === 60000 && o.companyBudgetMs === 30000 && o.storeMaxRows === 12000, 'env overrides: deadlines and storage cap')
  const bad = resolveRunLimits({
    WORKDAY_DETAIL_BUDGET_PER_RUN: 'lots', SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN: '-5', COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN: '1.5',
    WORKDAY_MAX_LISTINGS_PER_COMPANY: '5', SMARTRECRUITERS_MAX_LISTINGS_PER_COMPANY: '99',
    WORKDAY_MAX_JOBS_PER_COMPANY: '0', COMPANY_SOURCE_RUN_DEADLINE_MS: '500', COMPANY_SOURCE_COMPANY_BUDGET_MS: '', JOB_STORE_MAX_ROWS: 'x',
  })
  assert(bad.workdayDetailBudget === 150 && bad.smartrecruitersDetailBudget === 150 && bad.globalDetailBudget === 2500, 'unreadable budgets fall back to the defaults')
  assert(bad.workdayMaxListings === 2000 && bad.smartrecruitersMaxListings === 5000 && bad.workdayMaxJobs === undefined, 'ceilings below their minimum (20 / 100 / 1) fall back to the defaults')
  assert(bad.runDeadlineMs === 180_000 && bad.companyBudgetMs === 120_000 && bad.storeMaxRows === 30_000, 'a deadline under one second, an empty or unreadable value fall back to the defaults')
  assert(resolveRunLimits({ JOB_STORE_MAX_ROWS: '0' }).storeMaxRows === 0, 'JOB_STORE_MAX_ROWS=0 turns the storage guard off')
  assert(resolveRunLimits({ WORKDAY_DETAIL_BUDGET_PER_RUN: '0' }).workdayDetailBudget === 0, 'a detail budget of 0 is allowed (details switched off for that platform)')
  // the memory guard's wait for the companies already in flight (Release 17: longer than the company budget, so a slow healthy company does not end the run)
  assert(d.memoryWaitMs === 135_000 && d.memoryWaitMs > d.companyBudgetMs, 'memory wait: by default the company budget (120 s) plus 15 s = 135 s, longer than any healthy company can run')
  assert(o.memoryWaitMs === 60_000, 'memory wait: with a 30 s company budget it is still never under the 60 s Release 16 used')
  assert(resolveRunLimits({ COMPANY_SOURCE_COMPANY_BUDGET_MS: '300000' }).memoryWaitMs === 315_000, 'memory wait: it follows a longer company budget (300 s -> 315 s)')
  assert(resolveRunLimits({ COMPANY_SOURCE_MEMORY_WAIT_MS: '90000' }).memoryWaitMs === 90_000, 'memory wait: COMPANY_SOURCE_MEMORY_WAIT_MS overrides it')
  assert(['', 'soon', '-1', '999', '1.5'].every(v => resolveRunLimits({ COMPANY_SOURCE_MEMORY_WAIT_MS: v }).memoryWaitMs === 135_000), 'memory wait: an empty, unreadable, negative or sub-second override is ignored')
  const prev = process.env.WORKDAY_DETAIL_BUDGET_PER_RUN
  process.env.WORKDAY_DETAIL_BUDGET_PER_RUN = '77'
  assert(resolveRunLimits().workdayDetailBudget === 77, 'with no argument the limits are read from process.env, every time (nothing is cached)')
  if (prev === undefined) delete process.env.WORKDAY_DETAIL_BUDGET_PER_RUN; else process.env.WORKDAY_DETAIL_BUDGET_PER_RUN = prev
}

console.log(`\n${passed} passed, ${failures} failed`)
if (failures) process.exit(1)
