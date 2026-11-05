#!/usr/bin/env node
// Nov 2026 -- "only India, Australia, the UK and the UAE for now" in the two connectors that page a whole careers list: Workday and
// SmartRecruiters (services/jobs/sources/adapters/workday.adapter.js, smartrecruiters.adapter.js; the service side is in
// company-source.service.js ingestOne(); the rule itself is tested in tests/jobs/job-region-policy.mjs).
//
// Why these two are special: they cost one DETAIL call per role, and those calls are the expensive part of a pull (a shared budget of
// 2,500 per run). The list entry already says where a role is, so a role of another country is skipped BEFORE its detail call.
//
//   A. Workday adapter        -- skips only roles whose list entry is judged 'out' (never "Remote", never "2 Locations", never an unreadable
//                                name); no detail call, no budget, no storage-guard slot; a stored role of another country is not "seen" again;
//                                the early stop at the 60-day line keeps working in a list that is mostly other countries
//   B. SmartRecruiters adapter-- the structured country code decides first, the written place second; a missing code falls back to the text;
//                                an old role of another country is "too old", not "region skipped"
//   C. the service            -- the adapters get the rule from the service; the board size counts the skipped roles (so the closure rule's
//                                sanity checks are unchanged); a stored role of another country is neither touched nor re-stored and closes
//                                after two complete pulls; a role whose DETAIL names another country is dropped by the service
//
// Fully offline: every network call is a stubbed global.fetch (tests/_support/fake-ats.mjs), every Mongo call an in-memory fake.
// Run with: node tests/jobs/company-source-region-paging.mjs

// Read once at module load by the modules below -- set BEFORE they are imported (see company-source-paging.mjs).
process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
process.env.COMPANY_SOURCE_INGEST_CONCURRENCY = '1'
process.env.COMPANY_SOURCE_DETAIL_CONCURRENCY = '4'
const savedRegions = process.env.JOB_REGIONS
const savedKeep = process.env.JOB_REGIONS_KEEP_UNPLACED
delete process.env.JOB_REGIONS
delete process.env.JOB_REGIONS_KEEP_UNPLACED

const { workdayAdapter } = await import('../../services/jobs/sources/adapters/workday.adapter.js')
const { smartrecruitersAdapter } = await import('../../services/jobs/sources/adapters/smartrecruiters.adapter.js')
const { resolveRunLimits } = await import('../../services/jobs/sources/listing-window.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const { resolveRegionConfig } = await import('../../services/jobs/sources/job-region-policy.js')
const { FakeDb } = await import('../_support/fake-mongo.mjs')
const { NOW, isoAgo, fakeWorkday, fakeSr, recent, old } = await import('../_support/fake-ats.mjs')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const originalFetch = global.fetch
const RUNS = n => Array.from({ length: n }, (_, i) => i)
const L = (o = {}) => ({ ...resolveRunLimits({}), ...o })
const REGION = resolveRegionConfig({}) // India, Australia, the UK, the UAE
const REGION_OFF = resolveRegionConfig({ JOB_REGIONS: 'ALL' })
const idsOf = jobs => jobs.map(j => j.source_job_id)
const startsWith = (list, prefix) => list.filter(id => id.startsWith(prefix)).length

const wdCompany = { company: 'FakeWd', tenant: 'fakewd', wd_shard: 'wd5', site_name: 'Careers', careers_url: 'https://fakewd.example/careers', source_identifier: 'fakewd', ats_provider: 'workday', ingestion_adapter: 'workday', enabled: true }
const srCompany = { company: 'FakeSr', source_identifier: 'FakeSr', careers_url: 'https://fakesr.example', ats_provider: 'smartrecruiters', ingestion_adapter: 'smartrecruiters', enabled: true }
const wdSource = 'direct:workday:fakewd/Careers'
const srSource = 'direct:smartrecruiters:FakeSr'

async function wd(rows, { ctx = {}, fake: fakeOpts = {} } = {}) {
  const f = fakeWorkday(rows, fakeOpts)
  global.fetch = f.handler
  const out = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L({ workdayDetailBudget: 100000 }), ...ctx } })
  return { ...out, calls: f.calls }
}
async function sr(rows, { ctx = {}, fake: fakeOpts = {} } = {}) {
  const f = fakeSr(rows, fakeOpts)
  global.fetch = f.handler
  const out = await smartrecruitersAdapter.fetchJobs({ sourceIdentifier: srCompany.source_identifier, companyName: srCompany.company, careersUrl: srCompany.careers_url, ctx: { nowMs: NOW, limits: L({ smartrecruitersDetailBudget: 100000 }), ...ctx } })
  return { ...out, calls: f.calls }
}
const knownWd = (rows, pick = () => true) => new Map(rows.filter(pick).map(r => [r.id, { title: r.title || `Role ${r.id}`, location: r.loc || 'Austin, TX', posted_at: isoAgo(r.age), date_unknown: false, detail_ok: true }]))

try {
  // ================================================================ A. the Workday adapter
  console.log('\n--- A. Workday adapter ---')
  const LOC = { in: 'Pune, Maharashtra, India', us: 'Austin, TX', two: '2 Locations', remote: 'Remote' }
  const KINDS = ['in', 'us', 'two', 'remote', 'us', 'in']
  const mixed30 = RUNS(30).map(k => { const kind = KINDS[k % 6]; return { id: `${kind}${k}`, age: k, loc: LOC[kind] } }) // 10 in, 10 us, 5 "2 Locations", 5 Remote
  {
    // A1. what is skipped and what is not
    const r = await wd(mixed30, { ctx: { regionConfig: REGION } })
    const got = idsOf(r.jobs)
    assert(r.jobs.length === 20 && startsWith(got, 'us') === 0 && startsWith(got, 'in') === 10 && startsWith(got, 'two') === 5 && startsWith(got, 'remote') === 5, 'A1: of 30 listed roles the 10 listed in Austin, TX are skipped; India, "Remote" and "2 Locations" (a place the list cannot tell) go on to their detail call')
    assert(r.calls.detail.length === 20 && r.calls.detail.every(id => !id.startsWith('us')), 'A1: no detail call is made for a role listed in another country')
    assert(r.meta.region_skipped === 10 && r.meta.listings_seen === 30 && r.meta.complete === true && r.meta.details_fetched === 20, 'A1: meta says so: 10 region_skipped, 30 listings seen, still a COMPLETE list (the closure rule may rely on it)')
  }
  {
    // A2. no rule, or a rule that is off, filters nothing
    const none = await wd(mixed30)
    assert(none.jobs.length === 30 && none.meta.region_skipped === 0 && none.calls.detail.length === 30, 'A2: a call without a region rule (the adapter on its own) filters nothing')
    const off = await wd(mixed30, { ctx: { regionConfig: REGION_OFF } })
    assert(off.jobs.length === 30 && off.meta.region_skipped === 0, 'A2: a rule that is switched off (JOB_REGIONS=ALL) filters nothing')
    const narrow = await wd(mixed30, { ctx: { regionConfig: resolveRegionConfig({ JOB_REGIONS: 'AU' }) } })
    assert(narrow.meta.region_skipped === 20 && startsWith(idsOf(narrow.jobs), 'in') === 0, 'A2: with only Australia on, the roles listed in India are skipped as well (20 skipped)')
    const strict = await wd(mixed30, { ctx: { regionConfig: resolveRegionConfig({ JOB_REGIONS_KEEP_UNPLACED: 'off' }) } })
    assert(strict.jobs.length === 20 && startsWith(idsOf(strict.jobs), 'remote') === 5, 'A2: the adapter skips only roles judged "out": "Remote" still goes to its detail call even when the service will drop unplaced roles (the service decides, with the detail in hand)')
  }
  {
    // A3. stored roles
    const known = knownWd(mixed30, r => r.id.startsWith('in') || r.id.startsWith('us'))
    const r = await wd(mixed30, { ctx: { regionConfig: REGION, knownJobs: known } })
    assert(r.meta.seen_ids.length === 10 && r.meta.seen_ids.every(id => id.startsWith('in')), 'A3: a stored role of another country that is listed again unchanged is NOT put in seen_ids (it is not refreshed): the 10 stored roles of India are, the 10 of the US are not')
    assert(r.meta.details_skipped === 10 && r.meta.region_skipped === 10 && r.jobs.length === 10 && r.calls.detail.length === 10, 'A3: stored India roles cost no detail call, stored US roles cost none either and count as region_skipped; the 10 unknown roles are fetched')
    const plain = await wd(mixed30, { ctx: { knownJobs: known } })
    assert(plain.meta.seen_ids.length === 20 && plain.meta.region_skipped === 0, 'A3: without the rule all 20 stored roles are seen (the behaviour before the update)')
  }
  {
    // A4. "2 Locations": the list entry cannot say, so the adapter cannot skip (the service judges the stored or the detailed place)
    const rows = [
      { id: 'c1', age: 3, listLoc: '2 Locations', detailLoc: 'Austin, TX' }, // stored as Austin, TX
      { id: 'c2', age: 4, listLoc: '2 Locations', detailLoc: 'Austin, TX' }, // new
    ]
    const known = new Map([['c1', { title: 'Role c1', location: 'Austin, TX', posted_at: isoAgo(3), date_unknown: false, detail_ok: true }]])
    const r = await wd(rows, { ctx: { regionConfig: REGION, knownJobs: known } })
    assert(r.meta.seen_ids.join() === 'c1' && r.meta.region_skipped === 0, 'A4: a stored role whose list entry says "2 Locations" is still reported as seen by the adapter (it cannot tell; the service will not touch it, see C2)')
    assert(r.jobs.length === 1 && r.jobs[0].source_job_id === 'c2' && r.calls.detail.join() === 'c2', 'A4: a new role listed as "2 Locations" is fetched and handed to the service, which judges its detail place')
  }
  {
    // A5. other countries' roles take no part of the detail budget
    const rows = [...RUNS(20).map(i => ({ id: `us${i}`, age: i, loc: LOC.us })), ...RUNS(10).map(i => ({ id: `in${i}`, age: 20 + i, loc: LOC.in }))]
    const on = await wd(rows, { ctx: { regionConfig: REGION, limits: L({ workdayDetailBudget: 5 }) } })
    assert(on.meta.details_fetched === 5 && idsOf(on.jobs).every(id => id.startsWith('in')) && on.meta.details_deferred === 5 && on.meta.region_skipped === 20, 'A5: a budget of 5 detail calls goes to roles of India (5 fetched, 5 deferred), none of it to the 20 US roles that are listed first')
    const off = await wd(rows, { ctx: { limits: L({ workdayDetailBudget: 5 }) } })
    assert(off.meta.details_fetched === 5 && idsOf(off.jobs).every(id => id.startsWith('us')) && startsWith(idsOf(off.jobs), 'in') === 0, 'A5: (without the rule the same budget is spent on the US roles listed first and no role of India is fetched)')
  }
  {
    // A6. other countries' roles take no slot of the storage guard
    const rows = [...RUNS(20).map(i => ({ id: `us${i}`, age: i, loc: LOC.us })), ...RUNS(5).map(i => ({ id: `in${i}`, age: 20 + i, loc: LOC.in }))]
    let asked = 0, allowed = 3
    const on = await wd(rows, { ctx: { regionConfig: REGION, canAddNew: () => { asked++; return allowed-- > 0 } } })
    assert(asked === 5 && on.jobs.length === 3 && idsOf(on.jobs).every(id => id.startsWith('in')) && on.meta.refused_storage_cap === 2, 'A6: the storage guard is asked about the 5 roles of India only: 3 allowed, 2 refused; the US roles never take a slot')
  }
  {
    // A7. the early stop at the 60-day line keeps working in a list that is mostly other countries
    // 100 roles inside the window, then 200 older ones, newest first; one role in ten is listed in India, the rest in Austin, TX.
    const rows = [...recent(100, { prefix: 'A', spanDays: 55 }), ...old(200, { prefix: 'B', start: 70 })].map((r, i) => ({ ...r, loc: i % 10 === 0 ? LOC.in : LOC.us }))
    const base = await wd(rows, { ctx: { regionConfig: REGION_OFF } })
    assert(base.meta.stopped_early === true && base.meta.complete === true && base.meta.list_pages < 15, 'A7: (baseline) with the rule off the pull stops early at the 60-day line and does not page the whole list of 15 pages')
    const on = await wd(rows, { ctx: { regionConfig: REGION } })
    const inRegionTotal = startsWith(idsOf(on.jobs), 'A') + startsWith(idsOf(on.jobs), 'B')
    assert(on.meta.stopped_early === true && on.meta.complete === true, 'A7: with the rule on the pull STILL stops early at the 60-day line (roles of other countries have no exact date to show, and must not cancel the run of old roles of India that proves the line is behind us)')
    assert(on.meta.list_pages < 15, `A7: ...and it does not page the whole list (${on.meta.list_pages} of 15 pages)`)
    assert(on.meta.details_fetched < 30 && inRegionTotal === on.meta.details_fetched, `A7: ...nor fetch the detail of every old role of India down the list every hour (${on.meta.details_fetched} fetched, of 30 listed in India)`)
    assert(on.meta.region_skipped > 0 && on.calls.detail.filter(id => id.startsWith('B')).length < 10, 'A7: the old roles of India it did fetch are only the few that prove the line')
  }
  {
    // A8. deferred mode (the detail budget is spent): a page made only of roles of other countries is not "the end of the stored part"
    const rows = [
      ...RUNS(19).map(i => ({ id: `k${i}`, age: i * 0.5, loc: LOC.in })),            // page 1: 19 stored roles of India...
      { id: 'new1', age: 9.7, loc: LOC.in },                                          // ...and one new role (no budget for its detail: deferred mode starts)
      ...RUNS(20).map(i => ({ id: `us${i}`, age: 10 + i * 0.1, loc: LOC.us })),       // page 2: 20 roles of the US, none of them stored
      ...RUNS(20).map(i => ({ id: `m${i}`, age: 13 + i * 0.5, loc: LOC.in })),        // page 3: 20 more stored roles of India
    ]
    const known = knownWd(rows, r => r.id.startsWith('k') || r.id.startsWith('m'))
    const r = await wd(rows, { ctx: { regionConfig: REGION, knownJobs: known, limits: L({ workdayDetailBudget: 0 }) } })
    assert(r.meta.seen_ids.length === 39 && r.meta.region_skipped === 20 && r.meta.details_deferred === 1, 'A8: in deferred mode the pull goes on through a page of 20 US roles and still sees the 20 stored roles of India behind it (39 seen, 1 deferred)')
  }
  {
    // A9. a stored role of another country still gives the window tracker its exact date
    const rows = [...recent(100, { prefix: 'A', spanDays: 55 }), ...old(200, { prefix: 'B', start: 70 })].map((r, i) => ({ ...r, loc: r.id.startsWith('A') && i % 10 === 0 ? LOC.in : LOC.us })) // every old role is in the US
    const stored = await wd(rows, { ctx: { regionConfig: REGION, knownJobs: knownWd(rows) } })
    assert(stored.meta.stopped_early === true && stored.meta.list_pages < 15 && stored.meta.details_fetched === 0 && stored.meta.complete === true, `A9: when the old US roles are stored (with real dates) they prove the 60-day line: the pull stops early (${stored.meta.list_pages} of 15 pages), no detail call`)
    // Known limitation, written down: with no old role of ours to show a date and none stored, nothing proves the line, so the list is read to its end
    // (list pages only: not one detail call is made for a role of another country, and the old roles of India are what is fetched).
    const lonely = await wd(rows, { ctx: { regionConfig: REGION } })
    assert(lonely.meta.complete === true && lonely.meta.details_fetched === 10 && lonely.calls.detail.every(id => id.startsWith('A')), 'A9: with nothing to prove the line the list is paged to its end: complete, and the only detail calls are the 10 in-window roles of India')
  }
  {
    // A10. a recent role of another country among the old ones still shows that the list is not in date order
    const rows = [...recent(100, { prefix: 'A', spanDays: 55 }), ...old(200, { prefix: 'B', start: 70 })].map((r, i) => ({ ...r, loc: i % 10 === 0 ? LOC.in : LOC.us }))
    rows[105] = { ...rows[105], age: 1, loc: LOC.us } // a role of the US posted yesterday, listed among the old ones: the order cannot be trusted
    rows[230] = { ...rows[230], age: 2, loc: LOC.in } // and a role of India posted two days ago, far down, on a page the early stop would never sample
    const r = await wd(rows, { ctx: { regionConfig: REGION } })
    assert(r.meta.stopped_early === false && r.meta.complete === true && r.meta.ordered === false && idsOf(r.jobs).includes('B130'), 'A10: the pull does not stop early on a list it cannot trust, and so it finds the recent role of India at the bottom')
  }

  // ================================================================ B. the SmartRecruiters adapter
  console.log('\n--- B. SmartRecruiters adapter ---')
  {
    // B1. the structured country code decides
    const codes = ['in', 'gb', 'ae', 'au', 'us', 'de', 'fr', 'us', 'in', 'us', 'sg', 'ca']
    const rows = codes.map((country, i) => ({ id: `s${i}`, age: i, country, city: `City${i}`, fullLocation: `City${i}, ${country}` }))
    const r = await sr(rows, { ctx: { regionConfig: REGION } })
    assert(r.jobs.length === 5 && idsOf(r.jobs).join() === 's0,s1,s2,s3,s8', 'B1: of 12 roles the ones coded in, gb, ae, au (5) are fetched; us, de, fr, sg, ca (7) are skipped')
    assert(r.calls.detail.length === 5 && r.meta.region_skipped === 7 && r.meta.complete === true, 'B1: only 5 detail calls; 7 region_skipped; the list is complete')
    const none = await sr(rows)
    assert(none.jobs.length === 12 && none.meta.region_skipped === 0, 'B1: without a rule nothing is skipped')
    const off = await sr(rows, { ctx: { regionConfig: REGION_OFF } })
    assert(off.jobs.length === 12 && off.meta.region_skipped === 0, 'B1: with the rule switched off nothing is skipped')
  }
  {
    // B2. no usable code: the written place decides, and what it cannot judge is not skipped
    const rows = [
      { id: 'n1', age: 1, country: '', fullLocation: 'Austin, TX' },             // out by text -> skipped
      { id: 'n2', age: 2, country: '', fullLocation: 'Pune, India' },           // in by text
      { id: 'n3', age: 3, country: '', fullLocation: 'Building 5, Tech Park' },  // cannot be judged -> fetched
      { id: 'n4', age: 4, location: {} },                                         // no place at all -> fetched
      { id: 'n5', age: 5, country: 'xx', fullLocation: 'Dublin, Ireland' },     // unreadable code, text says Ireland -> skipped
      { id: 'n6', age: 6, country: undefined, fullLocation: 'Remote' },          // "Remote": no place -> fetched
    ]
    const r = await sr(rows, { ctx: { regionConfig: REGION } })
    assert(idsOf(r.jobs).join() === 'n2,n3,n4,n6' && r.meta.region_skipped === 2, 'B2: with no usable code the written place decides: Austin and Dublin are skipped; Pune, an unreadable place, no place and "Remote" are fetched (the service judges those with the detail)')
  }
  {
    // B3. the code beats the text, and any case or length of code is read
    const rows = [
      { id: 'k1', age: 1, country: 'in', fullLocation: 'Austin, TX' },        // the code says India: fetched
      { id: 'k2', age: 2, country: 'us', fullLocation: 'Bengaluru, India' },  // the code says US: skipped
      { id: 'k3', age: 3, country: 'IND', fullLocation: 'x' },
      { id: 'k4', age: 4, country: 'Gb', fullLocation: 'x' },
      { id: 'k5', age: 5, country: 'ARE', fullLocation: 'x' },
      { id: 'k6', age: 6, country: 'aus', fullLocation: 'x' },
      { id: 'k7', age: 7, country: 'usa', fullLocation: 'x' },
    ]
    const r = await sr(rows, { ctx: { regionConfig: REGION } })
    assert(idsOf(r.jobs).join() === 'k1,k3,k4,k5,k6' && r.meta.region_skipped === 2, 'B3: the structured code decides first (in beats "Austin, TX", us beats "Bengaluru, India"); IND, Gb, ARE and aus are read; usa is skipped')
    const only = await sr(rows, { ctx: { regionConfig: resolveRegionConfig({ JOB_REGIONS: 'IN' }) } })
    assert(idsOf(only.jobs).join() === 'k1,k3', 'B3: with only India on: just the in and IND roles')
  }
  {
    // B4. an old role of another country is "too old", not "region skipped"
    const rows = [
      ...RUNS(3).map(i => ({ id: `u${i}`, age: i, country: 'us', fullLocation: 'Austin, TX' })),
      ...RUNS(2).map(i => ({ id: `i${i}`, age: 5 + i, country: 'in', fullLocation: 'Pune, India' })),
      ...RUNS(3).map(i => ({ id: `o${i}`, age: 70 + i, country: 'us', fullLocation: 'Austin, TX' })),
    ]
    const r = await sr(rows, { ctx: { regionConfig: REGION } })
    assert(r.meta.region_skipped === 3 && r.meta.listings_too_old === 3 && idsOf(r.jobs).join() === 'i0,i1', 'B4: 3 roles inside the window in the US are region_skipped, 3 roles older than the window are listings_too_old (not counted twice), the 2 roles of India are fetched')
  }
  {
    // B5. budget and storage guard
    const rows = [...RUNS(20).map(i => ({ id: `u${i}`, age: i, country: 'us' })), ...RUNS(10).map(i => ({ id: `i${i}`, age: 20 + i, country: 'in', city: 'Pune' }))]
    const on = await sr(rows, { ctx: { regionConfig: REGION, limits: L({ smartrecruitersDetailBudget: 5 }) } })
    assert(on.meta.details_fetched === 5 && idsOf(on.jobs).every(id => id.startsWith('i')) && on.meta.details_deferred === 5 && on.meta.region_skipped === 20, 'B5: a budget of 5 detail calls goes to roles of India; none is spent on the 20 US roles listed first')
    let asked = 0, allowed = 3
    const g = await sr(rows, { ctx: { regionConfig: REGION, canAddNew: () => { asked++; return allowed-- > 0 } } })
    assert(asked === 10 && g.jobs.length === 3 && g.meta.refused_storage_cap === 7, 'B5: the storage guard is asked about the 10 roles of India only: 3 allowed, 7 refused')
  }
  {
    // B6. the list carries real dates, so the early stop is exactly as before
    const rows = [...recent(100, { prefix: 'A', spanDays: 55 }), ...old(500, { prefix: 'B', start: 70 })].map((r, i) => ({ ...r, country: i % 10 === 0 ? 'in' : 'us', city: 'X' }))
    const base = await sr(rows, { ctx: { regionConfig: REGION_OFF } })
    const on = await sr(rows, { ctx: { regionConfig: REGION } })
    assert(base.meta.stopped_early === true && on.meta.stopped_early === true && on.meta.list_pages === base.meta.list_pages, `B6: the pull stops at the 60-day line with the rule on exactly as with it off (${on.meta.list_pages} list pages both ways)`)
    assert(on.meta.complete === true && on.meta.region_skipped > 0, 'B6: and it is complete')
  }
  {
    // B7. deferred mode (the detail budget is spent): a page made only of roles of other countries is not "the end of the stored part"
    const rows = [
      ...RUNS(99).map(i => ({ id: `k${i}`, age: i * 0.05, country: 'in', city: 'Pune' })),   // page 1 (100 per page): 99 stored roles of India...
      { id: 'new1', age: 5, country: 'in', city: 'Pune' },                                      // ...and one new role (no budget: deferred mode starts)
      ...RUNS(100).map(i => ({ id: `us${i}`, age: 6 + i * 0.05, country: 'us' })),               // page 2: 100 roles of the US
      ...RUNS(50).map(i => ({ id: `m${i}`, age: 12 + i * 0.1, country: 'in', city: 'Pune' })),   // page 3: 50 more stored roles of India
    ]
    const known = new Map(rows.filter(r => r.id.startsWith('k') || r.id.startsWith('m')).map(r => [r.id, { title: `Role ${r.id}`, location: `Pune, BE, in`, posted_at: isoAgo(r.age), date_unknown: false, detail_ok: true }]))
    const r = await sr(rows, { ctx: { regionConfig: REGION, knownJobs: known, limits: L({ smartrecruitersDetailBudget: 0 }) } })
    assert(r.meta.seen_ids.length === 149 && r.meta.region_skipped === 100 && r.meta.details_deferred === 1, 'B7: in deferred mode the pull goes on through a page of 100 US roles and still sees the 50 stored roles of India behind it (149 seen, 1 deferred)')
  }

  // ================================================================ C. the service
  console.log('\n--- C. the service: board size, closure, stored roles ---')
  const REAL = Date.now() // service-level scenarios use the real clock (the service stamps `new Date()`); ages are relative to it
  const svcRows = rows => rows.map(r => ({ ...r, now: REAL }))
  const JOBS = 'ingested_company_jobs'
  const SYNC = 'company_source_sync_state'
  const makeSvc = db => createCompanySourceService({ getDb: async () => db, log: () => {} })
  const stored = (db, source) => db.collection(JOBS).docs.filter(d => !source || d.source === source)
  const byId = (db, source) => new Map(stored(db, source).map(d => [d.source_job_id, d]))
  const tick = () => new Promise(r => setTimeout(r, 4)) // so that two pulls never share a millisecond
  const board30 = RUNS(30).map(k => ({ id: `${k % 6 === 0 ? 'in' : 'us'}${k}`, age: k, loc: k % 6 === 0 ? LOC.in : LOC.us })) // 5 in India, 25 in the US
  {
    // C1. Workday: the store as it is today (roles of every country), then the rule switches on
    process.env.JOB_REGIONS = 'ALL'
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(svcRows(board30)); global.fetch = f.handler
    const p1 = await svc.ingestOne(wdCompany)
    assert(p1.ok && p1.job_count === 30 && stored(db, wdSource).length === 30 && p1.jobs_skipped_out_of_region === 0, 'C1: pull 1 (rule off, as before the update): all 30 roles are stored')
    const snap = new Map([...byId(db, wdSource)].map(([k, d]) => [k, d.last_seen_at]))
    delete process.env.JOB_REGIONS // the update ships
    await tick()
    const detailCalls = f.calls.detail.length
    const p2 = await svc.ingestOne(wdCompany)
    assert(p2.ok && !p2.partial && p2.jobs_on_board === 30 && p2.jobs_skipped_out_of_region === 25 && p2.job_count === 5, 'C1: pull 2 (rule on): the board still lists 30 roles, 25 are left out, the 5 of India are kept')
    assert(f.calls.detail.length === detailCalls && p2.details_fetched === 0 && p2.details_skipped === 5, 'C1: no detail call at all (the 5 stored roles are known and unchanged, the 25 of the US are not looked at)')
    assert(p2.jobs_closed === 0 && p2.closure_skipped === undefined && p2.jobs_rewritten === 0, 'C1: nothing closed yet, nothing rewritten, and the sharp-drop check does not hold the pull back')
    const after2 = byId(db, wdSource)
    assert([...after2].filter(([k]) => k.startsWith('us')).every(([k, d]) => d.last_seen_at === snap.get(k)) && [...after2].filter(([k]) => k.startsWith('in')).every(([k, d]) => d.last_seen_at > snap.get(k)), 'C1: the 25 stored US roles are NOT refreshed (last_seen_at stays), the 5 roles of India are')
    await tick()
    const p3 = await svc.ingestOne(wdCompany)
    assert(p3.ok && p3.jobs_closed === 25 && p3.closure_skipped === undefined, 'C1: pull 3: the 25 roles missing from two complete pulls in a row close, with no sharp-drop hold-back (the board is counted before the filter)')
    const after3 = byId(db, wdSource)
    assert([...after3].filter(([k]) => k.startsWith('us')).every(([, d]) => d.status === 'stale') && [...after3].filter(([k]) => k.startsWith('in')).every(([, d]) => d.status === 'active'), 'C1: all 25 US roles are stale, the 5 roles of India stay active')
    assert((await svc.getActiveJobs({})).length === 5, 'C1: only the 5 roles of India are shown')
  }
  {
    // C2. "2 Locations": a stored role of another country that the list cannot place is not touched either
    const db = new FakeDb(); const svc = makeSvc(db)
    process.env.JOB_REGIONS = 'ALL'
    global.fetch = fakeWorkday(svcRows([{ id: 'c1', age: 3, loc: 'Austin, TX' }, { id: 'c2', age: 4, loc: 'Pune, India' }])).handler
    await svc.ingestOne(wdCompany)
    const before = byId(db, wdSource).get('c1').last_seen_at
    delete process.env.JOB_REGIONS
    await tick()
    const f = fakeWorkday(svcRows([{ id: 'c1', age: 3, listLoc: '2 Locations', detailLoc: 'Austin, TX' }, { id: 'c2', age: 4, loc: 'Pune, India' }])); global.fetch = f.handler
    const r = await svc.ingestOne(wdCompany)
    assert(r.ok && f.calls.detail.length === 0 && r.jobs_skipped_out_of_region === 1 && r.job_count === 1 && r.jobs_on_board === 2, 'C2: the list says "2 Locations" for a role stored as Austin, TX: no detail call, the service counts it as left out, only the role of India is touched, the board is 2')
    assert(byId(db, wdSource).get('c1').last_seen_at === before && byId(db, wdSource).get('c1').status === 'active', 'C2: its row is not refreshed (it will age out like any role of another country)')
  }
  {
    // C3. a NEW role whose list entry says "2 Locations": the service judges the place of its detail
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(svcRows([
      { id: 'n1', age: 2, listLoc: '2 Locations', detailLoc: 'Austin, TX' },
      { id: 'n2', age: 3, listLoc: '2 Locations', detailLoc: 'Pune, India' },
    ])); global.fetch = f.handler
    const r = await svc.ingestOne(wdCompany)
    assert(r.ok && r.details_fetched === 2 && r.job_count === 1 && r.jobs_skipped_out_of_region === 1 && r.jobs_on_board === 2, 'C3: both roles are fetched, the one whose detail says Austin, TX is dropped by the service, the one in Pune is kept; the board is 2')
    assert([...byId(db, wdSource).keys()].join() === 'n2', 'C3: only the role in Pune is stored')
  }
  {
    // C4. SmartRecruiters through the service: the same road
    process.env.JOB_REGIONS = 'ALL'
    const db = new FakeDb(); const svc = makeSvc(db)
    const rows = RUNS(30).map(k => ({ id: `${k % 6 === 0 ? 'in' : 'us'}${k}`, age: k, country: k % 6 === 0 ? 'in' : 'us', city: k % 6 === 0 ? 'Pune' : 'Austin', now: REAL }))
    const f = fakeSr(rows); global.fetch = f.handler
    const p1 = await svc.ingestOne(srCompany)
    assert(p1.ok && p1.job_count === 30 && stored(db, srSource).length === 30, 'C4: SmartRecruiters pull 1 (rule off): all 30 roles are stored')
    delete process.env.JOB_REGIONS
    await tick()
    const calls = f.calls.detail.length
    const p2 = await svc.ingestOne(srCompany)
    assert(p2.ok && p2.jobs_on_board === 30 && p2.jobs_skipped_out_of_region === 25 && p2.job_count === 5 && f.calls.detail.length === calls && p2.closure_skipped === undefined, 'C4: pull 2 (rule on): board 30, 25 left out, 5 kept, no detail call, no hold-back')
    await tick()
    const p3 = await svc.ingestOne(srCompany)
    assert(p3.ok && p3.jobs_closed === 25 && byId(db, srSource).get('us1').status === 'stale' && byId(db, srSource).get('in0').status === 'active', 'C4: pull 3: the 25 roles of other countries close, the 5 of India stay')
    // a role with no code whose written place is another country is skipped at the list level too
    const rows2 = [{ id: 'z1', age: 1, country: '', fullLocation: 'Austin, TX', now: REAL }, { id: 'z2', age: 2, country: '', fullLocation: 'Pune, India', now: REAL }]
    const db2 = new FakeDb(); const svc2 = makeSvc(db2)
    const f2 = fakeSr(rows2); global.fetch = f2.handler
    const q = await svc2.ingestOne(srCompany)
    assert(q.ok && f2.calls.detail.join() === 'z2' && q.job_count === 1 && q.jobs_skipped_out_of_region === 1, 'C4: with no country code the written place decides: Austin, TX is skipped before its detail call, Pune is fetched and stored')
  }
  {
    // C5. a board that really collapses is still a sharp drop (the sanity check is not weakened)
    process.env.JOB_REGIONS = 'ALL'
    const db = new FakeDb(); const svc = makeSvc(db)
    global.fetch = fakeWorkday(svcRows(board30)).handler
    await svc.ingestOne(wdCompany)
    delete process.env.JOB_REGIONS
    await tick(); await svc.ingestOne(wdCompany)
    await tick()
    global.fetch = fakeWorkday(svcRows(board30.filter(r => r.id.startsWith('in')))).handler // only the 5 roles of India are listed any more
    const drop = await svc.ingestOne(wdCompany)
    assert(drop.ok && drop.closure_skipped === 'sharp_drop' && drop.jobs_closed === 0 && stored(db, wdSource).every(d => d.status === 'active'), 'C5: a Workday board that falls from 30 listed roles to 5 is a sharp drop even with the rule on: nothing closes that pull')
  }

  // ================================================================ D. a role dropped AFTER its detail call is remembered
  console.log('\n--- D. roles dropped after their detail call are remembered (no repeat detail calls every hour) ---')
  // The reviewer's reproduction (5 Nov 2026): a list entry that cannot be judged ("2 Locations") earns a detail call, the service then drops the
  // role (its detail says Austin, TX), nothing is stored -- so without a memory the next pull fetches the very same roles again, spends the 150
  // per-company detail calls on them every hour, stays "partial" for ever and never reaches the roles of India listed behind them.
  const { createDroppedRoleCache, DROPPED_ROLE_TTL_MS, DROPPED_ROLE_MAX } = await import('../../services/jobs/sources/region-dropped-cache.js')
  const HOUR = 3600 * 1000
  const mystery = n => RUNS(n).map(k => ({ id: `m${k}`, age: 1 + Math.floor(k / 10), listLoc: '2 Locations', detailLoc: 'Austin, TX' }))
  const puneRows = n => RUNS(n).map(k => ({ id: `p${k}`, age: 30 + k, loc: 'Pune, India' }))
  const makeClockSvc = (db, clock) => createCompanySourceService({ getDb: async () => db, log: () => {}, regionDroppedOptions: { now: () => clock.t } })
  {
    // D1. Workday: 200 unjudgeable roles that turn out to be Austin, then 3 roles in Pune
    const db = new FakeDb(); const clock = { t: 1_000_000 }; const svc = makeClockSvc(db, clock)
    const f = fakeWorkday(svcRows([...mystery(200), ...puneRows(3)])); global.fetch = f.handler
    const pulls = []
    for (let n = 1; n <= 4; n++) { const before = f.calls.detail.length; const r = await svc.ingestOne(wdCompany); pulls.push({ r, calls: f.calls.detail.length - before }); await tick() }
    const [p1, p2, p3, p4] = pulls
    assert(p1.r.details_fetched === 150 && p1.calls === 150 && p1.r.partial === 'detail_budget' && p1.r.job_count === 0, 'D1: pull 1 spends the 150 detail calls of the company on 150 of the unjudgeable roles; all are dropped; the pull is partial')
    assert(p2.calls === 53 && p2.r.details_fetched === 53 && !p2.r.partial && p2.r.job_count === 3, `D1: pull 2 does NOT fetch those 150 again: 50 more unjudgeable roles and the 3 roles of Pune are fetched (${p2.calls} calls), the list is complete, the 3 roles of Pune are stored`)
    assert(p3.calls === 0 && p3.r.details_fetched === 0 && !p3.r.partial && p3.r.job_count === 3, 'D1: pull 3 makes no detail call at all (200 remembered, 3 stored roles known and unchanged) and the stored roles are touched')
    assert(p3.r.jobs_on_board === 203 && p3.r.jobs_skipped_out_of_region === 200 && p3.r.closure_skipped === undefined, 'D1: the board still counts all 203 listed roles (200 left out for their country), and the closure rule runs with its checks unchanged')
    assert(p4.calls === 0 && [...byId(db, wdSource).keys()].sort().join() === 'p0,p1,p2', 'D1: and it stays that way: only the 3 roles of Pune are stored, 0 detail calls')
    // after 24 hours the memory has run out: one more round, then the memory is full again
    clock.t += 25 * HOUR
    const before = f.calls.detail.length
    const p5 = await svc.ingestOne(wdCompany)
    assert(f.calls.detail.length - before === 150 && p5.details_fetched === 150 && p5.partial === 'detail_budget', 'D1: after 24 hours the roles are fetched once more (a role can be edited, a place name added to the list): 150 calls, the budget again')
  }
  {
    // D2. a remembered role that is edited is picked up after the memory expires, not before
    const db = new FakeDb(); const clock = { t: 5_000_000 }; const svc = makeClockSvc(db, clock)
    const rowsNow = [{ id: 'e1', age: 2, listLoc: '2 Locations', detailLoc: 'Austin, TX' }, { id: 'e2', age: 3, loc: 'Pune, India' }]
    let f = fakeWorkday(svcRows(rowsNow)); global.fetch = f.handler
    const a = await svc.ingestOne(wdCompany)
    assert(a.details_fetched === 2 && a.job_count === 1 && [...byId(db, wdSource).keys()].join() === 'e2', 'D2: pull 1: e1 is fetched and dropped (Austin, TX), e2 (Pune) is stored')
    await tick()
    f = fakeWorkday(svcRows([{ ...rowsNow[0], detailLoc: 'Mumbai, India' }, rowsNow[1]])); global.fetch = f.handler // the employer moved the role to Mumbai
    clock.t += 2 * HOUR
    const b = await svc.ingestOne(wdCompany)
    assert(f.calls.detail.length === 0 && [...byId(db, wdSource).keys()].join() === 'e2', 'D2: 2 hours later the role is still remembered as dropped: no detail call, not stored yet')
    await tick()
    clock.t += 23 * HOUR
    const c = await svc.ingestOne(wdCompany)
    assert(f.calls.detail.join() === 'e1' && [...byId(db, wdSource).keys()].sort().join() === 'e1,e2', 'D2: after 24 hours it is fetched again, its place is Mumbai now, and it is stored')
    assert(b.ok && c.ok, 'D2: every pull succeeded')
  }
  {
    // D3. SmartRecruiters: the structured country says India, the written place cannot be read -> fetched once, dropped, remembered
    const db = new FakeDb(); const clock = { t: 9_000_000 }; const svc = makeClockSvc(db, clock)
    const rows = [
      { id: 'k1', age: 1, city: 'Corporate Park', region: 'Phase 2', country: 'in', fullLocation: 'Corporate Park Phase 2' },
      { id: 'k2', age: 2, city: 'Pune', region: 'MH', country: 'in', fullLocation: 'Pune, India' },
      { id: 'k3', age: 3, city: 'Austin', region: 'TX', country: 'us', fullLocation: 'Austin, TX' },
    ]
    const f = fakeSr(rows.map(r => ({ ...r, now: REAL }))); global.fetch = f.handler
    const a = await svc.ingestOne(srCompany)
    assert(f.calls.detail.slice().sort().join() === 'k1,k2' && a.job_count === 1 && [...byId(db, srSource).keys()].join() === 'k2', 'D3: pull 1: k1 (code in, unreadable place) and k2 (Pune) are fetched, k3 (code us) is not; only k2 is stored')
    await tick()
    const before = f.calls.detail.length
    const b = await svc.ingestOne(srCompany)
    assert(f.calls.detail.length === before && b.jobs_on_board === 3 && b.jobs_skipped_out_of_region === 2, 'D3: pull 2: no detail call at all (k1 is remembered, k2 is known, k3 is another country); the board is still 3')
  }
  {
    // D4. the memory belongs to ONE company: the same id at another company is not skipped
    const db = new FakeDb(); const clock = { t: 20_000_000 }; const svc = makeClockSvc(db, clock)
    const other = { ...wdCompany, company: 'OtherWd', tenant: 'otherwd', source_identifier: 'otherwd', careers_url: 'https://otherwd.example/careers' }
    const f = fakeWorkday(svcRows([{ id: 'same', age: 2, listLoc: '2 Locations', detailLoc: 'Austin, TX' }])); global.fetch = f.handler
    await svc.ingestOne(wdCompany)
    const g = fakeWorkday(svcRows([{ id: 'same', age: 2, listLoc: '2 Locations', detailLoc: 'Pune, India' }])); global.fetch = g.handler
    const r = await svc.ingestOne(other)
    assert(g.calls.detail.join() === 'same' && r.job_count === 1, 'D4: role "same" is dropped at FakeWd and remembered there; at OtherWd the same id is a different role, it is fetched and stored')
  }
  {
    // D5. the memory itself
    const clock = { t: 1000 }
    const cache = createDroppedRoleCache({ ttlMs: 1000, max: 3, now: () => clock.t })
    assert(DROPPED_ROLE_TTL_MS === 24 * HOUR && DROPPED_ROLE_MAX === 20_000, 'D5: by default a role is remembered for 24 hours, 20,000 roles at most')
    assert(cache.add('a', '1') === true && cache.has('a', '1') === true && cache.has('a', '2') === false && cache.has('b', '1') === false, 'D5: a role is found under its own source and id only')
    assert(cache.has('a', 1) === true, 'D5: ids are compared as text (a number and its string are the same role)')
    const co = cache.forSource('a')
    assert(co.has('1') === true && co.has('2') === false && cache.forSource('b').has('1') === false && Object.isFrozen(co), 'D5: forSource(source) answers for one company and cannot be changed by the adapter')
    assert(cache.add('a', null) === false && cache.add(null, 'x') === false && cache.add('a', '') === false && cache.has('a', null) === false && cache.size === 1, 'D5: a role without an id (or a source) is not remembered and never found')
    clock.t += 999
    assert(cache.has('a', '1') === true, 'D5: still remembered 999 ms later')
    clock.t += 1
    assert(cache.has('a', '1') === false && cache.size === 0, 'D5: gone at its expiry, and removed from the memory')
    for (const id of ['1', '2', '3', '4']) { cache.add('s', id); clock.t += 1 }
    assert(cache.size === 3 && cache.has('s', '1') === false && cache.has('s', '2') === true && cache.has('s', '4') === true, 'D5: at the cap the OLDEST entry goes first')
    cache.add('s', '2'); clock.t += 1; cache.add('s', '5')
    assert(cache.has('s', '2') === true && cache.has('s', '3') === false, 'D5: a role seen again moves to the back of the line with a fresh time (3 went, not 2)')
    clock.t += 10_000; cache.add('s', '9')
    assert(cache.size === 1, 'D5: adding prunes every expired entry')
    cache.clear()
    assert(cache.size === 0 && cache.has('s', '9') === false, 'D5: clear() empties it')
    const odd = createDroppedRoleCache({ ttlMs: -5, max: 0, now: () => 1 })
    assert(odd.add('x', '1') === true && odd.has('x', '1') === true, 'D5: nonsense limits fall back to the defaults instead of breaking the memory')
  }
} finally {
  global.fetch = originalFetch
  if (savedRegions === undefined) delete process.env.JOB_REGIONS; else process.env.JOB_REGIONS = savedRegions
  if (savedKeep === undefined) delete process.env.JOB_REGIONS_KEEP_UNPLACED; else process.env.JOB_REGIONS_KEEP_UNPLACED = savedKeep
}
console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
