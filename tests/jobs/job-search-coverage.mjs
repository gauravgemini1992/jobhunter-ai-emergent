#!/usr/bin/env node
// Oct 2026 "job search only covers ~1,000 of ~10,300 live jobs" -- regression tests
// for the in-process light search index (services/jobs/sources/job-search-index.js)
// and its wiring (company-source.service.js searchActiveJobs() -> jobs.service.js).
//
// THE BUG: companySourceService.getActiveJobs() did
//     col.find({ status: 'active' }).limit(1000).toArray()
// -- unsorted, FULL documents (~7.4 KB each) -- and jobs.service.js never even passed
// it the query. So every search saw the same first 1,000 documents in natural order
// and a job at position 1,001+ could never be found. Loading all ~10.3k documents per
// search (~76 MB) is not an option on a 512 MB Render instance whose memory guard has a
// 358 MB soft ceiling, a Mongo-side regex scan over ~136 MB per search is not an option
// on an M0 cluster, and no Mongo index may be added (storage quota is the scarce
// resource).
//
// THE FIX under test: a projection-only read of just {_id, title, company, location,
// workplace_type, posted_at} (~200 bytes/job, no descriptions) cached in-process with a
// TTL, refreshed single-flight, served stale-while-revalidate (a failed refresh keeps the
// last good index), ranked with the SAME queryRelevance() function as before, after
// which ONLY the top-N full documents are fetched by _id for the response.
//
// What is pinned here (each is one or more assertions below):
//   1. queryRelevance() is unchanged (checked against a verbatim copy of the old code);
//   2. a job at position 5,000 of 10,000 is found -- and so are the ones at the old
//      window edge (999), just beyond it (1,000) and at the very end (9,999);
//   3. queries that matched inside the old first-1,000 window rank those jobs
//      identically (same scores, same order, ties in natural order);
//   4. the projection sent to Mongo excludes every heavy field, the scan filter is
//      {status:'active'} plus the 60-day age window (Release 16), and hydration is by _id
//      with status AND the window re-checked;
//   5. TTL expiry triggers exactly ONE refresh, served stale-while-revalidate;
//   6. concurrent callers share ONE refresh (single-flight), cold and post-expiry;
//   7. a failed refresh serves the stale index, never throws, and is rate-limited;
//      a failed COLD build degrades to today's bounded read instead of throwing;
//   8. an empty query returns a deterministic, bounded, recency-biased list;
//   9. rows / bytes held stay bounded for 10,300 synthetic 7 KB jobs (and, when run
//      with --expose-gc as the npm script does, the real heap delta is measured);
//  10. closed jobs never appear (status re-checked at hydration, gone after refresh);
//  11. hydration concurrency is capped and identical in-flight searches are coalesced;
//  12. a hung refresh times out instead of pinning the single-flight slot forever;
//  13. the knobs (TTL, N, row cap, load timeout) and the JOB_SEARCH_INDEX=off kill switch;
//  14. static wiring guards (jobs.service.js passes the query down, one relevance
//      function, getActiveJobs() still the bounded degraded-mode read, the search path
//      never writes or indexes);
//  15. the whole thing goes through the REAL jobsService.search() unchanged in shape.
//
// Fully offline: Mongo is an in-memory fake that records every find() (filter,
// projection, bytes served), the registry's provider fan-out is stubbed, and the
// "database" the real singleton service talks to is a pre-seeded fake handle. NOTE the
// placeholder MONGO_URL below is never connected to (the cached db handle is the fake).
// Section 15 also swaps the per-user repository layer ("@/repositories", which search()
// only touches to read four empty per-user lists) for an inert stand-in, so the test needs
// neither a database nor that layer's own dependency tree.
//
// Run with: npm run test:job-search-coverage
//   (= node --expose-gc --import ./scripts/lib/register-at-alias.mjs tests/jobs/job-search-coverage.mjs)

import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { matchesQuery } from '../_support/fake-mongo.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')

// A placeholder so getDb() does not throw its "MONGO_URL is not configured" guard. It is
// NEVER dialled: the cached handle below is the fake. (Overwritten unconditionally so a
// real value in the shell can never be read or used by this test.)
process.env.MONGO_URL = 'mongodb://offline-fake.invalid:27017/job-search-coverage-test'
// Nov 2026: these tests are about which stored roles a search can reach (fake roles in many cities). The region rule (only India, Australia, the UK and the UAE) has its own suites, so it is switched off here.
process.env.JOB_REGIONS = 'ALL'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
// A section that throws (e.g. a feature that does not exist yet) is ONE clear failure,
// not a crashed run -- the remaining sections still execute and report.
async function section(name, fn) {
  try { await fn() }
  catch (e) { failures++; console.error(`FAIL: section "${name}" threw ${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 300)}`) }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tick = () => new Promise(r => setImmediate(r))
const flush = async () => { for (let i = 0; i < 6; i++) await tick() }
function deferred() { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }
async function quiet(fn) {
  const saved = { log: console.log, error: console.error, warn: console.warn }
  console.log = console.error = console.warn = () => {}
  try { return await fn() } finally { Object.assign(console, saved) }
}

const MiB = 1024 * 1024
const DAY = 86400e3
const BASE_TS = Date.parse('2026-10-31T00:00:00.000Z')

// ------------------------------------------------------------------ modules under test
const helpers = await import('../../services/jobs/search-helpers.js')
const { insideWindowFilter, windowCutoffIso } = await import('../../services/jobs/sources/job-age-policy.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
let indexMod = null
let indexImportError = null
try { indexMod = await import('../../services/jobs/sources/job-search-index.js') } catch (e) { indexImportError = e }

// ---------------------------------------------------------------- oracle: the OLD code
// Verbatim copy of queryRelevance() as it was inlined in services/jobs/jobs.service.js
// before this change. The shared implementation must agree with it on every input.
function legacyQueryRelevance(job, query) {
  const q = String(query || '').toLowerCase().trim(); if (!q) return 0
  const tokens = q.split(/\s+/).filter(t => t.length > 1)
  const hay = `${job.title || ''} ${job.company || ''}`.toLowerCase()
  let hits = 0; for (const t of tokens) if (hay.includes(t)) hits++
  return Math.round((hits / Math.max(tokens.length, 1)) * 100)
}

// ------------------------------------------------------------------------- fixtures
class FakeObjectId { // like bson's ObjectId: an object (not a string) with a small buffer
  constructor(n) { this.n = n; this.buf = new Uint8Array(12); new DataView(this.buf.buffer).setUint32(8, n) }
  toString() { return this.n.toString(16).padStart(24, '0') }
  toHexString() { return this.toString() }
}
const SENIORITY = ['Senior', 'Staff', 'Junior', 'Lead', 'Principal', 'Associate', '']
const ROLES = ['Software Engineer', 'Data Engineer', 'Product Manager', 'Account Executive', 'Customer Success Manager', 'Security Engineer', 'Product Designer', 'Data Scientist', 'Solutions Architect', 'Technical Recruiter']
const TEAMS = ['Platform', 'Payments', 'Growth', 'Infrastructure', 'Marketplace', 'Core', 'Ads', 'Trust', 'Mobile', 'Enterprise']
const COMPANY_BASES = ['Orbit', 'Nimbus', 'Vertex', 'Quanta', 'Lumen', 'Harbor', 'Cobalt', 'Summit', 'Ember', 'Meridian']
const COMPANIES = Array.from({ length: 66 }, (_, n) => `${COMPANY_BASES[n % 10]} ${Math.floor(n / 10) + 1}`)
const LOCATIONS = ['Remote', 'New York, NY', 'San Francisco, CA', 'London, UK', 'Bengaluru, India', 'Berlin, Germany', 'Toronto, Canada', 'Austin, TX']
// Eight distinct ~6.5 KB HTML descriptions (shared by reference: keeps the fixtures small while
// every job still weighs ~7 KB in the bytes accounting below, like the real ~7.4 KB documents).
const DESCRIPTIONS = Array.from({ length: 8 }, (_, k) => `<p>${'lorem ipsum dolor sit amet consectetur '.repeat(170)}variant ${k}</p>`)

// Needles: titles built from a vocabulary that appears nowhere else in the corpus.
const NEEDLES = {
  5000: { title: 'Quantum Chromatography Specialist (5000)', company: 'Zenith Labs' },
  999:  { title: 'Hyperloop Dispatcher (999)' },
  1000: { title: 'Hyperloop Navigator (1000)' },
  9999: { title: 'Hyperloop Archivist (9999)' },
  // query "alpha beta gamma": 100 / 67 / 33 groups inside AND beyond the old 1,000-document window
  100:  { title: 'Alpha Beta Gamma Lead (100)' },   // 100
  200:  { title: 'Alpha Beta Analyst (200)' },       //  67
  300:  { title: 'Beta Gamma Analyst (300)' },       //  67
  400:  { title: 'Gamma Analyst (400)' },            //  33
  500:  { title: 'Alpha Analyst (500)' },            //  33
  700:  { title: 'Alpha Beta Gamma Manager (700)' }, // 100
  1500: { title: 'Alpha Beta Gamma Director (1500)' }, // 100
  6000: { title: 'Beta Analyst (6000)' },            //  33
  8000: { title: 'Alpha Beta Gamma Partner (8000)' }, // 100
  9000: { title: 'Alpha Gamma Intern (9000)' },      //  67
}
function makeDoc(i) {
  const company = COMPANIES[i % COMPANIES.length]
  const location = LOCATIONS[(i * 5) % LOCATIONS.length]
  const slug = company.toLowerCase().replace(/\W+/g, '-')
  const seen = new Date(BASE_TS - (i % 90) * DAY).toISOString()
  const title = `${SENIORITY[i % 7]} ${ROLES[(i * 7) % ROLES.length]}, ${TEAMS[(i * 3) % TEAMS.length]} (${i})`.trim()
  return {
    _id: new FakeObjectId(i + 1),
    dedup_key: `direct:greenhouse:${slug}:${i}`,
    title, company, description: DESCRIPTIONS[i % DESCRIPTIONS.length], location,
    workplace_type: location === 'Remote' ? 'remote' : (i % 3 ? 'onsite' : 'hybrid'),
    employment_type: 'full_time',
    source: `direct:greenhouse:${slug}`, source_job_id: String(i),
    application_url: `https://boards.example.com/${slug}/jobs/${i}`, company_careers_url: `https://boards.example.com/${slug}`,
    // day-quantised on purpose: many jobs share a timestamp, so ties MUST be broken deterministically
    posted_at: new Date(BASE_TS - ((i * 37) % 45) * DAY).toISOString(),
    first_seen_at: seen, last_seen_at: new Date(BASE_TS).toISOString(), last_verified_at: new Date(BASE_TS).toISOString(),
    status: 'active',
    source_metadata: { board: 'greenhouse', requisition_id: `REQ-${i}`, departments: ['Engineering', 'Product'] },
    content_hash: String(i).padStart(40, 'a'), created_at: seen,
    ...(NEEDLES[i] || {}),
  }
}
const makeDocs = n => Array.from({ length: n }, (_, i) => makeDoc(i))
const DOCS_10K = makeDocs(10000)
const DOCS_10300 = makeDocs(10300)
const cloneDocs = docs => docs.map(d => ({ ...d }))
function approxDocBytes(d) {
  let n = 16
  for (const [k, v] of Object.entries(d)) n += k.length + 4 + (typeof v === 'string' ? v.length : (v && typeof v === 'object' && !(v instanceof FakeObjectId)) ? JSON.stringify(v).length : 12)
  return n
}
const FULL_BYTES_10300 = DOCS_10300.reduce((n, d) => n + approxDocBytes(d), 0)

// ------------------------------------------------------------------ the Mongo fake
function compile(filter = {}) {
  const preds = Object.entries(filter).map(([k, cond]) => {
    if (cond && typeof cond === 'object' && Array.isArray(cond.$in)) { const set = new Set(cond.$in.map(String)); return d => set.has(String(d[k])) }
    return d => matchesQuery(d, { [k]: cond }) // status, and Release 16's $nor age window: the shared Mongo matcher
  })
  return d => preds.every(p => p(d))
}
function project(d, projection) { // MongoDB inclusion-projection semantics (_id included unless excluded)
  const out = {}
  for (const k of Object.keys(projection)) if (projection[k] && k in d) out[k] = d[k]
  if (projection._id !== 0 && '_id' in d) out._id = d._id
  return out
}
const freshId = id => (id instanceof FakeObjectId ? new FakeObjectId(id.n) : id) // BSON decoding makes a new object per read
// ...and a new string per field: copying them here keeps the fixture's own strings from being shared with
// (and so hiding the cost of) whatever the index retains, which would flatter the gc'd heap measurement below.
const freshString = s => Buffer.from(s, 'utf8').toString('utf8')
class FakeJobsCollection {
  constructor(docs) {
    this.docs = docs
    this.calls = []                         // every find(): { kind, filter, options }
    this.scanCalls = 0; this.hydrateCalls = 0; this.legacyCalls = 0
    this.docsServed = { scan: 0, hydrate: 0, legacy: 0 }
    this.bytes = { scan: 0, hydrate: 0, legacy: 0 }
    this.failLoad = null                    // Error thrown by the next/any index scan
    this.failHydrate = null
    this.gate = null                        // deferred(): index scans wait for it
    this.hydrateDelayMs = 0
    this.hydrateInFlight = 0; this.maxHydrateInFlight = 0
  }
  find(filter = {}, options = {}) {
    const kind = '_id' in filter ? 'hydrate' : (options.projection ? 'scan' : 'legacy')
    this.calls.push({ kind, filter, options })
    if (kind === 'scan') this.scanCalls++
    else if (kind === 'hydrate') this.hydrateCalls++
    else this.legacyCalls++
    const self = this
    const pred = compile(filter)
    let limit = Infinity
    const matching = () => { const out = []; for (const d of self.docs) { if (pred(d)) { out.push(d); if (out.length >= limit) break } } return out }
    const shape = d => {
      const x = options.projection ? project(d, options.projection) : { ...d }
      if ('_id' in x) x._id = freshId(x._id)
      if (options.projection) for (const k of Object.keys(x)) if (typeof x[k] === 'string') x[k] = freshString(x[k])
      return x
    }
    const account = rows => { self.docsServed[kind] += rows.length; for (const r of rows) self.bytes[kind] += approxDocBytes(r) }
    const before = async () => {
      if (kind === 'scan') { if (self.failLoad) throw self.failLoad; if (self.gate) await self.gate.promise }
      if (kind === 'hydrate') { if (self.failHydrate) throw self.failHydrate; self.hydrateInFlight++; self.maxHydrateInFlight = Math.max(self.maxHydrateInFlight, self.hydrateInFlight); if (self.hydrateDelayMs) await sleep(self.hydrateDelayMs) }
    }
    const after = () => { if (kind === 'hydrate') self.hydrateInFlight-- }
    const cursor = {
      limit(n) { limit = n; return cursor },
      async toArray() { try { await before(); const r = matching().map(shape); account(r); return r } finally { after() } },
      async *[Symbol.asyncIterator]() { try { await before(); for (const d of matching()) { const x = shape(d); account([x]); yield x } } finally { after() } },
    }
    return cursor
  }
}
const emptyCursor = () => { const c = { sort: () => c, limit: () => c, skip: () => c, project: () => c, async toArray() { return [] }, async *[Symbol.asyncIterator]() {} }; return c }
class EmptyCollection { find() { return emptyCursor() } async findOne() { return null } async countDocuments() { return 0 } async insertOne() { return {} } async updateOne() { return {} } async deleteOne() { return { deletedCount: 0 } } async deleteMany() { return { deletedCount: 0 } } }

function makeEnv({ docs = DOCS_10K, index = {}, tweak } = {}) {
  const clock = { t: Date.parse('2026-10-31T12:00:00.000Z') }
  const col = new FakeJobsCollection(docs)
  if (tweak) tweak(col)
  const lines = []
  const svc = createCompanySourceService({
    getDb: async () => ({ collection: n => (n === 'ingested_company_jobs' ? col : new EmptyCollection()) }),
    log: (...a) => lines.push(a.join(' ')),
    windowNow: () => clock.t, // the age window is judged against the same pinned clock as the index TTL
    searchIndexOptions: { now: () => clock.t, ...index },
  })
  return { col, svc, clock, lines }
}
const ids = list => list.map(j => j.source_job_id)
const natural = (d, i) => ({ d, i })
function oracleRank(docs, query, limit) { // old relevance function + natural-order ties, over ANY set of documents
  return docs.map(natural)
    .map(x => ({ ...x, s: legacyQueryRelevance(x.d, query) }))
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
}

// =========================================================================================
await section('0. the new module exists', async () => {
  assert(indexMod !== null, `services/jobs/sources/job-search-index.js exists and imports${indexImportError ? ` (${String(indexImportError.message).slice(0, 120)})` : ''}`)
})

// ===================================================== 1. the relevance function is unchanged
await section('1. relevance function', async () => {
  assert(typeof helpers.queryRelevance === 'function', 'search-helpers.js exports queryRelevance() -- the single shared relevance function')
  const jobs = [
    { title: 'Senior Data Engineer', company: 'Orbit 1' }, { title: '', company: '' }, {}, { title: 'Product Manager', company: 'Zenith Labs' },
    { title: 'Data  ENGINEER II', company: null }, { title: 'Ünïcode Ingénieur', company: 'Société Générale' }, { title: 'C++ Developer', company: 'R' },
  ]
  const queries = ['', '   ', 'a', 'a b', 'engineer', 'ENGINEER', 'senior data engineer', 'data   engineer', 'zenith labs', 'product-manager', 'the', 'ingénieur société', 'c++',
    'senior data engineer product manager zenith labs orbit', undefined, null, 42]
  let mismatches = 0
  for (const j of jobs) for (const q of queries) if (helpers.queryRelevance(j, q) !== legacyQueryRelevance(j, q)) { mismatches++; console.error(`  mismatch: ${JSON.stringify(j)} / ${JSON.stringify(q)}`) }
  assert(mismatches === 0, `queryRelevance() returns exactly what the old inline implementation returned for all ${jobs.length * queries.length} job/query pairs`)
  let sampleMismatch = 0
  for (let i = 0; i < DOCS_10K.length; i += 37) for (const q of ['senior data engineer', 'platform', 'product manager payments', 'orbit 1']) if (helpers.queryRelevance(DOCS_10K[i], q) !== legacyQueryRelevance(DOCS_10K[i], q)) sampleMismatch++
  assert(sampleMismatch === 0, 'and for a 270-document sample of the synthetic corpus')
})

// ===================================================== 2. coverage: any live job is findable
await section('2. coverage', async () => {
  const { svc } = makeEnv()
  const legacy = await svc.getActiveJobs({})
  assert(legacy.length === 1000 && !legacy.some(j => j.source_job_id === '5000'), 'baseline (documents the bug): the legacy bounded read returns 1,000 of 10,000 live jobs and cannot contain the job at position 5,000')

  const hit = await svc.searchActiveJobs({ query: 'chromatography' })
  assert(hit.length === 1 && hit[0].source_job_id === '5000' && /Chromatography/.test(hit[0].title), 'a job at position 5,000 of 10,000 is found by a query that matches its title')
  const byCompany = await svc.searchActiveJobs({ query: 'zenith' })
  assert(byCompany.length === 1 && byCompany[0].source_job_id === '5000', 'a company name is searchable too (title + company, like queryRelevance)')
  const edge = await svc.searchActiveJobs({ query: 'hyperloop' })
  assert(ids(edge).join() === '999,1000,9999', 'jobs at the old window edge (999), just beyond it (1,000) and at the very end (9,999) are all found, equal scores in natural order')
  const none = await svc.searchActiveJobs({ query: 'qwertyuiopasdf' })
  assert(none.length === 0, 'a query that matches nothing returns nothing (it is not padded with unrelated jobs)')

  const full = hit[0]
  assert(['_id', 'dedup_key', 'created_at', 'content_hash'].every(k => !(k in full)), 'results never leak internal fields (_id, dedup_key, created_at, content_hash)')
  assert(full.description.length > 6000 && full.application_url && full.company_careers_url && full.source_metadata?.requisition_id === 'REQ-5000' && full.posted_at && full.status === 'active',
    'results are the FULL documents (hydrated from Mongo), not index rows: description, URLs, metadata and dates are all present')
  const legacyShape = Object.keys(legacy[0]).sort().join()
  assert(Object.keys(full).sort().join() === legacyShape, 'a search result has exactly the same fields as a getActiveJobs() row, so toLegacySearchShape() and the API response are unaffected')
})

// ===================================================== 3. ranking identical to the old function
await section('3. ranking', async () => {
  const { svc } = makeEnv()
  const LIMIT = 500
  const q = 'alpha beta gamma'
  const results = await svc.searchActiveJobs({ query: q })
  const expected = oracleRank(DOCS_10K, q, LIMIT)
  assert(ids(results).join() === expected.map(x => x.d.source_job_id).join(),
    `"${q}": the result is exactly the old queryRelevance() applied to ALL 10,000 jobs (score desc, natural order for ties) -- ${results.length} jobs`)
  assert(ids(results).join() === '100,700,1500,8000,200,300,9000,400,500,6000', `"${q}": 100-scores first (by position), then 67s, then 33s: ${ids(results).join(',')}`)

  // "results for queries that matched within the first 1,000 jobs before still rank identically"
  const window = DOCS_10K.slice(0, 1000)
  const R = oracleRank(window, q, Infinity).map(x => x.d.source_job_id)
  const S = results.filter(j => Number(j.source_job_id) < 1000).map(j => j.source_job_id)
  assert(R.length === 6 && S.join() === R.join(), `"${q}": the jobs the old 1,000-window could see keep exactly their old relative order (${S.join(',')})`)
  assert(results.some(j => Number(j.source_job_id) >= 1000), `"${q}": ...and jobs beyond the window are now ranked in with them`)

  // a broad query that is cut at the limit: still the exact oracle top-N, and the in-window part is a prefix of the old order
  const broad = 'senior data engineer'
  const broadResults = await svc.searchActiveJobs({ query: broad })
  const broadExpected = oracleRank(DOCS_10K, broad, LIMIT)
  assert(broadResults.length === LIMIT && ids(broadResults).join() === broadExpected.map(x => x.d.source_job_id).join(), `"${broad}": the top ${LIMIT} of thousands of matches equal the oracle's top ${LIMIT}`)
  const broadWindowOld = oracleRank(window, broad, Infinity).map(x => x.d.source_job_id)
  const broadWindowNew = broadResults.filter(j => Number(j.source_job_id) < 1000).map(j => j.source_job_id)
  assert(broadWindowNew.length > 0 && broadWindowNew.join() === broadWindowOld.slice(0, broadWindowNew.length).join(), `"${broad}": in-window jobs that survive the cut are a prefix of their old order (${broadWindowNew.length} of ${broadWindowOld.length})`)
  const scores = broadResults.map(j => legacyQueryRelevance(j, broad))
  assert(scores.every((s, k) => s > 0 && (k === 0 || scores[k - 1] >= s)), 'scores are non-increasing and every returned job actually matches the query')

  // location narrowing keeps the old semantics: substring of the job's location, OR a remote job
  const loc = await svc.searchActiveJobs({ query: 'senior data engineer', location: 'Bengaluru' })
  assert(loc.length > 0 && loc.every(j => /bengaluru/i.test(j.location) || j.workplace_type === 'remote'), 'location narrowing = substring of the location text or a remote job, as before')
  const locExpected = oracleRank(DOCS_10K.filter(d => d.location.toLowerCase().includes('bengaluru') || d.workplace_type === 'remote'), broad, LIMIT)
  assert(ids(loc).join() === locExpected.map(x => x.d.source_job_id).join(), 'location + query = the oracle ranking of the location-narrowed corpus')
  const limited = await svc.searchActiveJobs({ query: broad, limit: 25 })
  assert(limited.length === 25 && ids(limited).join() === broadExpected.slice(0, 25).map(x => x.d.source_job_id).join(), 'an explicit limit takes the top of the same ranking')
})

// ===================================================== 4. projection + hydration
await section('4. projection and hydration', async () => {
  const { svc, col } = makeEnv()
  await svc.searchActiveJobs({ query: 'senior data engineer' })
  const scans = col.calls.filter(c => c.kind === 'scan')
  const hydrations = col.calls.filter(c => c.kind === 'hydrate')
  assert(scans.length === 1, 'the first search issues exactly one index scan')
  const proj = scans[0]?.options?.projection
  assert(proj && Object.values(proj).every(v => v === 1 || v === true), 'the scan uses an inclusion projection (only the fields it names are read back)')
  const HEAVY = ['description', 'source_metadata', 'application_url', 'company_careers_url', 'content_hash', 'dedup_key', 'source', 'source_job_id', 'first_seen_at', 'last_seen_at', 'last_verified_at', 'created_at', 'employment_type']
  assert(proj && HEAVY.every(f => !(f in proj)), 'the projection excludes every heavy / unneeded field (description, source_metadata, URLs, hashes, ...)')
  assert(proj && Object.keys(proj).every(k => ['_id', 'title', 'company', 'location', 'workplace_type', 'posted_at'].includes(k)), `the projection is only what ranking needs: ${Object.keys(proj || {}).join(', ')}`)
  assert(Object.keys(scans[0]?.filter || {}).sort().join() === '$nor,status' && scans[0].filter.status === 'active', "the scan filter is exactly { status: 'active' } plus the age window (closed and too-old listings are never indexed)")
  assert(JSON.stringify(scans[0].filter.$nor) === JSON.stringify(insideWindowFilter(windowCutoffIso(Date.parse('2026-10-31T12:00:00.000Z'), 60)).$nor), 'the age window in the scan is the shared 60-day policy filter, judged at the index clock')
  assert(col.docsServed.scan === 10000, 'the scan reads each of the 10,000 live jobs once')
  assert(col.bytes.scan < 4 * MiB, `the scan moves ${(col.bytes.scan / MiB).toFixed(2)} MB over the wire for 10,000 jobs (a full read would be ${(DOCS_10K.reduce((n, d) => n + approxDocBytes(d), 0) / MiB).toFixed(0)} MB)`)

  assert(hydrations.length >= 1, 'the ranked winners are then fetched from Mongo')
  assert(hydrations.every(c => Array.isArray(c.filter._id?.$in) && c.filter.status === 'active' && Array.isArray(c.filter.$nor)), "hydration is by _id ($in) and re-checks status: 'active' and the age window")
  assert(hydrations.every(c => !c.options.projection), 'hydration reads FULL documents (the API response needs descriptions and metadata)')
  const requested = hydrations.reduce((n, c) => n + c.filter._id.$in.length, 0)
  assert(requested <= 500 && col.docsServed.hydrate <= 500, `at most 500 full documents are read per search (${col.docsServed.hydrate}), never the whole collection`)
  assert(col.legacyCalls === 0, 'the unbounded legacy read (find without projection) is not used on the happy path')
})

// ===================================================== 5. TTL expiry -> exactly one refresh, stale-while-revalidate
await section('5. TTL expiry', async () => {
  const TTL = 10 * 60_000
  const { svc, col, clock } = makeEnv({ docs: cloneDocs(DOCS_10K), index: { ttlMs: TTL, retryMs: 30_000 } })
  await svc.searchActiveJobs({ query: 'chromatography' })
  assert(col.scanCalls === 1 && svc.searchIndex.stats().refreshes === 1, 'the first search builds the index (1 scan)')
  clock.t += TTL - 1
  await svc.searchActiveJobs({ query: 'chromatography' }); await svc.searchActiveJobs({ query: 'zenith' })
  await svc.searchIndex.whenIdle()
  assert(col.scanCalls === 1, 'searches inside the TTL never touch the collection scan again (1 scan)')

  // a brand-new job appears in Mongo; the index cannot know about it until it refreshes
  col.docs.push({ ...makeDoc(10000), _id: new FakeObjectId(10001), title: 'Stellar Cartographer (10000)', source_job_id: '10000', dedup_key: 'direct:greenhouse:new:10000' })
  clock.t += 1 // exactly TTL old
  const stale = await svc.searchActiveJobs({ query: 'cartographer' })
  assert(stale.length === 0, 'at TTL the request is answered immediately from the stale index (stale-while-revalidate): the new job is not visible yet')
  await svc.searchIndex.whenIdle()
  assert(col.scanCalls === 2 && svc.searchIndex.stats().refreshes === 2, 'TTL expiry triggered exactly one background refresh (2 scans total)')
  const fresh = await svc.searchActiveJobs({ query: 'cartographer' })
  assert(fresh.length === 1 && fresh[0].source_job_id === '10000', 'after the refresh the new job is found')
  await svc.searchActiveJobs({ query: 'zenith' }); await svc.searchActiveJobs({ query: 'hyperloop' }); await svc.searchIndex.whenIdle()
  assert(col.scanCalls === 2, 'and the fresh index is not refreshed again until its own TTL elapses')
  const st = svc.searchIndex.stats()
  assert(st.rows === 10001 && st.ttlMs === TTL && st.ageMs === 0, `stats() reports rows (${st.rows}), ttl and age`)
})

// ===================================================== 6. single-flight
await section('6. single-flight refresh', async () => {
  // cold: 25 concurrent searches (distinct limits, so they are NOT coalesced as identical searches)
  let env = makeEnv()
  env.col.gate = deferred()
  const calls = Array.from({ length: 25 }, (_, k) => env.svc.searchActiveJobs({ query: 'chromatography', limit: 10 + k }))
  await flush()
  assert(env.col.scanCalls === 1, 'cold start: 25 concurrent searches issue exactly ONE index scan')
  env.col.gate.resolve()
  const settled = await Promise.all(calls)
  assert(settled.every(r => r.length === 1 && r[0].source_job_id === '5000') && env.col.scanCalls === 1, 'cold start: all 25 get the right answer from that one scan')

  // post-expiry: callers are answered from the stale index without waiting, and share one refresh
  env = makeEnv({ index: { ttlMs: 60_000 } })
  await env.svc.searchActiveJobs({ query: 'chromatography' })
  env.clock.t += 60_001
  env.col.gate = deferred()
  const pending = Array.from({ length: 25 }, (_, k) => env.svc.searchActiveJobs({ query: 'chromatography', limit: 10 + k }))
  const outcome = await Promise.race([Promise.all(pending).then(() => 'answered'), sleep(1500).then(() => 'blocked')])
  assert(outcome === 'answered', 'after expiry the 25 searches are answered immediately; they do not wait for the refresh')
  await flush()
  assert(env.col.scanCalls === 2, 'after expiry: 25 concurrent searches share ONE refresh (2 scans total)')
  env.col.gate.resolve()
  await env.svc.searchIndex.whenIdle()
  assert(env.col.scanCalls === 2 && env.svc.searchIndex.stats().refreshes === 2, 'the single refresh completed and was committed once')
})

// ===================================================== 7. failures
await section('7. failed refresh', async () => {
  const { svc, col, clock, lines } = makeEnv({ index: { ttlMs: 60_000, retryMs: 30_000 } })
  const warm = await svc.searchActiveJobs({ query: 'chromatography' })
  assert(warm.length === 1 && col.scanCalls === 1, 'warm index')

  clock.t += 60_000
  col.failLoad = new Error('MongoNetworkError: connection pool cleared')
  let threw = false
  let during
  try { during = await svc.searchActiveJobs({ query: 'chromatography' }) } catch { threw = true }
  await svc.searchIndex.whenIdle()
  assert(!threw && during.length === 1 && during[0].source_job_id === '5000', 'a failed refresh does not throw and the last good (stale) index keeps answering')
  let st = svc.searchIndex.stats()
  assert(st.failures === 1 && /connection pool cleared/.test(st.lastError || '') && st.rows === 10000 && col.scanCalls === 2, 'the failure is recorded (failures=1, lastError) and the stale rows are kept')
  assert(lines.some(l => /job-search-index/.test(l) && /refresh failed/i.test(l) && /serving the stale/i.test(l)), 'the failure is logged once, greppable, saying the stale index is being served')

  clock.t += 10_000
  await svc.searchActiveJobs({ query: 'zenith' }); await svc.searchIndex.whenIdle()
  assert(col.scanCalls === 2, 'within the retry window a failing source is NOT hammered with new scans')
  clock.t += 25_000 // 35 s since the failure
  col.failLoad = null
  await svc.searchActiveJobs({ query: 'zenith' }); await svc.searchIndex.whenIdle()
  st = svc.searchIndex.stats()
  assert(col.scanCalls === 3 && st.refreshes === 2 && st.failures === 1 && !st.lastError, 'after the retry window the next search retries, recovers, and clears the error')

  // COLD failure: nothing stale to serve -> degrade to today's bounded read, never throw
  const cold = makeEnv({ index: { retryMs: 30_000 } })
  cold.col.failLoad = new Error('Atlas: server selection timed out')
  let coldThrew = false, coldResult = []
  try { coldResult = await cold.svc.searchActiveJobs({ query: 'senior data engineer' }) } catch { coldThrew = true }
  assert(!coldThrew && coldResult.length === 1000 && cold.col.legacyCalls === 1, "a failed cold build falls back to today's bounded read (first 1,000 live jobs) instead of throwing")
  assert(cold.lines.some(l => /job-search-index/.test(l) && /falling back/i.test(l)), 'the fallback is logged')
  await cold.svc.searchActiveJobs({ query: 'senior data engineer' })
  assert(cold.col.scanCalls === 1 && cold.col.legacyCalls === 2, 'inside the retry window the cold failure is not retried against Mongo: straight to the bounded read')
  cold.clock.t += 31_000; cold.col.failLoad = null
  const healed = await cold.svc.searchActiveJobs({ query: 'chromatography' })
  assert(healed.length === 1 && healed[0].source_job_id === '5000' && cold.col.scanCalls === 2, 'after the retry window the index builds and coverage is back')

  // hydration failure also degrades instead of throwing
  const hf = makeEnv()
  hf.col.failHydrate = new Error('cursor killed')
  let hfThrew = false
  try { await hf.svc.searchActiveJobs({ query: 'chromatography' }) } catch { hfThrew = true }
  assert(!hfThrew && hf.col.legacyCalls === 1, 'a failed hydration also falls back to the bounded read')
})

// ===================================================== 8. empty query (browse)
await section('8. empty query', async () => {
  const { svc, col } = makeEnv()
  const a = await svc.searchActiveJobs({ query: '' })
  const b = await svc.searchActiveJobs({ query: '   ' })
  const c = await svc.searchActiveJobs({}) // no arguments at all
  assert(a.length === 500 && b.length === 500 && c.length === 500, 'browse returns a bounded list: the default limit of 500, not 10,000')
  assert(ids(a).join() === ids(b).join() && ids(a).join() === ids(c).join(), 'browse is deterministic: repeated calls (and blank queries) give the same list in the same order')
  const expected = DOCS_10K.map(natural).sort((x, y) => Date.parse(y.d.posted_at) - Date.parse(x.d.posted_at) || x.i - y.i).slice(0, 500)
  assert(ids(a).join() === expected.map(x => x.d.source_job_id).join(), 'browse order is newest posted_at first, ties broken by natural position')
  assert(a.every((j, k) => k === 0 || Date.parse(a[k - 1].posted_at) >= Date.parse(j.posted_at)), 'posted_at is non-increasing down the list (recency-biased)')
  assert(col.scanCalls === 1, 'all of that cost one index scan')
  const fresh = makeEnv()
  assert(ids(await fresh.svc.searchActiveJobs({ query: '' })).join() === ids(a).join(), 'a fresh process builds the same order from the same data')

  const small = await svc.searchActiveJobs({ query: '', limit: 7 })
  assert(small.length === 7 && ids(small).join() === ids(a).slice(0, 7).join(), 'an explicit limit takes the top of the browse order')
  const huge = await svc.searchActiveJobs({ query: '', limit: 1_000_000 })
  assert(huge.length === 1000, 'the limit is clamped (1,000 max): a caller cannot ask for the whole collection')
  const bad = await svc.searchActiveJobs({ query: '', limit: 'banana' })
  assert(bad.length === 500, 'a garbage limit falls back to the default')

  const inCity = await svc.searchActiveJobs({ query: '', location: 'bengaluru' })
  const cityExpected = DOCS_10K.map(natural).filter(x => x.d.location.toLowerCase().includes('bengaluru') || x.d.workplace_type === 'remote')
    .sort((x, y) => Date.parse(y.d.posted_at) - Date.parse(x.d.posted_at) || x.i - y.i).slice(0, 500)
  assert(inCity.length === 500 && ids(inCity).join() === cityExpected.map(x => x.d.source_job_id).join(), 'browse + location: newest first among that city plus remote jobs')
  const oneChar = await svc.searchActiveJobs({ query: 'a' })
  assert(ids(oneChar).join() === ids(a).join(), 'a query with no usable token (queryRelevance ignores 1-character tokens) browses instead of returning nothing')
})

// ===================================================== 9. bounded memory
await section('9. bounded memory', async () => {
  const gc = typeof globalThis.gc === 'function' ? globalThis.gc : null
  const BOUND = 15 * MiB
  const { svc, col } = makeEnv({ docs: DOCS_10300 })
  if (gc) { gc(); gc() }
  const before = process.memoryUsage().heapUsed
  let r = await svc.searchActiveJobs({ query: 'engineer' })
  const hydrated = col.docsServed.hydrate
  r = null
  await svc.searchIndex.whenIdle()
  if (gc) { gc(); gc() }
  const delta = process.memoryUsage().heapUsed - before
  const st = svc.searchIndex.stats()
  assert(st.rows === 10300 && st.truncated === false, 'every one of the 10,300 live jobs is in the index')
  assert(st.approxBytes > 0 && st.approxBytes < BOUND, `the index's own estimate of what it holds is ${(st.approxBytes / MiB).toFixed(2)} MB for 10,300 jobs (< 15 MB)`)
  assert(col.bytes.scan < FULL_BYTES_10300 * 0.05, `index scan: ${(col.bytes.scan / MiB).toFixed(2)} MB read vs ${(FULL_BYTES_10300 / MiB).toFixed(1)} MB for the full documents (${(col.bytes.scan / FULL_BYTES_10300 * 100).toFixed(1)}%)`)
  assert(hydrated <= 500 && hydrated > 0, `a broad query hydrates at most 500 full documents (${hydrated}), about ${(col.bytes.hydrate / MiB).toFixed(1)} MB instead of ${(FULL_BYTES_10300 / MiB).toFixed(0)} MB`)
  if (gc) assert(delta < BOUND, `measured heap growth after building the index and answering a query: ${(delta / MiB).toFixed(2)} MB (< 15 MB; the estimate above is ${(st.approxBytes / MiB).toFixed(2)} MB)`)
  else console.log('note — heap measurement skipped (run through `npm run test:job-search-coverage`, which passes --expose-gc)')

  // repeated + concurrent searches do not grow what is held
  const rowsBefore = st.rows
  await Promise.all(Array.from({ length: 30 }, (_, k) => svc.searchActiveJobs({ query: ['engineer', 'manager', 'platform', 'data scientist', 'trust'][k % 5], limit: 100 + k })))
  assert(svc.searchIndex.stats().rows === rowsBefore && col.scanCalls === 1, '30 concurrent searches add no rows and no scans: memory is flat')

  // a runaway collection cannot blow the bound: the index is capped (and says so)
  const capped = makeEnv({ index: { maxRows: 1000 } })
  await capped.svc.searchActiveJobs({ query: 'chromatography' })
  const cs = capped.svc.searchIndex.stats()
  assert(cs.rows === 1000 && cs.truncated === true, 'maxRows caps the index (rows=1000, truncated=true) however large the collection grows')
  assert(capped.lines.some(l => /job-search-index/.test(l) && /truncated/i.test(l)), 'a truncated index is reported loudly in the log')

  // speed: a warm ranking pass over 10,300 rows is a few milliseconds
  const timings = []
  for (let k = 0; k < 15; k++) { const t0 = performance.now(); await svc.searchActiveJobs({ query: 'senior data engineer', limit: 500 }); timings.push(performance.now() - t0) }
  timings.sort((x, y) => x - y)
  const median = timings[Math.floor(timings.length / 2)]
  assert(median < 100, `warm search (rank 10,300 rows + hydrate 500 docs from the fake): median ${median.toFixed(1)} ms`)
})

// ===================================================== 10. closed jobs never appear
await section('10. closed jobs', async () => {
  const docs = cloneDocs(DOCS_10K)
  const { svc, col, clock } = makeEnv({ docs, index: { ttlMs: 60_000 } })
  assert((await svc.searchActiveJobs({ query: 'chromatography' })).length === 1, 'the job is live and indexed')
  docs[5000].status = 'stale' // ingestion's markStaleJobs() flipped it after the index was built
  const during = await svc.searchActiveJobs({ query: 'chromatography' })
  assert(during.length === 0 && svc.searchIndex.stats().rows === 10000, 'a job closed AFTER the index was built is dropped at hydration (status re-checked) even though the stale index still lists it')
  clock.t += 60_001
  await svc.searchActiveJobs({ query: 'zenith' }); await svc.searchIndex.whenIdle()
  assert(svc.searchIndex.stats().rows === 9999, 'the next refresh removes it from the index')
  docs.splice(5000, 1) // retention sweep deleted the (stale) row
  clock.t += 60_001
  await svc.searchActiveJobs({ query: 'zenith' }); await svc.searchIndex.whenIdle()
  assert(svc.searchIndex.stats().rows === 9999 && (await svc.searchActiveJobs({ query: 'chromatography' })).length === 0, 'a purged row stays gone')
  const staleScan = col.calls.filter(c => c.kind === 'scan').every(c => c.filter.status === 'active')
  assert(staleScan, "no scan ever asked for anything but status 'active'")
  const stale = docs.filter(d => d.status !== 'active').length
  assert(stale === 0, 'sanity: nothing left to find')
})

// ===================================================== 11. hydration concurrency + coalescing
await section('11. concurrent searches', async () => {
  const { svc, col } = makeEnv({ tweak: c => { c.hydrateDelayMs = 15 } })
  await svc.searchActiveJobs({ query: 'chromatography' }) // warm the index
  const queries = ['engineer', 'manager', 'platform', 'payments', 'recruiter', 'designer', 'architect', 'scientist']
  const results = await Promise.all(queries.map((q, k) => svc.searchActiveJobs({ query: q, limit: 200 + k })))
  assert(results.every(r => r.length > 0), '8 different concurrent searches all complete')
  assert(col.maxHydrateInFlight <= 2, `at most 2 hydrations ran at once (max in flight = ${col.maxHydrateInFlight}), so concurrent searches cannot multiply the transient full-document memory`)

  const before = col.hydrateCalls
  const same = await Promise.all(Array.from({ length: 6 }, () => svc.searchActiveJobs({ query: 'Senior   Data Engineer', location: 'Berlin', limit: 50 })))
  assert(col.hydrateCalls === before + 1, '6 identical in-flight searches share one hydration (coalesced)')
  assert(same.every(r => ids(r).join() === ids(same[0]).join()) && same[0].length === 50, '...and all get the same answer')
  const mutated = same[1]; mutated.length = 0
  assert(same[0].length === 50, 'each caller gets its own array (one caller emptying theirs does not affect the others)')
  const again = await svc.searchActiveJobs({ query: 'senior data engineer', location: 'Berlin', limit: 50 })
  assert(col.hydrateCalls === before + 2 && again.length === 50, 'once they have finished nothing is cached: the next identical search hydrates again, so results are never stale')
})

// ===================================================== 12. a hung refresh cannot pin the single-flight slot
await section('12. hung refresh', async () => {
  // loadTimeoutMs is a REAL timer (40 ms), so the corpus is kept to a few hundred rows: the rebuild at the
  // end must finish well inside it. retryMs is measured on the injected clock, like the TTL.
  const small = [...DOCS_10K.slice(0, 400), DOCS_10K[5000]]
  const { svc, col, clock, lines } = makeEnv({ docs: small, index: { loadTimeoutMs: 40, retryMs: 20 } })
  col.gate = deferred() // the scan never answers
  const t0 = Date.now()
  const r = await svc.searchActiveJobs({ query: 'senior data engineer' })
  const took = Date.now() - t0
  assert(took < 1500 && r.length === small.length && col.legacyCalls === 1, `a scan that never answers is abandoned after loadTimeoutMs (${took} ms) and the search degrades to the bounded read (${r.length} jobs)`)
  assert(/timed out/i.test(svc.searchIndex.stats().lastError || '') && svc.searchIndex.stats().failures === 1, 'the timeout is recorded as a failure')
  col.gate.resolve() // the abandoned scan finally completes...
  await flush(); await sleep(30)
  assert(svc.searchIndex.stats().rows === 0 && svc.searchIndex.stats().refreshes === 0, '...and its late result is discarded, not committed behind our back')
  col.gate = null
  clock.t += 21 // retry window (20 ms) over
  const ok = await svc.searchActiveJobs({ query: 'chromatography' })
  const after = svc.searchIndex.stats()
  assert(ok.length === 1 && after.refreshes === 1, `the single-flight slot was released: the next attempt builds the index normally (found ${ok.length}, refreshes ${after.refreshes}, scans ${col.scanCalls}, rows ${after.rows}, lastError ${after.lastError})`)
  void lines
})

// ===================================================== 13. configuration
await section('13. configuration', async () => {
  const cfg = indexMod.resolveSearchIndexConfig
  const d = cfg({})
  assert(d.ttlMs === 10 * 60_000 && d.limit === 500 && d.maxRows === 40_000 && d.enabled === true, `defaults: TTL 10 min, 500 results, 40,000 rows max, enabled (${JSON.stringify(d)})`)
  assert(indexMod.DEFAULT_DIRECT_LIMIT === 500, 'DEFAULT_DIRECT_LIMIT is exported (500)')
  assert(cfg({ JOB_SEARCH_INDEX_TTL_MS: '300000' }).ttlMs === 300_000, 'JOB_SEARCH_INDEX_TTL_MS is honoured (5 min)')
  assert(cfg({ JOB_SEARCH_INDEX_TTL_MS: '5' }).ttlMs === 30_000 && cfg({ JOB_SEARCH_INDEX_TTL_MS: '99999999999' }).ttlMs === 3_600_000, 'the TTL is clamped to 30 s .. 1 h')
  assert(cfg({ JOB_SEARCH_INDEX_TTL_MS: 'banana' }).ttlMs === d.ttlMs && cfg({ JOB_SEARCH_INDEX_TTL_MS: '0' }).ttlMs === d.ttlMs && cfg({ JOB_SEARCH_INDEX_TTL_MS: '-5' }).ttlMs === d.ttlMs, 'garbage / zero / negative TTL falls back to the default')
  assert(cfg({ JOB_SEARCH_DIRECT_LIMIT: '2000' }).limit === 1000 && cfg({ JOB_SEARCH_DIRECT_LIMIT: '1' }).limit === 20 && cfg({ JOB_SEARCH_DIRECT_LIMIT: '250' }).limit === 250, 'JOB_SEARCH_DIRECT_LIMIT is clamped to 20 .. 1,000')
  assert(cfg({ JOB_SEARCH_INDEX_MAX_ROWS: '5' }).maxRows === 1_000 && cfg({ JOB_SEARCH_INDEX_MAX_ROWS: '9999999' }).maxRows === 200_000, 'JOB_SEARCH_INDEX_MAX_ROWS is clamped to 1,000 .. 200,000')
  for (const off of ['off', '0', 'false', 'no', ' OFF ']) assert(cfg({ JOB_SEARCH_INDEX: off }).enabled === false, `JOB_SEARCH_INDEX=${JSON.stringify(off)} is the kill switch`)
  assert(cfg({ JOB_SEARCH_INDEX: 'on' }).enabled === true && cfg({ JOB_SEARCH_INDEX: '' }).enabled === true, 'anything else leaves the index on')

  // kill switch end to end: exactly the pre-fix behaviour (first 1,000 in natural order, query ignored)
  const off = makeEnv({ index: { enabled: false } })
  const r = await off.svc.searchActiveJobs({ query: 'chromatography' })
  assert(r.length === 1000 && off.col.scanCalls === 0 && off.col.legacyCalls === 1 && !r.some(j => j.source_job_id === '5000'), 'with the index switched off search is byte-for-byte the old bounded read and never scans')
})

// ===================================================== 14. wiring: static guards on the source
await section('14. wiring', async () => {
  const read = rel => readFileSync(path.join(root, rel), 'utf8')
  const jobs = read('services/jobs/jobs.service.js')
  assert(/searchActiveJobs\(\s*\{\s*query/.test(jobs), 'jobs.service.js asks the company-source service for direct jobs WITH the query')
  assert(!/\.getActiveJobs\(/.test(jobs), 'jobs.service.js no longer uses the unranked getActiveJobs() read')
  assert(!/function queryRelevance/.test(jobs) && /import\s*\{[^}]*\bqueryRelevance\b[^}]*\}\s*from\s*'\.\/search-helpers\.js'/.test(jobs), 'queryRelevance has ONE definition (search-helpers.js); jobs.service.js imports it')
  assert(/fetchDirectSourceJobs\(\s*\{\s*query,\s*location,\s*country\s*\}\s*\)/.test(jobs), 'fetchProviders() passes the query down to fetchDirectSourceJobs()')
  const src = read('services/jobs/sources/company-source.service.js')
  assert(/async getActiveJobs\(/.test(src) && /\.limit\(1000\)/.test(src), 'getActiveJobs() is still the bounded (1,000) degraded-mode read, now with the age window (it is also what the ingestion tests use)')
  const idx = indexMod ? read('services/jobs/sources/job-search-index.js') : ''
  const from = src.indexOf('async searchActiveJobs('), to = src.indexOf('async coverageReport(')
  const searchMethod = from >= 0 && to > from ? src.slice(from, to) : ''
  assert(idx.length > 0 && searchMethod.length > 0, 'sanity: found the new module and the searchActiveJobs() method body to inspect')
  assert(!/\.(insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|bulkWrite|createIndex|createIndexes|drop)\s*\(/.test(idx + searchMethod),
    'the search path is read-only and creates no Mongo index')
})

// ===================================================== 15. end to end through the REAL jobsService.search()
await section('15. end to end via jobsService.search()', async () => {
  // The real singleton service judges the 60-day window by the REAL clock, so shift every fixture date by the
  // same amount: the corpus then keeps the age profile (0-44 days old) it was designed with, whenever this runs.
  const SHIFT = Date.now() - BASE_TS
  const shiftIso = iso => new Date(Date.parse(iso) + SHIFT).toISOString()
  const e2eDocs = DOCS_10K.map(d => ({ ...d, posted_at: shiftIso(d.posted_at), first_seen_at: shiftIso(d.first_seen_at), last_seen_at: shiftIso(d.last_seen_at), last_verified_at: shiftIso(d.last_verified_at) }))
  const e2eCol = new FakeJobsCollection(e2eDocs)
  const fakeDb = { collection: n => (n === 'ingested_company_jobs' ? e2eCol : new EmptyCollection()) }
  // getDb() returns this cached handle without connecting (see the placeholder MONGO_URL above)
  globalThis.__jobhunter_mongo__ = { client: null, db: fakeDb, indexed: true }
  // jobs.service.js imports the per-user repository layer ("@/repositories"). search() only
  // reads four per-user lists from it (resume, career profile, favourites, applications), and
  // loading the real layer drags in its whole dependency tree (uuid, ...), none of which is
  // under test. A resolve hook swaps it for an inert stand-in. Hooks registered later run
  // first, so this one sits in front of the alias loader that --import installed.
  const REPOS_STANDIN = 'const none = async () => []\n'
    + 'export const repos = { resume: { findByUser: none }, careerProfile: { getForUser: async () => null }, favoriteJob: { findByUser: none }, application: { findByUser: none } }\n'
  const RESOLVE_HOOK = `const STANDIN = 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(REPOS_STANDIN)})\n`
    + 'export async function resolve(specifier, context, nextResolve) {\n'
    + "  if (specifier === '@/repositories') return { url: STANDIN, format: 'module', shortCircuit: true }\n"
    + '  return nextResolve(specifier, context)\n}\n'
  register(`data:text/javascript,${encodeURIComponent(RESOLVE_HOOK)}`, import.meta.url)
  let jobsService, providerRegistry
  try {
    ;({ jobsService } = await import('../../services/jobs/jobs.service.js'))
    ;({ providerRegistry } = await import('../../services/jobs/providers/registry.js'))
  } catch (e) { throw new Error(`could not import jobs.service.js -- run this file through \`npm run test:job-search-coverage\` (it needs --import ./scripts/lib/register-at-alias.mjs): ${e.message}`) }
  providerRegistry.searchAll = async () => ({ jobs: [], results: [], skipped_country_locked: [] }) // no aggregator network calls
  const search = args => quiet(() => jobsService.search({ userId: 'user-e2e', query: '', location: '', country: null, scope: null, page: 1, pageSize: 100, sort: 'best_match', filters: {}, forceRefresh: true, ...args }))

  const hit = await search({ query: 'chromatography' })
  assert(hit.items.length === 1 && hit.items[0].external_id === '5000' && hit.pagination.total_found === 1,
    `jobsService.search("chromatography") returns the job at position 5,000 (${hit.items.length} item, total_found ${hit.pagination.total_found})`)
  assert(hit.items[0]?.query_relevance === 100 && hit._meta.direct_source_jobs_count === 1, 'it carries query_relevance 100 and the direct-source count')

  const grp = await search({ query: 'alpha beta gamma' })
  assert(grp.items.map(i => i.external_id).join() === '100,700,1500,8000,200,300,9000,400,500,6000', `a multi-word query comes back ranked end to end: ${grp.items.map(i => i.external_id).join(',')}`)
  assert(grp.items.map(i => i.query_relevance).join() === '100,100,100,100,67,67,67,33,33,33', 'with the same query_relevance scores as before')

  const browse = await search({ query: '' })
  assert(browse.pagination.total_found === 500 && browse.items.length === 100 && browse.pagination.total_pages === 5, 'an empty query browses a bounded list (500 jobs, 5 pages of 100)')
  assert(browse.items.every((j, k) => k === 0 || Date.parse(browse.items[k - 1].posted_at) >= Date.parse(j.posted_at)), 'newest first')

  // response shape: unchanged
  assert(Object.keys(hit).sort().join() === '_meta,deep_links,items,pagination,providers', 'top-level response keys are unchanged')
  assert(Object.keys(hit.pagination).sort().join() === 'has_next,has_prev,page,page_size,total_found,total_pages', 'pagination keys are unchanged')
  assert(Object.keys(hit._meta).sort().join() === 'cache,cache_stats,direct_source_jobs_count,filters,location,region,search_time_ms,skipped_providers,sort', '_meta keys are the old ones plus `region` (Nov 2026: which countries are offered, and a notice when a search asked for another)')
  const item = hit.items[0]
  const mustHave = ['external_id', 'title', 'company', 'description_html', 'description_text', 'remote', 'job_types', 'url', 'posted_date', 'created', 'source', 'source_job_id', 'application_url',
    'company_careers_url', 'workplace_type', 'first_seen_at', 'last_seen_at', 'last_verified_at', 'status', 'source_metadata', 'match', 'query_relevance', 'badges', 'is_favorite', 'posted_age_days', 'application_id', 'application_stage']
  assert(mustHave.every(k => k in item), `every item field the UI reads is still present (${mustHave.length} checked)`)
  assert(['_id', 'dedup_key', 'content_hash', 'created_at'].every(k => !(k in item)), 'and no internal field leaks into the API')

  // the real singleton reuses its index: three searches, one scan
  assert(e2eCol.scanCalls === 1, `the real singleton service built its index once for ${e2eCol.calls.filter(c => c.kind === 'hydrate').length} hydrations across 3 searches (scans: ${e2eCol.scanCalls})`)
  assert(e2eCol.legacyCalls === 0, 'and never used the unbounded legacy read')
})

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
