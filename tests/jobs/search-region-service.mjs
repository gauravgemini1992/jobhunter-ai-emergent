#!/usr/bin/env node
// Nov 2026 -- the SEARCH side of two changes, through the REAL jobsService.search() (services/jobs/jobs.service.js), the REAL provider registry
// (services/jobs/providers/registry.js), the REAL location data service and the REAL region rule:
//
//   A. "only India, Australia, the UK and the UAE for now" (services/jobs/sources/job-region-policy.js)
//   B. the memory fix: the result cache is bounded by BYTES, identical searches share one fetch, only a few provider fan-outs run at once
//      (services/jobs/search-cache.js; the production crash of 5 Nov 2026 is described at the top of that file)
//
// The rule itself (which text counts as which country) and the cache module on its own have their own suites (job-region-policy.mjs,
// search-cache.mjs). This file proves the WIRING in the service a visitor actually reaches:
//   1. a search for a country that is not offered (an old saved search, a typed link) asks NO job board and NO stored roles, answers with an
//      empty list and a notice (`_meta.region.notice`), is handed back to the person (work_done false: no plan use is taken for it), and the
//      answer is NEVER cached and never waits for the limiter (a made-up country must not take a cache entry from a real search); a country that
//      cannot be read ("India", "zzz") is treated the same way, a blank or missing one is not blocked; JOB_REGIONS=ALL opens it, JOB_REGIONS=IN narrows it;
//   2. the roles the live boards return go through the same region test as the stored ones, BEFORE they are cached (a dropped role is not in
//      the cache: jobsService.similar() cannot find it), next to the existing 60-day window; "Remote" is kept, JOB_REGIONS_KEEP_UNPLACED=off drops it;
//   3. a stored role of another country that is still in the database is never in a search result;
//   4. the real registry does not ask a board that cannot have a role of an offered country (USAJOBS, Arbeitnow; Reed only while the UK is
//      offered) and reports it in `skipped_region`;
//   5. the cache: hit / miss / forceRefresh, one fetch for five identical concurrent searches, never more than two fan-outs at once, an entry
//      cap, a byte budget (a result set over it is still RETURNED, only not kept), the new `cache_stats` numbers, and the response shape;
//   6. the location picker data: only the offered countries and their states (JOB_REGIONS=ALL restores the whole list), and the two routes use it.
//
// Fully offline: the nine job boards are in-process fakes (their calls are counted), the stored roles live in an in-memory Mongo, and the
// per-user repository layer ("@/repositories") is swapped for an inert stand-in (search() only reads four empty per-user lists from it).
// The placeholder MONGO_URL below is never dialled (the cached db handle is the fake).
//
// Run with: npm run test:search-region-service
//   (= node --import ./scripts/lib/register-at-alias.mjs tests/jobs/search-region-service.mjs)

import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { FakeDb } from '../_support/fake-mongo.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')

process.env.MONGO_URL = 'mongodb://offline-fake.invalid:27017/search-region-service-test'
// These two are read when jobs.service.js is first loaded: a small entry cap and the smallest byte budget the cache allows (12 MB).
process.env.JOB_SEARCH_CACHE_MAX_ENTRIES = '8'
process.env.JOB_SEARCH_CACHE_MAX_MB = '12'
delete process.env.JOB_SEARCH_CONCURRENCY // the default (2) is part of what is proved
delete process.env.JOB_SEARCH_CACHE_TTL_MS
delete process.env.JOB_REGIONS
delete process.env.JOB_REGIONS_KEEP_UNPLACED

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
// A section that throws is ONE clear failure, not a crashed run -- the remaining sections still execute and report.
async function section(name, fn) {
  try { await fn() }
  catch (e) { failures++; console.error(`FAIL: section "${name}" threw ${e?.name || 'Error'}: ${String(e?.stack || e?.message || e).slice(0, 600)}`) }
}
// Re-entrant: several searches run at the same moment in this file, and only the outermost call may save and restore the console.
let quietDepth = 0
let savedConsole = null
async function quiet(fn) {
  if (quietDepth++ === 0) {
    savedConsole = { log: console.log, error: console.error, warn: console.warn }
    console.log = console.error = console.warn = () => {}
  }
  try { return await fn() } finally { if (--quietDepth === 0) Object.assign(console, savedConsole) }
}
const tick = () => new Promise(r => setImmediate(r))
const flush = async () => { for (let i = 0; i < 8; i++) await tick() }
function deferred() { let resolve; const promise = new Promise(res => { resolve = res }); return { promise, resolve } }
const DAY = 86400e3
const NOW = Date.now()
const ago = d => new Date(NOW - d * DAY).toISOString()
const ids = res => res.items.map(i => i.external_id).sort().join()
const titles = res => res.items.map(i => i.title).sort().join()

// ------------------------------------------------------------------ the stored roles (7): 3 shown, 3 of other countries, 1 closed
const db = new FakeDb()
const storedCol = db.collection('ingested_company_jobs')
const stored = (n, location, over = {}) => storedCol.docs.push({
  _id: `s${n}`, dedup_key: `direct:greenhouse:acme:${n}`, source: 'direct:greenhouse:acme', source_job_id: String(n), title: `Stored Engineer ${n}`, company: 'Acme', location,
  status: 'active', first_seen_at: ago(1), last_seen_at: ago(0.1), posted_at: ago(2), date_unknown: false, ...over,
})
stored(1, 'Bengaluru, India'); stored(2, 'London, UK'); stored(3, 'Remote'); stored(4, 'Austin, TX'); stored(5, 'Dublin, Ireland'); stored(6, 'Building 5, Tech Park')
stored(7, 'Sydney, Australia', { status: 'stale' })
globalThis.__jobhunter_mongo__ = { client: null, db, indexed: true }

// ------------------------------------------------------------------ the per-user repository layer and the two location files, swapped for stand-ins
const REPOS_STANDIN = 'const none = async () => []\n'
  + 'export const repos = { resume: { findByUser: none }, careerProfile: { getForUser: async () => null }, favoriteJob: { findByUser: none }, application: { findByUser: none } }\n'
const JSON_FILES = {
  '@/packages/locations/countries.json': path.join(root, 'packages/locations/countries.json'),
  '@/packages/locations/states.json': path.join(root, 'packages/locations/states.json'),
}
const RESOLVE_HOOK = "import fs from 'node:fs'\n"
  + `const STANDIN = 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(REPOS_STANDIN)})\n`
  + `const JSON_FILES = ${JSON.stringify(JSON_FILES)}\n`
  + 'export async function resolve(specifier, context, nextResolve) {\n'
  + "  if (specifier === '@/repositories') return { url: STANDIN, format: 'module', shortCircuit: true }\n"
  + "  if (JSON_FILES[specifier]) return { url: 'data:text/javascript,' + encodeURIComponent('export default ' + fs.readFileSync(JSON_FILES[specifier], 'utf8')), format: 'module', shortCircuit: true }\n"
  + '  return nextResolve(specifier, context)\n}\n'
register(`data:text/javascript,${encodeURIComponent(RESOLVE_HOOK)}`, import.meta.url)

let jobsService, providerRegistry, ProviderRegistry, companySourceService, locationsService, policy, workFlag
try {
  ;({ jobsService } = await import('../../services/jobs/jobs.service.js'))
  ;({ providerRegistry, ProviderRegistry } = await import('../../services/jobs/providers/registry.js'))
  ;({ companySourceService } = await import('../../services/jobs/sources/company-source.service.js'))
  ;({ locationsService } = await import('../../services/locations/locations.service.js'))
  policy = await import('../../services/jobs/sources/job-region-policy.js')
  workFlag = await import('../../services/gating/work-flag.js')
} catch (e) { throw new Error(`could not import the services -- run this file through \`npm run test:search-region-service\` (it needs --import ./scripts/lib/register-at-alias.mjs): ${e.message}`) }
const { didWork, skippedWork } = workFlag

// ------------------------------------------------------------------ the nine job boards, in process
const calls = {}      // board name -> [{ query, location, country, limit }]
const canned = {}     // board name -> array of roles, or async (args) => array
const NAMES = ['adzuna', 'arbeitnow', 'remoteok', 'remotive', 'themuse', 'usajobs', 'jobicy', 'reed', 'jooble']
const fakeBoard = name => ({
  name,
  async search(args) {
    ;(calls[name] ||= []).push(args)
    const c = canned[name]
    return typeof c === 'function' ? c(args) : (c || [])
  },
})
const makeProviders = () => NAMES.map(name => ({ p: fakeBoard(name), weight: 1, requiresKey: false, countryLocked: name === 'adzuna' || name === 'reed' }))
const resetBoards = () => { for (const k of Object.keys(calls)) delete calls[k]; for (const k of Object.keys(canned)) delete canned[k] }
const asked = () => Object.keys(calls).filter(k => calls[k].length).sort().join()
const role = (source, n, title, location, over = {}) => ({
  external_id: `${source}-${n}`, title, company: `Company ${source} ${n}`, location, remote: /remote/i.test(location), url: `https://jobs.example/${source}/${n}`,
  posted_at: ago(3), source, description_html: `<p>${title}</p>`, description_text: title, ...over,
})

providerRegistry.providers = makeProviders()
const searchAllCalls = []
const realSearchAll = providerRegistry.searchAll.bind(providerRegistry)
providerRegistry.searchAll = async args => { searchAllCalls.push(args); return realSearchAll(args) }
const directCalls = []
const realDirect = companySourceService.searchActiveJobs.bind(companySourceService)
companySourceService.searchActiveJobs = async args => { directCalls.push(args); return realDirect(args) }

const search = args => quiet(() => jobsService.search({ userId: 'user-region', query: '', location: '', country: null, scope: null, page: 1, pageSize: 100, sort: 'best_match', filters: {}, forceRefresh: true, ...args }))
const reset = () => { resetBoards(); searchAllCalls.length = 0; directCalls.length = 0 }

const NOTICE_DEFAULT = 'NotCookedJobs lists jobs in India, Australia, the United Kingdom and the United Arab Emirates for now; more countries are coming.'

// ===================================================== 1. a search for a country that is not offered
await section('1. a country that is not offered', async () => {
  reset()
  for (const c of NAMES) canned[c] = [role(c, 1, `Analyst ${c}`, 'Austin, TX')]
  const blocked = await search({ query: 'blocked us', country: 'us', scope: 'country', location: 'United States', forceRefresh: false })
  assert(blocked.items.length === 0 && blocked.pagination.total_found === 0 && blocked.pagination.total_pages === 1, 'a search for the United States returns no roles')
  assert(searchAllCalls.length === 0 && asked() === '', 'no job board is asked (the registry is never called)')
  assert(directCalls.length === 0, 'and the stored roles are not asked either')
  assert(blocked._meta.region.notice === NOTICE_DEFAULT, `it carries the notice: "${blocked._meta.region.notice}"`)
  assert(blocked._meta.region.enabled === true && blocked._meta.region.countries.join() === 'IN,AU,GB,AE', '_meta.region says which countries are offered (IN, AU, GB, AE)')
  assert(Object.keys(blocked._meta.region).sort().join() === 'countries,enabled,notice', '_meta.region has exactly three keys: countries, enabled, notice')
  assert(skippedWork(blocked) === true && didWork(blocked) === false, 'the search is HANDED BACK (work_done false): nothing was fetched, so no plan use is taken for it')
  assert(blocked._meta.location.country_sent_to_providers === 'us' && blocked._meta.skipped_providers.length === 0 && blocked._meta.direct_source_jobs_count === 0, 'the location block still says what was asked; nothing was skipped or found')
  assert(Object.keys(blocked).sort().join() === '_meta,deep_links,items,pagination,providers', 'the response keeps its shape (the work flag is not part of the JSON)')
  assert(!JSON.stringify(blocked).includes('work_done'), '...and "work_done" never reaches the browser')
  assert(blocked._meta.cache === 'skip', 'the answer says the cache was not involved (cache: "skip")...')

  const again = await search({ query: 'blocked us', country: 'us', scope: 'country', location: 'United States', forceRefresh: false })
  assert(again._meta.cache === 'skip' && again._meta.region.notice === NOTICE_DEFAULT && again.items.length === 0 && skippedWork(again) === true, '...so does the identical search, which still carries the notice and is still handed back')
  assert(searchAllCalls.length === 0 && directCalls.length === 0, 'and still asks nobody')
  assert(again._meta.cache_stats.size === blocked._meta.cache_stats.size && again._meta.cache_stats.hits === blocked._meta.cache_stats.hits && again._meta.cache_stats.misses === blocked._meta.cache_stats.misses, 'a blocked search leaves no entry in the cache and is counted neither as a hit nor as a miss')

  // other spellings of countries that are not offered, and a place that is
  for (const c of ['USA', 'xx', 'de', 'Fra']) {
    const r = await search({ query: `blocked ${c}`, country: c, scope: 'country' })
    assert(r.items.length === 0 && r._meta.region.notice === NOTICE_DEFAULT && searchAllCalls.length === 0, `country "${c}" is not offered: empty, notice, nobody asked`)
  }
  // a value that cannot be read as a country code is treated like a country that is not offered (review, 5 Nov 2026: otherwise every distinct junk value
  // starts a full fan-out of its own, and fills the cache with empty entries)
  for (const c of ['u', 'India', 'zzzz', '12', 'in!', 'Un ited']) {
    const r = await search({ query: `unreadable ${c}`, country: c, scope: 'country' })
    assert(r.items.length === 0 && r._meta.region.notice === NOTICE_DEFAULT && searchAllCalls.length === 0 && skippedWork(r) === true && r._meta.cache === 'skip', `country value ${JSON.stringify(c)} cannot be read: not offered (empty, notice, handed back, nobody asked)`)
  }
  // a blank country is no country at all
  reset()
  const blank = await search({ query: 'blank country', country: '   ', scope: 'remote' })
  assert(searchAllCalls.length === 1 && blank._meta.region.notice === null && didWork(blank) === true, 'a blank country ("   ") is not a country search: it is not blocked and carries no notice')
  // no country at all (Worldwide, Remote) is not blocked
  reset()
  const none = await search({ query: 'no country at all', country: null, scope: 'global' })
  assert(searchAllCalls.length === 1 && none._meta.region.notice === null && none._meta.region.enabled === true, 'a search with no country (Worldwide) is not blocked and carries no notice')
  reset()
  const empty = await search({ query: 'empty country', country: '', scope: 'remote' })
  assert(searchAllCalls.length === 1 && empty._meta.region.notice === null, 'an empty country (Remote) is not blocked either')

  // every spelling of the four countries is asked
  const OFFERED = ['IN', 'in', 'IND', 'AU', 'AUS', 'GB', 'gb', 'uk', 'UK', 'GBR', 'AE', 'ae', 'UAE', 'ARE']
  for (const c of OFFERED) {
    reset()
    const r = await search({ query: `offered ${c}`, country: c, scope: 'country' })
    assert(searchAllCalls.length === 1 && r._meta.region.notice === null && didWork(r) === true, `country "${c}" is offered: the boards are asked, no notice, a normal search`)
  }
  reset()
  const passed1 = await search({ query: 'what is passed on', country: 'in', scope: 'country', location: 'Pune' })
  const args = searchAllCalls[0] || {}
  assert(args.country === 'in' && args.location === 'Pune' && args.query === 'what is passed on' && args.limit === 25, 'the registry gets the query, the place, the country and the limit of 25 as before')
  assert(args.regionConfig && args.regionConfig.enabled === true && args.regionConfig.allowed instanceof Set && [...args.regionConfig.allowed].sort().join() === 'AE,AU,GB,IN', 'and the region settings, so the registry decides with the same rule (IN, AU, GB, AE)')
  assert(passed1._meta.region.notice === null, 'an offered country carries no notice')
})

// ===================================================== 2. the setting
await section('2. JOB_REGIONS and the other setting', async () => {
  reset()
  process.env.JOB_REGIONS = 'IN'
  const gb = await search({ query: 'only india gb', country: 'gb', scope: 'country' })
  assert(gb.items.length === 0 && searchAllCalls.length === 0, 'JOB_REGIONS=IN: a search for the United Kingdom is blocked')
  assert(gb._meta.region.notice === 'NotCookedJobs lists jobs in India for now; more countries are coming.' && gb._meta.region.countries.join() === 'IN', '...and the notice and the list follow the setting')
  const inn = await search({ query: 'only india in', country: 'in', scope: 'country' })
  assert(searchAllCalls.length === 1 && inn._meta.region.notice === null, 'JOB_REGIONS=IN: India is still asked')

  reset()
  for (const c of NAMES) canned[c] = [role(c, 1, `Open Analyst ${c}`, 'Austin, TX')]
  process.env.JOB_REGIONS = 'ALL'
  const us = await search({ query: 'rule off us', country: 'us', scope: 'country' })
  assert(searchAllCalls.length === 1 && us._meta.region.enabled === false && us._meta.region.countries === null && us._meta.region.notice === null, 'JOB_REGIONS=ALL switches the rule off: the United States is asked, `enabled` is false, no list, no notice')
  assert(asked() === 'adzuna,arbeitnow,jobicy,jooble,reed,remoteok,remotive,themuse,usajobs', 'with the rule off every board is asked, USAJOBS and Arbeitnow too')
  assert(us.items.length === 9 && didWork(us) === true, 'and all 9 roles (Austin) come back')
  reset()
  const odd = await search({ query: 'rule off unreadable', country: 'India', scope: 'country' })
  assert(searchAllCalls.length === 1 && odd._meta.region.notice === null && didWork(odd) === true, 'with the rule off even a country value nobody can read is not blocked')
  // an answer cached while the rule was off is not served once the rule is on again
  reset()
  for (const c of NAMES) canned[c] = [role(c, 902, `Warm Analyst ${c}`, 'Austin, TX')]
  const warm = await search({ query: 'warm us', country: 'us', scope: 'country', forceRefresh: false })
  const warmAgain = await search({ query: 'warm us', country: 'us', scope: 'country', forceRefresh: false })
  assert(warm.items.length === 9 && warmAgain._meta.cache === 'hit', 'with the rule off a search for the United States is answered, and the second one comes from the cache')
  delete process.env.JOB_REGIONS
  const cold = await search({ query: 'warm us', country: 'us', scope: 'country', forceRefresh: false })
  assert(cold.items.length === 0 && cold._meta.cache === 'skip' && cold._meta.region.notice === NOTICE_DEFAULT && skippedWork(cold) === true, 'the same search with the rule back on is NOT served from the cache: empty, notice, handed back')
  process.env.JOB_REGIONS = 'ALL'

  for (const off of ['OFF', 'worldwide', 'global', '*', 'none']) {
    process.env.JOB_REGIONS = off
    reset()
    const r = await search({ query: `off word ${off}`, country: 'us', scope: 'country' })
    assert(r._meta.region.enabled === false && searchAllCalls.length === 1, `JOB_REGIONS=${off} also switches the rule off`)
  }
  // an unreadable value falls back to the default: it can neither empty the site nor open it
  process.env.JOB_REGIONS = 'ATLANTIS'
  reset()
  const typo = await search({ query: 'typo setting', country: 'us', scope: 'country' })
  assert(typo._meta.region.enabled === true && typo._meta.region.countries.join() === 'IN,AU,GB,AE' && typo._meta.region.notice === NOTICE_DEFAULT && searchAllCalls.length === 0, 'an unreadable JOB_REGIONS ("ATLANTIS") means the default: still IN, AU, GB, AE, and the United States is blocked')
  delete process.env.JOB_REGIONS
})

// ===================================================== 3. the roles of the live boards
await section('3. live-board roles', async () => {
  reset()
  canned.adzuna = [role('adzuna', 1, 'Data Analyst', 'Pune, Maharashtra, India'), role('adzuna', 2, 'Data Engineer', 'London, UK'), role('adzuna', 3, 'Data Scientist', 'Austin, TX')]
  canned.remotive = [
    role('remotive', 1, 'Backend Developer', 'Remote'), role('remotive', 2, 'Frontend Developer', 'Remote - USA'), role('remotive', 3, 'Support Engineer', 'Dublin, Ireland'),
    role('remotive', 4, 'QA Engineer', 'Building 5, Tech Park'), role('remotive', 5, 'Old Role', 'Pune, India', { posted_at: ago(90) }),
  ]
  canned.remoteok = [role('remoteok', 1, 'DevOps Engineer', 'Sydney, NSW, Australia'), role('remoteok', 2, 'Site Reliability Engineer', 'Dubai')]
  canned.arbeitnow = [role('arbeitnow', 1, 'Mechanic', 'Berlin, Germany')]
  canned.usajobs = [role('usajobs', 1, 'Park Ranger', 'Washington, DC')]
  canned.jobicy = [role('jobicy', 1, 'Product Manager', 'Anywhere')]
  canned.themuse = [role('themuse', 1, 'Designer', 'New York, NY')]
  const res = await search({ query: 'analyst mix', country: 'in', scope: 'country', location: 'India', forceRefresh: false })
  assert(ids(res) === 'adzuna-1,adzuna-2,jobicy-1,remoteok-1,remoteok-2,remotive-1', `only the roles of the countries offered (and with no place) are shown: ${ids(res)}`)
  assert(!res.items.some(i => ['adzuna-3', 'remotive-2', 'remotive-3', 'remotive-4', 'themuse-1'].includes(i.external_id)), 'Austin, "Remote - USA", Dublin, the unreadable place and New York are gone')
  assert(!res.items.some(i => i.external_id === 'remotive-5'), 'the 90-day-old role of Pune is still dropped by the 60-day window (both rules apply)')
  assert(asked() === 'adzuna,jobicy,jooble,reed,remoteok,remotive,themuse', `the boards that cannot have a role of an offered country were not asked: ${asked()}`)
  assert(calls.arbeitnow === undefined && calls.usajobs === undefined, 'USAJOBS and Arbeitnow (a 5.6 MB answer to parse on every miss) were never called')
  assert(res._meta.region.notice === null && didWork(res) === true && res.pagination.total_found === 6, 'a normal search: no notice, work done, 6 roles')

  // dropped BEFORE caching: the cache never held them
  const kept = await quiet(() => jobsService.similar({ userId: 'user-region', externalId: 'adzuna-1' }))
  assert(kept.source && kept.source.external_id === 'adzuna-1', 'a kept role is in the cache (similar() finds it)')
  for (const gone of ['adzuna-3', 'remotive-2', 'remotive-3', 'remotive-4', 'remotive-5']) {
    const r = await quiet(() => jobsService.similar({ userId: 'user-region', externalId: gone }))
    assert(r.reason === 'source_not_cached' && r.items.length === 0, `${gone} was dropped before caching: similar() cannot find it`)
  }
  const sim = await quiet(() => jobsService.similar({ userId: 'user-region', externalId: 'adzuna-1' }))
  assert(!sim.items.some(i => ['adzuna-3', 'remotive-2', 'remotive-3', 'remotive-4'].includes(i.external_id)), 'and none of them turns up as a "similar job" either')

  // "Remote" and "Anywhere" are kept, and the second setting takes them out
  process.env.JOB_REGIONS_KEEP_UNPLACED = 'off'
  reset()
  canned.remotive = [role('remotive', 1, 'Backend Developer', 'Remote'), role('remotive', 6, 'Backend Lead', 'Mumbai, India')]
  canned.jobicy = [role('jobicy', 1, 'Product Manager', 'Anywhere')]
  const strict = await search({ query: 'analyst strict', country: 'in', scope: 'country' })
  assert(ids(strict) === 'remotive-6', `JOB_REGIONS_KEEP_UNPLACED=off: "Remote" and "Anywhere" are dropped, Mumbai stays: ${ids(strict)}`)
  delete process.env.JOB_REGIONS_KEEP_UNPLACED

  // a different country offered: only Australia
  process.env.JOB_REGIONS = 'AU'
  reset()
  canned.remoteok = [role('remoteok', 1, 'DevOps Engineer', 'Sydney, NSW, Australia'), role('remoteok', 3, 'Cloud Engineer', 'Bengaluru, India')]
  const au = await search({ query: 'analyst only au', country: 'au', scope: 'country' })
  assert(ids(au) === 'remoteok-1', `JOB_REGIONS=AU: only the Sydney role of the live boards is kept: ${ids(au)}`)
  assert(!calls.reed && !calls.arbeitnow && !calls.usajobs, 'with only Australia offered, Reed (UK only), USAJOBS and Arbeitnow are not asked')
  delete process.env.JOB_REGIONS
})

// ===================================================== 4. stored roles
await section('4. stored roles of other countries', async () => {
  reset()
  const res = await search({ query: 'stored engineer', country: null, scope: 'global', forceRefresh: false })
  assert(titles(res) === 'Stored Engineer 1,Stored Engineer 2,Stored Engineer 3', `only the stored roles of an offered place (Bengaluru, London) and the one with no place are shown: ${titles(res)}`)
  assert(res._meta.direct_source_jobs_count === 3, 'the direct-source count says 3')
  assert(!titles(res).includes('Engineer 4') && !titles(res).includes('Engineer 5') && !titles(res).includes('Engineer 6') && !titles(res).includes('Engineer 7'), 'Austin, Dublin, the unreadable place and the closed Sydney role are not shown')
  assert(directCalls.length === 1 && directCalls[0].query === 'stored engineer', 'the stored roles were asked once, with the query')
  const city = await search({ query: 'stored engineer austin', country: null, scope: 'global' })
  assert(!titles(city).includes('Engineer 4'), 'searching for the hidden role by its city finds nothing of it')
  assert(storedCol.docs.filter(d => d.status === 'active').length === 6, 'nothing was deleted or changed in the database by searching (all 6 active rows are still there)')
})

// ===================================================== 5. the real registry
await section('5. the registry', async () => {
  const reg = new ProviderRegistry()
  reg.providers = makeProviders()
  const DEFAULT = policy.resolveRegionConfig({})
  reset()
  for (const c of NAMES) canned[c] = [role(c, 1, `Registry ${c}`, 'Pune, India')]
  const r1 = await reg.searchAll({ query: 'x', country: 'IN', regionConfig: DEFAULT })
  assert(r1.skipped_region.join() === 'arbeitnow,usajobs', `by default only Arbeitnow and USAJOBS are left out: ${r1.skipped_region.join()}`)
  assert(asked() === 'adzuna,jobicy,jooble,reed,remoteok,remotive,themuse', 'the other seven are asked (Reed too: the UK is offered)')
  assert(r1.skipped_country_locked.length === 0 && r1.jobs.length === 7 && r1.results.length === 7, 'nothing is skipped for want of a country; 7 boards answered with 7 roles')
  assert(reg.health.get('usajobs').lastError.startsWith('skipped: this board has no roles in the countries offered') && reg.health.get('arbeitnow').ok === false, 'the health record says why the two were skipped')
  assert(reg.health.get('remotive').ok === true && reg.health.get('remotive').count === 1, 'and a board that answered has its normal record')

  reset()
  const r2 = await reg.searchAll({ query: 'x', country: null, regionConfig: DEFAULT })
  assert(r2.skipped_country_locked.join() === 'adzuna,reed' && r2.skipped_region.join() === 'arbeitnow,usajobs', 'with no country the two country-locked boards are skipped as before, plus the two of the region rule')
  assert(asked() === 'jobicy,jooble,remoteok,remotive,themuse', 'five boards are asked')

  reset()
  const inOnly = policy.resolveRegionConfig({ JOB_REGIONS: 'IN' })
  const r3 = await reg.searchAll({ query: 'x', country: 'IN', regionConfig: inOnly })
  assert(r3.skipped_region.join() === 'arbeitnow,usajobs,reed', `with only India offered Reed (UK only) is left out too: ${r3.skipped_region.join()}`)
  reset()
  const r3b = await reg.searchAll({ query: 'x', country: null, regionConfig: inOnly })
  assert(r3b.skipped_country_locked.join() === 'adzuna' && r3b.skipped_region.join() === 'arbeitnow,usajobs,reed', 'and a board skipped by the region rule is not also reported as country-locked')

  reset()
  const off = policy.resolveRegionConfig({ JOB_REGIONS: 'ALL' })
  const r4 = await reg.searchAll({ query: 'x', country: 'US', regionConfig: off })
  assert(r4.skipped_region.length === 0 && Object.keys(calls).length === 9, 'with the rule off all nine boards are asked')

  // not passed: read from the environment
  reset()
  process.env.JOB_REGIONS = 'AU'
  const r5 = await reg.searchAll({ query: 'x', country: 'AU' })
  assert(r5.skipped_region.join() === 'arbeitnow,usajobs,reed', 'when no regionConfig is passed the registry reads JOB_REGIONS itself')
  delete process.env.JOB_REGIONS
  reset()
  const r6 = await reg.searchAll({ query: 'x', country: 'AU' })
  assert(r6.skipped_region.join() === 'arbeitnow,usajobs', '...and the default when it is not set')
})

// ===================================================== 6. the cache
await section('6. the cache', async () => {
  reset()
  canned.remotive = [role('remotive', 31, 'Cache Probe Role', 'Remote')]
  const stats0 = (await search({ query: 'cache stats probe', country: null, scope: 'global' }))._meta.cache_stats
  assert(Object.keys(stats0).sort().join() === 'bytes,evictions,flushes,hits,max_bytes,misses,refused,size', 'cache_stats has the three old numbers (hits, misses, size) and the five new ones (bytes, max_bytes, evictions, flushes, refused)')
  assert(Object.values(stats0).every(v => Number.isFinite(v)), 'all of them are numbers')
  assert(stats0.max_bytes === 12 * 1024 * 1024, 'JOB_SEARCH_CACHE_MAX_MB=12 gives a 12 MB budget')
  assert(stats0.bytes > 0 && stats0.size >= 1 && stats0.bytes < stats0.max_bytes, `bytes counts what is held (${stats0.bytes} B in ${stats0.size} entries)`)

  // hit, miss, forceRefresh
  reset()
  canned.remotive = [role('remotive', 32, 'Hit Probe Role', 'Remote')]
  const m1 = await search({ query: 'hit probe', country: null, scope: 'global', forceRefresh: false })
  const h1 = await search({ query: 'hit probe', country: null, scope: 'global', forceRefresh: false })
  assert(m1._meta.cache === 'miss' && h1._meta.cache === 'hit' && calls.remotive.length === 1, 'the same search twice: a miss, then a hit that asks nobody')
  assert(ids(m1) === ids(h1) && h1.items.length === 1, 'and both answers hold the same role')
  const f1 = await search({ query: 'hit probe', country: null, scope: 'global', forceRefresh: true })
  assert(f1._meta.cache === 'miss' && calls.remotive.length === 2, 'forceRefresh asks the boards again')
  assert(h1._meta.cache_stats.hits >= 1 && f1._meta.cache_stats.misses > m1._meta.cache_stats.misses, 'hits and misses are counted as before')

  // one fetch for five identical concurrent searches
  reset()
  const gate = deferred()
  canned.remotive = async () => { await gate.promise; return [role('remotive', 33, 'Shared Fetch Role', 'Remote')] }
  const five = Array.from({ length: 5 }, () => search({ query: 'shared fetch', country: null, scope: 'global', forceRefresh: true }))
  await flush()
  assert(calls.remotive.length === 1 && searchAllCalls.length === 1, `five identical searches at the same moment start ONE fetch (boards asked: ${calls.remotive.length}, registry calls: ${searchAllCalls.length})`)
  gate.resolve()
  const answers = await Promise.all(five)
  assert(answers.every(a => a.items.length === 1 && a.items[0].external_id === 'remotive-33'), 'and all five get the answer')
  assert(calls.remotive.length === 1, 'still one fetch when they have all finished')
  const sixth = await search({ query: 'shared fetch', country: null, scope: 'global', forceRefresh: false })
  assert(sixth._meta.cache === 'hit' && calls.remotive.length === 1, 'and the shared answer was cached')

  // a failing fetch is shared too and does not leave the key stuck
  reset()
  let boom = true
  canned.remotive = async () => { if (boom) { boom = false; throw new Error('board down') } return [role('remotive', 34, 'After Failure Role', 'Remote')] }
  const failed = await search({ query: 'after failure', country: null, scope: 'global', forceRefresh: true })
  assert(failed.items.length === 0 || failed.items.every(i => i.external_id !== 'remotive-34'), 'a board that throws is an ok:false answer (the registry never lets it escape)')
  const healed = await search({ query: 'after failure', country: null, scope: 'global', forceRefresh: true })
  assert(healed.items.some(i => i.external_id === 'remotive-34'), 'the next search for the same key runs again and works (nothing stuck)')

  // at most two fan-outs at once
  reset()
  const gate2 = deferred()
  let active = 0, peak = 0
  canned.remotive = async () => { active++; peak = Math.max(peak, active); try { await gate2.promise; return [] } finally { active-- } }
  const six = Array.from({ length: 6 }, (_, i) => search({ query: `fan out ${i}`, country: null, scope: 'global', forceRefresh: true }))
  await flush()
  assert(calls.remotive.length === 2, `six DIFFERENT searches at the same moment: only two fan-outs are running (${calls.remotive.length})`)
  gate2.resolve()
  await Promise.all(six)
  assert(peak === 2 && calls.remotive.length === 6, `all six finish; at no moment were more than two fan-outs running (peak ${peak}, total ${calls.remotive.length})`)

  // a blocked search does not wait for the limiter
  reset()
  const gateB = deferred()
  canned.remotive = async () => { await gateB.promise; return [] }
  const holders = [0, 1].map(i => search({ query: `holder ${i}`, country: null, scope: 'global', forceRefresh: true }))
  await flush()
  assert(calls.remotive.length === 2, `two fan-outs are running and hold both places (${calls.remotive.length})`)
  let answered = false
  const whileBusy = search({ query: 'blocked while busy', country: 'us', scope: 'country' }).then(r => { answered = true; return r })
  await flush()
  assert(answered === true, 'a search for a country that is not offered is answered AT ONCE, even while two fan-outs are running (it asks nobody, so it does not queue behind them)')
  gateB.resolve()
  await Promise.all(holders)
  assert((await whileBusy).items.length === 0, 'and it is empty')

  // made-up countries cannot fill the cache
  reset()
  canned.remotive = [role('remotive', 35, 'Junk Baseline Role', 'Remote')]
  const j1 = (await search({ query: 'junk baseline', country: null, scope: 'global', forceRefresh: false }))._meta.cache_stats
  for (let i = 0; i < 40; i++) await search({ query: 'junk', country: `junk${i}`, scope: 'country', forceRefresh: false })
  const j2 = await search({ query: 'junk baseline', country: null, scope: 'global', forceRefresh: false })
  assert(j2._meta.cache === 'hit' && j2._meta.cache_stats.size === j1.size && j2._meta.cache_stats.evictions === j1.evictions && searchAllCalls.length === 1, `40 searches for made-up countries add no cache entry and evict nothing (entries ${j1.size} -> ${j2._meta.cache_stats.size}, evictions ${j1.evictions} -> ${j2._meta.cache_stats.evictions}); the real search is still cached`)

  // the entry cap (8): ten different searches leave eight, the oldest are gone
  reset()
  canned.remotive = args => [role('remotive', `e-${args.query}`, `Entry ${args.query}`, 'Remote')]
  const before = (await search({ query: 'cap baseline', country: null, scope: 'global' }))._meta.cache_stats
  for (let i = 0; i < 10; i++) await search({ query: `entry ${i}`, country: null, scope: 'global', forceRefresh: false })
  const newest = await search({ query: 'entry 9', country: null, scope: 'global', forceRefresh: false })
  assert(newest._meta.cache === 'hit', 'the newest search is still cached')
  assert(newest._meta.cache_stats.size === 8, `the cache holds 8 entries, not more (${newest._meta.cache_stats.size})`)
  assert(newest._meta.cache_stats.evictions >= before.evictions + 3, `and it counts what it dropped (${before.evictions} -> ${newest._meta.cache_stats.evictions})`)
  const oldest = await search({ query: 'entry 0', country: null, scope: 'global', forceRefresh: false })
  assert(oldest._meta.cache === 'miss', 'the oldest of them was dropped: asking again is a miss')
  const gone = await quiet(() => jobsService.similar({ userId: 'user-region', externalId: 'remotive-e-entry 1' }))
  assert(gone.reason === 'source_not_cached', 'and the roles of a dropped search are not kept anywhere (similar() cannot find them)')

  // the byte budget: an answer over 12 MB is returned but not kept
  reset()
  const BIG = Array.from({ length: 25 }, (_, i) => role('themuse', `big-${i}`, `Big Role ${i}`, 'Remote', { description_html: `${'x'.repeat(300_000)}${i}` }))
  canned.themuse = BIG
  const s0 = (await search({ query: 'budget baseline', country: null, scope: 'global' }))._meta.cache_stats
  const big = await search({ query: 'budget probe', country: null, scope: 'global', forceRefresh: false })
  assert(big.items.length === 25 && big.pagination.total_found === 25 && didWork(big) === true, 'a result set far over the budget (25 roles of ~600 KB each) is still RETURNED in full')
  assert(big._meta.cache_stats.refused === s0.refused + 1, `...and counted as refused (${s0.refused} -> ${big._meta.cache_stats.refused})`)
  assert(big._meta.cache_stats.size === s0.size && big._meta.cache_stats.bytes === s0.bytes, 'it was NOT kept: entries and bytes are unchanged')
  const big2 = await search({ query: 'budget probe', country: null, scope: 'global', forceRefresh: false })
  assert(big2._meta.cache === 'miss' && calls.themuse.length === 3, 'so asking again is a miss that asks the boards again (nothing stale, nothing held)')
  assert(big2._meta.cache_stats.bytes <= big2._meta.cache_stats.max_bytes, 'the bytes held stay inside the budget')
  const small = await search({ query: 'after the big one', country: null, scope: 'global', forceRefresh: false })
  assert(small._meta.cache_stats.size >= 1 && small._meta.cache_stats.size <= 8, 'the cache is still working after refusing a big answer')
})

// ===================================================== 7. the location picker data
await section('7. the locations', async () => {
  const DEFAULT = policy.resolveRegionConfig({})
  const countries = locationsService.offeredCountries(DEFAULT)
  assert(countries.map(c => c.code).sort().join() === 'AE,AU,GB,IN', `the picker offers four countries: ${countries.map(c => c.code).sort().join()}`)
  assert(countries.length === 4 && countries.every(c => c.name), 'each with its name')
  const states = locationsService.offeredStates(DEFAULT)
  const byCountry = {}
  for (const s of states) byCountry[s.countryCode] = (byCountry[s.countryCode] || 0) + 1
  assert(Object.keys(byCountry).sort().join() === 'AE,AU,GB,IN' && states.every(s => ['AE', 'AU', 'GB', 'IN'].includes(s.countryCode)), 'and only the states of those four')
  assert(byCountry.IN === 36 && byCountry.AU === 8 && byCountry.GB === 247 && byCountry.AE === 7, `with their real counts (IN ${byCountry.IN}, AU ${byCountry.AU}, GB ${byCountry.GB}, AE ${byCountry.AE})`)
  assert(locationsService.allCountries().length > 200 && locationsService.allStates().length > 4000, 'the whole dataset is still there for the other calls')
  assert(locationsService.isCountryOffered('in', DEFAULT) === true && locationsService.isCountryOffered('IN', DEFAULT) === true && locationsService.isCountryOffered('gb', DEFAULT) === true && locationsService.isCountryOffered('ae', DEFAULT) === true && locationsService.isCountryOffered('au', DEFAULT) === true, 'India, the UK, the UAE and Australia are offered (any case)')
  assert(locationsService.isCountryOffered('us', DEFAULT) === false && locationsService.isCountryOffered('DE', DEFAULT) === false && locationsService.isCountryOffered('', DEFAULT) === false && locationsService.isCountryOffered(undefined, DEFAULT) === false, 'the United States, Germany, an empty code and no code are not')

  const off = policy.resolveRegionConfig({ JOB_REGIONS: 'ALL' })
  assert(locationsService.offeredCountries(off).length === locationsService.allCountries().length && locationsService.offeredStates(off).length === locationsService.allStates().length, 'JOB_REGIONS=ALL restores the whole list of countries and states')
  assert(locationsService.isCountryOffered('us', off) === true, '...and every country is offered')
  const inOnly = policy.resolveRegionConfig({ JOB_REGIONS: 'IN' })
  assert(locationsService.offeredCountries(inOnly).map(c => c.code).join() === 'IN' && locationsService.offeredStates(inOnly).length === 36, 'JOB_REGIONS=IN offers India and its 36 states only')
  process.env.JOB_REGIONS = 'AU,AE'
  assert(locationsService.offeredCountries().map(c => c.code).sort().join() === 'AE,AU' && locationsService.isCountryOffered('in') === false, 'without an argument the data service reads JOB_REGIONS itself')
  delete process.env.JOB_REGIONS

  const cities = locationsService.citiesFor({ countryCode: 'IN', q: 'pune', limit: 5 })
  assert(cities.length > 0 && cities[0].name.toLowerCase().startsWith('pune'), 'the city list of an offered country is untouched')

  // the two routes use it (source guards: the route needs the whole app to run)
  const route = readFileSync(path.join(root, 'app/api/[[...path]]/route.js'), 'utf8')
  const metaAt = route.indexOf("route === '/locations/meta'")
  const citiesAt = route.indexOf("route === '/locations/cities'")
  const metaBlock = metaAt >= 0 ? route.slice(metaAt, metaAt + 700) : ''
  const citiesBlock = citiesAt >= 0 ? route.slice(citiesAt, citiesAt + 1400) : ''
  assert(/offeredCountries\(\)/.test(metaBlock) && /offeredStates\(\)/.test(metaBlock) && !/allCountries\(\)|allStates\(\)/.test(metaBlock), 'GET /api/locations/meta answers with the OFFERED countries and states, not the whole dataset')
  assert(/isCountryOffered\(countryCode\)/.test(citiesBlock) && citiesBlock.indexOf('isCountryOffered') < citiesBlock.indexOf('citiesFor('), 'GET /api/locations/cities checks the country first and answers an empty list for one that is not offered')
  const page = readFileSync(path.join(root, 'app/(dashboard)/jobs/page.jsx'), 'utf8')
  assert(/meta\?\.region\?\.notice/.test(page), 'the jobs page shows the notice in its empty state')
})

// ===================================================== 8. the old cache is gone
await section('8. wiring', async () => {
  const src = readFileSync(path.join(root, 'services/jobs/jobs.service.js'), 'utf8')
  assert(!/_jobsCache|CACHE_MAX_ENTRIES|pruneCache/.test(src), 'jobs.service.js no longer has the unbounded Map, its entry cap or its prune function')
  assert(/from '\.\/search-cache\.js'/.test(src) && /searchFlights\.run\(/.test(src) && /fanOutLimit\(/.test(src) && /searchCache\.set\(key, entry, estimateJobsBytes\(jobs\)\)/.test(src), 'it uses the byte-bounded cache, the single-flight and the limiter, and files the size with every entry')
})

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
