#!/usr/bin/env node
// Nov 2026 (Release 23) -- the PLACE test of the Jobs page, end to end.
//
// The defect (measured 6 Nov 2026): the Jobs page sends the place a person picked as plain text ("United Kingdom", "New South Wales", "Dubai",
// "Bangalore Urban") and the search kept a role only when that text, or one of a few other names of it, stood in the role's own location text. The
// UK found "London, UK" and missed "London", "Manchester" and "Cardiff"; the UAE found 1 of 47 stored roles; Australia 5 of 85; a picker city written with
// a qualifier ("Bangalore Urban") found nothing. The fix (services/jobs/place-match.js) asks the region rule where a role's text is.
//
// tests/jobs/search-country-places.mjs pins the matcher and the index on their own. THIS file proves the wiring a visitor actually reaches, with the
// requests the Jobs page really sends (country: location = the country name, scope "country"; state: scope "region"; city: scope "city"; the route also
// copies `location` into filters.location, which is what the live boards' roles are filtered by):
//   1. through the REAL jobsService.search() -- stored roles (the search index), live-board roles (applyFilters) and the region rule in front of both;
//   2. through fresh company-source services -- with the search index and with the fallback read (JOB_SEARCH_INDEX=off), which must agree;
//   3. with the region rule SWITCHED OFF (JOB_REGIONS=ALL), so the place test alone has to keep "London, Ontario", "Tacoma, WA", "Wales, WI",
//      "Sydney, Nova Scotia" and "Perth Amboy, NJ" out of a search for the UK, Australia or India;
//   4. the country the person picked settles a name two countries share: "Perth" under Australia is Western Australia, under the UK it is Scotland;
//   5. the rollback switch (JOB_SEARCH_RANKING=legacy) restores the old place test exactly.
//
// Fully offline: the job boards are in-process fakes, the stored roles live in an in-memory Mongo, and the per-user repository layer ("@/repositories")
// is swapped for an inert stand-in (search() only reads four empty per-user lists from it). The placeholder MONGO_URL is never dialled.
//
// Run with: npm run test:search-place-service
//   (= node --import ./scripts/lib/register-at-alias.mjs tests/jobs/search-place-service.mjs)

import { register } from 'node:module'
import { FakeDb } from '../_support/fake-mongo.mjs'

process.env.MONGO_URL = 'mongodb://offline-fake.invalid:27017/search-place-service-test'
delete process.env.JOB_REGIONS
delete process.env.JOB_REGIONS_KEEP_UNPLACED
delete process.env.JOB_SEARCH_RANKING // the default is the refined place test
delete process.env.JOB_SEARCH_INDEX

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
async function section(name, fn) {
  try { await fn() }
  catch (e) { failures++; console.error(`FAIL: section "${name}" threw ${e?.name || 'Error'}: ${String(e?.stack || e?.message || e).slice(0, 600)}`) }
}
let quietDepth = 0
let savedConsole = null
async function quiet(fn) {
  if (quietDepth++ === 0) {
    savedConsole = { log: console.log, error: console.error, warn: console.warn }
    console.log = console.error = console.warn = () => {}
  }
  try { return await fn() } finally { if (--quietDepth === 0) Object.assign(console, savedConsole) }
}
const DAY = 86400e3
const NOW = Date.now()
const ago = d => new Date(NOW - d * DAY).toISOString()
const sameSet = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
const show = list => JSON.stringify([...list].sort())

// ------------------------------------------------------------------ the places: what a board writes in a role's location
const REAL = ['London', 'Manchester', 'Edinburgh, Scotland', 'Cardiff', 'Perth, Scotland', 'Sydney', 'Perth, WA', 'Dubai', 'Abu Dhabi', 'Al Ain',
  'Bengaluru', 'Bangalore Urban', 'Pune, Maharashtra', 'Kochi, Kerala']
// Texts that look like a place of the four countries and are not (a US town, a Canadian town, a US state). With the region rule on it drops them
// before the place test ever sees them; with the rule off only the place test stands between them and a search for the UK, Australia or India.
const LOOKALIKES = ['London, Ontario', 'Birmingham, AL', 'Tacoma, WA', 'Manchester, NH', 'Wales, WI', 'Austin, TX', 'Indianapolis, IN', 'Sydney, Nova Scotia', 'Perth Amboy, NJ']

// ------------------------------------------------------------------ stored roles (the search index) and live-board roles (applyFilters)
const db = new FakeDb()
const storedCol = db.collection('ingested_company_jobs')
;[...REAL, ...LOOKALIKES].forEach((location, i) => storedCol.docs.push({
  _id: `p${i + 1}`, dedup_key: `direct:greenhouse:acme:${i + 1}`, source: 'direct:greenhouse:acme', source_job_id: String(i + 1), title: `Zebrafish Wrangler ${i + 1}`, company: 'Acme', location,
  status: 'active', first_seen_at: ago(1), last_seen_at: ago(0.1), posted_at: ago(2), date_unknown: false,
}))
globalThis.__jobhunter_mongo__ = { client: null, db, indexed: true }

const REPOS_STANDIN = 'const none = async () => []\n'
  + 'export const repos = { resume: { findByUser: none }, careerProfile: { getForUser: async () => null }, favoriteJob: { findByUser: none }, application: { findByUser: none } }\n'
const RESOLVE_HOOK = `const STANDIN = 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(REPOS_STANDIN)})\n`
  + 'export async function resolve(specifier, context, nextResolve) {\n'
  + "  if (specifier === '@/repositories') return { url: STANDIN, format: 'module', shortCircuit: true }\n"
  + '  return nextResolve(specifier, context)\n}\n'
register(`data:text/javascript,${encodeURIComponent(RESOLVE_HOOK)}`, import.meta.url)

let jobsService, providerRegistry, companySourceService, createCompanySourceService, policy
try {
  ;({ jobsService } = await import('../../services/jobs/jobs.service.js'))
  ;({ providerRegistry } = await import('../../services/jobs/providers/registry.js'))
  ;({ companySourceService, createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js'))
  policy = await import('../../services/jobs/sources/job-region-policy.js')
} catch (e) { throw new Error(`could not import the services -- run this file through \`npm run test:search-place-service\` (it needs --import ./scripts/lib/register-at-alias.mjs): ${e.message}`) }

const BOARDS = ['adzuna', 'remotive', 'remoteok']
const canned = {}
const fakeBoard = name => ({ name, async search() { return canned[name] || [] } })
providerRegistry.providers = BOARDS.map(name => ({ p: fakeBoard(name), weight: 1, requiresKey: false, countryLocked: false })) // (which boards a country may ask is search-region-service.mjs's business)
;[...REAL, ...LOOKALIKES].forEach((location, i) => {
  const board = BOARDS[i % BOARDS.length]
  ;(canned[board] ||= []).push({
    external_id: `${board}-${i + 1}`, title: `Narwhal Planner ${i + 1}`, company: `Live Company ${i + 1}`, location, remote: false, url: `https://jobs.example/${board}/${i + 1}`,
    posted_at: ago(3), source: board, description_html: '<p>Narwhal Planner</p>', description_text: 'Narwhal Planner',
  })
})

// What the Jobs page sends, and what the route does with it (it copies `location` into filters.location).
const search = ({ location, country, scope }) => quiet(() => jobsService.search({
  userId: 'user-place', query: '', location, country, scope, page: 1, pageSize: 100, sort: 'best_match', filters: location ? { location } : {}, forceRefresh: true,
}))
const textsOf = (res, titlePrefix) => res.items.filter(i => i.title.startsWith(titlePrefix)).map(i => i.location)

// ------------------------------------------------------------------ the searches a visitor makes, and the texts each must find (and nothing else)
const UK = ['London', 'Manchester', 'Edinburgh, Scotland', 'Cardiff', 'Perth, Scotland']
const AU = ['Sydney', 'Perth, WA']
const AE = ['Dubai', 'Abu Dhabi', 'Al Ain']
const IN = ['Bengaluru', 'Bangalore Urban', 'Pune, Maharashtra', 'Kochi, Kerala']
const SEARCHES = [
  // a country: the Jobs page sends the country's name and code, scope "country"
  ['United Kingdom', 'GB', 'country', UK], ['Australia', 'AU', 'country', AU], ['United Arab Emirates', 'AE', 'country', AE], ['India', 'IN', 'country', IN],
  // a state, an emirate or a nation of the UK: scope "region"
  ['New South Wales', 'AU', 'region', ['Sydney']], ['Western Australia', 'AU', 'region', ['Perth, WA']],
  ['Karnataka', 'IN', 'region', ['Bengaluru', 'Bangalore Urban']], ['Maharashtra', 'IN', 'region', ['Pune, Maharashtra']], ['Kerala', 'IN', 'region', ['Kochi, Kerala']],
  ['Scotland', 'GB', 'region', ['Edinburgh, Scotland', 'Perth, Scotland']], ['England', 'GB', 'region', ['London', 'Manchester']], ['Wales', 'GB', 'region', ['Cardiff']],
  ['Dubai', 'AE', 'region', ['Dubai']], ['Abu Dhabi Emirate', 'AE', 'region', ['Abu Dhabi', 'Al Ain']],
  // a city, written the way the picker writes it: scope "city"
  ['Bengaluru', 'IN', 'city', ['Bengaluru', 'Bangalore Urban']], ['Bangalore Urban', 'IN', 'city', ['Bengaluru', 'Bangalore Urban']], ['Cochin', 'IN', 'city', ['Kochi, Kerala']],
  ['Pune', 'IN', 'city', ['Pune, Maharashtra']], ['London', 'GB', 'city', ['London']], ['Manchester', 'GB', 'city', ['Manchester']], ['Sydney', 'AU', 'city', ['Sydney']],
  ['Dubai', 'AE', 'city', ['Dubai']], ['Abu Dhabi', 'AE', 'city', ['Abu Dhabi']], // the city is not the emirate: Al Ain lies in the emirate, not in the city
  // a name two of the countries share: the country the person picked settles it
  ['Perth', 'AU', 'city', ['Perth, WA']], ['Perth', 'GB', 'city', ['Perth, Scotland']],
]
const label = ([location, country, scope]) => `${scope} "${location}" (${country})`

// ===================================================== 1. through jobsService.search(): stored roles, live-board roles, the region rule on
await section('1. jobsService.search(), region rule on', async () => {
  const bad = []
  for (const s of SEARCHES) {
    const res = await search({ location: s[0], country: s[1], scope: s[2] })
    const stored = textsOf(res, 'Zebrafish'), live = textsOf(res, 'Narwhal')
    if (!sameSet(stored, s[3])) bad.push(`${label(s)}: stored ${show(stored)} (wanted ${show(s[3])})`)
    if (!sameSet(live, s[3])) bad.push(`${label(s)}: live ${show(live)} (wanted ${show(s[3])})`)
  }
  assert(bad.length === 0, `${SEARCHES.length} searches (countries, states, emirates, nations, cities and names two countries share) find exactly the right stored AND live-board roles${bad.length ? '\n  ' + bad.join('\n  ') : ''}`)
  const uk = await search({ location: 'United Kingdom', country: 'GB', scope: 'country' })
  assert(textsOf(uk, 'Zebrafish').length === 5 && textsOf(uk, 'Narwhal').length === 5 && uk.items.length === 10, 'a search for the United Kingdom returns 10 roles: five stored, five live (before this release: London, Manchester and Cardiff were missed)')
  assert(companySourceService.searchIndex.stats().rows === REAL.length, `the search index holds only the ${REAL.length} stored roles of the four countries (the region rule keeps the ${LOOKALIKES.length} look-alikes out of it)`)
  const none = await search({ location: '', country: '', scope: 'global' })
  assert(textsOf(none, 'Narwhal').length === REAL.length && textsOf(none, 'Zebrafish').length === REAL.length, 'with no place picked (Worldwide) every role of the four countries is returned: nothing is narrowed')
})

// ===================================================== 2. the region rule off: the place test alone
await section('2. region rule off (JOB_REGIONS=ALL): live-board roles', async () => {
  process.env.JOB_REGIONS = 'ALL'
  try {
    const bad = []
    for (const s of SEARCHES) {
      const res = await search({ location: s[0], country: s[1], scope: s[2] })
      const live = textsOf(res, 'Narwhal')
      if (!sameSet(live, s[3])) bad.push(`${label(s)}: live ${show(live)} (wanted ${show(s[3])})`)
    }
    assert(bad.length === 0, `with the rule off, the same ${SEARCHES.length} searches still find exactly the right live-board roles: the place test alone keeps ${LOOKALIKES.length} look-alikes out${bad.length ? '\n  ' + bad.join('\n  ') : ''}`)
    const everything = await search({ location: '', country: '', scope: 'global' })
    assert(textsOf(everything, 'Narwhal').length === REAL.length + LOOKALIKES.length, `and with no place picked every one of the ${REAL.length + LOOKALIKES.length} live roles is there, look-alikes included (so the look-alikes were reachable, and the place test is what dropped them)`)
  } finally { delete process.env.JOB_REGIONS }
})

// ===================================================== 3. fresh services: the search index and the fallback read agree
await section('3. the search index and the fallback read', async () => {
  const make = ({ ruleOff, indexOn, ranking = 'refined' }) => createCompanySourceService({
    getDb: async () => db, log: () => {},
    regionConfig: policy.resolveRegionConfig(ruleOff ? { JOB_REGIONS: 'ALL' } : {}),
    searchIndexOptions: { ranking, enabled: indexOn },
  })
  for (const ruleOff of [false, true]) {
    const wantRows = ruleOff ? REAL.length + LOOKALIKES.length : REAL.length
    const withIndex = make({ ruleOff, indexOn: true })
    const fallback = make({ ruleOff, indexOn: false })
    const bad = []
    for (const s of SEARCHES) {
      for (const [name, svc] of [['index', withIndex], ['fallback', fallback]]) {
        for (const query of ['', 'zebrafish wrangler']) {
          const docs = await svc.searchActiveJobs({ query, location: s[0], country: s[1] })
          const found = docs.map(d => d.location)
          if (!sameSet(found, s[3])) bad.push(`${name} ${label(s)} query ${JSON.stringify(query)}: ${show(found)} (wanted ${show(s[3])})`)
        }
      }
    }
    assert(bad.length === 0, `region rule ${ruleOff ? 'OFF' : 'ON'}: the ${SEARCHES.length} searches give the same, correct roles from the index and from the fallback read, with and without a query${bad.length ? '\n  ' + bad.join('\n  ') : ''}`)
    assert(withIndex.searchIndex.stats().rows === wantRows, `region rule ${ruleOff ? 'OFF' : 'ON'}: the index holds ${wantRows} rows (${withIndex.searchIndex.stats().rows})`)
  }
})

// ===================================================== 4. the country the person picked
await section('4. the picked country settles a shared name', async () => {
  const svc = createCompanySourceService({ getDb: async () => db, log: () => {}, regionConfig: policy.resolveRegionConfig({}), searchIndexOptions: { ranking: 'refined' } })
  const textsFor = async (location, country) => (await svc.searchActiveJobs({ query: '', location, country })).map(d => d.location)
  assert(sameSet(await textsFor('Perth', 'AU'), ['Perth, WA']) && sameSet(await textsFor('Perth', 'GB'), ['Perth, Scotland']), '"Perth" under Australia is Perth, Western Australia; under the United Kingdom it is Perth, Scotland')
  assert(sameSet(await textsFor('Perth', 'Australia'), ['Perth, WA']) && sameSet(await textsFor('Perth', 'United Kingdom'), ['Perth, Scotland']), 'the country may be named in words as well as by code')
  assert(sameSet(await textsFor('Perth', 'us'), ['Perth, WA']) && sameSet(await textsFor('Perth', null), ['Perth, WA']), 'known limit: with no hint, or a hint that is not one of the four countries, "Perth" is read as Australia only')
  const live = await search({ location: 'Perth', country: 'GB', scope: 'city' })
  assert(sameSet(textsOf(live, 'Narwhal'), ['Perth, Scotland']) && sameSet(textsOf(live, 'Zebrafish'), ['Perth, Scotland']), 'the live boards\' roles and the stored ones follow the same hint through jobsService.search()')
  // identical searches that arrive together share one ranking pass: the hint is part of what makes two searches identical, so two answers never merge
  const [fromAu, fromGb] = await Promise.all([textsFor('Perth', 'AU'), textsFor('Perth', 'GB')])
  assert(sameSet(fromAu, ['Perth, WA']) && sameSet(fromGb, ['Perth, Scotland']), 'two searches for "Perth" that arrive at the same moment, one under Australia and one under the United Kingdom, each get their own answer (the in-flight ranking is not shared between them)')
})

// ===================================================== 5. the rollback switch
await section('5. JOB_SEARCH_RANKING=legacy', async () => {
  const legacy = createCompanySourceService({ getDb: async () => db, log: () => {}, regionConfig: policy.resolveRegionConfig({ JOB_REGIONS: 'ALL' }), searchIndexOptions: { ranking: 'legacy' } })
  const textsFor = async location => (await legacy.searchActiveJobs({ query: '', location })).map(d => d.location)
  assert(sameSet(await textsFor('United Kingdom'), []), 'rolled back, a search for the United Kingdom finds only texts that spell it (here none), exactly the old behaviour')
  assert(sameSet(await textsFor('London'), ['London', 'London, Ontario']), 'rolled back, a search for London is the old substring test again: "London, Ontario" is found too')
  process.env.JOB_SEARCH_RANKING = 'legacy'
  process.env.JOB_REGIONS = 'ALL'
  try {
    const res = await search({ location: 'United Kingdom', country: 'GB', scope: 'country' })
    assert(textsOf(res, 'Narwhal').length === 0, 'and through jobsService.search() the live boards\' roles are filtered by the old substring test too')
  } finally { delete process.env.JOB_SEARCH_RANKING; delete process.env.JOB_REGIONS }
  const again = await search({ location: 'United Kingdom', country: 'GB', scope: 'country' })
  assert(sameSet(textsOf(again, 'Narwhal'), UK), 'switching the setting back restores the new behaviour at once (nothing was remembered)')
})

// ===================================================== 6. the independent review of this release (6 Nov 2026): the findings, end to end
// A second reader ran the first version over every picker city and 17,333 real role locations and found it could still answer wrongly for names two countries
// share (Newcastle, Windsor, Canterbury), for the picker's spellings (Newcastle upon Tyne, Kingston upon Hull, Brighton and Hove, Al Fujairah City), for
// a street named like a town (Hosur Road), for Dwarka, and for a place named "constructor". These are the texts that would have been answered wrongly,
// searched the way the Jobs page searches, through the real jobsService.search() (live boards) and through fresh services over their own database (stored roles:
// the index and the fallback read, which must agree).
await section('6. the review\'s findings, end to end', async () => {
  const EXTRA = [
    /* 1 */ 'Newcastle upon Tyne, England, United Kingdom', /* 2 */ 'Newcastle, UK', /* 3 */ 'Newcastle, NSW', /* 4 */ 'Newcastle, Australia', /* 5 */ 'Newcastle, Tyne and Wear',
    /* 6 */ 'Gateshead, Tyne and Wear, United Kingdom', /* 7 */ 'Perth and Kinross, Scotland, UK', /* 8 */ 'Windsor, NSW', /* 9 */ 'Windsor, UK', /* 10 */ 'Hosur Road, Bangalore, India',
    /* 11 */ 'Hosur, Tamil Nadu', /* 12 */ 'Dwarka, New Delhi, DELHI, India', /* 13 */ 'Penrith, Cumbria, United Kingdom', /* 14 */ 'Sydney, New South Wales, Australia, APAC',
    /* 15 */ 'Kingston upon Hull, England, United Kingdom', /* 16 */ 'Hull, UK', /* 17 */ 'Fujairah, UAE', /* 18 */ 'Brighton, UK', /* 19 */ 'Canterbury, NSW', /* 20 */ 'Canterbury, Kent',
  ]
  const at = (...ids) => ids.map(i => EXTRA[i - 1])
  const WANT = [
    // a name two countries share: the country the person picked settles it, whichever way the board wrote the text
    ['Newcastle', 'GB', 'city', at(1, 2, 5)], ['Newcastle', 'AU', 'city', at(3, 4)], ['Newcastle upon Tyne', 'GB', 'city', at(1, 2, 5)],
    ['Windsor', 'AU', 'city', at(8)], ['Windsor', 'GB', 'city', at(9)], ['Canterbury', 'GB', 'city', at(20)], ['Canterbury', 'AU', 'city', at(19)],
    // the picker's spelling is the boards' too
    ['Kingston upon Hull', 'GB', 'city', at(15, 16)], ['Brighton and Hove', 'GB', 'city', at(18)], ['Al Fujairah City', 'AE', 'city', at(17)], ['Perth and Kinross', 'GB', 'city', at(7)],
    ['Tyne and Wear', 'GB', 'city', at(1, 5, 6)],
    // a street is not a town, and Dwarka is in Delhi
    ['Tamil Nadu', 'IN', 'region', at(11)], ['Karnataka', 'IN', 'region', at(10)], ['Hosur', 'IN', 'city', at(11)], ['Gujarat', 'IN', 'region', []], ['Delhi', 'IN', 'region', at(12)],
    // the countries: a country named in the text outranks the names beside it
    ['United Kingdom', 'GB', 'country', at(1, 2, 5, 6, 7, 9, 13, 15, 16, 18, 20)], ['Australia', 'AU', 'country', at(3, 4, 8, 14, 19)],
    ['India', 'IN', 'country', at(10, 11, 12)], ['United Arab Emirates', 'AE', 'country', at(17)],
  ]
  const added = []
  EXTRA.forEach((location, i) => {
    const board = BOARDS[i % BOARDS.length]
    const role = {
      external_id: `${board}-q${i + 1}`, title: `Quokka Planner ${i + 1}`, company: `Quokka Company ${i + 1}`, location, remote: false, url: `https://jobs.example/${board}/q${i + 1}`,
      posted_at: ago(3), source: board, description_html: '<p>Quokka Planner</p>', description_text: 'Quokka Planner',
    }
    ;(canned[board] ||= []).push(role)
    added.push([board, role])
  })
  const db6 = new FakeDb()
  EXTRA.forEach((location, i) => db6.collection('ingested_company_jobs').docs.push({
    _id: `q${i + 1}`, dedup_key: `direct:greenhouse:quokka:${i + 1}`, source: 'direct:greenhouse:quokka', source_job_id: String(i + 1), title: `Quokka Wrangler ${i + 1}`, company: 'Quokka', location,
    status: 'active', first_seen_at: ago(1), last_seen_at: ago(0.1), posted_at: ago(2), date_unknown: false,
  }))
  try {
    // live boards, through the real search
    const badLive = []
    for (const s of WANT) {
      const res = await search({ location: s[0], country: s[1], scope: s[2] })
      const live = textsOf(res, 'Quokka Planner')
      if (!sameSet(live, s[3])) badLive.push(`${label(s)}: ${show(live)} (wanted ${show(s[3])})`)
    }
    assert(badLive.length === 0, `${WANT.length} searches over live-board roles that two countries share a name with, spelled the boards' way, find exactly the right ones${badLive.length ? '\n  ' + badLive.join('\n  ') : ''}`)
    // stored roles: the index and the fallback read give the same, right answer
    const make = indexOn => createCompanySourceService({ getDb: async () => db6, log: () => {}, regionConfig: policy.resolveRegionConfig({}), searchIndexOptions: { ranking: 'refined', enabled: indexOn } })
    const withIndex = make(true)
    const fallback = make(false)
    const badStored = []
    for (const s of WANT) {
      for (const [name, svc] of [['index', withIndex], ['fallback', fallback]]) {
        const found = (await svc.searchActiveJobs({ query: '', location: s[0], country: s[1] })).map(d => d.location)
        if (!sameSet(found, s[3])) badStored.push(`${name} ${label(s)}: ${show(found)} (wanted ${show(s[3])})`)
      }
    }
    assert(badStored.length === 0, `the same ${WANT.length} searches over STORED roles give the same, right answer from the index and from the fallback read${badStored.length ? '\n  ' + badStored.join('\n  ') : ''}`)
    assert(withIndex.searchIndex.stats().rows === EXTRA.length, `the index holds all ${EXTRA.length} of these roles (the region rule keeps every one of them: ${withIndex.searchIndex.stats().rows})`)
    // a place named like a property of every object is just a place nobody has
    let threw = ''
    let hits = -1
    try {
      const res = await search({ location: 'constructor', country: 'GB', scope: 'city' })
      hits = textsOf(res, 'Quokka Planner').length
      for (const svc of [withIndex, fallback]) hits += (await svc.searchActiveJobs({ query: '', location: 'constructor', country: 'GB' })).length
      for (const name of ['__proto__', 'toString', 'hasOwnProperty']) hits += textsOf(await search({ location: name, country: 'IN', scope: 'region' }), 'Quokka Planner').length
    } catch (e) { threw = `${e.name}: ${e.message}` }
    assert(threw === '' && hits === 0, `a search for a place called "constructor" (or "__proto__", "toString") answers with no roles and does not throw${threw ? ` -- THREW ${threw}` : hits ? ` -- found ${hits}` : ''}`)
  } finally {
    for (const [board, role] of added) canned[board].splice(canned[board].indexOf(role), 1)
  }
})

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
