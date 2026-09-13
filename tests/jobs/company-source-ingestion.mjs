#!/usr/bin/env node
// Round 23 — regression test for the direct company career-source
// ingestion orchestration (services/jobs/sources/company-source.service.js)
// against a lightweight in-memory fake Mongo collection — no live MongoDB
// required. Exercises the REAL orchestration logic (upsert-by-dedup-key,
// first_seen_at/last_seen_at semantics, staleness marking, coverage
// reporting) via createCompanySourceService()'s injectable `getDb`, with
// only the two adapter-level ATS fetches faked (no network).
//
// Run with: node tests/jobs/company-source-ingestion.mjs

import { createCompanySourceService } from '../../services/jobs/sources/company-source.service.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// ---- Minimal in-memory Mongo-collection fake (just enough of the API
// surface company-source.service.js actually calls) ----
class FakeCollection {
  constructor() { this.docs = [] }
  async findOne(query) { return this.docs.find(d => matches(d, query)) || null }
  find(query) {
    const docs = this.docs.filter(d => matches(d, query))
    return { limit: () => ({ toArray: async () => docs }), toArray: async () => docs }
  }
  async updateOne(query, update, opts = {}) {
    let doc = this.docs.find(d => matches(d, query))
    if (!doc) {
      if (!opts.upsert) return { matchedCount: 0, modifiedCount: 0 }
      doc = { ...flattenQuery(query), ...(update.$setOnInsert || {}) }
      this.docs.push(doc)
    }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1, modifiedCount: 1 }
  }
  async updateMany(query, update) {
    const matched = this.docs.filter(d => matches(d, query))
    for (const d of matched) Object.assign(d, update.$set || {})
    return { modifiedCount: matched.length }
  }
  // Sept 2026 fix: company-source.service.js's ingestOne() now writes jobs
  // via bulkWrite() instead of a sequential per-job findOne+updateOne loop
  // (see that file for why). This fake just replays each updateOne op
  // through the already-correct updateOne() above, in order -- sufficient
  // for tests, since every op here targets a distinct dedup_key.
  async bulkWrite(ops) {
    let n = 0
    for (const op of ops) {
      if (op.updateOne) {
        const { filter, update, upsert } = op.updateOne
        await this.updateOne(filter, update, { upsert })
        n++
      }
    }
    return { ok: 1, nUpserted: n }
  }
}
function flattenQuery(q) { const out = {}; for (const [k, v] of Object.entries(q)) if (typeof v !== 'object') out[k] = v; return out }
function matches(doc, query) {
  return Object.entries(query).every(([k, v]) => {
    if (v && typeof v === 'object' && '$lt' in v) return doc[k] !== undefined && doc[k] < v.$lt
    return doc[k] === v
  })
}
class FakeDb {
  constructor() { this.collections = {} }
  collection(name) { return (this.collections[name] ||= new FakeCollection()) }
}

// ---- Fake adapters (no network) monkeypatched onto the real ADAPTERS map
// isn't possible without module mocking, so instead we monkeypatch the
// registry to point at a fake company whose adapter we control by
// temporarily replacing global fetch (adapters call fetch() directly). ----
const originalFetch = global.fetch
function fakeGreenhouseResponse(jobs) {
  return { ok: true, status: 200, json: async () => ({ jobs }) }
}

async function run() {
  const fakeDb = new FakeDb()
  const service = createCompanySourceService({ getDb: async () => fakeDb })

  // 1) First ingestion run: one company, one job — should insert with
  //    first_seen_at === last_seen_at (never seen before).
  global.fetch = async () => fakeGreenhouseResponse([
    { id: 111, title: 'Software Engineer', location: { name: 'Remote' }, absolute_url: 'https://example.com/1', content: 'desc', first_published: '2026-08-01T00:00:00Z' },
  ])
  const company = { company: 'TestCo', domain: 'testco.com', careers_url: 'https://testco.com/careers', ats_provider: 'greenhouse', source_identifier: 'testco', ingestion_adapter: 'greenhouse', enabled: true, fortune500: null }
  const run1 = await service.ingestOne(company)
  assert(run1.ok === true && run1.job_count === 1, 'first ingestion run succeeds and reports 1 job')
  assert(typeof run1.response_time_ms === 'number' && run1.response_time_ms >= 0, 'a successful run reports a real measured response_time_ms (Part 6/11)')

  let jobs = await service.getActiveJobs({})
  assert(jobs.length === 1, 'getActiveJobs returns the one ingested job')
  assert(jobs[0].first_seen_at === jobs[0].last_seen_at, 'a newly-ingested job has first_seen_at === last_seen_at')
  assert(jobs[0].status === 'active', 'a newly-ingested job has status "active"')
  assert(jobs[0].company_careers_url === 'https://testco.com/careers', 'ingested job carries the company careers URL (Part 7 canonical field)')
  const firstRunFirstSeen = jobs[0].first_seen_at

  // 2) Second ingestion run, same job still posted, plus a NEW second job —
  //    first_seen_at must NOT change for the still-posted job; last_seen_at
  //    must advance; the new job gets its own first_seen_at.
  await new Promise(r => setTimeout(r, 5))
  global.fetch = async () => fakeGreenhouseResponse([
    { id: 111, title: 'Software Engineer', location: { name: 'Remote' }, absolute_url: 'https://example.com/1', content: 'desc', first_published: '2026-08-01T00:00:00Z' },
    { id: 222, title: 'Product Manager', location: { name: 'New York, NY' }, absolute_url: 'https://example.com/2', content: 'desc2', first_published: '2026-08-02T00:00:00Z' },
  ])
  const run2 = await service.ingestOne(company)
  assert(run2.ok === true && run2.job_count === 2, 'second ingestion run reports 2 jobs (one re-seen, one new)')

  jobs = await service.getActiveJobs({})
  assert(jobs.length === 2, 'getActiveJobs now returns both jobs')
  const reseen = jobs.find(j => j.source_job_id === '111')
  const fresh = jobs.find(j => j.source_job_id === '222')
  assert(reseen.first_seen_at === firstRunFirstSeen, 're-seen job keeps its ORIGINAL first_seen_at across ingestion runs')
  assert(reseen.last_seen_at !== firstRunFirstSeen, 're-seen job gets an ADVANCED last_seen_at on the second run')
  assert(fresh.first_seen_at === fresh.last_seen_at, 'the newly-added second job has first_seen_at === last_seen_at')

  // 3) Dedup key correctness — never a title-only match. A different
  //    company with the exact same job title must NOT collide.
  global.fetch = async () => fakeGreenhouseResponse([
    { id: 111, title: 'Software Engineer', location: { name: 'Remote' }, absolute_url: 'https://other.com/1', content: 'unrelated', first_published: '2026-08-01T00:00:00Z' },
  ])
  const otherCompany = { ...company, company: 'OtherCo', source_identifier: 'otherco' }
  await service.ingestOne(otherCompany)
  jobs = await service.getActiveJobs({})
  assert(jobs.length === 3, 'a same-titled job from a DIFFERENT company is stored as a distinct job, never merged/collided')

  // 4) Adapter failure is recorded as a sync error, not thrown/swallowed silently.
  global.fetch = async () => ({ ok: false, status: 404 })
  const failingCompany = { ...company, company: 'BrokenCo', source_identifier: 'brokenco' }
  const failResult = await service.ingestOne(failingCompany)
  assert(failResult.ok === false && /404/.test(failResult.error), 'a failing company source records the real HTTP error, not a swallowed success')

  // 5) Coverage report reflects real sync state, not the static registry claim.
  global.fetch = async () => fakeGreenhouseResponse([{ id: 999, title: 'X', location: { name: 'Y' }, absolute_url: 'z', content: '', first_published: null }])
  const registryLikeCompany = { ...company, company: 'CoverageCo', source_identifier: 'coverageco', fortune500: { verified: true, rank_source: 'test' } }
  // coverageReport() reads from registry.json, not our in-test company
  // objects — so this just confirms it runs cleanly against the fake DB's
  // sync-state collection populated by the runs above.
  const coverage = await service.coverageReport()
  assert(typeof coverage.total_registry_entries === 'number' && coverage.total_registry_entries > 0, 'coverageReport reads the real registry.json entry count')
  assert(Array.isArray(coverage.adapters_implemented) && coverage.adapters_implemented.includes('greenhouse'), 'coverageReport honestly lists greenhouse as an implemented adapter')
  // Directive #2 Step 3 — workday and smartrecruiters are now real,
  // live-verified adapters (see registry.json); iCIMS remains the one ATS
  // deliberately NOT implemented (no self-service public API — see
  // company-source.service.js's ADAPTERS comment) and must stay honestly
  // listed as not-implemented, never silently dropped from this list.
  assert(coverage.adapters_implemented.includes('workday'), 'coverageReport honestly lists workday as an implemented adapter (Step 3)')
  assert(coverage.adapters_implemented.includes('smartrecruiters'), 'coverageReport honestly lists smartrecruiters as an implemented adapter (Step 3)')
  assert(coverage.adapters_not_implemented.includes('icims'), 'coverageReport honestly lists icims as NOT implemented, never silently omitted or faked')
  assert(!coverage.adapters_not_implemented.includes('workday'), 'workday no longer appears in the not-implemented list now that it is real')
  assert(coverage.health_summary && typeof coverage.health_summary.healthy === 'number', 'coverageReport includes a health_summary breakdown (Part 11)')
  assert(coverage.items.every(i => ['healthy', 'warning', 'failed', 'disabled', 'unknown'].includes(i.health)), 'every coverage item has a valid health classification')
  void registryLikeCompany

  // 6) Staleness sweep: a job whose last_seen_at is far in the past gets
  //    marked 'stale' and stops appearing in getActiveJobs().
  const col = fakeDb.collection('ingested_company_jobs')
  const veryOld = new Date(Date.now() - 999 * 60 * 60 * 1000).toISOString()
  col.docs[0].last_seen_at = veryOld
  await service.markStaleJobs()
  jobs = await service.getActiveJobs({})
  assert(jobs.length === 2, 'a job not re-seen for a long time is swept to "stale" and no longer returned as active')

  global.fetch = originalFetch
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll company-source-ingestion assertions passed.')
}

run()
