#!/usr/bin/env node
// Nov 2026 -- "only India, Australia, the UK and the UAE for now": what the hourly pull and the read side do with a role of another country.
// (services/jobs/sources/company-source.service.js ingestOne() / ingestAll() / getActiveJobs() / searchActiveJobs() and the `regionOk` test of
// services/jobs/sources/job-search-index.js. The rule itself -- which text counts as which country -- has its own suite,
// tests/jobs/job-region-policy.mjs; this file proves the WIRING, end to end against an in-memory Mongo.)
//
// What must hold:
//   1. with no setting at all the rule is ON (India, Australia, the UK, the UAE): a role of another country is not stored, counted as "out of
//      region"; a role with no place in its text ("Remote") is kept; a role whose place cannot be read is dropped AND counted separately with
//      a sample of its text, so a missing name can be added;
//   2. `regionConfig` (tests) beats JOB_REGIONS; JOB_REGIONS=IN narrows it, JOB_REGIONS=ALL switches the rule off, JOB_REGIONS_KEEP_UNPLACED=off
//      drops "Remote" too; both write paths (change-only and full upsert) obey it;
//   3. THE CLOSURE RULE'S SANITY CHECKS ARE UNCHANGED: the board's size is counted before the region filter, so
//        - a board of 30 with 25 roles of other countries does NOT look like a "sharp drop" when the rule is switched on: the 25 roles we
//          already stored are not refreshed, and they close at the second pull after, exactly like roles older than the age window;
//        - a board that really collapses (30 -> 5 listed roles) is still a sharp drop and closes nothing;
//        - a board that lists only other countries' roles is a working source (healthy), not an empty or failed one;
//   4. a role of another country that is already stored leaves search results at once (getActiveJobs and the search index), before anything has
//      closed or deleted it; the index picks up a change of JOB_REGIONS at its next reload;
//   5. a role we already store is never rewritten because the rule switched on (no new stored field, same content hash);
//   6. ingestAll() reports the rule in its summary and logs one line with examples when places could not be read.
//
// Fully offline: the ATS answer is a stubbed global.fetch, Mongo is tests/_support/fake-mongo.mjs.
// Run with: node tests/jobs/company-source-region.mjs

import { FakeDb } from '../_support/fake-mongo.mjs'

// Release 17: a 503 from an employer is retried with a real backoff; this file serves a permanent 503 to the companies it does not care about.
process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
const savedRegions = process.env.JOB_REGIONS
const savedKeep = process.env.JOB_REGIONS_KEEP_UNPLACED
delete process.env.JOB_REGIONS
delete process.env.JOB_REGIONS_KEEP_UNPLACED

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const DAY = 86400e3
const RUNS = n => Array.from({ length: n }, (_, i) => i)

const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const { resolveRegionConfig } = await import('../../services/jobs/sources/job-region-policy.js')
const fs = await import('node:fs')

// ---------------------------------------------------------------- fixtures
const ago = d => new Date(Date.now() - d * DAY).toISOString()
const gh = (id, where = 'Remote', over = {}) => ({ id, title: `Role ${id}`, location: { name: where }, absolute_url: `https://acme.example/${id}`, content: `<p>role ${id}</p>`, first_published: ago(3), ...over })
const serve = list => { global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: list }) }) }
const company = { company: 'Acme', domain: 'acme.example', careers_url: 'https://acme.example/careers', ats_provider: 'greenhouse', source_identifier: 'acme', ingestion_adapter: 'greenhouse', enabled: true }
const key = id => `direct:greenhouse:acme:${id}`
const makeEnv = (opts = {}) => {
  const db = new FakeDb()
  const lines = []
  const svc = createCompanySourceService({ getDb: async () => db, log: (...a) => lines.push(a.join(' ')), ...opts })
  const jobs = db.collection('ingested_company_jobs')
  const status = id => jobs.docs.find(d => d.dedup_key === key(id))?.status
  const doc = id => jobs.docs.find(d => d.dedup_key === key(id))
  return { db, svc, jobs, sync: db.collection('company_source_sync_state'), lines, status, doc }
}
const originalFetch = global.fetch

// A board with every kind of role: four places we offer, one with no place, three of other countries, one nobody can read.
const BOARD9 = [
  gh(1, 'Bengaluru, Karnataka, India'),
  gh(2, 'Sydney, NSW, Australia'),
  gh(3, 'London, United Kingdom'),
  gh(4, 'Dubai, United Arab Emirates'),
  gh(5, 'Remote'),
  gh(6, 'Austin, TX'),
  gh(7, 'Dublin, Ireland'),
  gh(8, 'Remote - USA'),
  gh(9, 'Building 5, Tech Park'),
]
const titlesOf = list => list.map(j => j.title).sort().join()

// ---------------------------------------------------------------- 1. the default rule (no setting at all)
{
  const { svc, jobs, sync, doc, lines } = makeEnv()
  serve(BOARD9)
  const r = await svc.ingestOne(company)
  assert(r.ok === true && r.jobs_on_board === 9, 'the board lists 9 roles and the result says so (the board is counted before the region filter)')
  assert(r.job_count === 5 && jobs.docs.length === 5, 'with no setting the rule is on: 5 roles are kept (4 in India, Australia, the UK and the UAE + 1 with no place) and stored')
  assert([1, 2, 3, 4, 5].every(i => doc(i)) && [6, 7, 8, 9].every(i => !doc(i)), 'Bengaluru, Sydney, London, Dubai and "Remote" are stored; Austin, Dublin, "Remote - USA" and the unreadable place never reach the database')
  assert(r.jobs_skipped_out_of_region === 4, 'the 4 roles left out are counted as out of region')
  assert(r.jobs_region_unknown === 1 && JSON.stringify(r.region_unknown_samples) === JSON.stringify(['Building 5, Tech Park']), 'one of them was left out only because its place could not be read, and its text is given as a sample')
  assert(r.jobs_skipped_too_old === 0 && r.jobs_closed === 0, 'nothing else changed: no role is "too old", nothing closed')
  assert(sync.docs[0].jobs_on_board === 9 && sync.docs[0].job_count === 5 && sync.docs[0].jobs_skipped_out_of_region === 4, 'the sync state remembers the board size (9), the roles kept (5) and the roles left out for their country (4)')
  assert(sync.docs[0].health === 'healthy', 'the company is recorded as healthy')
  const shown = await svc.getActiveJobs({})
  assert(titlesOf(shown) === 'Role 1,Role 2,Role 3,Role 4,Role 5', 'getActiveJobs shows exactly those 5')
  assert(lines.length === 0, 'a single-company pull writes no log lines of its own')

  // a role with no known country but an obvious foreign one is never "unknown"
  const again = makeEnv()
  serve([gh(1, 'Austin, TX'), gh(2, 'Remote - USA')])
  const r2 = await again.svc.ingestOne(company)
  assert(r2.ok && r2.job_count === 0 && r2.jobs_skipped_out_of_region === 2 && !('jobs_region_unknown' in r2) && !('region_unknown_samples' in r2), 'roles of known foreign places are "out", not "unknown": no unknown counter and no sample in the result')
}

// ---------------------------------------------------------------- 2. the settings
{
  // regionConfig (what tests pass) beats the environment
  process.env.JOB_REGIONS = 'ALL'
  const narrow = makeEnv({ regionConfig: resolveRegionConfig({ JOB_REGIONS: 'IN' }) })
  serve(BOARD9)
  const r = await narrow.svc.ingestOne(company)
  assert(r.job_count === 2 && narrow.doc(1) && narrow.doc(5) && narrow.jobs.docs.length === 2 && r.jobs_skipped_out_of_region === 7, 'regionConfig IN (while the environment says ALL): only the India role and the "Remote" role are stored, 7 left out')
  const off = makeEnv({ regionConfig: resolveRegionConfig({ JOB_REGIONS: 'ALL' }) })
  delete process.env.JOB_REGIONS
  const r2 = await off.svc.ingestOne(company)
  assert(r2.job_count === 9 && off.jobs.docs.length === 9 && r2.jobs_skipped_out_of_region === 0 && !('jobs_region_unknown' in r2), 'regionConfig ALL (while the environment holds nothing): all 9 roles are stored, nothing is counted as left out')

  // the environment (the production road)
  process.env.JOB_REGIONS = 'ALL'
  const envOff = makeEnv()
  const r3 = await envOff.svc.ingestOne(company)
  assert(r3.job_count === 9 && r3.jobs_skipped_out_of_region === 0, 'JOB_REGIONS=ALL in the environment switches the rule off: all 9 roles are stored')
  process.env.JOB_REGIONS = 'IN'
  const envIn = makeEnv()
  const r4 = await envIn.svc.ingestOne(company)
  assert(r4.job_count === 2 && r4.jobs_skipped_out_of_region === 7 && envIn.jobs.docs.length === 2, 'JOB_REGIONS=IN: only India (and the role with no place) is kept')
  process.env.JOB_REGIONS = 'IN,AU'
  const envInAu = makeEnv()
  const r5 = await envInAu.svc.ingestOne(company)
  assert(r5.job_count === 3 && envInAu.doc(1) && envInAu.doc(2) && envInAu.doc(5) && !envInAu.doc(3), 'JOB_REGIONS=IN,AU: India, Australia and the role with no place; London and Dubai are out')
  process.env.JOB_REGIONS = 'banana'
  const typo = makeEnv()
  const r6 = await typo.svc.ingestOne(company)
  assert(r6.job_count === 5 && r6.jobs_skipped_out_of_region === 4, 'an unreadable JOB_REGIONS falls back to the default (a typo can neither empty the site nor open it)')
  delete process.env.JOB_REGIONS

  // "Remote" with no place at all: kept by default, dropped when asked
  const strict = makeEnv({ regionConfig: resolveRegionConfig({ JOB_REGIONS_KEEP_UNPLACED: 'off' }) })
  serve(BOARD9)
  const r7 = await strict.svc.ingestOne(company)
  assert(r7.job_count === 4 && !strict.doc(5) && r7.jobs_skipped_out_of_region === 5 && r7.jobs_region_unknown === 1, 'JOB_REGIONS_KEEP_UNPLACED=off drops "Remote" as well (4 kept, 5 left out) -- and that one is not counted as an unreadable place')
  process.env.JOB_REGIONS_KEEP_UNPLACED = 'off'
  const strictEnv = makeEnv()
  const r8 = await strictEnv.svc.ingestOne(company)
  delete process.env.JOB_REGIONS_KEEP_UNPLACED
  assert(r8.job_count === 4 && !strictEnv.doc(5), 'the same through the environment')

  // both write paths
  const full = makeEnv({ changeOnlyWrites: false })
  const r9 = await full.svc.ingestOne(company)
  assert(r9.job_count === 5 && full.jobs.docs.length === 5 && [6, 7, 8, 9].every(i => !full.doc(i)), 'with change-only writes off (full upserts) the rule applies in exactly the same way')
}

// ---------------------------------------------------------------- 3. what the unknown sample looks like
{
  const { svc } = makeEnv()
  // the long text and the text seen twice come FIRST, so the 5-sample cap cannot hide how they are handled
  const unreadable = ['X'.repeat(200) + ' Tech Park', 'Corporate Park Phase 2', 'Corporate Park Phase 2', '2 Locations', 'Building 5, Tech Park', 'Join us (Remote)', 'Work with us', 'Telecommute']
  serve(unreadable.map((w, i) => gh(i + 1, w)))
  const r = await svc.ingestOne(company)
  assert(r.jobs_region_unknown === 8 && r.job_count === 0, 'eight roles whose places cannot be read are all left out and all counted')
  assert(r.region_unknown_samples.length === 5, 'at most 5 sample texts per company go into the result')
  assert(new Set(r.region_unknown_samples).size === 5 && r.region_unknown_samples.filter(t => t === 'Corporate Park Phase 2').length === 1, 'the samples are different texts (a text seen twice is shown once)')
  assert(r.region_unknown_samples[0].length === 80 && r.region_unknown_samples.every(t => t.length <= 80), 'a very long location text is cut to 80 characters')
}

// ---------------------------------------------------------------- 4. the board is counted BEFORE the filter: a store full of other countries closes cleanly
const INDIA30 = RUNS(5).map(i => gh(1 + i, 'Pune, Maharashtra, India'))
const OTHER = ['Austin, TX', 'Remote - USA', 'New York, NY', 'Toronto, ON, Canada', 'Berlin, Germany']
const OUTSIDE25 = RUNS(25).map(i => gh(101 + i, OTHER[i % OTHER.length]))
const BOARD30 = [...INDIA30, ...OUTSIDE25]
{
  // pull 1 with the rule OFF (the store as it is today: roles of every country), pulls 2 and 3 with the rule on (default)
  process.env.JOB_REGIONS = 'ALL'
  const { svc, jobs, doc, status, sync } = makeEnv()
  serve(BOARD30)
  const p1 = await svc.ingestOne(company)
  assert(p1.ok && p1.job_count === 30 && jobs.docs.length === 30 && p1.jobs_skipped_out_of_region === 0, 'pull 1 (rule off, as before the update): all 30 roles are stored')
  const seenAtPull1 = Object.fromEntries(OUTSIDE25.map(j => [j.id, doc(j.id).last_seen_at]))
  const indiaHashes = Object.fromEntries(INDIA30.map(j => [j.id, doc(j.id).content_hash]))

  delete process.env.JOB_REGIONS // the update ships: the default rule is on
  await sleep(5)
  const p2 = await svc.ingestOne(company)
  assert(p2.ok && p2.job_count === 5 && p2.jobs_on_board === 30 && p2.jobs_skipped_out_of_region === 25, 'pull 2 (rule on): the board still lists 30 roles, 5 are kept, 25 are left out')
  assert(p2.jobs_closed === 0 && p2.closure_skipped === undefined, 'pull 2 closes nothing and is not held back by the sharp-drop check')
  assert(p2.jobs_unchanged === 5 && p2.jobs_rewritten === 0, 'the 5 roles of India are only touched: not one is rewritten because the rule switched on (no new stored field, same content hash)')
  assert(INDIA30.every(j => doc(j.id).content_hash === indiaHashes[j.id]), '...and their content hashes are unchanged')
  assert(OUTSIDE25.every(j => doc(j.id).last_seen_at === seenAtPull1[j.id]), 'the 25 stored roles of other countries are NOT refreshed: their last_seen_at stays where pull 1 put it')
  assert(OUTSIDE25.every(j => status(j.id) === 'active'), 'after one pull they are still active in the database (one miss may be a hiccup)...')
  assert(titlesOf(await svc.getActiveJobs({})) === 'Role 1,Role 2,Role 3,Role 4,Role 5', '...but getActiveJobs already shows only the 5 roles of India')
  assert(sync.docs[0].jobs_on_board === 30 && sync.docs[0].job_count === 5 && sync.docs[0].jobs_skipped_out_of_region === 25, 'the sync state holds the board size (30), the roles kept (5) and the roles left out (25)')

  await sleep(5)
  const p3 = await svc.ingestOne(company)
  assert(p3.ok && p3.jobs_closed === 25 && p3.closure_skipped === undefined, 'pull 3: the 25 roles missing from two pulls in a row are closed -- the same road a role older than the age window takes')
  assert(OUTSIDE25.every(j => status(j.id) === 'stale') && INDIA30.every(j => status(j.id) === 'active'), 'all 25 are stale and the 5 roles of India are active')
  assert(p3.jobs_on_board === 30 && p3.jobs_skipped_out_of_region === 25, 'pull 3 still sees a board of 30')

  await sleep(5)
  const p4 = await svc.ingestOne(company)
  assert(p4.ok && p4.jobs_closed === 0 && p4.closure_skipped === undefined && INDIA30.every(j => status(j.id) === 'active'), 'pull 4 has nothing left to close and leaves the 5 roles alone')
  assert(titlesOf(await svc.getActiveJobs({})) === 'Role 1,Role 2,Role 3,Role 4,Role 5', 'only the 5 roles of India are ever shown')
}

// ---------------------------------------------------------------- 5. the sanity checks of the closure rule still work with the rule on
{
  // a board that really collapses is still a sharp drop (30 listed -> 5 listed), whatever the region rule does
  process.env.JOB_REGIONS = 'ALL'
  const { svc, status } = makeEnv()
  serve(BOARD30); await svc.ingestOne(company)
  delete process.env.JOB_REGIONS
  await sleep(5); await svc.ingestOne(company)
  await sleep(5)
  serve(INDIA30) // the careers page now lists only the 5 roles of India: that is a collapse of the board, not a clean-up of other countries
  const drop = await svc.ingestOne(company)
  assert(drop.ok && drop.closure_skipped === 'sharp_drop' && drop.jobs_closed === 0 && OUTSIDE25.every(j => status(j.id) === 'active'), 'a board that falls from 30 listed roles to 5 is still a sharp drop: nothing closes that pull')

  // an empty board still closes nothing
  await sleep(5)
  serve([])
  const empty = await svc.ingestOne(company)
  assert(empty.ok && empty.closure_skipped === 'empty_pull' && empty.jobs_closed === 0, 'an empty answer still closes nothing')
}
{
  // a board of only other countries' roles is a working source
  const { svc, jobs, sync, status } = makeEnv()
  serve(OUTSIDE25)
  const r = await svc.ingestOne(company)
  assert(r.ok && r.job_count === 0 && r.jobs_on_board === 25 && r.jobs_skipped_out_of_region === 25 && jobs.docs.length === 0, 'a board of 25 roles, all of other countries: nothing is stored, the board is still counted')
  assert(sync.docs[0].health === 'healthy' && sync.docs[0].last_error === null, 'such a company is healthy: a working source with nothing for the countries offered, not an empty or failed one')
  await sleep(5)
  const r2 = await svc.ingestOne(company)
  assert(r2.ok && r2.closure_skipped !== 'empty_pull' && r2.jobs_closed === 0 && status(101) === undefined, 'the next pull does not treat it as an empty board either')
}
{
  // roles that come and go inside the countries offered close as they always did
  const { svc, status } = makeEnv()
  serve([gh(1, 'Bengaluru, India'), gh(2, 'London, UK'), gh(3, 'Sydney, Australia')])
  await svc.ingestOne(company)
  await sleep(5)
  serve([gh(1, 'Bengaluru, India'), gh(2, 'London, UK')])
  await svc.ingestOne(company)
  await sleep(5)
  const r = await svc.ingestOne(company)
  assert(r.jobs_closed === 1 && status(3) === 'stale' && status(1) === 'active' && status(2) === 'active', 'a role of a country offered that left the careers page still closes after two pulls')
}
{
  // a role that moves country: stored as Pune, now "Austin, TX" -- no longer refreshed, closes; and moving back revives it
  const { svc, doc, status } = makeEnv()
  serve([gh(1, 'Pune, India'), gh(2, 'London, UK')])
  await svc.ingestOne(company)
  await sleep(5)
  serve([gh(1, 'Austin, TX'), gh(2, 'London, UK')])
  const r2 = await svc.ingestOne(company)
  assert(r2.jobs_skipped_out_of_region === 1 && r2.job_count === 1, 'a role whose location was changed to another country is left out of the pull')
  assert(doc(1).location === 'Pune, India' && status(1) === 'active', 'the row keeps what was stored (it is not rewritten with the new place), and is still active after one pull')
  await sleep(5)
  await svc.ingestOne(company)
  assert(status(1) === 'stale', 'two pulls later it is closed')
  await sleep(5)
  serve([gh(1, 'Pune, India'), gh(2, 'London, UK')])
  const back = await svc.ingestOne(company)
  assert(back.ok && status(1) === 'active', 'if the role moves back to India it is revived by the normal touch')
}

// ---------------------------------------------------------------- 6. a stored role of another country leaves the read side at once
{
  const row = (jobs, id, location, over = {}) => jobs.docs.push({
    _id: `r${id}`, dedup_key: key(id), source: 'direct:greenhouse:acme', source_job_id: String(id), title: `Engineer ${id}`, company: 'Acme', location,
    status: 'active', first_seen_at: ago(1), last_seen_at: ago(0.1), posted_at: ago(2), date_unknown: false, ...over,
  })
  const fill = jobs => {
    const add = (id, location, over) => row(jobs, id, location, over)
    add(1, 'Bengaluru, India'); add(2, 'London, UK'); add(3, 'Remote'); add(4, 'Austin, TX'); add(5, 'Dublin, Ireland'); add(6, 'Building 5, Tech Park')
    add(7, 'Sydney, Australia', { status: 'stale' })
  }
  const clock = { t: Date.now() }
  const env = makeEnv({ windowNow: () => clock.t, searchIndexOptions: { now: () => clock.t } })
  fill(env.jobs)
  assert(titlesOf(await env.svc.getActiveJobs({})) === 'Engineer 1,Engineer 2,Engineer 3', 'getActiveJobs: only the roles of India and the UK and the one with no place; Austin, Dublin and the unreadable place are hidden, the closed Sydney role too')
  assert(titlesOf(await env.svc.searchActiveJobs({ query: '' })) === 'Engineer 1,Engineer 2,Engineer 3', 'searchActiveJobs (the search index) shows exactly the same set')
  assert(titlesOf(await env.svc.searchActiveJobs({ query: 'engineer' })) === 'Engineer 1,Engineer 2,Engineer 3', 'a text search finds only those 3 as well')
  assert((await env.svc.searchActiveJobs({ query: 'dublin' })).length === 0 && (await env.svc.searchActiveJobs({ location: 'Austin' })).length === 0, 'searching for a hidden role by its city finds nothing')
  assert(env.lines.some(l => l.includes('[job-search-index] refreshed') && l.includes('3 stored roles outside the regions offered left out')), 'the index log line says how many stored roles it left out (3)')
  assert(env.svc.searchIndex.stats().refreshes === 1, 'all of that cost one index load')

  // a change of JOB_REGIONS reaches the index at its next reload (10 minutes, stale-while-revalidate)
  process.env.JOB_REGIONS = 'ALL'
  const still = await env.svc.searchActiveJobs({ query: '' })
  assert(still.length === 3, 'a change of JOB_REGIONS does not touch a loaded index...')
  clock.t += 11 * 60_000
  await env.svc.searchActiveJobs({ query: '' })
  await env.svc.searchIndex.whenIdle()
  const all = await env.svc.searchActiveJobs({ query: '' })
  assert(titlesOf(all) === 'Engineer 1,Engineer 2,Engineer 3,Engineer 4,Engineer 5,Engineer 6', '...but the next reload takes the new setting: with the rule off all 6 active roles are shown')
  assert(titlesOf(await env.svc.getActiveJobs({})) === 'Engineer 1,Engineer 2,Engineer 3,Engineer 4,Engineer 5,Engineer 6', 'getActiveJobs follows the setting at once')
  assert(!env.lines.slice(-1)[0].includes('outside the regions offered left out'), 'and the index log line no longer mentions left-out roles')
  delete process.env.JOB_REGIONS

  // the option: rule switched off for one service only
  const optOff = makeEnv({ regionConfig: resolveRegionConfig({ JOB_REGIONS: 'ALL' }) })
  fill(optOff.jobs)
  assert((await optOff.svc.getActiveJobs({})).length === 6 && (await optOff.svc.searchActiveJobs({ query: '' })).length === 6, 'with the rule off both read paths show every active role')
  const optAu = makeEnv({ regionConfig: resolveRegionConfig({ JOB_REGIONS: 'AU' }) })
  fill(optAu.jobs)
  optAu.jobs.docs.find(d => d.dedup_key === key(7)).status = 'active'
  assert(titlesOf(await optAu.svc.searchActiveJobs({ query: '' })) === 'Engineer 3,Engineer 7', 'with only Australia on, the index shows Sydney (and the role with no place), nothing else')

  // the kill switch of the index itself still falls back to getActiveJobs() and keeps the rule
  const noIndex = makeEnv({ searchIndexOptions: { enabled: false } })
  fill(noIndex.jobs)
  assert(titlesOf(await noIndex.svc.searchActiveJobs({ query: '' })) === 'Engineer 1,Engineer 2,Engineer 3', 'with the search index switched off, the fallback read applies the same rule')
}

// ---------------------------------------------------------------- 7. ingestAll(): the summary and the log
{
  const registry = JSON.parse(fs.readFileSync('services/jobs/sources/registry.json', 'utf8')).companies
  const greenhouse = registry.filter(c => c.enabled && c.ingestion_adapter === 'greenhouse').length
  assert(greenhouse > 0, `the registry has Greenhouse companies to run through (${greenhouse})`)
  const guard = () => ({ admit: async () => ({ ok: true, release() {} }), limitMb: 512, softCeilingMb: 358, hardCeilingMb: 450, throttled: 0, skipped: 0 })
  const { svc, lines, jobs } = makeEnv({ createGuard: guard })
  global.fetch = async url => (String(url).includes('boards-api.greenhouse.io')
    ? { ok: true, status: 200, json: async () => ({ jobs: BOARD9 }) }
    : { ok: false, status: 503 })
  const res = await svc.ingestAll()
  const ghResults = res.companies.filter(c => c.ok === true)
  assert(ghResults.length === greenhouse, 'every Greenhouse company of the registry was pulled (the other platforms got a 503 and failed)')
  assert(res.roles.region === 'IN,AU,GB,AE', 'the run summary names the rule: IN,AU,GB,AE')
  assert(res.roles.jobs_on_board === greenhouse * 9 && res.roles.jobs_skipped_out_of_region === greenhouse * 4 && res.roles.jobs_region_unknown === greenhouse, 'the summary adds up every company: boards of 9, 4 left out for their country each, 1 unreadable each')
  assert(res.writes.jobs_total === greenhouse * 5 && jobs.docs.length === greenhouse * 5, 'and only the kept roles were stored: 5 per company')
  const rolesLine = lines.find(l => l.includes('ingestion roles'))
  assert(rolesLine && rolesLine.includes('"region":"IN,AU,GB,AE"') && rolesLine.includes(`"jobs_skipped_out_of_region":${greenhouse * 4}`), 'the "ingestion roles" log line carries the rule and the count')
  const regionLine = lines.find(l => l.includes('ingestion region:'))
  assert(regionLine && regionLine.includes(`${greenhouse} roles were left out because their place could not be read`) && regionLine.includes('Building 5, Tech Park') && regionLine.includes('job-region-places.js'), 'one more log line names the unreadable places and the file to add them to')

  const off = makeEnv({ createGuard: guard, regionConfig: resolveRegionConfig({ JOB_REGIONS: 'ALL' }) })
  const resOff = await off.svc.ingestAll()
  assert(resOff.roles.region === 'off' && resOff.roles.jobs_skipped_out_of_region === 0 && resOff.writes.jobs_total === greenhouse * 9, 'with the rule off the summary says "off" and every role of every board is stored')
  assert(!off.lines.some(l => l.includes('ingestion region:')), 'and the unreadable-places line is not logged')
}

global.fetch = originalFetch
if (savedRegions === undefined) delete process.env.JOB_REGIONS; else process.env.JOB_REGIONS = savedRegions
if (savedKeep === undefined) delete process.env.JOB_REGIONS_KEEP_UNPLACED; else process.env.JOB_REGIONS_KEEP_UNPLACED = savedKeep
console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
