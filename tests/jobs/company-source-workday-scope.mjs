#!/usr/bin/env node
// Release 25 -- the Workday country filter, adapter and service (the decision itself is tested in tests/jobs/workday-region-scope.mjs).
//
// The big Workday boards are mostly American, and a pull used to page every role of them (20 per request) before the region rule threw the foreign ones away.
// Now the first (unfiltered) list answer is read for the groups the careers site's own filter offers (Country, Locations), and the list is asked again with
// only the offered countries ticked -- the same request a visitor's browser sends -- so every later page, sentinel page and detail call is about roles we may keep.
//
//   A. country mode      the same roles are stored as without the filter, with far fewer list requests; the request bodies; Release 24 bodies unchanged when it is off
//   B. site mode         ditto for a board with no country filter; roles in several places
//   C. every fall-back   the filter is ignored / refused / fails / returns nothing / is too big / is not worth it / answers a total with no roles / honours only part of what
//                        was ticked / hangs (the half timeout) / meets the run's deadline / names a place the rule misreads: the board is paged in full, same roles, never a failure;
//                        the optional request is sent once even with the helper's retries on; two boards pulled at once never share a filter
//   D. an empty answer   a board with no role of ours: one request, complete, nothing stored, reported as listed-and-left-out
//   E. inside a pull     the early stop at the age line, sentinel pages, a list error, the listing ceiling, the detail budget -- all with the filter
//   F. random boards     200 random boards: the filtered pull stores exactly what the full pull stores (after the region rule), never more list requests than +1
//   G. the service       summary on the result, the switch, board size / health / closure when the filter turns on, the run tally, the log line
//
// Fully offline: every network call is a stubbed global.fetch (tests/_support/fake-ats.mjs), every Mongo call an in-memory fake.
// Run with: node tests/jobs/company-source-workday-scope.mjs

// Read once at module load by the modules below -- set BEFORE they are imported (see company-source-paging.mjs).
process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS = '1200' // the filtered first page gets half of it (600 ms): C-slow
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
process.env.COMPANY_SOURCE_INGEST_CONCURRENCY = '1'
process.env.COMPANY_SOURCE_DETAIL_CONCURRENCY = '4'
const savedEnv = {}
for (const k of ['JOB_REGIONS', 'JOB_REGIONS_KEEP_UNPLACED', 'COMPANY_SOURCE_WORKDAY_SCOPE', 'WORKDAY_DETAIL_BUDGET_PER_RUN', 'COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN']) { savedEnv[k] = process.env[k]; delete process.env[k] }
process.env.WORKDAY_DETAIL_BUDGET_PER_RUN = '100000'
process.env.COMPANY_SOURCE_DETAIL_BUDGET_PER_RUN = '1000000'

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const repo = process.cwd()
const { workdayAdapter } = await import('../../services/jobs/sources/adapters/workday.adapter.js')
const { resolveRunLimits } = await import('../../services/jobs/sources/listing-window.js')
const { createCompanySourceService, scopeSummary, tallyScope } = await import('../../services/jobs/sources/company-source.service.js')
const { resolveRegionConfig, jobRegionVerdict } = await import('../../services/jobs/sources/job-region-policy.js')
const { FakeDb } = await import('../_support/fake-mongo.mjs')
const { NOW, fakeWorkday } = await import('../_support/fake-ats.mjs')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const originalFetch = global.fetch
const originalCwd = process.cwd()
const RUNS = n => Array.from({ length: n }, (_, i) => i)
const L = (o = {}) => ({ ...resolveRunLimits({}), workdayDetailBudget: 100000, ...o })
const REGION = resolveRegionConfig({}) // India, Australia, the UK, the UAE
const REGION_OFF = resolveRegionConfig({ JOB_REGIONS: 'ALL' })
const idsOf = jobs => jobs.map(j => j.source_job_id).sort()
const keptIds = jobs => idsOf(jobs.filter(j => jobRegionVerdict(j, REGION).keep)) // what the service would store: the adapter's roles after the region rule
const bodyOf = offset => JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: '' }) // Release 24's request body, byte for byte

const wdCompany = { company: 'FakeWd', tenant: 'fakewd', wd_shard: 'wd5', site_name: 'Careers', careers_url: 'https://fakewd.example/careers', source_identifier: 'fakewd', ats_provider: 'workday', ingestion_adapter: 'workday', enabled: true }
const wdSource = 'direct:workday:fakewd/Careers'

async function wd(rows, { ctx = {}, fake = {}, company = wdCompany } = {}) {
  const f = fakeWorkday(rows, fake)
  global.fetch = f.handler
  const out = await workdayAdapter.fetchJobs({ companyName: company.company, careersUrl: company.careers_url, company, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, ...ctx } })
  return { ...out, calls: f.calls }
}

// ---- boards ----
const COUNTRY = { in: 'India', gb: 'United Kingdom', us: 'United States of America', de: 'Germany' }
const SITE = { in: 'Pune, India', gb: 'London, United Kingdom', us: 'Austin, TX', de: 'Berlin, Germany' }
/** n roles, newest first over `span` days: 30% India, 10% UK, 20% Germany, 40% US (a pattern of ten). */
function board(n, { span = 25, start = 0, prefix = '' } = {}) {
  return RUNS(n).map(i => {
    const kind = ['in', 'in', 'in', 'gb', 'de', 'de', 'us', 'us', 'us', 'us'][i % 10]
    return { id: `${prefix}${kind}${start + i}`, kind, age: start * 0 + (i * span) / n, loc: SITE[kind], country: COUNTRY[kind] }
  })
}
const ofKinds = (rows, ...kinds) => rows.filter(r => kinds.includes(r.kind))

try {
  // ================================================================ A. country mode
  console.log('\n--- A. country mode ---')
  const rows300 = board(300) // 90 India, 30 UK, 60 Germany, 120 US: 15 pages
  for (const shape of ['nested', 'country']) {
    const facets = { shape }
    const param = shape === 'nested' ? 'locationCountry' : 'LocationCountry'
    const base = await wd(rows300, { ctx: { workdayScope: false }, fake: { facets } })
    const on = await wd(rows300, { fake: { facets } })
    assert(base.meta.complete && on.meta.complete, `A1 (${shape}): both pulls are complete`)
    assert(keptIds(on.jobs).length === 120 && JSON.stringify(idsOf(on.jobs)) === JSON.stringify(idsOf(base.jobs)) && idsOf(on.jobs).every(id => id.startsWith('in') || id.startsWith('gb')), `A1 (${shape}): exactly the same 120 roles (India and the UK) are returned with and without the filter`)
    assert(base.calls.list.length === 15 && JSON.stringify(base.calls.list) === JSON.stringify(RUNS(15).map(k => k * 20)), `A1 (${shape}): without the filter the whole board is paged: 15 list requests`)
    assert(JSON.stringify(on.calls.list) === JSON.stringify([0, 0, 20, 40, 60, 80, 100]), `A1 (${shape}): with it 7: the first page unfiltered (it carries the facets), the first page again with the filter, then the 5 other pages of 120 roles`)
    const ids = on.calls.applied[1][param]
    assert(JSON.stringify(on.calls.applied[0]) === '{}' && Array.isArray(ids) && ids.length === 2 && on.calls.applied.slice(1).every(a => JSON.stringify(a) === JSON.stringify({ [param]: ids })), `A1 (${shape}): the first request has no filter, every other one carries { ${param}: [the 2 ids] } -- India and the UK`)
    assert(ids.join() === 'cty-india,cty-united-kingdom', `A1 (${shape}): the ids are India's and the UK's (not Germany's or the US's)`)
    assert(JSON.stringify(on.meta.scope) === JSON.stringify({ applied: true, mode: 'country', facet: param, ids: 2, scoped_total: 120, unscoped_total: 300 }), `A1 (${shape}): meta.scope says what was done`)
    assert(on.meta.total_listed === 120 && on.meta.list_pages === 7 && on.meta.listings_seen === 120 && on.meta.region_skipped === 0, `A1 (${shape}): the board is the filtered one: 120 listed, none left out by the list entry`)
    assert(base.meta.region_skipped === 180 && base.meta.total_listed === 300 && !('scope' in base.meta), `A1 (${shape}): without the filter 180 roles were listed and left out, and meta has no scope at all`)
    assert(base.calls.bodies.every((b, k) => b === bodyOf(k * 20)), `A1 (${shape}): with the filter off the request bodies are Release 24's, byte for byte`)
    assert(on.calls.bodies[0] === bodyOf(0) && on.calls.bodies[2] === JSON.stringify({ appliedFacets: { [param]: ids }, limit: 20, offset: 20, searchText: '' }), `A1 (${shape}): the filtered body is the same request with appliedFacets filled in`)
    assert(JSON.stringify([...on.calls.detail].sort()) === JSON.stringify([...base.calls.detail].sort()), `A1 (${shape}): the same detail calls are made (the roles we keep)`)
  }
  {
    // A2. the switch is the service's: no ctx.workdayScope = no filter, whatever the facets say
    const none = await wd(rows300, { ctx: { workdayScope: undefined }, fake: { facets: { shape: 'nested' } } })
    const falsy = await wd(rows300, { ctx: { workdayScope: 'yes' }, fake: { facets: { shape: 'nested' } } })
    assert(none.calls.list.length === 15 && !('scope' in none.meta) && falsy.calls.list.length === 15 && !('scope' in falsy.meta), 'A2: only ctx.workdayScope === true asks for the filter (undefined, "yes" do not)')
  }
  {
    // A2b. a total that arrives as text ("300", "120") is a number everywhere it is used and reported: the planner's window, the paging, meta
    const txt = await wd(rows300, { fake: { facets: { shape: 'nested' }, totalAsString: true } })
    assert(txt.meta.scope?.applied === true && txt.meta.complete && txt.jobs.length === 120 && txt.calls.list.length === 7, 'A2b: totals that arrive as text are read as numbers: the filter is applied and the 120 roles are found in 7 requests')
    assert(txt.meta.total_listed === 120 && txt.meta.scope?.scoped_total === 120 && txt.meta.scope?.unscoped_total === 300, `A2b: ...and are reported as numbers (total_listed ${JSON.stringify(txt.meta.total_listed)}, scoped_total ${JSON.stringify(txt.meta.scope?.scoped_total)}, unscoped_total ${JSON.stringify(txt.meta.scope?.unscoped_total)})`)
  }
  {
    // A3. a role with no place ("Remote") in a foreign country is left out by a country filter -- the one difference from the full pull, and a deliberate one
    const rows = [...board(300), ...RUNS(10).map(i => ({ id: `rem${i}`, kind: 'us', age: 3 + i * 0.1, loc: 'Remote', country: COUNTRY.us }))].sort((a, b) => a.age - b.age)
    const base = await wd(rows, { ctx: { workdayScope: false }, fake: { facets: { shape: 'nested' } } })
    const on = await wd(rows, { fake: { facets: { shape: 'nested' } } })
    const remote = ids => ids.filter(id => id.startsWith('rem')).length
    assert(remote(keptIds(base.jobs)) === 10 && remote(keptIds(on.jobs)) === 0 && keptIds(on.jobs).length === keptIds(base.jobs).length - 10, 'A3: the 10 "Remote" roles of the US are kept by the full pull (a role with no place is open to everyone as far as the text says) and not asked for by the country filter; the other 120 are the same')
    const remoteIn = [...board(300), { id: 'remIN', kind: 'in', age: 3.05, loc: 'Remote', country: COUNTRY.in }].sort((a, b) => a.age - b.age)
    const on2 = await wd(remoteIn, { fake: { facets: { shape: 'nested' } } })
    assert(keptIds(on2.jobs).includes('remIN'), 'A3: a "Remote" role whose country is India is kept')
  }
  {
    // A4. a role in two countries: listed under both, so it is in the filtered list; the service judges its detail, as for the full pull
    const rows = [...board(300), { id: 'multiIN', kind: 'us', age: 2.01, listLoc: '2 Locations', loc: 'Pune, India', sites: ['Austin, TX', 'Pune, India'], countries: [COUNTRY.us, COUNTRY.in] },
      { id: 'multiUS', kind: 'us', age: 2.02, listLoc: '2 Locations', loc: 'Austin, TX', sites: ['Austin, TX', 'Dallas, TX'], countries: [COUNTRY.us] }].sort((a, b) => a.age - b.age)
    const base = await wd(rows, { ctx: { workdayScope: false }, fake: { facets: { shape: 'nested' } } })
    const on = await wd(rows, { fake: { facets: { shape: 'nested' } } })
    assert(idsOf(base.jobs).includes('multiIN') && idsOf(base.jobs).includes('multiUS') && idsOf(on.jobs).includes('multiIN') && !idsOf(on.jobs).includes('multiUS'), 'A4: the role in Austin and Pune is fetched both ways; the role in two Texan places is fetched by the full pull (a list entry "2 Locations" cannot be judged) and never listed by the filtered one')
    assert(JSON.stringify(keptIds(on.jobs)) === JSON.stringify(keptIds(base.jobs)), 'A4: after the region rule both pulls keep the same roles')
    assert(on.calls.detail.length === base.calls.detail.length - 1, 'A4: and the filtered pull saved the detail call of the all-Texan role')
  }

  // ================================================================ B. site mode
  console.log('\n--- B. site mode (no country filter) ---')
  {
    const sitesRows = board(300).map((r, i) => i % 50 === 7 ? { ...r, id: `mIN${i}`, kind: 'us', listLoc: '2 Locations', loc: SITE.in, sites: [SITE.us, SITE.in], countries: [COUNTRY.us, COUNTRY.in] }
      : i % 50 === 8 ? { ...r, id: `mUS${i}`, kind: 'us', listLoc: '2 Locations', loc: SITE.us, sites: [SITE.us, 'Dallas, TX'], countries: [COUNTRY.us] } : r)
    const facets = { shape: 'locations' }
    const base = await wd(sitesRows, { ctx: { workdayScope: false }, fake: { facets } })
    const on = await wd(sitesRows, { fake: { facets } })
    assert(base.meta.complete && on.meta.complete, 'B1: both pulls are complete')
    assert(JSON.stringify(keptIds(on.jobs)) === JSON.stringify(keptIds(base.jobs)) && keptIds(on.jobs).length > 100, `B1: after the region rule the same ${keptIds(on.jobs).length} roles are kept with and without the filter`)
    const ids = on.calls.applied[1].locations
    assert(on.meta.scope.mode === 'country' ? false : on.meta.scope.mode === 'locations' && on.meta.scope.facet === 'locations' && on.meta.scope.ids === 2, 'B1: with no country group the site group is used: the two sites that name our countries are ticked (Pune, London); Austin, Berlin and Dallas are not')
    assert(Array.isArray(ids) && ids.join() === 'loc-pune-india,loc-london-united-kingdom' && on.calls.applied.slice(1).every(a => JSON.stringify(a) === JSON.stringify({ locations: ids })), 'B1: the ids and the parameter are the sites\' and every filtered request carries them')
    assert(on.calls.list.length <= 8 && base.calls.list.length === 15, `B1: ${on.calls.list.length} list requests instead of ${base.calls.list.length}`)
    const dropped = idsOf(base.jobs).filter(id => !idsOf(on.jobs).includes(id))
    assert(dropped.length > 0 && dropped.every(id => id.startsWith('mUS')), `B1: the only roles the full pull fetched and the filtered one did not are the ${dropped.length} roles in two Texan places (every one of them is dropped by the region rule anyway)`)
    assert(on.calls.detail.length === base.calls.detail.length - dropped.length, 'B1: ...so the filtered pull makes that many fewer detail calls')
  }
  {
    // B2. "Remote" sites follow the rule: ticked while roles with no place are kept, not when they are not
    const rows = [...board(300), ...RUNS(6).map(i => ({ id: `rem${i}`, kind: 'us', age: 1 + i * 0.1, loc: 'Remote', country: COUNTRY.us }))].sort((a, b) => a.age - b.age)
    const on = await wd(rows, { fake: { facets: { shape: 'locations' } } })
    assert(on.meta.scope.ids === 3 && idsOf(on.jobs).filter(id => id.startsWith('rem')).length === 6, 'B2: a site "Remote" is ticked while the rule keeps roles with no place: its 6 roles are listed (and kept, as without the filter)')
    const strict = await wd(rows, { ctx: { regionConfig: resolveRegionConfig({ JOB_REGIONS_KEEP_UNPLACED: 'off' }) }, fake: { facets: { shape: 'locations' } } })
    assert(strict.meta.scope.ids === 2 && idsOf(strict.jobs).filter(id => id.startsWith('rem')).length === 0, 'B2: with JOB_REGIONS_KEEP_UNPLACED=off it is not')
  }

  // ================================================================ C. fall-backs
  console.log('\n--- C. every fall-back pages the whole board, stores the same roles, and never fails the company ---')
  {
    const facets = { shape: 'nested' }
    const base = await wd(rows300, { ctx: { workdayScope: false }, fake: { facets } })
    const expectIds = keptIds(base.jobs)
    const cases = [
      ['ignore', 'scope_not_applied', 'Workday ignores the filter (the whole board comes back)', { facets, facetsMode: 'ignore' }],
      ['empty', 'scoped_total_zero', 'the filtered list is empty', { facets, facetsMode: 'empty' }],
      ['reject', 'scope_rejected', 'Workday refuses the filtered request (HTTP 400)', { facets, facetsMode: 'reject' }],
      ['reject422', 'scope_rejected', 'Workday refuses the filtered request (HTTP 422)', { facets, facetsMode: 'reject422' }],
      ['fail', 'scope_request_failed', 'the filtered request fails (HTTP 500)', { facets, facetsMode: 'fail' }],
      ['low', 'scoped_total_low', 'the filtered total is below the biggest ticked value', { facets, facetsMode: 'low' }],
      ['emptypage', 'scoped_page_empty', 'the filtered list has its total but its first page holds no role', { facets, facetsMode: 'emptypage' }],
      ['nopostings', 'scoped_page_empty', 'the filtered answer has its total and no list of roles at all', { facets, facetsMode: 'nopostings' }],
      ['partial', 'first_page_mismatch', 'Workday honours only the first ticked country (the total is believable, the UK roles are missing)', { facets, facetsMode: 'partial' }],
    ]
    for (const [name, reason, label, fake] of cases) {
      const r = await wd(rows300, { fake })
      assert(r.meta.complete && JSON.stringify(keptIds(r.jobs)) === JSON.stringify(expectIds) && JSON.stringify(idsOf(r.jobs)) === JSON.stringify(idsOf(base.jobs)), `C-${name}: ${label}: the board is paged in full and the same roles come back`)
      assert(JSON.stringify(r.meta.scope) === JSON.stringify({ applied: false, reason }), `C-${name}: meta.scope says why: ${reason}`)
      assert(r.calls.list.length === base.calls.list.length + 1 && r.calls.applied.slice(2).every(a => JSON.stringify(a) === '{}'), `C-${name}: one extra request (the filtered first page), then every page is unfiltered`)
      assert(r.meta.total_listed === 300 && r.meta.region_skipped === 180, `C-${name}: and the board is the whole board again`)
    }
    // the same fall-backs on a board with no country group (site mode)
    const sfacets = { shape: 'locations' }
    const sBase = await wd(rows300, { ctx: { workdayScope: false }, fake: { facets: sfacets } })
    const siteCases = [
      ['partial', 'first_page_mismatch', 'Workday honours only the first ticked site (Pune): the London roles of the first page are missing from the filtered list', { facets: sfacets, facetsMode: 'partial' }],
      ['ignore', 'scope_not_applied', 'Workday ignores the filter', { facets: sfacets, facetsMode: 'ignore' }],
      ['reject', 'scope_rejected', 'Workday refuses the filtered request (HTTP 400)', { facets: sfacets, facetsMode: 'reject' }],
      ['emptypage', 'scoped_page_empty', 'the filtered list has its total and an empty first page', { facets: sfacets, facetsMode: 'emptypage' }],
    ]
    for (const [name, reason, label, fake] of siteCases) {
      const r = await wd(rows300, { fake })
      assert(r.meta.complete && JSON.stringify(r.meta.scope) === JSON.stringify({ applied: false, reason }) && JSON.stringify(idsOf(r.jobs)) === JSON.stringify(idsOf(sBase.jobs)) && r.calls.list.length === sBase.calls.list.length + 1, `C-site-${name}: ${label}: ${reason}, one extra request, then the board is paged in full and the same roles come back`)
    }
    // the first page in hand is the unfiltered one: it is handled, not asked for again
    const r = await wd(rows300, { fake: { facets, facetsMode: 'reject' } })
    assert(r.calls.list.filter(o => o === 0).length === 2, 'C: the unfiltered first page is asked once and the refused filtered one once (no third request)')

    const noFacets = await wd(rows300, {})
    assert(noFacets.meta.scope?.reason === 'no_facets' && noFacets.calls.list.length === 15 && JSON.stringify(keptIds(noFacets.jobs)) === JSON.stringify(expectIds), 'C-no_facets: a tenant whose answer carries no facets: the board is paged in full (nothing extra is asked)')
    const small = await wd(board(100), { fake: { facets } })
    assert(small.meta.scope?.reason === 'no_gain' && small.calls.list.length === 5, 'C-no_gain: a 100-role board (5 pages) is not worth a filter')
    const many = RUNS(300).map(i => ({ id: `o${i}`, kind: 'in', age: (i * 25) / 400, loc: `Office ${i}, India`, country: COUNTRY.in })).concat(RUNS(100).map(i => ({ id: `u${i}`, kind: 'us', age: 15 + (i * 10) / 100, loc: SITE.us, country: COUNTRY.us })))
    const tooMany = await wd(many.sort((a, b) => a.age - b.age), { fake: { facets: { shape: 'locations' } } })
    assert(tooMany.meta.scope?.reason === 'too_many_ids' && tooMany.meta.complete, 'C-too_many_ids: 300 different Indian offices would be 300 ids: the board is paged in full')
    const off = await wd(rows300, { ctx: { regionConfig: REGION_OFF }, fake: { facets } })
    const none = await wd(rows300, { ctx: { regionConfig: null }, fake: { facets } })
    assert(off.meta.scope?.reason === 'rule_off' && none.meta.scope?.reason === 'rule_off' && off.calls.list.length === 15 && off.meta.region_skipped === 0, 'C-rule_off: with the region rule off there is nothing to ask for, and the full pull is the one of before')
    // a planner that throws can never fail the company
    const hostile = fakeWorkday(rows300, { facets })
    global.fetch = async (url, opts) => { const res = await hostile.handler(url, opts); if (opts?.method === 'POST' && JSON.parse(opts.body).offset === 0 && !Object.keys(JSON.parse(opts.body).appliedFacets).length) { const body = await res.json(); body.facets = [{ facetParameter: 'locations', get values() { throw new Error('boom') } }]; return { ok: true, status: 200, json: async () => body } } return res }
    const boom = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true } })
    assert(boom.meta.complete && boom.meta.scope?.reason === 'planner_error' && boom.jobs.length === 120, 'C-planner_error: a facet answer that makes the planner throw falls back to the full pull')
    // facets that are nonsense
    const junk = fakeWorkday(rows300, { facets })
    global.fetch = async (url, opts) => { const res = await junk.handler(url, opts); if (opts?.method === 'POST' && JSON.parse(opts.body).offset === 0) { const body = await res.json(); body.facets = 'not a list'; return { ok: true, status: 200, json: async () => body } } return res }
    const nonsense = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true } })
    assert(nonsense.meta.complete && nonsense.meta.scope?.reason === 'no_facets' && nonsense.jobs.length === 120, 'C: facets that are not a list: no_facets, full pull')

    // C-unreadable: the chosen group holds an entry the reader cannot use -> not filtered, and nothing extra is asked
    const gap = fakeWorkday(rows300, { facets })
    const addGap = nodes => { for (const n of nodes || []) { if (n?.facetParameter === 'locationCountry') n.values.push({ descriptor: 'Atlantis' }); addGap(n?.values) } }
    global.fetch = async (url, opts) => { const res = await gap.handler(url, opts); if (opts?.method === 'POST' && JSON.parse(opts.body).offset === 0) { const body = await res.json(); addGap(body.facets); return { ok: true, status: 200, json: async () => body } } return res }
    const unreadable = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true } })
    assert(unreadable.meta.complete && unreadable.meta.scope?.reason === 'unreadable_values' && gap.calls.list.length === base.calls.list.length && gap.calls.applied.every(a => JSON.stringify(a) === '{}') && JSON.stringify(keptIds(unreadable.jobs)) === JSON.stringify(expectIds), 'C-unreadable_values: a country group with an entry that has no id: the board is paged in full, with no extra request (the filtered one was never sent), same roles')
  }
  {
    // C-natural: the rule's known state-code defect ("Kent, Washington" reads as British) makes the first page name a "place of ours" that the employer's own filter
    // (rightly) leaves out: first_page_mismatch, the board is read in full that hour. The price of the defect is a fall-back, never a wrong board.
    const facets = { shape: 'nested' }
    const rows = [{ id: 'kentUS', kind: 'us', age: 0.01, loc: 'Kent, Washington', country: COUNTRY.us }, ...board(300)].sort((a, b) => a.age - b.age)
    const base = await wd(rows, { ctx: { workdayScope: false }, fake: { facets } })
    const on = await wd(rows, { fake: { facets } })
    assert(on.meta.scope?.applied === false && on.meta.scope?.reason === 'first_page_mismatch' && on.meta.complete, 'C-first_page_mismatch: a US role the rule misreads as British is on the unfiltered first page and not on the filtered one: first_page_mismatch')
    assert(on.calls.list.length === base.calls.list.length + 1 && JSON.stringify(idsOf(on.jobs)) === JSON.stringify(idsOf(base.jobs)) && JSON.stringify(keptIds(on.jobs)) === JSON.stringify(keptIds(base.jobs)), 'C-first_page_mismatch: one extra request, then the same roles as the full pull (that role included: what the service does with it is what it always did)')
    // the same board a second later, the role no longer on the first page: the filter is applied again
    const later = [...rows.filter(r => r.id !== 'kentUS'), { id: 'kentUS', kind: 'us', age: 9, loc: 'Kent, Washington', country: COUNTRY.us }].sort((a, b) => a.age - b.age)
    const again = await wd(later, { fake: { facets } })
    assert(again.meta.scope?.applied === true && again.calls.list.length < base.calls.list.length, 'C-first_page_mismatch: once the role is off the first page the filter is applied again (the hourly flip the runbook describes)')
  }
  {
    // C-slow: the filtered first page gets half the usual time (600 ms of 1,200 here; 10 s of 20 s in production)
    const facets = { shape: 'nested' }
    const quick = await wd(rows300, { fake: { facets, facetsMode: 'slow', slowMs: 300 } })
    assert(quick.meta.scope?.applied === true && quick.meta.complete, 'C-slow: an answer in 300 ms (inside the half) is used')
    const t0 = Date.now()
    const slow = await wd(rows300, { fake: { facets, facetsMode: 'slow', slowMs: 900 } })
    const took = Date.now() - t0
    assert(slow.meta.scope?.applied === false && slow.meta.scope?.reason === 'scope_request_failed' && slow.meta.complete && slow.jobs.length === 120 && slow.calls.list.length === 16, 'C-slow: an answer in 900 ms (more than the half, less than the whole timeout) is given up: scope_request_failed, and the board is read the old way (16 requests: 15 pages + the one given up)')
    assert(took < 1200 + 600, `C-slow: and it did not wait for the full timeout (${took} ms, the whole pull included)`)
    // the shorter limit is the first filtered page's alone: the later pages of the filtered list (700 ms each here: more than the half, less than the whole) are all read
    const later = await wd(board(200), { fake: { facets, facetsMode: 'slowlater', slowMs: 700 } })
    assert(later.meta.scope?.applied === true && later.meta.complete && later.meta.truncated_reason === null && later.jobs.length === 80 && later.calls.list.length === 5, 'C-slowlater: the later pages of a filtered list that answers in 700 ms are all read (the filtered pull is complete: 80 roles on 4 pages, 5 requests with the unfiltered first one)')
    // ...and the unfiltered first page, the board's one required request, keeps the whole timeout: 900 ms is more than the half and less than the whole
    let firstSlow = null
    let firstErr = null
    try { firstSlow = await wd(rows300, { fake: { facets, slowFirstMs: 900 } }) } catch (e) { firstErr = e }
    assert(!firstErr && firstSlow.meta.scope?.applied === true && firstSlow.meta.complete && firstSlow.jobs.length === 120, `C-slowfirst: an unfiltered first page that takes 900 ms is still read (it keeps the whole timeout), and the filter is applied${firstErr ? ` [${firstErr.message}]` : ''}`)
  }
  {
    // C-deadline: the run's deadline comes while the unfiltered first page is being read: the filtered request is never sent (scope_deadline), the pull ends as a partial one
    const facets = { shape: 'nested' }
    const f = fakeWorkday(rows300, { facets })
    const sleep = ms => new Promise(r => setTimeout(r, ms))
    global.fetch = async (url, opts) => {
      const res = await f.handler(url, opts)
      const body = JSON.parse(opts.body)
      if (opts.method === 'POST' && body.offset === 0 && !Object.keys(body.appliedFacets).length) await sleep(400)
      return res
    }
    const out = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, deadlineAt: Date.now() + 600 } })
    assert(out.meta.scope?.applied === false && out.meta.scope?.reason === 'scope_deadline', 'C-deadline: the deadline comes before the filtered first page can start: scope_deadline')
    assert(f.calls.list.length === 1 && out.meta.complete === false && out.meta.truncated_reason === 'deadline', 'C-deadline: no filtered request was sent, and the pull is a partial one that says deadline')
  }
  {
    // C-deadline-label: the filtered request starts with a little time left and runs into the run's deadline (the helper cuts its timeout to what is left): the clock ended it,
    // not the tenant, so it is a scope_deadline; with plenty of time left the same hang is the tenant's (scope_request_failed). The first page takes 100 ms, so the deadline is
    // set 100 ms + `leftMs` ahead and that is about what is left when the filtered request starts.
    const facets = { shape: 'nested' }
    const runWith = async (leftMs, firstMs = 100) => {
      const f = fakeWorkday(rows300, { facets, facetsMode: 'slow', slowMs: 3000, slowFirstMs: firstMs })
      global.fetch = f.handler
      const deadlineAt = Date.now() + firstMs + leftMs
      const out = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, deadlineAt } })
      return { out, f }
    }
    const near = await runWith(450)
    assert(near.out.meta.scope?.applied === false && near.out.meta.scope?.reason === 'scope_deadline' && near.out.meta.truncated_reason === 'deadline' && near.out.meta.complete === false, 'C-deadline-label: the filtered request starts with ~450 ms left and times out against the deadline: scope_deadline (not the tenant\'s fault), and the pull is a partial one that says deadline')
    const mid = await runWith(300)
    assert(mid.out.meta.scope?.reason === 'scope_deadline', 'C-deadline-label: with ~300 ms left (barely enough to start): scope_deadline')
    const tiny = await runWith(150, 300) // the first page takes 300 ms and starts with ~450 ms left; the filtered request would start with ~150
    assert(tiny.out.meta.scope?.reason === 'scope_deadline' && tiny.f.calls.list.length === 1, 'C-deadline-label: with ~150 ms left (under the 250 ms the helper needs to start a request) it refuses to start it at all: scope_deadline, and no filtered request was sent')
    // the helper's own refusal is told apart by its type, not by the adapter's clock: with a clock that runs behind (an injected ctx.now) the rule about the last 250 ms cannot see the
    // deadline, and the refusal still says scope_deadline (the pull goes on with the first page in hand and ends there as a partial one)
    const fSkew = fakeWorkday(rows300, { facets, facetsMode: 'slow', slowMs: 3000, slowFirstMs: 300 })
    global.fetch = fSkew.handler
    const skewOut = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, deadlineAt: Date.now() + 300 + 150, now: () => Date.now() - 60_000 } })
    assert(skewOut.meta.scope?.applied === false && skewOut.meta.scope?.reason === 'scope_deadline' && fSkew.calls.list.length === 1 && skewOut.meta.truncated_reason === 'deadline', 'C-deadline-label: the helper refusing to start the request (~150 ms left) is scope_deadline by its type, even when the adapter\'s own clock is a minute behind and cannot see the deadline')
    const roomy = await runWith(4000)
    assert(roomy.out.meta.scope?.reason === 'scope_request_failed' && roomy.out.meta.complete && roomy.out.jobs.length === 120, 'C-deadline-label: with plenty of time left the same hang (more than the half timeout) is the tenant\'s: scope_request_failed, and the board is read in full')
    // where the line is: a hang that ends ~100 ms before the deadline (the half timeout, 600 ms, runs out with ~100 ms left: no other request could be started in that time, the pull
    // ends there anyway) is the clock's; one that ends ~900 ms before it (far more than the helper's 250 ms minimum) is the tenant's. The cases here run on the real clock, so they keep
    // a wide margin on both sides of the 250 ms line (150 ms and 650 ms); the line itself is pinned to the millisecond further down, with a frozen clock.
    const edge = await runWith(700)
    assert(edge.out.meta.scope?.applied === false && edge.out.meta.scope?.reason === 'scope_deadline', 'C-deadline-label: a hang that ends ~100 ms before the deadline (under the 250 ms the helper needs to start another request) is labelled scope_deadline')
    const wide = await runWith(1500)
    assert(wide.out.meta.scope?.applied === false && wide.out.meta.scope?.reason === 'scope_request_failed', 'C-deadline-label: a hang that ends ~900 ms before the deadline (time enough to start another request) is the tenant\'s: scope_request_failed')
    // an answer with a status keeps its own reason even next to the deadline
    const fRej = fakeWorkday(rows300, { facets, facetsMode: 'reject', slowFirstMs: 100 })
    global.fetch = fRej.handler
    const rej = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, deadlineAt: Date.now() + 100 + 450 } })
    assert(rej.meta.scope?.reason === 'scope_rejected', 'C-deadline-label: an HTTP 400 close to the deadline is still scope_rejected (an answer says what it says)')
    // ...and so does an answer that arrives late: an HTTP 503 that comes back after the run's clock has run down (the request started with ~650 ms left and was answered 450 ms later,
    // so ~200 ms were left: under the 250 ms the helper needs to start a request) is the tenant's saying, not the deadline's. The numbers keep ~150 ms to spare on each side: the request
    // must be started (650 ms left, not under 250) and the answer must come before the helper's own timeout (600 ms, the half timeout). A shard of its own (wd6): a 503 puts a cooldown on its
    // shard, and a shard is never used by a second case that fails with 503/429 (the cooldown and the slow-down would be waiting for it).
    const lateCompany = { ...wdCompany, company: 'LateWd', tenant: 'latewd', wd_shard: 'wd6', source_identifier: 'latewd' }
    const fLate = fakeWorkday(rows300, { facets, facetsMode: 'unavailable', slowFirstMs: 100, answerDelayMs: 450 })
    global.fetch = fLate.handler
    const lateOut = await workdayAdapter.fetchJobs({ companyName: lateCompany.company, careersUrl: lateCompany.careers_url, company: lateCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, deadlineAt: Date.now() + 100 + 650 } })
    assert(lateOut.meta.scope?.applied === false && lateOut.meta.scope?.reason === 'scope_request_failed' && fLate.calls.applied.filter(a => Object.keys(a).length > 0).length === 1, 'C-deadline-label: an HTTP 503 that arrives with the deadline closer than the helper\'s minimum (450 ms into a ~650 ms window) is still scope_request_failed, not scope_deadline (an answer says what it says)')
    // The line itself, to the millisecond, with the clock frozen (no real time involved, so nothing here can be flaky): a request that fails with NO status (a reset connection) is the
    // deadline's when the adapter's clock says the helper's minimum (MIN_ATTEMPT_MS, 250 ms) or less is left, the tenant's when there is more. The real deadline is a minute away, so the
    // helper itself never gets in the way and the fall-back pull runs to the end.
    const labelAt = async leftMs => {
      const f = fakeWorkday(rows300, { facets, facetsMode: 'reset' })
      global.fetch = f.handler
      const deadlineAt = Date.now() + 60_000
      const out = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, deadlineAt, now: () => deadlineAt - leftMs } })
      return { out, f }
    }
    for (const [leftMs, want] of [[200, 'scope_deadline'], [250, 'scope_deadline'], [251, 'scope_request_failed'], [300, 'scope_request_failed']]) {
      const { out, f } = await labelAt(leftMs)
      const sent = f.calls.applied.filter(a => Object.keys(a).length > 0).length
      assert(out.meta.scope?.applied === false && out.meta.scope?.reason === want && sent === 1 && out.meta.complete && out.jobs.length === 120, `C-deadline-label (frozen clock): a reset connection with ${leftMs} ms left on the adapter's clock is ${want} (the line is 250 ms: at it or under, the clock's; over it, the tenant's), one filtered request was sent, and the board is read in full (${out.meta.scope?.reason}, ${sent} sent, ${out.jobs.length} roles)`)
    }
    // ...and an answer WITH a status never takes the clock's label, however little is left
    const fStatus = fakeWorkday(rows300, { facets, facetsMode: 'fail' })
    global.fetch = fStatus.handler
    const deadlineStatus = Date.now() + 60_000
    const statusOut = await workdayAdapter.fetchJobs({ companyName: wdCompany.company, careersUrl: wdCompany.careers_url, company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true, deadlineAt: deadlineStatus, now: () => deadlineStatus - 100 } })
    assert(statusOut.meta.scope?.applied === false && statusOut.meta.scope?.reason === 'scope_request_failed' && statusOut.meta.complete, `C-deadline-label (frozen clock): an HTTP 500 with only 100 ms left on the adapter's clock is scope_request_failed, not scope_deadline (${statusOut.meta.scope?.reason})`)
  }
  {
    // C-retries: the optional filtered request is sent ONCE even when the helper's retries are on (they are off in the rest of this file): a 503 or a 429 on it costs no retries, and
    // the pull reads the board the old way. The pages of the filtered list keep the normal retries. Each case uses a shard of its own: the cooldown (and the slow-down) a 503/429 puts on a
    // shard stays there for the rest of the process, so a shard is NEVER reused by a second case that gets a 503 or 429 -- in use: wd4 (503 on the first page), wd6 (the late 503 above),
    // wd7 (503 on a later page), wd8 (429), wd9 (503); wd5 is the shard of every case that never gets one.
    process.env.COMPANY_SOURCE_HTTP_RETRIES = '3'
    try {
      const facets = { shape: 'nested' }
      const base = await wd(rows300, { ctx: { workdayScope: false }, fake: { facets } })
      for (const [mode, status, shard] of [['unavailable', 503, 'wd9'], ['throttled', 429, 'wd8']]) {
        const company = { ...wdCompany, company: `Busy${status}`, tenant: `busy${status}`, wd_shard: shard, source_identifier: `busy${status}` }
        const r = await wd(rows300, { company, fake: { facets, facetsMode: mode } })
        const filtered = r.calls.applied.filter(a => Object.keys(a).length > 0).length
        assert(filtered === 1 && r.meta.scope?.applied === false && r.meta.scope?.reason === 'scope_request_failed' && r.meta.complete && JSON.stringify(idsOf(r.jobs)) === JSON.stringify(idsOf(base.jobs)), `C-retries: HTTP ${status} on the filtered request with the retries ON: sent once (${filtered} filtered request), scope_request_failed, the board is read in full and the same roles come back`)
        assert(r.calls.list.length === base.calls.list.length + 1, `C-retries: HTTP ${status}: it costs the one request, not four (${r.calls.list.length} list requests against ${base.calls.list.length} for the full pull)`)
      }
      const flakyCompany = { ...wdCompany, company: 'FlakyWd', tenant: 'flakywd', wd_shard: 'wd7', source_identifier: 'flakywd' }
      const flaky = await wd(rows300, { company: flakyCompany, fake: { facets, flakyAt: 40 } })
      assert(flaky.meta.scope?.applied === true && flaky.meta.complete && flaky.meta.truncated_reason === null && flaky.jobs.length === 120 && flaky.calls.list.filter(o => o === 40).length === 2, 'C-retries: a later page of the filtered list that answers HTTP 503 once is retried and read (the pull is complete, 120 roles): the filter does not switch the retries off for the rest of the pull')
      // ...and the board's one required request, the unfiltered first page, keeps the retries as well: a 503 on it is retried, and the filter is asked for after it
      const flakyFirstCompany = { ...wdCompany, company: 'FlakyFirstWd', tenant: 'flakyfirstwd', wd_shard: 'wd4', source_identifier: 'flakyfirstwd' }
      let flakyFirst = null
      let flakyFirstErr = null
      try { flakyFirst = await wd(rows300, { company: flakyFirstCompany, fake: { facets, flakyAt: 0 } }) } catch (e) { flakyFirstErr = e }
      assert(!flakyFirstErr && flakyFirst.meta.scope?.applied === true && flakyFirst.meta.complete && flakyFirst.jobs.length === 120 && flakyFirst.calls.list.filter(o => o === 0).length === 3, `C-retries: the unfiltered first page that answers HTTP 503 once is retried (the board's one required request keeps the helper's retries) and the filter is applied after it: 3 requests for the first page${flakyFirstErr ? ` [${flakyFirstErr.message}]` : ''}`)
    } finally { process.env.COMPANY_SOURCE_HTTP_RETRIES = '0' }
  }
  {
    // C-concurrent: two boards pulled at the same time never share a filter (everything a pull knows about its filter is local to that pull). One of them is refused, the other filtered.
    const facets = { shape: 'nested' }
    const A = fakeWorkday(rows300, { facets })
    const B = fakeWorkday(rows300, { facets, facetsMode: 'reject' })
    global.fetch = async (url, opts) => { await new Promise(r => setImmediate(r)); return (String(url).includes('//otherwd.') ? B : A).handler(url, opts) } // a turn of the event loop per request: the two pulls interleave
    const other = { ...wdCompany, company: 'OtherWd', tenant: 'otherwd', source_identifier: 'otherwd', careers_url: 'https://otherwd.example/careers' }
    const ctx = { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true }
    const [a, b] = await Promise.all([wdCompany, other].map(c => workdayAdapter.fetchJobs({ companyName: c.company, careersUrl: c.careers_url, company: c, ctx })))
    const idsA = A.calls.applied[1] && A.calls.applied[1].locationCountry
    assert(a.meta.scope?.applied === true && a.meta.complete && a.jobs.length === 120 && Array.isArray(idsA) && A.calls.applied.slice(1).every(x => JSON.stringify(x) === JSON.stringify({ locationCountry: idsA })), 'C-concurrent: the filtered board carries its filter on every request, while another pull is refused and falls back next to it')
    assert(b.meta.scope?.reason === 'scope_rejected' && b.meta.complete && b.jobs.length === 120 && B.calls.applied.slice(2).every(x => JSON.stringify(x) === '{}') && B.calls.list.length === 16, 'C-concurrent: the refused board pages itself in full without the filter (16 requests) and never picks up the other board\'s')
  }
  {
    // C-badjson: the filtered answer is HTTP 200 with a body that cannot be read as JSON (a maintenance page, say): it failed without an HTTP status, with plenty of time left, so it is
    // scope_request_failed and the board is read in full. It was answered with a success status, so it counts as a list page: list_pages is counted before the body is read (15 pages + this one).
    const bad = await wd(rows300, { fake: { facets: { shape: 'nested' }, facetsMode: 'badjson' } })
    assert(bad.meta.scope?.applied === false && bad.meta.scope?.reason === 'scope_request_failed' && bad.meta.complete && bad.jobs.length === 120 && bad.calls.list.length === 16, 'C-badjson: a filtered answer that is HTTP 200 with a body that is no JSON: scope_request_failed, the board is read in full (16 requests)')
    assert(bad.meta.list_pages === 16, `C-badjson: ...and it counts as a list page, since it got a success status (list_pages ${bad.meta.list_pages}: 15 + the unreadable one)`)
  }
  {
    // C-first page: the unfiltered first page is a hard dependency exactly as before; its failure fails the company
    const f = fakeWorkday(rows300, { facets: { shape: 'nested' }, failListAt: 0 })
    global.fetch = f.handler
    let threw = null
    try { await workdayAdapter.fetchJobs({ companyName: 'x', careersUrl: 'x', company: wdCompany, ctx: { nowMs: NOW, limits: L(), regionConfig: REGION, workdayScope: true } }) } catch (e) { threw = e }
    assert(threw && /HTTP 500/.test(threw.message) && threw.status === 500, 'C: the first (unfiltered) page failing still fails the company, with the same message (and now the HTTP status on the error)')
  }

  // ================================================================ D. an empty answer
  console.log('\n--- D. a board with no role of ours ---')
  {
    const usOnly = RUNS(300).map(i => ({ id: `us${i}`, kind: 'us', age: (i * 25) / 300, loc: i % 2 ? 'Austin, TX' : 'Seattle, WA', country: COUNTRY.us }))
    const facets = { shape: 'nested' }
    const base = await wd(usOnly, { ctx: { workdayScope: false }, fake: { facets } })
    const on = await wd(usOnly, { fake: { facets } })
    assert(base.calls.list.length === 15 && base.meta.region_skipped === 300 && base.jobs.length === 0 && base.meta.complete, 'D1: control: the full pull pages 15 times to leave all 300 roles out')
    assert(on.calls.list.length === 1 && on.calls.detail.length === 0 && on.jobs.length === 0, 'D1: the filter answers with one request and no detail call')
    assert(on.meta.complete === true && on.meta.truncated_reason === null && on.meta.region_skipped === 300 && on.meta.total_listed === 300 && on.meta.listings_seen === 0 && on.meta.seen_ids.length === 0, 'D1: the pull is complete; the 300 roles are reported as listed and left out (so the board keeps its size, and the health and closure checks see what they saw before)')
    assert(JSON.stringify(on.meta.scope) === JSON.stringify({ applied: true, empty: true, mode: 'country', facet: 'locationCountry', unscoped_total: 300 }), 'D1: meta.scope says empty')
    assert(on.meta.stopped_early === false && on.meta.list_pages === 1 && on.meta.sentinel_pages === 0 && on.meta.total_listed === 300, 'D1: it is not an early stop at the age line (stopped_early is false: the run summary counts those), one list page was read, no sentinel page')
    // a lying total: the countries do not account for the board -> not believed
    const lying = await wd(usOnly, { fake: { facets, reportedTotal: 1000 } })
    assert(lying.meta.scope?.reason === 'empty_unverified' && lying.calls.list.length > 1, 'D2: a board whose countries add up to 300 of a reported 1,000 is not believed to be empty: the full pull runs')
    // the same board with one Indian role among them is not empty
    const oneIn = [{ id: 'in1', kind: 'in', age: 4, loc: 'Pune, India', country: COUNTRY.in }, ...usOnly].sort((a, b) => a.age - b.age)
    const one = await wd(oneIn, { fake: { facets } })
    assert(one.meta.scope?.applied === true && one.meta.scope?.empty !== true && one.meta.scope?.scoped_total === 1 && one.meta.scope?.ids === 1, 'D3: one role in India is not "empty": the filter ticks India and the filtered list holds that one role')
    assert(JSON.stringify(idsOf(one.jobs)) === JSON.stringify(['in1']) && one.calls.list.length === 2 && one.meta.complete, 'D3: and it is found, with two list requests (the unfiltered first page and the filtered one) instead of 16')
    // D4. the list and the country counts disagree: the counts say "United States only", the first page names a place in India -> not believed, the board is read in full
    const blr = { id: 'blr1', kind: 'in', age: 0.2, loc: 'Bengaluru, India', country: COUNTRY.us }
    const contradicted = [blr, ...usOnly].sort((a, b) => a.age - b.age)
    const cBase = await wd(contradicted, { ctx: { workdayScope: false }, fake: { facets } })
    const cOn = await wd(contradicted, { fake: { facets } })
    assert(cOn.meta.scope?.applied === false && cOn.meta.scope?.reason === 'empty_contradicted' && cOn.meta.complete, 'D4: a "United States only" board whose first page names Bengaluru, India: empty_contradicted, the pull goes on')
    assert(cOn.calls.list.length === cBase.calls.list.length && cOn.calls.applied.every(a => JSON.stringify(a) === '{}') && JSON.stringify(idsOf(cOn.jobs)) === JSON.stringify(idsOf(cBase.jobs)) && idsOf(cOn.jobs).includes('blr1'), 'D4: it costs no extra request (nothing filtered was asked), pages the board as before and finds the role in India')
    // D5. the whole first page (20 roles) is read for the contradiction, not just its top: the same role lower down (position 11, 15 and 20 of 20)
    for (const pos of [11, 15, 20]) {
      const lowRole = { id: `blr${pos}`, kind: 'in', age: ((pos - 2) * 25) / 300 + 0.001, loc: 'Bengaluru, India', country: COUNTRY.us }
      const rowsAt = [...usOnly, lowRole].sort((a, b) => a.age - b.age)
      const where = rowsAt.findIndex(r => r.id === lowRole.id) + 1
      const atPos = await wd(rowsAt, { fake: { facets } })
      assert(where === pos && atPos.meta.scope?.reason === 'empty_contradicted' && atPos.calls.list.length === 16, `D5: the role in Bengaluru at position ${where} of the first page's 20 also contradicts the counts: empty_contradicted, the board is read in full`)
    }
  }

  // ================================================================ E. inside a pull
  console.log('\n--- E. the pull itself, with the filter ---')
  {
    // E1. the early stop at the age line: 400 in-window roles (a quarter ours), then 800 older ones
    const inWin = board(400, { span: 25 })
    const oldRows = board(800, { span: 100, prefix: 'old' }).map(r => ({ ...r, age: 40 + r.age }))
    const rows = [...inWin, ...oldRows]
    const facets = { shape: 'nested' }
    const base = await wd(rows, { ctx: { workdayScope: false }, fake: { facets } })
    const on = await wd(rows, { fake: { facets } })
    assert(on.meta.complete && on.meta.stopped_early === true && base.meta.stopped_early === true, 'E1: both pulls stop at the age line and are complete')
    const inWindow = ids => ids.filter(id => !id.startsWith('old'))
    assert(JSON.stringify(keptIds(on.jobs)) === JSON.stringify(keptIds(base.jobs)) && inWindow(keptIds(on.jobs)).length === 160, 'E1: the same roles both ways (the 160 in-window roles of India and the UK, and the few old ones the pull has to look at before it knows the line is behind it; the service drops those as too old)')
    assert(on.calls.list.length <= base.calls.list.length - 5, `E1: ${on.calls.list.length} list requests (sentinel pages included) against ${base.calls.list.length}`)
    const sentinel = on.calls.list.slice(2).filter((o, k, a) => k > 0 && o !== a[k - 1] + 20)
    assert(on.meta.sentinel_pages > 0 && on.calls.applied.slice(1).every(a => JSON.stringify(a) === JSON.stringify(on.calls.applied[1])) && sentinel.length > 0, 'E1: the sentinel pages far down the list carry the same filter (they are asked for the filtered list, not the whole board)')
  }
  {
    // E2. a page of the filtered list fails: a partial pull as before (nothing else is tried), with what was read so far
    const on = await wd(rows300, { fake: { facets: { shape: 'nested' }, failListAt: 60 } })
    assert(on.meta.complete === false && on.meta.truncated_reason === 'list_error' && on.jobs.length === 60 && on.meta.scope?.applied === true, 'E2: page 4 of the filtered list fails: partial, list_error, the 60 roles of the first three pages are returned, the filter stays on')
    // E3. the listing ceiling counts the filtered list
    const ceil = await wd(rows300, { ctx: { limits: L({ workdayMaxListings: 60 }) }, fake: { facets: { shape: 'nested' } } })
    assert(ceil.meta.truncated_reason === 'listing_ceiling' && ceil.meta.listings_seen === 60 && ceil.meta.complete === false, 'E3: a ceiling of 60 listings stops the filtered pull after 60 of its 120 roles')
    // E4. the detail budget
    const budget = await wd(rows300, { ctx: { limits: L({ workdayDetailBudget: 50 }) }, fake: { facets: { shape: 'nested' } } })
    assert(budget.meta.complete === false && budget.meta.truncated_reason === 'detail_budget' && budget.meta.details_fetched === 50, 'E4: the per-company detail budget works on the filtered list as before')
    // E5. the run deadline passes while the pull is under way
    const t0 = Date.now()
    let elapsed = 0
    const deadline = await wd(rows300, { ctx: { now: () => t0 + elapsed, deadlineAt: t0 + 400 }, fake: { facets: { shape: 'nested' }, onCall: () => { elapsed += 30 } } })
    assert(deadline.meta.complete === false && deadline.meta.truncated_reason === 'deadline' && deadline.meta.scope?.applied === true && deadline.jobs.length > 0 && deadline.jobs.length < 120, 'E5: the deadline stops a filtered pull like any other (partial, deadline) and keeps what was reached')
    // E6. known roles: a role we store costs no detail call and is "seen" in the filtered list
    const known = new Map(ofKinds(rows300, 'in', 'gb').map(r => [r.id, { title: `Role ${r.id}`, location: r.loc, posted_at: new Date(NOW - r.age * 86_400_000).toISOString(), date_unknown: false, detail_ok: true }]))
    const kn = await wd(rows300, { ctx: { knownJobs: known }, fake: { facets: { shape: 'nested' } } })
    assert(kn.calls.detail.length === 0 && kn.jobs.length === 0 && kn.meta.seen_ids.length === 120 && kn.meta.complete, 'E6: with the 120 roles of ours already stored nothing is fetched and all 120 are seen again')
    // E7. a stored role of another country is not in the filtered list: it is simply not seen
    const knownUs = new Map([...known, ...ofKinds(rows300, 'us').map(r => [r.id, { title: `Role ${r.id}`, location: r.loc, posted_at: new Date(NOW - r.age * 86_400_000).toISOString(), date_unknown: false, detail_ok: true }])])
    const ku = await wd(rows300, { ctx: { knownJobs: knownUs }, fake: { facets: { shape: 'nested' } } })
    assert(ku.meta.seen_ids.length === 120 && ku.meta.seen_ids.every(id => !id.startsWith('us')), 'E7: a stored US role is not in the filtered list: not seen (it will close after two complete pulls)')
  }

  // ================================================================ F. random boards
  console.log('\n--- F. 200 random boards: the filtered pull stores what the full pull stores ---')
  {
    let seed = 20261107
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
    const pick = arr => arr[Math.floor(rnd() * arr.length)]
    const KINDS = ['in', 'gb', 'us', 'de', 'au', 'ae', 'fr', 'jp']
    const C2 = { in: 'India', gb: 'United Kingdom', us: 'United States of America', de: 'Germany', au: 'Australia', ae: 'United Arab Emirates', fr: 'France', jp: 'Japan' }
    const S2 = { in: ['Pune, India', 'Bengaluru, India', 'Gurugram, Haryana, India'], gb: ['London, United Kingdom', 'Manchester, England'], us: ['Austin, TX', 'Seattle, WA', 'New York, NY'], de: ['Berlin, Germany', 'Munich, Germany'], au: ['Sydney, Australia', 'Melbourne, VIC, Australia'], ae: ['Dubai, United Arab Emirates'], fr: ['Paris, France'], jp: ['Tokyo, Japan'] }
    let mismatches = 0
    let modes = { country: 0, locations: 0, none: 0 }
    let worseBy = 0
    let saved = 0
    let boardsRun = 0
    const reasons = {}
    for (let k = 0; k < 200; k++) {
      const shape = pick(['nested', 'country', 'locations'])
      const n = 60 + Math.floor(rnd() * 360)
      const weights = KINDS.map(() => rnd())
      const draw = () => { let t = rnd() * weights.reduce((a, b) => a + b, 0); for (let i = 0; i < KINDS.length; i++) { t -= weights[i]; if (t <= 0) return KINDS[i] } return KINDS[0] }
      const rows = RUNS(n).map(i => {
        const kind = draw()
        const site = pick(S2[kind])
        const row = { id: `r${k}-${i}`, age: (i * 28) / n, loc: site, country: C2[kind] }
        if (rnd() < 0.12) { // a role in two places
          const kind2 = draw()
          const site2 = pick(S2[kind2])
          const first = rnd() < 0.5
          Object.assign(row, { listLoc: '2 Locations', loc: first ? site : site2, sites: [site, site2], countries: [...new Set([C2[kind], C2[kind2]])] })
        } else if (shape === 'locations' && rnd() < 0.03) Object.assign(row, { loc: 'Remote', sites: ['Remote'], countries: [C2[kind]] }) // site mode only: a Remote site is ticked, a country filter would drop it (A3)
        return row
      })
      const facets = { shape }
      const base = await wd(rows, { ctx: { workdayScope: false }, fake: { facets } })
      const on = await wd(rows, { fake: { facets } })
      boardsRun++
      const mode = on.meta.scope?.applied ? (on.meta.scope.empty ? 'country' : on.meta.scope.mode) : 'none'
      modes[mode] = (modes[mode] || 0) + 1
      if (on.meta.scope && on.meta.scope.applied === false) reasons[on.meta.scope.reason] = (reasons[on.meta.scope.reason] || 0) + 1
      const same = on.meta.complete === base.meta.complete && JSON.stringify(keptIds(on.jobs)) === JSON.stringify(keptIds(base.jobs))
      if (!same) { mismatches++; if (mismatches <= 3) console.error(`  board ${k} (${shape}, ${n} roles, ${mode}): kept ${keptIds(on.jobs).length} vs ${keptIds(base.jobs).length}`) }
      if (on.calls.list.length > base.calls.list.length + 1) worseBy++
      saved += base.calls.list.length - on.calls.list.length
    }
    assert(mismatches === 0, `F1: on ${boardsRun} random boards (60-420 roles, 3 facet shapes, 8 countries, 12% of the roles in two places) the filtered pull and the full pull keep exactly the same roles and are complete alike`)
    assert(worseBy === 0, 'F2: the filtered pull never makes more than one list request more than the full pull')
    assert(modes.country > 20 && modes.locations > 20 && modes.none > 5, `F3: the boards cover both modes and the fall-back (country ${modes.country}, site ${modes.locations}, not filtered ${modes.none})`)
    assert(saved > 500, `F4: and the filter saved ${saved} list requests over those boards`)
    const allowed = new Set(['no_gain', 'too_many_ids', 'no_group', 'empty_unverified'])
    const surprising = Object.entries(reasons).filter(([r]) => !allowed.has(r))
    assert(surprising.length === 0, `F5: on boards whose list and facets agree no check of the answer ever fires (fall-backs seen: ${JSON.stringify(reasons)}) -- no first_page_mismatch, empty_contradicted, scoped_page_empty, unreadable_values or scope_* reason`)
  }

  // ================================================================ G. the service
  console.log('\n--- G. the service ---')
  const REAL = Date.now()
  const svcRows = rows => rows.map(r => ({ ...r, now: REAL }))
  const JOBS = 'ingested_company_jobs'
  const SYNC = 'company_source_sync_state'
  const makeSvc = (db, logged = []) => createCompanySourceService({ getDb: async () => db, log: line => logged.push(line) })
  const stored = (db, source) => db.collection(JOBS).docs.filter(d => !source || d.source === source)
  const byId = (db, source) => new Map(stored(db, source).map(d => [d.source_job_id, d]))
  const tick = () => new Promise(r => setTimeout(r, 4))
  const syncOf = db => db.collection(SYNC).docs.find(d => d.source_identifier === 'fakewd')
  {
    // G1. the result carries the summary; the stored roles are the same with the switch off
    const logged = []
    const dbOn = new FakeDb(); const on = makeSvc(dbOn, logged)
    let f = fakeWorkday(svcRows(rows300), { facets: { shape: 'nested' } }); global.fetch = f.handler
    const a = await on.ingestOne(wdCompany)
    process.env.COMPANY_SOURCE_WORKDAY_SCOPE = 'off'
    const dbOff = new FakeDb(); const off = makeSvc(dbOff)
    f = fakeWorkday(svcRows(rows300), { facets: { shape: 'nested' } }); global.fetch = f.handler
    const b = await off.ingestOne(wdCompany)
    const offCalls = f.calls
    delete process.env.COMPANY_SOURCE_WORKDAY_SCOPE
    assert(a.ok && b.ok && JSON.stringify([...byId(dbOn, wdSource).keys()].sort()) === JSON.stringify([...byId(dbOff, wdSource).keys()].sort()) && a.job_count === 120 && b.job_count === 120, 'G1: the filter on and off store the same 120 roles')
    assert(JSON.stringify(a.scope) === JSON.stringify({ mode: 'country', ids: 2, total: 120, of: 300 }) && !('scope' in b), 'G1: the result of the filtered pull says { mode: country, ids: 2, total: 120, of: 300 }; with COMPANY_SOURCE_WORKDAY_SCOPE=off it has no scope at all')
    assert(a.list_pages === 7 && b.list_pages === 15 && offCalls.bodies.every((x, k) => x === bodyOf(k * 20)), 'G1: 7 list requests against 15, and the request bodies of the switched-off service are Release 24\'s')
    assert(a.jobs_on_board === 120 && b.jobs_on_board === 300 && a.jobs_skipped_out_of_region === 0 && b.jobs_skipped_out_of_region === 180, 'G1: the board is the filtered list (120) when filtered, the whole board (300, 180 of them left out) when not')
    assert(syncOf(dbOn).health === 'healthy' && a.partial === undefined, 'G1: healthy, complete')
  }
  {
    // G2. a board that has been stored in full turns the filter on: the sharp-drop check holds back the closure once, and the foreign roles close at the third pull
    process.env.JOB_REGIONS = 'ALL'
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(svcRows(rows300), { facets: { shape: 'nested' } }); global.fetch = f.handler
    const p1 = await svc.ingestOne(wdCompany)
    assert(p1.ok && p1.job_count === 300 && stored(db, wdSource).length === 300 && p1.scope?.off === 'rule_off', 'G2: pull 1 (region rule off, as before the update): all 300 roles are stored, the filter is "off: rule_off"')
    delete process.env.JOB_REGIONS
    await tick()
    const p2 = await svc.ingestOne(wdCompany)
    assert(p2.ok && !p2.partial && p2.scope?.mode === 'country' && p2.jobs_on_board === 120 && p2.job_count === 120, 'G2: pull 2 (rule on): the filtered list holds 120 roles, all are touched')
    assert(p2.closure_skipped === 'sharp_drop' && p2.jobs_closed === 0 && stored(db, wdSource).every(d => d.status === 'active'), 'G2: the board is 120 where it was 300 (a sharp drop): nothing is closed in this pull')
    await tick()
    const p3 = await svc.ingestOne(wdCompany)
    assert(p3.ok && p3.closure_skipped === undefined && p3.jobs_closed === 180, 'G2: pull 3: the board is 120 as before, the closure runs and closes the 180 roles of other countries that two complete pulls did not see')
    const rows3 = byId(db, wdSource)
    assert([...rows3].filter(([k, d]) => (k.startsWith('in') || k.startsWith('gb')) ? d.status === 'active' : d.status === 'stale').length === 300 && (await svc.getActiveJobs({})).length === 120, 'G2: the 120 roles of India and the UK stay active, the 180 others are stale, only the 120 are shown')
  }
  {
    // G3. a board with no role of ours: one request, the board keeps its size and its health, and the stored roles of other countries close after two pulls
    process.env.JOB_REGIONS = 'ALL'
    const usOnly = svcRows(RUNS(300).map(i => ({ id: `us${i}`, age: (i * 25) / 300, loc: i % 2 ? 'Austin, TX' : 'Seattle, WA', country: COUNTRY.us })))
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(usOnly, { facets: { shape: 'nested' } }); global.fetch = f.handler
    await svc.ingestOne(wdCompany)
    assert(stored(db, wdSource).length === 300, 'G3: (setup) 300 US roles stored while the rule was off')
    delete process.env.JOB_REGIONS
    await tick()
    const before = f.calls.list.length
    const p2 = await svc.ingestOne(wdCompany)
    assert(f.calls.list.length - before === 1 && p2.ok && p2.job_count === 0 && p2.jobs_on_board === 300 && p2.jobs_skipped_out_of_region === 300 && p2.list_pages === 1 && !p2.partial && p2.listings === 0, 'G3: pull 2: one list request; 0 stored, the board still counts 300 (all left out because of their country)')
    assert(JSON.stringify(p2.scope) === JSON.stringify({ mode: 'empty', of: 300 }) && p2.closure_skipped === undefined && p2.jobs_closed === 0 && syncOf(db).health === 'healthy', 'G3: scope = { mode: empty, of: 300 }; no hold-back of the closure; health stays healthy')
    await tick()
    const p3 = await svc.ingestOne(wdCompany)
    assert(p3.jobs_closed === 300 && stored(db, wdSource).every(d => d.status === 'stale'), 'G3: pull 3: the 300 roles nobody has seen for two complete pulls close')
  }
  {
    // G4. the pure summaries
    assert(scopeSummary(undefined) === undefined && scopeSummary(null) === undefined && scopeSummary('x') === undefined, 'G4: scopeSummary of nothing is nothing')
    assert(JSON.stringify(scopeSummary({ applied: false, reason: 'no_gain' })) === '{"off":"no_gain"}' && JSON.stringify(scopeSummary({ applied: false })) === '{"off":"unknown"}', 'G4: not applied -> { off: reason }')
    assert(JSON.stringify(scopeSummary({})) === '{"off":"unknown"}' && JSON.stringify(scopeSummary({ reason: 'no_gain' })) === '{"off":"no_gain"}', 'G4: a report that does not say it was applied is read as not applied')
    assert(JSON.stringify(scopeSummary({ applied: true, empty: true, unscoped_total: 2000 })) === '{"mode":"empty","of":2000}', 'G4: empty -> { mode: empty, of }')
    assert(JSON.stringify(scopeSummary({ applied: true, mode: 'locations', ids: 16, scoped_total: 418, unscoped_total: 2000, facet: 'locations' })) === '{"mode":"locations","ids":16,"total":418,"of":2000}', 'G4: applied -> { mode, ids, total, of }')
    const t = tallyScope([{ ok: true }, { scope: { mode: 'country', ids: 2, total: 120, of: 300 } }, { scope: { mode: 'locations', ids: 3, total: 80, of: 400 } }, { scope: { mode: 'empty', of: 2000 } }, { scope: { off: 'no_gain' } }, { scope: { off: 'no_gain' } }, { scope: { off: 'scope_rejected' } }, undefined], true)
    assert(JSON.stringify(t) === JSON.stringify({ enabled: true, applied: 2, empty: 1, fallback: 3, fallback_reasons: { no_gain: 2, scope_rejected: 1 }, filtered_roles: 200, of_roles: 700 }), 'G4: tallyScope counts boards filtered (2), empty (1), paged in full (3, by reason) and the roles asked for against the boards\' size')
    assert(JSON.stringify(tallyScope([], false)) === JSON.stringify({ enabled: false, applied: 0, empty: 0, fallback: 0, fallback_reasons: {}, filtered_roles: 0, of_roles: 0 }), 'G4: nothing ran: all zero')
    const NEW_REASONS = ['first_page_mismatch', 'empty_contradicted', 'scoped_page_empty', 'unreadable_values', 'scope_deadline']
    assert(NEW_REASONS.every(r => JSON.stringify(scopeSummary({ applied: false, reason: r })) === JSON.stringify({ off: r })), 'G4: the reasons of the second-round checks pass through the summary as they are')
    const t2 = tallyScope(NEW_REASONS.map(r => ({ scope: { off: r } })).concat([{ scope: { off: 'first_page_mismatch' } }]), true)
    assert(t2.fallback === 6 && t2.fallback_reasons.first_page_mismatch === 2 && NEW_REASONS.every(r => t2.fallback_reasons[r] >= 1), 'G4: and the tally counts each of them by name')
  }
  {
    // G5. ingestAll: paging.scope and the log line, with a registry of two Workday boards (loadRegistry() reads it from the working directory, once per module instance)
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-scope-'))
    fs.mkdirSync(path.join(tmp, 'services/jobs/sources'), { recursive: true })
    const second = { ...wdCompany, company: 'SmallWd', tenant: 'smallwd', source_identifier: 'smallwd', careers_url: 'https://smallwd.example/careers' }
    fs.writeFileSync(path.join(tmp, 'services/jobs/sources/registry.json'), JSON.stringify({ companies: [wdCompany, second] }))
    process.chdir(tmp)
    try {
      const mod = await import('../../services/jobs/sources/company-source.service.js?scope-ingest-all')
      const logged = []
      const db = new FakeDb()
      const svc = mod.createCompanySourceService({ getDb: async () => db, log: l => logged.push(l) })
      const big = fakeWorkday(svcRows(rows300), { facets: { shape: 'nested' } })
      const small = fakeWorkday(svcRows(board(60)), { facets: { shape: 'nested' } })
      global.fetch = (url, opts) => (String(url).includes('smallwd') ? small.handler(url, opts) : big.handler(url, opts))
      const res = await svc.ingestAll()
      const s = res.paging.scope
      assert(s.enabled === true && s.applied === 1 && s.empty === 0 && s.fallback === 1 && JSON.stringify(s.fallback_reasons) === '{"no_gain":1}' && s.filtered_roles === 120 && s.of_roles === 300, 'G5: paging.scope: 1 board filtered (120 of its 300 roles), 1 paged in full (no_gain: a 60-role board)')
      const line = logged.find(l => l.includes('ingestion scope'))
      assert(!!line && line.includes('1 Workday boards asked for the offered countries only (120 of their 300 roles)') && line.includes('0 hold none of ours') && line.includes('1 paged in full'), 'G5: the greppable "ingestion scope" line says so')
      assert(logged.findIndex(l => l.includes('ingestion paging')) < logged.findIndex(l => l.includes('ingestion scope')), 'G5: and comes after the paging line')
      process.env.COMPANY_SOURCE_WORKDAY_SCOPE = 'off'
      const logged2 = []
      const svc2 = mod.createCompanySourceService({ getDb: async () => new FakeDb(), log: l => logged2.push(l) })
      const res2 = await svc2.ingestAll()
      delete process.env.COMPANY_SOURCE_WORKDAY_SCOPE
      assert(res2.paging.scope.enabled === false && res2.paging.scope.applied === 0 && res2.paging.scope.fallback === 0 && !logged2.some(l => l.includes('ingestion scope')), 'G5: switched off: paging.scope.enabled is false, nothing is tallied, no scope line')
    } finally {
      process.chdir(originalCwd)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
  {
    // G6. one Workday board that is paged in full (no applied filter at all) still gets the line: the line is about "boards asked", not "boards filtered"
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-scope1-'))
    fs.mkdirSync(path.join(tmp, 'services/jobs/sources'), { recursive: true })
    const only = { ...wdCompany, company: 'OnlyWd', tenant: 'onlywd', source_identifier: 'onlywd', careers_url: 'https://onlywd.example/careers' }
    fs.writeFileSync(path.join(tmp, 'services/jobs/sources/registry.json'), JSON.stringify({ companies: [only] }))
    process.chdir(tmp)
    try {
      const mod = await import('../../services/jobs/sources/company-source.service.js?scope-ingest-one')
      const logged = []
      const svc = mod.createCompanySourceService({ getDb: async () => new FakeDb(), log: l => logged.push(l) })
      const small = fakeWorkday(svcRows(board(60)), { facets: { shape: 'nested' } })
      global.fetch = (url, opts) => small.handler(url, opts)
      const res = await svc.ingestAll()
      const s = res.paging.scope
      assert(s.applied === 0 && s.empty === 0 && s.fallback === 1 && JSON.stringify(s.fallback_reasons) === '{"no_gain":1}', 'G6: one board paged in full (no_gain): tallied')
      const line = logged.find(l => l.includes('ingestion scope'))
      assert(!!line && line.includes('0 Workday boards asked for the offered countries only') && line.includes('1 paged in full'), 'G6: ...and the "ingestion scope" line is written for it (a single board is enough)')
    } finally {
      process.chdir(originalCwd)
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
} finally {
  global.fetch = originalFetch
  process.chdir(originalCwd)
  for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
}
console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
