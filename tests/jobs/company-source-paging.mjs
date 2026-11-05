#!/usr/bin/env node
// Release 17 -- "every role in the window": the Workday and SmartRecruiters adapters page the whole in-window list
// instead of the first 100 roles, skip the detail call for roles we already store, stop at the 60-day boundary only
// after the order has been checked and verified, and say whether they saw the WHOLE list -- which is what the closure
// rule needs (services/jobs/sources/listing-window.js, adapters/workday.adapter.js, adapters/smartrecruiters.adapter.js,
// company-source.service.js).
//
//   A. Workday adapter  -- whole-list paging, wrap-around, known-id skipping, early stop + sentinels, an unordered list
//                          (Adobe / T-Mobile), ceilings, budgets, deferred mode, deadline, failures, storage guard
//   B. SmartRecruiters adapter -- the same, with the window applied at list level
//   C. the service      -- partial pulls close nothing, two complete pulls still close absent roles, known roles beyond
//                          the old 100 stay open, no rewrite of stored roles, catch-up over several runs, storage guard,
//                          run deadline, one known-roles query per run, memory bound for a 2,000-listing company
//
// Fully offline: every network call is a stubbed global.fetch, every Mongo call an in-memory fake, the clocks are
// injected (ctx.nowMs / ctx.now / ctx.deadlineAt for the adapters; a pinned Date.now for the run deadline).
//
// Run with: node tests/jobs/company-source-paging.mjs

// Read once at module load by the modules below -- set BEFORE they are imported. Retries off and no host spacing: the
// fakes answer instantly (tests/jobs/http-retry.mjs tests the retry layer itself). One company at a time in ingestAll()
// so the run-deadline section is deterministic.
process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
process.env.COMPANY_SOURCE_INGEST_CONCURRENCY = '1'
process.env.COMPANY_SOURCE_DETAIL_CONCURRENCY = '4'
// Nov 2026: these tests are about paging, budgets and closure with fake employers whose roles sit in any city. The region rule (only India, Australia, the UK and the UAE) has its own suites, so it is switched off here.
process.env.JOB_REGIONS = 'ALL'

const { workdayAdapter } = await import('../../services/jobs/sources/adapters/workday.adapter.js')
const { smartrecruitersAdapter } = await import('../../services/jobs/sources/adapters/smartrecruiters.adapter.js')
const { createDetailBudget, resolveRunLimits } = await import('../../services/jobs/sources/listing-window.js')
const { createCompanySourceService, normalizeAdapterResult, loadKnownBySource } = await import('../../services/jobs/sources/company-source.service.js')
const { FakeDb } = await import('../_support/fake-mongo.mjs')
const { DAY_MS, NOW, isoAgo, fakeWorkday, fakeSr, recent, old } = await import('../_support/fake-ats.mjs')
const v8 = await import('node:v8')
const vm = await import('node:vm')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const originalFetch = global.fetch
const originalNow = Date.now

const L = (o = {}) => ({ ...resolveRunLimits({}), ...o }) // the default limits with a few overrides
const ids = jobs => jobs.map(j => j.source_job_id)

const wdCompany = { company: 'FakeWd', tenant: 'fakewd', wd_shard: 'wd5', site_name: 'Careers', careers_url: 'https://fakewd.example/careers', source_identifier: 'fakewd', ats_provider: 'workday', ingestion_adapter: 'workday', enabled: true }
const srCompany = { company: 'FakeSr', source_identifier: 'FakeSr', careers_url: 'https://fakesr.example', ats_provider: 'smartrecruiters', ingestion_adapter: 'smartrecruiters', enabled: true }
const wdSource = 'direct:workday:fakewd/Careers'
const srSource = 'direct:smartrecruiters:FakeSr'

async function wd(rows, { ctx = {}, fake: fakeOpts = {}, company = wdCompany } = {}) {
  const f = fakeWorkday(rows, fakeOpts)
  global.fetch = f.handler
  const out = await workdayAdapter.fetchJobs({ companyName: company.company, careersUrl: company.careers_url, company, ctx: { nowMs: NOW, limits: L({ workdayDetailBudget: 100000 }), ...ctx } })
  return { ...out, calls: f.calls }
}
async function sr(rows, { ctx = {}, fake: fakeOpts = {}, company = srCompany } = {}) {
  const f = fakeSr(rows, fakeOpts)
  global.fetch = f.handler
  const out = await smartrecruitersAdapter.fetchJobs({ sourceIdentifier: company.source_identifier, companyName: company.company, careersUrl: company.careers_url, ctx: { nowMs: NOW, limits: L({ smartrecruitersDetailBudget: 100000 }), ...ctx } })
  return { ...out, calls: f.calls }
}
const knownWd = (rows, pick = () => true) => new Map(rows.filter(pick).map(r => [r.id, { title: r.title || `Role ${r.id}`, location: r.loc || 'Austin, TX', posted_at: isoAgo(r.age), date_unknown: false, detail_ok: true }]))
const knownSr = (rows, pick = () => true) => new Map(rows.filter(pick).map(r => [r.id, { title: r.name || `Role ${r.id}`, location: `${r.city || 'Berlin'}, BE, de`, posted_at: isoAgo(r.age), date_unknown: false, detail_ok: true }]))

try {
  // ================================================================ A. the Workday adapter
  console.log('\n--- A. Workday adapter ---')
  {
    // A1. the whole list, far beyond the old 100
    const rows = recent(250)
    const r = await wd(rows)
    assert(r.jobs.length === 250 && new Set(ids(r.jobs)).size === 250, 'A1: a 250-role tenant: all 250 roles are fetched (Release 16 stopped at 100)')
    assert(r.meta.complete === true && r.meta.truncated_reason === null && r.meta.total_listed === 250 && r.meta.list_pages === 13 && r.meta.stopped_early === false, 'A1: complete, 13 list pages of 20, the reported total is carried')
    assert(Math.max(...r.calls.list) === 240 && r.calls.list.length === 13, 'A1: no page beyond the end was asked for (a short last page ends the list)')
    assert(r.calls.detail.length === 250 && r.meta.details_fetched === 250 && r.meta.details_skipped === 0, 'A1: one detail call per role when nothing is known')
    assert(r.jobs[0].source === wdSource && r.jobs[0].source_job_id === 'R0' && r.jobs[249].source_job_id === 'R249' && r.jobs[0].description === '<p>desc R0</p>', 'A1: roles keep the list order and each gets its own detail')
    assert(r.jobs.every(j => j.posted_at && Number.isFinite(Date.parse(j.posted_at))), 'A1: each role carries the exact date from its detail (startDate)')
  }
  {
    // A2. a list whose length is a multiple of the page size: never ask for the offset equal to the total (Workday wraps there)
    const r = await wd(recent(240))
    assert(r.jobs.length === 240 && Math.max(...r.calls.list) === 220 && r.calls.list.length === 12 && r.meta.complete, 'A2: 240 roles (12 full pages): the last page asked for is offset 220; the total ends the list, not an empty page')
  }
  {
    // A3. wrap-around when the reported total is too big
    const rows = recent(60)
    const r = await wd(rows, { fake: { reportedTotal: 400 } })
    assert(r.jobs.length === 60 && new Set(ids(r.jobs)).size === 60 && r.meta.complete === true, 'A3: the total claims 400 but the list has 60: the wrap to the first page is recognised, nothing is stored twice, the list is complete')
    assert(r.calls.list.includes(60) && r.calls.list.filter(o => o === 0).length === 1, 'A3: the wrapped page was requested once and then dropped')
    const noTotal = await wd(rows, { fake: { noTotal: true } })
    assert(noTotal.jobs.length === 60 && noTotal.meta.complete === true && noTotal.meta.total_listed === 0, 'A3: no total at all: a short last page still ends the list')
    const repeat = await wd(recent(100), { fake: { ignoreOffset: true } })
    assert(repeat.meta.truncated_reason === 'list_repeat' && repeat.meta.complete === false, 'A3: a server that ignores the offset (the same page again) ends the pull as "not advancing" and makes no claim to have seen everything')
    assert(repeat.jobs.length === 40 && new Set(ids(repeat.jobs)).size === 40, 'A3: ...and nothing is stored twice')
  }
  {
    // A4. known roles are not fetched again; changed or unhealed ones are
    const rows = recent(100)
    const known = knownWd(rows, (r, i) => true)
    known.set('R3', { ...known.get('R3'), title: 'Renamed role' }) // the list says "Role R3": changed
    known.set('R4', { ...known.get('R4'), detail_ok: false })      // last time its detail failed
    known.set('R5', { ...known.get('R5'), location: 'Dallas, TX' }) // moved
    for (let i = 0; i < 10; i++) known.delete(`R${90 + i}`)         // the 10 oldest are new
    const r = await wd(rows, { ctx: { knownJobs: known } })
    const fetched = new Set(r.calls.detail)
    assert(r.calls.detail.length === 13 && ['R3', 'R4', 'R5'].every(i => fetched.has(i)) && Array.from({ length: 10 }, (_, i) => `R${90 + i}`).every(i => fetched.has(i)), 'A4: only the 10 new, the renamed, the moved and the "detail failed last time" roles cost a detail call (13 of 100)')
    assert(r.meta.details_skipped === 87 && r.meta.seen_ids.length === 87 && r.jobs.length === 13 && r.meta.details_fetched === 13, 'A4: the 87 known roles are reported as seen (seen_ids) instead')
    assert(r.meta.complete && r.meta.list_pages === 5, 'A4: still the whole list (5 pages)')
  }
  {
    // A5. a known role whose list label contradicts the stored date (re-posted) is fetched again
    const rows = [{ id: 'X1', age: 0 }, { id: 'X2', age: 3 }]
    const known = knownWd(rows)
    known.set('X1', { ...known.get('X1'), posted_at: isoAgo(40) })
    const r = await wd(rows, { ctx: { knownJobs: known } })
    assert(r.calls.detail.length === 1 && r.calls.detail[0] === 'X1' && r.meta.seen_ids.join() === 'X2', 'A5: "Posted Today" for a role stored 40 days ago is a re-post: its detail is read again')
  }
  {
    // A6. early stop at the boundary, verified by sentinel pages far down the list
    const rows = [...recent(60), ...old(400)] // 60 in-window, then 400 older (labels "30+")
    const r = await wd(rows, { ctx: { knownJobs: new Map() } })
    assert(r.meta.stopped_early === true && r.meta.complete === true && r.meta.truncated_reason === null, 'A6: paging stops once the boundary is behind us, and the pull counts as COMPLETE')
    assert(r.meta.sentinel_pages === 4 && r.meta.list_pages === 8 && r.calls.list.length === 8, 'A6: 4 list pages up to the boundary + 4 sentinel pages (the page right after, a third, two thirds, the last) instead of 23')
    const sentinelOffsets = r.calls.list.slice(4)
    assert(sentinelOffsets[0] === 80 && sentinelOffsets[sentinelOffsets.length - 1] === 440 && sentinelOffsets.every((o, i) => i === 0 || o > sentinelOffsets[i - 1]), 'A6: the sentinels are the page after the stop page and the very last page, in order')
    assert(r.jobs.filter(j => Date.parse(j.posted_at) >= NOW - 60 * DAY_MS).length === 60, 'A6: all 60 in-window roles were fetched')
    assert(r.calls.detail.length <= 60 + 20 + 4, `A6: the cost of finding the boundary is small (${r.calls.detail.length} detail calls for 60 roles in the window; 400 older roles were never fetched)`)
  }
  {
    // A7. the same list, but known: nothing to fetch except the boundary
    const rows = [...recent(60), ...old(400)]
    const known = knownWd(rows, r => !r.id.startsWith('O'))
    const r = await wd(rows, { ctx: { knownJobs: known } })
    assert(r.meta.complete && r.meta.stopped_early && r.meta.details_skipped === 60 && r.meta.seen_ids.length === 60, 'A7: 60 known roles are all skipped')
    assert(r.calls.detail.length <= 20 + 4, `A7: steady state costs only the boundary check (${r.calls.detail.length} detail calls)`)
  }
  {
    // A8. an UNORDERED list (Adobe: an old role in front of yesterday's; T-Mobile: the list restarts at "Today")
    const adobe = [...recent(18), { id: 'Z1', age: 47 }, { id: 'Z2', age: 90 }, ...recent(40, { prefix: 'N', spanDays: 20 }), ...old(60)]
    const a = await wd(adobe)
    assert(a.meta.ordered === false && a.meta.stopped_early === false, 'A8: a 47-day-old role in front of newer ones breaks the order: no early stop is trusted')
    assert(a.jobs.filter(j => j.source_job_id.startsWith('N')).length === 40 && a.meta.complete === true, 'A8: the newer roles behind it are still found (the list is scanned to its end) and the pull is complete')
    const restart = [...recent(20), ...old(140), ...recent(40, { prefix: 'T', spanDays: 5 })] // restarts at "Today" far down
    const t = await wd(restart)
    assert(t.meta.stopped_early === false && t.meta.sentinel_pages >= 1, 'A8: a sentinel page far down the list shows in-window roles again: the early stop is withdrawn')
    assert(t.jobs.filter(j => j.source_job_id.startsWith('T')).length === 40 && t.meta.complete === true && t.meta.ordered === false, 'A8: the restarted part of the list is found, nothing is lost, and the pull is complete only because it reached the end')
  }
  {
    // A9. the listing ceiling: never complete
    const r = await wd(recent(250), { ctx: { limits: L({ workdayDetailBudget: 100000, workdayMaxListings: 100 }) } })
    assert(r.meta.truncated_reason === 'listing_ceiling' && r.meta.complete === false && r.meta.list_pages === 5 && r.jobs.length === 100, 'A9: the ceiling of 100 listings stops the pull after 5 pages and the pull is NOT complete')
  }
  {
    // A10. the old *_MAX_JOBS ceiling on stored roles, exactly
    const rows = recent(120)
    const known = knownWd(rows, (r, i) => Number(r.id.slice(1)) < 10)
    const r = await wd(rows, { ctx: { knownJobs: known, limits: L({ workdayDetailBudget: 100000, workdayMaxJobs: 25 }) } })
    assert(r.jobs.length + r.meta.seen_ids.length === 25 && r.meta.truncated_reason === 'max_jobs_ceiling' && r.meta.complete === false, 'A10: WORKDAY_MAX_JOBS_PER_COMPANY=25 is honoured exactly (15 fetched + 10 known) and the pull is not complete')
  }
  {
    // A11. the per-company detail budget: deferred mode keeps known roles alive and stops past the stored part of the list
    const rows = recent(120) // R0..R9 new at the top, R10..R69 known, R70..R119 not stored yet
    const known = knownWd(rows, r => { const n = Number(r.id.slice(1)); return n >= 10 && n < 70 })
    const r = await wd(rows, { ctx: { knownJobs: known, limits: L({ workdayDetailBudget: 5 }) } })
    assert(r.jobs.length === 5 && ids(r.jobs).join() === 'R0,R1,R2,R3,R4', 'A11: with a budget of 5 the 5 NEWEST unknown roles are fetched')
    assert(r.meta.seen_ids.length === 60 && r.meta.details_deferred === 5 + 10 + 20, 'A11: the known roles BELOW the point where the budget ran out are still seen (so they are touched, not forgotten); unknown ones are deferred')
    assert(r.meta.truncated_reason === 'detail_budget' && r.meta.complete === false, 'A11: the pull is not complete')
    assert(r.meta.list_pages === 5 && r.calls.list.at(-1) === 80, 'A11: paging stops at the first page without any stored role (the unstored tail is left for the next run): 5 pages, not 6')
  }
  {
    // A12. the run-wide budget is shared
    const budget = createDetailBudget(8)
    const r = await wd(recent(60), { ctx: { budget } })
    assert(r.jobs.length === 8 && budget.used === 8 && r.meta.truncated_reason === 'run_detail_budget' && r.meta.complete === false, 'A12: a shared run budget of 8 stops the company after 8 detail calls (reason run_detail_budget)')
    const r2 = await wd(recent(60), { ctx: { budget } })
    assert(r2.jobs.length === 0 && r2.meta.truncated_reason === 'run_detail_budget', 'A12: the next company finds the shared budget empty')
  }
  {
    // A13. the deadline (fake clock: every request takes 30 ms of "time")
    const t0 = Date.now()
    let elapsed = 0
    const r = await wd(recent(250), { ctx: { now: () => t0 + elapsed, deadlineAt: t0 + 400 }, fake: { onCall: () => { elapsed += 30 } } })
    assert(r.meta.truncated_reason === 'deadline' && r.meta.complete === false, 'A13: when the deadline passes the pull stops with reason "deadline" and is not complete')
    assert(r.jobs.length > 0 && r.jobs.length < 250 && r.calls.list.length < 13, 'A13: what was reached before the deadline is kept')
  }
  {
    // A14. failures
    const rows = recent(100)
    const broken = await wd(rows, { fake: { failListAt: 60 } })
    assert(broken.meta.truncated_reason === 'list_error' && broken.meta.complete === false && broken.jobs.length === 60, 'A14: a list page that fails half way ends the pull as partial; the 60 roles before it are kept')
    let threw = null
    try { await wd(rows, { fake: { failListAt: 0 } }) } catch (e) { threw = e }
    assert(threw && /HTTP 500/.test(threw.message), 'A14: the first page failing fails the company (as before)')
    // detail failures
    const rows2 = [{ id: 'A1', age: 3 }, { id: 'A2', age: 100 }, { id: 'A3', age: 5 }, { id: 'A4', age: 6 }]
    const known = knownWd(rows2, r => r.id === 'A4')
    known.set('A4', { ...known.get('A4'), title: 'Old name' })
    const d = await wd(rows2, { ctx: { knownJobs: known }, fake: { failDetailFor: new Set(['A1', 'A2', 'A4']) } })
    assert(ids(d.jobs).join() === 'A1,A3', 'A14: a NEW role the list puts inside the window whose detail failed is stored from the list alone; a "30+" one is not stored (it may be a year old)')
    assert(d.meta.detail_failed_ids.join() === 'A1' && d.jobs.find(j => j.source_job_id === 'A1').description === '', 'A14: the list-only role is flagged (detail_failed_ids) and has no invented description')
    assert(d.meta.seen_ids.join() === 'A4' && d.meta.details_failed === 3, 'A14: a KNOWN role whose changed detail could not be read keeps its stored copy and is kept alive (seen)')
    // roles without a readable label are stored from the list (Release 16 did the same)
    const unl = await wd([{ id: 'U1', age: 3, label: 'Vor 3 Tagen' }], { fake: { failDetailFor: new Set(['U1']) } })
    assert(unl.jobs.length === 1 && unl.meta.detail_failed_ids.join() === 'U1' && unl.meta.unknown_labels === 1, 'A14: a label we cannot read and a failed detail: stored from the list, as in Release 16')
  }
  {
    // A15. the storage guard: no NEW role at the cap, known ones keep being seen
    let allowed = 3
    const rows = recent(40)
    const known = knownWd(rows, r => Number(r.id.slice(1)) >= 10)
    const r = await wd(rows, { ctx: { knownJobs: known, canAddNew: () => (allowed-- > 0) } })
    assert(r.jobs.length === 3 && r.meta.refused_storage_cap === 7 && r.meta.seen_ids.length === 30, 'A15: at the cap only 3 of the 10 new roles are added, 7 are refused (and not fetched), the 30 known roles are still seen')
    assert(r.calls.detail.length === 3 && r.meta.complete === true, 'A15: a refused role costs no detail call, and refusing does not make the pull incomplete (no stored role is affected)')
  }
  {
    // A16. an undated role (no startDate) and the legacy contract
    const r = await wd([{ id: 'D1', age: 2, noDate: true }, { id: 'D2', age: 2 }])
    assert(r.jobs.length === 2 && r.meta.complete, 'A16: a role whose detail has no date is still returned (the service stores it as undated)')
    const legacy = normalizeAdapterResult([{ source_job_id: 'x' }])
    assert(legacy.listed === false && legacy.jobs.length === 1 && legacy.meta === null, 'A16: an adapter that returns a plain array is the legacy contract (treated as complete by the service)')
    const obj = normalizeAdapterResult({ jobs: [1, 2], meta: { complete: true, seen_ids: ['a'] } })
    assert(obj.listed === true && obj.jobs.length === 2 && obj.meta.complete === true, 'A16: { jobs, meta } is the new contract')
    assert(normalizeAdapterResult({ jobs: [] }).meta.complete !== true && normalizeAdapterResult(null).jobs.length === 0, 'A16: an object without meta.complete === true is never "complete"')
  }
  assert(workdayAdapter.supportsKnownJobs === true && workdayAdapter.sourceKey({ company: wdCompany }) === wdSource, 'A17: the adapter says it takes known roles and names its source before it has a single job')

  // ================================================================ B. the SmartRecruiters adapter
  console.log('\n--- B. SmartRecruiters adapter ---')
  {
    const rows = recent(250, { prefix: 's' })
    const r = await sr(rows)
    assert(r.jobs.length === 250 && r.meta.complete === true && r.meta.list_pages === 3 && r.meta.total_listed === 250, 'B1: a 250-role company: three list pages of 100, all 250 roles fetched (Release 16: 100)')
    assert(r.calls.list.join() === '0,100,200' && r.calls.detail.length === 250, 'B1: offsets 0, 100, 200; one detail call per role')
    assert(r.jobs[0].source === srSource && r.jobs[0].source_job_id === 's0' && r.jobs[249].source_job_id === 's249' && r.jobs[7].description.startsWith('desc s7'), 'B1: list order and per-role descriptions are kept')
    const exact = await sr(recent(200, { prefix: 's' }))
    assert(exact.meta.complete && exact.calls.list.join() === '0,100', 'B1: 200 roles: the total ends the list, no page beyond the end is asked for')
    const first = await sr(rows.slice(0, 3))
    assert(first.calls.list.length === 1 && first.meta.list_pages === 1, 'B1: the first request is exactly ?limit=100 (offset 0)')
  }
  {
    // B2. the window is applied at list level, the boundary is verified by sentinels that cost no detail call
    const rows = [...recent(150, { prefix: 's' }), ...old(300, { prefix: 'o' })]
    const r = await sr(rows)
    assert(r.meta.stopped_early && r.meta.complete && r.meta.sentinel_pages === 3 && r.meta.list_pages === 5, 'B2: 150 in-window roles, then 300 older: the pull stops at the boundary (2 pages + 3 sentinel pages instead of 5)')
    assert(r.calls.detail.length === 150 && r.jobs.length === 150, 'B2: only the 150 in-window roles cost a detail call: the date is in the list, so an old role is never fetched')
    assert(r.meta.listings_too_old === 50 && r.jobs.every(j => Date.parse(j.posted_at) >= NOW - 60 * DAY_MS), 'B2: the 50 older roles seen on the boundary page were counted and dropped')
  }
  {
    const rows = recent(250, { prefix: 's' })
    const known = knownSr(rows, r => Number(r.id.slice(1)) < 200)
    const r = await sr(rows, { ctx: { knownJobs: known } })
    assert(r.calls.detail.length === 50 && r.meta.details_skipped === 200 && r.meta.seen_ids.length === 200 && r.meta.complete, 'B3: known roles (same title, date, location) cost no detail call: 50 of 250')
    const changed = new Map(known)
    changed.set('s1', { ...changed.get('s1'), posted_at: isoAgo(30) })
    changed.set('s2', { ...changed.get('s2'), title: 'Other' })
    changed.set('s3', { ...changed.get('s3'), detail_ok: false })
    const c = await sr(rows, { ctx: { knownJobs: changed } })
    assert(c.calls.detail.length === 53 && ['s1', 's2', 's3'].every(i => c.calls.detail.includes(i)), 'B3: a changed date, title or an unhealed detail is fetched again')
  }
  {
    // B4. unordered list
    const rows = [...recent(100, { prefix: 's' }), ...old(5, { prefix: 'o' }), { id: 'n1', age: 2 }, { id: 'n2', age: 3 }, ...old(150, { prefix: 'p', start: 200 })]
    const r = await sr(rows)
    assert(r.meta.ordered === false && r.meta.stopped_early === false && r.meta.complete === true, 'B4: a newer role behind older ones breaks the order: the list is scanned to its end and the pull is complete')
    assert(ids(r.jobs).includes('n1') && ids(r.jobs).includes('n2'), 'B4: the roles behind the old ones are found')
    const restart = [...recent(100, { prefix: 's' }), ...old(300, { prefix: 'o' }), ...recent(30, { prefix: 'r', spanDays: 3 })]
    const t = await sr(restart)
    assert(t.meta.stopped_early === false && t.jobs.filter(j => j.source_job_id.startsWith('r')).length === 30 && t.meta.complete, 'B4: in-window roles far down the list (found by a sentinel page) withdraw the early stop; they are fetched')
  }
  {
    const rows = recent(250, { prefix: 's' })
    const c = await sr(rows, { ctx: { limits: L({ smartrecruitersDetailBudget: 100000, smartrecruitersMaxListings: 100 }) } })
    assert(c.meta.truncated_reason === 'listing_ceiling' && c.meta.complete === false && c.meta.list_pages === 1, 'B5: the listing ceiling (100) stops after one page: not complete')
    const j = await sr(rows, { ctx: { knownJobs: knownSr(rows, r => Number(r.id.slice(1)) < 10), limits: L({ smartrecruitersDetailBudget: 100000, smartrecruitersMaxJobs: 30 }) } })
    assert(j.jobs.length + j.meta.seen_ids.length === 30 && j.meta.truncated_reason === 'max_jobs_ceiling' && !j.meta.complete, 'B5: SMARTRECRUITERS_MAX_JOBS_PER_COMPANY=30 is honoured exactly')
    // budget + deferred mode
    const known = knownSr(rows, r => { const n = Number(r.id.slice(1)); return n >= 10 && n < 160 })
    const b = await sr(rows, { ctx: { knownJobs: known, limits: L({ smartrecruitersDetailBudget: 4 }) } })
    assert(b.jobs.length === 4 && b.meta.seen_ids.length === 150 && b.meta.truncated_reason === 'detail_budget' && !b.meta.complete, 'B5: budget 4: the 4 newest are fetched, the 150 known roles below are still seen, the rest is deferred')
    assert(b.meta.list_pages === 3 && b.calls.list.at(-1) === 200, 'B5: paging goes on while a page still holds stored roles and stops after the first page without one (3 pages, not 3 + the rest)')
    const budget = createDetailBudget(6)
    const g = await sr(rows, { ctx: { budget } })
    assert(g.jobs.length === 6 && g.meta.truncated_reason === 'run_detail_budget' && budget.used === 6, 'B5: the run-wide budget is shared')
    // deadline
    const t0 = Date.now(); let elapsed = 0
    const d = await sr(rows, { ctx: { now: () => t0 + elapsed, deadlineAt: t0 + 300 }, fake: { onCall: () => { elapsed += 25 } } })
    assert(d.meta.truncated_reason === 'deadline' && !d.meta.complete && d.jobs.length > 0 && d.jobs.length < 250, 'B5: the deadline stops the pull and keeps what was reached')
  }
  {
    const broken = await sr(recent(250, { prefix: 's' }), { fake: { failListAt: 100 } })
    assert(broken.meta.truncated_reason === 'list_error' && !broken.meta.complete && broken.jobs.length === 100, 'B6: a list page failing half way: partial, the first 100 are kept')
    let threw = null
    try { await sr(recent(10, { prefix: 's' }), { fake: { failListAt: 0 } }) } catch (e) { threw = e }
    assert(threw && /HTTP 500/.test(threw.message), 'B6: the first page failing fails the company')
    const repeat = await sr(recent(250, { prefix: 's' }), { fake: { ignoreOffset: true, noTotal: true } })
    assert(repeat.meta.truncated_reason === 'list_repeat' && !repeat.meta.complete && repeat.jobs.length === 100, 'B6: a server that ignores the offset: the same page again ends the pull; nothing is stored twice')
    const rows = [{ id: 'a1', age: 2 }, { id: 'a2', age: 3 }, { id: 'a3', age: 4, noDate: true }, { id: 'a4', age: 5 }]
    const known = knownSr(rows, r => r.id === 'a4'); known.set('a4', { ...known.get('a4'), title: 'Old name' })
    const f = await sr(rows, { ctx: { knownJobs: known }, fake: { failDetailFor: new Set(['a1', 'a4']) } })
    assert(f.meta.detail_failed_ids.join() === 'a1' && f.jobs.find(j => j.source_job_id === 'a1').description === '' && f.meta.seen_ids.join() === 'a4', 'B6: a failed detail: new role stored from the list and flagged; known role kept alive')
    assert(f.jobs.find(j => j.source_job_id === 'a3') && f.meta.unknown_dates === 1, 'B6: a role with no release date is fetched and returned (the service stores it as undated)')
    let allowed = 2
    const g = await sr(recent(30, { prefix: 's' }), { ctx: { canAddNew: () => allowed-- > 0 } })
    assert(g.jobs.length === 2 && g.meta.refused_storage_cap === 28 && g.meta.complete, 'B6: the storage guard: 2 new roles allowed, 28 refused and not fetched')
  }
  assert(smartrecruitersAdapter.supportsKnownJobs === true && smartrecruitersAdapter.sourceKey({ company: srCompany }) === srSource && smartrecruitersAdapter.sourceKey({ sourceIdentifier: 'Zed' }) === 'direct:smartrecruiters:Zed', 'B7: the adapter says it takes known roles and names its source')

  // ================================================================ C. the service
  console.log('\n--- C. the service: closure, catch-up, storage guard, deadline, memory ---')
  const REAL = Date.now() // service-level scenarios use the real clock (the service stamps `new Date()`); ages are relative to it
  const svcRows = rows => rows.map(r => ({ ...r, now: REAL }))
  const JOBS = 'ingested_company_jobs'
  const SYNC = 'company_source_sync_state'
  const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = String(v) }
  const makeSvc = (db, log = () => {}) => createCompanySourceService({ getDb: async () => db, log })
  const stored = (db, source) => db.collection(JOBS).docs.filter(d => !source || d.source === source)
  const byId = (db, source) => new Map(stored(db, source).map(d => [d.source_job_id, d]))
  const syncOf = db => db.collection(SYNC).docs[0]
  const tick = () => new Promise(r => setTimeout(r, 4)) // so that two pulls never share a millisecond

  {
    // C1. pull 1 stores everything; pull 2 (same list) fetches nothing, rewrites nothing, moves no stored field
    const db = new FakeDb(); const svc = makeSvc(db)
    const rows = svcRows(recent(150))
    const f = fakeWorkday(rows); global.fetch = f.handler
    const r1 = await svc.ingestOne(wdCompany)
    assert(r1.ok && r1.job_count === 150 && r1.jobs_rewritten === 150 && r1.listings === 150 && r1.details_fetched === 150 && !r1.partial && r1.closure_skipped === 'first_successful_pull', 'C1: pull 1 of a 150-role tenant stores all 150 (more than the old 100), complete, nothing to close yet')
    const s1 = syncOf(db)
    assert(s1.last_complete_sync === s1.last_successful_sync && s1.complete_jobs_on_board === 150 && s1.jobs_on_board === 150 && s1.job_count === 150 && s1.last_partial_reason === null, 'C1: the sync state records a COMPLETE pull (last_complete_sync, complete_jobs_on_board)')
    const rowsAfter1 = byId(db, wdSource)
    assert(rowsAfter1.size === 150 && [...rowsAfter1.values()].every(d => d.detail_ok === true && d.status === 'active' && d.content_hash && d.first_seen_at), 'C1: 150 active rows, each with a content_hash, first_seen_at and detail_ok: true')
    const snapshot = new Map([...rowsAfter1].map(([k, d]) => [k, { ...d }]))
    await tick()
    const detailCallsBefore = f.calls.detail.length
    const r2 = await svc.ingestOne(wdCompany)
    assert(r2.ok && r2.details_fetched === 0 && r2.details_skipped === 150 && f.calls.detail.length === detailCallsBefore, 'C2: pull 2: no detail call for a single known role')
    assert(r2.jobs_rewritten === 0 && r2.jobs_unchanged === 150 && r2.job_count === 150 && r2.jobs_on_board === 150 && !r2.partial && !r2.jobs_closed, 'C2: nothing rewritten, all 150 touched, still 150 on the board, nothing closed')
    const rowsAfter2 = byId(db, wdSource)
    let stable = true, advanced = true
    for (const [k, d] of rowsAfter2) {
      const o = snapshot.get(k)
      if (d.first_seen_at !== o.first_seen_at || d.content_hash !== o.content_hash || d.posted_at !== o.posted_at || d.description !== o.description || d.title !== o.title || d.location !== o.location || d.created_at !== o.created_at || d.detail_ok !== o.detail_ok) stable = false
      if (!(d.last_seen_at > o.last_seen_at) || !(d.last_verified_at > o.last_verified_at) || d.status !== 'active') advanced = false
    }
    assert(stable, 'C2: output stability: first_seen_at, content_hash, posted_at, title, location, description and detail_ok of every stored role are exactly what pull 1 wrote (a role does not look new or changed because paging skipped it)')
    assert(advanced, 'C2: ...and every role\'s last_seen_at / last_verified_at advanced (seen now)')
    const known = db.collection(JOBS).calls.filter(c => c.op === 'find' && c.filter?.source)
    assert(known.length === 2 && known.every(c => c.filter.source.$in?.length === 1 && c.filter.source.$in[0] === wdSource), 'C2: one projection query per company per pull for the known roles (a pull of one company on its own)')
    assert(Object.keys(known[0].options.projection).sort().join() === '_id,date_unknown,detail_ok,location,posted_at,source,source_job_id,title', 'C2: only the few fields the adapter compares are read (no description, no metadata)')

    // C3. two COMPLETE pulls that no longer list a role close it; one is not enough; roles beyond the old 100 stay open
    const without = new Set(Array.from({ length: 10 }, (_, i) => `R${5 + i}`))
    const f3 = fakeWorkday(rows.filter(r => !without.has(r.id))); global.fetch = f3.handler
    await tick()
    const r3 = await svc.ingestOne(wdCompany)
    assert(r3.ok && !r3.partial && r3.jobs_closed === 0 && !r3.closure_skipped && r3.jobs_on_board === 140, 'C3: pull 3 (10 roles gone from the list, complete): nothing is closed yet (one miss is never enough)')
    assert(stored(db, wdSource).every(d => d.status === 'active') && stored(db, wdSource).length === 150, 'C3: all 150 rows are still active')
    await tick()
    const r4 = await svc.ingestOne(wdCompany)
    assert(r4.jobs_closed === 10 && stored(db, wdSource).filter(d => d.status === 'stale').map(d => d.source_job_id).sort().join() === [...without].sort().join(), 'C3: pull 4 (the same 140): exactly the 10 roles that two complete pulls no longer listed are closed')
    const beyond = stored(db, wdSource).filter(d => Number(d.source_job_id.slice(1)) >= 100)
    assert(beyond.length === 50 && beyond.every(d => d.status === 'active'), 'C3: the 50 roles beyond position 100 (invisible to Release 16, which would have closed them) stay open')
  }
  {
    // C4. a PARTIAL pull closes nothing and is not counted as "a pull that did not contain the role"
    const db = new FakeDb(); const svc = makeSvc(db)
    const rows = svcRows(recent(150))
    global.fetch = fakeWorkday(rows).handler
    await svc.ingestOne(wdCompany)
    const complete1 = syncOf(db).last_complete_sync
    const gone = new Set(Array.from({ length: 10 }, (_, i) => `R${20 + i}`))
    const changed = [...svcRows(recent(12, { prefix: 'N', spanDays: 1 })), ...rows.filter(r => !gone.has(r.id))] // 12 brand-new roles on top, 10 gone
    global.fetch = fakeWorkday(changed).handler
    setEnv('WORKDAY_DETAIL_BUDGET_PER_RUN', 0)
    await tick()
    const p = await svc.ingestOne(wdCompany)
    setEnv('WORKDAY_DETAIL_BUDGET_PER_RUN', undefined)
    assert(p.ok && p.partial === 'detail_budget' && p.closure_skipped === 'incomplete_pull' && p.jobs_closed === 0, 'C4: a pull that could not afford the new roles\' detail calls is partial: nothing is closed')
    assert(p.details_fetched === 0 && p.details_skipped === 140 && p.details_deferred === 12 && p.job_count === 140, 'C4: ...but the 140 known roles it did see were refreshed, and the 12 new ones are deferred to the next run')
    const sp = syncOf(db)
    assert(sp.last_complete_sync === complete1 && sp.complete_jobs_on_board === 150 && sp.last_partial_reason === 'detail_budget' && sp.last_successful_sync > complete1, 'C4: the sync state keeps the last COMPLETE pull (clock and board size) and says why the last one was partial')
    assert(stored(db, wdSource).filter(d => gone.has(d.source_job_id)).every(d => d.status === 'active'), 'C4: the 10 roles missing from the partial list are still active')
    await tick()
    const c = await svc.ingestOne(wdCompany) // budget back: complete, 12 new roles fetched
    assert(c.ok && !c.partial && c.details_fetched === 12 && c.details_skipped === 140 && c.jobs_closed === 0, 'C4: the next pull (complete): the 12 new roles are fetched, the 140 known ones skipped, and the 10 missing roles are NOT closed -- the partial pull did not count as a first miss')
    await tick()
    const d = await svc.ingestOne(wdCompany)
    assert(d.jobs_closed === 10 && stored(db, wdSource).filter(x => x.status === 'stale').length === 10, 'C4: only the second COMPLETE pull without them closes them')
  }
  {
    // C5. catch-up over several runs: known roles are never fetched again
    const db = new FakeDb(); const svc = makeSvc(db)
    const rows = svcRows(recent(450))
    const f = fakeWorkday(rows); global.fetch = f.handler
    const runs = []
    for (let i = 0; i < 3; i++) { await tick(); runs.push(await svc.ingestOne(wdCompany)) }
    assert(runs[0].partial === 'detail_budget' && runs[0].details_fetched === 150 && runs[0].job_count === 150, 'C5: run 1 of a 450-role tenant: the default budget of 150 details is spent, 150 newest roles stored, partial')
    assert(runs[1].partial === 'detail_budget' && runs[1].details_fetched === 150 && runs[1].details_skipped === 150 && runs[1].job_count === 300, 'C5: run 2: the 150 known roles cost nothing, the next 150 are fetched (300 stored)')
    assert(!runs[2].partial && runs[2].details_fetched === 150 && runs[2].details_skipped === 300 && runs[2].job_count === 450 && runs[2].closure_skipped === 'first_successful_pull', 'C5: run 3: the last 150 are fetched, the list is complete (450 stored)')
    assert(f.calls.detail.length === 450 && new Set(f.calls.detail).size === 450, 'C5: 450 detail calls over three runs for 450 roles: no role was fetched twice')
    assert(runs.slice(0, 2).every(r => r.closure_skipped === 'incomplete_pull' || r.closure_skipped === 'first_successful_pull') && runs.every(r => !r.jobs_closed), 'C5: no run closed anything')
    assert(stored(db, wdSource).length === 450 && stored(db, wdSource).every(d => d.status === 'active'), 'C5: 450 active rows at the end')
  }
  {
    // C6. the storage guard
    setEnv('JOB_STORE_MAX_ROWS', 10)
    const other = Array.from({ length: 7 }, (_, i) => ({ dedup_key: `other:${i}`, source: 'direct:greenhouse:other', source_job_id: String(i), status: 'active', last_seen_at: new Date().toISOString() }))
    const db = new FakeDb({ [JOBS]: other }); const svc = makeSvc(db)
    const rows = svcRows(recent(8))
    const f = fakeWorkday(rows); global.fetch = f.handler
    const r1 = await svc.ingestOne(wdCompany)
    assert(r1.ok && r1.job_count === 3 && r1.refused_storage_cap === 5 && stored(db).length === 10 && f.calls.detail.length === 3 && !r1.partial, 'C6: JOB_STORE_MAX_ROWS=10 with 7 rows stored: 3 new roles are added, 5 are refused (and not fetched), the store ends at exactly 10')
    await tick()
    const r2 = await svc.ingestOne(wdCompany)
    assert(r2.details_skipped === 3 && r2.job_count === 3 && r2.refused_storage_cap === 5 && stored(db).length === 10 && stored(db, wdSource).every(d => d.status === 'active'), 'C6: the next pull: the 3 known roles keep being touched, the others are still refused')
    setEnv('JOB_STORE_MAX_ROWS', 0)
    await tick()
    const r3 = await svc.ingestOne(wdCompany)
    assert(r3.details_fetched === 5 && !r3.refused_storage_cap && stored(db, wdSource).length === 8, 'C6: JOB_STORE_MAX_ROWS=0 switches the guard off: the 5 refused roles are added')
    setEnv('JOB_STORE_MAX_ROWS', undefined)
  }
  {
    // C7. SmartRecruiters through the service, and a failing known-roles lookup
    const db = new FakeDb(); const svc = makeSvc(db)
    const rows = svcRows(recent(230, { prefix: 's' }))
    const f = fakeSr(rows); global.fetch = f.handler
    setEnv('SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN', 1000)
    const r1 = await svc.ingestOne(srCompany)
    assert(r1.ok && r1.job_count === 230 && r1.list_pages === 3 && r1.details_fetched === 230 && !r1.partial, 'C7: a 230-role SmartRecruiters company: all 230 stored through 3 list pages')
    await tick()
    const r2 = await svc.ingestOne(srCompany)
    assert(r2.details_fetched === 0 && r2.details_skipped === 230 && r2.jobs_rewritten === 0 && r2.jobs_unchanged === 230 && f.calls.detail.length === 230, 'C7: the second pull fetches no detail and rewrites nothing')
    // roles stored by Release 16 have no detail_ok and are known if title, date and location match
    const col = db.collection(JOBS)
    for (const d of col.docs) delete d.detail_ok
    await tick()
    const r3 = await svc.ingestOne(srCompany)
    assert(r3.details_fetched === 0 && r3.details_skipped === 230, 'C7: rows written before Release 17 (no detail_ok field) count as known')
    // a failing lookup of the stored roles: the pull carries on, everything counts as unknown (budget limited), nothing closes
    setEnv('SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN', 20)
    col.failNext = { op: 'find', error: new Error('lookup failed') }
    await tick()
    const r4 = await svc.ingestOne(srCompany)
    assert(r4.ok && r4.known_lookup_failed === true && r4.partial === 'detail_budget' && r4.details_fetched === 20 && !r4.jobs_closed && r4.closure_skipped === 'incomplete_pull', 'C7: a failing known-roles lookup does not fail the pull: it reads like a company with no stored roles (budget limited, partial, nothing closed)')
    setEnv('SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN', undefined)
    // a list-only role (detail failed) is stored flagged and healed by the next pull
    const db2 = new FakeDb(); const svc2 = makeSvc(db2)
    const rows2 = svcRows([{ id: 'h1', age: 3 }, { id: 'h2', age: 4 }])
    global.fetch = fakeSr(rows2, { failDetailFor: new Set(['h1']) }).handler
    const h1 = await svc2.ingestOne(srCompany)
    const row1 = () => byId(db2, srSource).get('h1')
    assert(h1.ok && h1.job_count === 2 && row1().detail_ok === false && row1().description === '' && byId(db2, srSource).get('h2').detail_ok === true, 'C7: a role whose detail call failed is stored from the list alone and flagged detail_ok: false (never a made-up description)')
    const hash1 = row1().content_hash
    global.fetch = fakeSr(rows2).handler
    await tick()
    const h2 = await svc2.ingestOne(srCompany)
    assert(h2.details_fetched === 1 && h2.details_skipped === 1 && row1().detail_ok === true && row1().description === 'desc h1\n\nquals' && row1().content_hash !== hash1, 'C7: the next pull reads that detail again (it is not "known") and the row heals')
  }
  {
    // C8. loadKnownBySource reads only what the adapters compare
    const db = new FakeDb({ [JOBS]: [
      { source: 'a', source_job_id: '1', title: 'T1', location: 'L', posted_at: 'p', date_unknown: false, detail_ok: true, description: 'x'.repeat(1000), source_metadata: { big: true }, status: 'stale' },
      { source: 'a', source_job_id: 2, title: 'T2' },
      { source: 'b', source_job_id: '9', title: 'other company' },
      { source: 'c', source_job_id: '5', title: 'not asked for' },
    ] })
    const m = await loadKnownBySource(db.collection(JOBS), ['a', 'b', 'z'])
    assert([...m.keys()].join() === 'a,b,z' && m.get('a').size === 2 && m.get('b').size === 1 && m.get('z').size === 0 && !m.has('c'), 'C8: one query, grouped by source; sources without rows get an empty map; other sources are not read')
    assert(m.get('a').get('1').title === 'T1' && m.get('a').get('1').description === undefined && m.get('a').get('1').source_metadata === undefined && m.get('a').get('2').title === 'T2', 'C8: only the projected fields come back; a numeric source_job_id is keyed as text; a stale row is known too (a returning role is revived by the touch)')
    assert((await loadKnownBySource(db.collection(JOBS), [])).size === 0, 'C8: no sources, no query')
  }

  // ---- ingestAll(): the real registry, one company at a time, a pinned clock ----
  {
    const fakeClock = { now: REAL, step: 0 }
    Date.now = () => fakeClock.now
    // every company answers: Workday tenants with 6 listings each, SmartRecruiters companies with 5, everyone else an empty board
    const router = async (url, opts = {}) => {
      fakeClock.now += fakeClock.step
      const u = String(url)
      const host = new URL(u).hostname
      if (host.endsWith('myworkdayjobs.com')) {
        const tenant = host.split('.')[0]
        const rows = svcRows(Array.from({ length: 6 }, (_, i) => ({ id: `${tenant}-${i}`, age: i + 1 })))
        return fakeWorkday(rows).handler(u, opts)
      }
      if (host === 'api.smartrecruiters.com') {
        const company = decodeURIComponent(new URL(u).pathname.split('/')[3])
        const rows = svcRows(Array.from({ length: 5 }, (_, i) => ({ id: `${company}-${i}`, age: i + 1 })))
        return fakeSr(rows).handler(u, opts)
      }
      return { ok: true, status: 200, json: async () => ({ jobs: [], content: [], jobPostings: [], total: 0 }) }
    }
    global.fetch = router

    // D1. the run deadline: companies not started in time are skipped and reported, never written to sync state
    setEnv('COMPANY_SOURCE_RUN_DEADLINE_MS', 60000)
    fakeClock.step = 20000 // every request "takes" 20 s: the third request ends the run
    const db1 = new FakeDb(); const logs1 = []
    const res1 = await makeSvc(db1, l => logs1.push(l)).ingestAll()
    const skipped = res1.companies.filter(c => c.error === 'skipped_run_deadline')
    const enabled = createCompanySourceService({ getDb: async () => db1 }).listRegistry().filter(c => c.enabled).length
    assert(res1.companies.length === enabled && skipped.length > 0 && skipped.length < enabled, `D1: one result per enabled company (${enabled}) even when the run deadline stops the run; ${skipped.length} were not started`)
    assert(skipped.every(c => c.ok === false && c.skipped === true && c.reason === 'run_deadline') && res1.paging.run_deadline.skipped_companies === skipped.length && res1.paging.run_deadline.limit_ms === 60000, 'D1: skipped companies carry reason run_deadline and are counted in the paging block')
    assert(db1.collection(SYNC).docs.length === res1.companies.filter(c => !c.skipped).length, 'D1: a company skipped for the deadline writes NOTHING to sync state (it is not recorded as a failure)')
    assert(logs1.some(l => l.includes('ingestion paging') && l.includes('RUN DEADLINE')), 'D1: the paging log line says loudly that companies were not started')
    setEnv('COMPANY_SOURCE_RUN_DEADLINE_MS', undefined)

    // D2. one known-roles query per run, the paging block, and the storage-guard log line
    fakeClock.step = 0
    setEnv('JOB_STORE_MAX_ROWS', 20)
    const db2 = new FakeDb(); const logs2 = []
    const res2 = await makeSvc(db2, l => logs2.push(l)).ingestAll()
    const jobsCol = db2.collection(JOBS)
    const prefetch = jobsCol.calls.filter(c => c.op === 'find' && c.filter?.source?.$in)
    // The number of paging companies is read from the registry, not written down: every board added to the registry that runs on
    // Workday or SmartRecruiters is one more of them (30 when this test was written, 54 once the India-first boards were added).
    const pagingCompanies = createCompanySourceService({ getDb: async () => new FakeDb() }).listRegistry().filter(c => c.enabled && (c.ingestion_adapter === 'workday' || c.ingestion_adapter === 'smartrecruiters')).length
    assert(pagingCompanies >= 30, `D2: the registry still holds at least the 30 Workday + SmartRecruiters companies this test was written for (${pagingCompanies})`)
    assert(prefetch.length === 1 && prefetch[0].filter.source.$in.length === pagingCompanies, `D2: the roles we already store are read with ONE query for the whole run (${pagingCompanies} Workday + SmartRecruiters companies), not ${pagingCompanies} collection scans`)
    assert(jobsCol.calls.filter(c => c.op === 'find' && typeof c.filter?.source === 'string').length === 0, 'D2: no company asked again for its own')
    assert(res2.paging.companies === pagingCompanies && res2.paging.store.cap === 20 && res2.paging.store.rows === 0 && res2.paging.store.new_roles_refused > 0, `D2: the paging block counts the ${pagingCompanies} paging companies and the roles refused at the storage cap`)
    assert(jobsCol.docs.length <= 20 && jobsCol.docs.length >= 15, `D2: the store stops growing at the cap (${jobsCol.docs.length} rows for a cap of 20; the cap is soft by the few roles already in flight)`)
    assert(logs2.some(l => l.includes('STORAGE CAP REACHED') && l.includes('JOB_STORE_MAX_ROWS')) && logs2.some(l => l.includes('ingestion paging')), 'D2: one loud log line says the storage cap was reached, next to the paging line')
    setEnv('JOB_STORE_MAX_ROWS', undefined)

    // D3. the start of the company order moves with the 3-hour slot, so a run stopped by the deadline or the shared detail
    // budget does not always leave the same companies at the back of the queue. ingestOne is replaced by a recorder: no
    // network, no database work, just the order in which ingestAll() starts the companies.
    const SLOT = 3 * 60 * 60 * 1000
    const SLOT0 = Math.floor(REAL / SLOT) * SLOT
    const orderOf = async slot => {
      const started = []
      const svc = createCompanySourceService({ getDb: async () => new FakeDb(), log: () => {}, windowNow: () => SLOT0 + slot * SLOT })
      svc.ingestOne = async c => { started.push(c.company); return { company: c.company, ok: true, job_count: 0 } }
      const res = await svc.ingestAll()
      return { started, reported: res.companies.map(c => c.company) }
    }
    const registry = createCompanySourceService({ getDb: async () => new FakeDb() }).listRegistry().filter(c => c.enabled).map(c => c.company)
    const s0 = await orderOf(0); const s0b = await orderOf(0); const s1 = await orderOf(1); const s2 = await orderOf(2)
    const n = registry.length
    const rotated = (list, by) => [...list.slice(by % n), ...list.slice(0, by % n)]
    assert(s0.started.length === n && new Set(s0.started).size === n && [...s0.started].sort().join() === [...registry].sort().join(), `D3: every enabled company (${n}) is started exactly once`)
    assert(s0.started.join() === s0b.started.join(), 'D3: within one 3-hour slot the order is the same (deterministic)')
    assert(s1.started.join() !== s0.started.join() && s2.started.join() !== s1.started.join() && s1.started.join() === rotated(s0.started, 7).join() && s2.started.join() === rotated(s1.started, 7).join(), 'D3: the next slot starts the queue 7 places further on (a rotation: nobody is dropped or doubled)')
    assert(s0.reported.join() === registry.join() && s1.reported.join() === registry.join(), 'D3: whatever the start order, results are still reported in registry order')
    Date.now = originalNow
  }

  // ---- memory: a 2,000-listing company holds one page, its known map and at most one budget of details ----
  {
    let gc = null
    try { v8.setFlagsFromString('--expose-gc'); gc = vm.runInNewContext('gc') } catch { gc = null }
    if (!gc) console.log('skip — C9: this Node cannot expose gc; the heap assertion is skipped')
    else {
      const N = 2000
      const rows = recent(N, { spanDays: 58 })
      const known = knownWd(rows, r => Number(r.id.slice(1)) >= 150) // 1,850 stored, 150 new at the top
      const bigDetail = 'x'.repeat(20_000)
      const f = fakeWorkday(rows)
      let peak = 0
      const sample = () => { const h = process.memoryUsage().heapUsed; if (h > peak) peak = h }
      global.fetch = async (url, opts) => { sample(); const res = await f.handler(url, opts); if (opts?.method !== 'POST') { const body = await res.json(); body.jobPostingInfo.jobDescription = bigDetail + body.jobPostingInfo.jobReqId; return { ...res, json: async () => body } } return res }
      gc(); gc()
      const base = process.memoryUsage().heapUsed
      peak = base
      const r = await workdayAdapter.fetchJobs({ companyName: 'Big', careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, knownJobs: known, limits: L({ workdayDetailBudget: 150, workdayMaxListings: 2000 }) } })
      sample()
      const grew = (peak - base) / (1024 * 1024)
      assert(r.jobs.length === 150 && r.meta.seen_ids.length === 1850 && r.meta.complete === true && r.meta.list_pages === 100, 'C9: 2,000 listings, 1,850 stored: 150 fetched, 1,850 seen, 100 pages, complete')
      assert(grew < 25, `C9: the heap grew by ${grew.toFixed(1)} MB at its peak for a 2,000-listing company (limit 25 MB; buffering every listing's 20 KB detail would take 40 MB)`)
      assert(f.calls.maxInFlight <= 4, `C9: at most the configured number of detail calls were in flight (${f.calls.maxInFlight})`)
    }
  }
} finally {
  global.fetch = originalFetch
  Date.now = originalNow
  for (const k of ['COMPANY_SOURCE_RUN_DEADLINE_MS', 'JOB_STORE_MAX_ROWS', 'WORKDAY_DETAIL_BUDGET_PER_RUN', 'SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN']) delete process.env[k]
}

console.log(`\n${passed} passed, ${failures} failed`)
if (failures) process.exit(1)
