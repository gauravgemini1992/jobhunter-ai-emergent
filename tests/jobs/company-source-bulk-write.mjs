#!/usr/bin/env node
// Sept 2026 Emergent-exit follow-up #2 — regression test for the production
// 502 that appeared AFTER the earlier cross-company-concurrency fix.
//
// Timeline of the real incident (both fixes are for the same underlying
// ingestAll() call, at two different bottlenecks):
//  1. Original bug: ingestAll() processed all 13 companies sequentially with
//     no per-adapter fetch timeout -> cron's own 280s client timeout fired.
//     Fixed by: concurrent Promise.allSettled + fetchWithTimeout() (see
//     tests/jobs/company-source-timeout.mjs).
//  2. That fix shipped, and the SAME cron then failed a different way: HTTP
//     502 after ~183s, no longer the 280s client timeout. Root cause,
//     confirmed with real evidence (live company-adapter fetches run during
//     this fix): a single company can return hundreds of jobs (live counts
//     measured this round -- OpenAI 796, Stripe 634, Palantir 311, Coinbase
//     218, others smaller; 2,983 total across all 13). ingestOne()'s job-
//     write loop did a sequential findOne() + updateOne() PER JOB -- 2 real
//     Mongo round-trips each. Fixing cross-company concurrency made this the
//     new dominant cost: the slowest single company (the one with the most
//     jobs) now bounds the whole run, and hundreds of sequential round-trips
//     for that one company is exactly what the observed ~183s matches.
//
// This file proves fix #2: company-source.service.js's ingestOne() now
// writes every company's jobs via bulkWrite() -- a small, bounded number of
// round-trips (chunked at 500 ops/call) instead of one pair per job -- with
// first_seen_at moved into $setOnInsert so the "preserve on re-ingest, set
// once on insert" semantic needs zero reads at all.
//
// A LatencyTrackingCollection fake with an injected per-round-trip delay
// makes the difference between "O(jobs) round-trips" and "O(chunks) round-
// trips" concrete and measurable in wall-clock time, not just a call-count
// assertion -- at 1,200 synthetic jobs and 50ms/round-trip, the OLD
// sequential pattern would take 1200 * 2 * 50ms = 120,000ms; the fixed
// bulkWrite path takes 3 chunk calls * 50ms = ~150ms. The test asserts well
// under that gap (1000ms), not a tight bound, to stay non-flaky while still
// being utterly impossible to pass under the old pattern.
//
// Run with: node tests/jobs/company-source-bulk-write.mjs

import { createCompanySourceService } from '../../services/jobs/sources/company-source.service.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

function matches(doc, query) {
  return Object.entries(query).every(([k, v]) => doc[k] === v)
}

class LatencyTrackingCollection {
  constructor(latencyMs = 50) {
    this.docs = []
    this.latencyMs = latencyMs
    this.findOneCalls = 0
    this.updateOneCalls = 0
    this.bulkWriteCalls = 0
  }
  async _delay() { await new Promise(r => setTimeout(r, this.latencyMs)) }
  async findOne(query) {
    this.findOneCalls++
    await this._delay()
    return this.docs.find(d => matches(d, query)) || null
  }
  find(query = {}) {
    const docs = this.docs.filter(d => matches(d, query))
    return { limit: () => ({ toArray: async () => docs }), toArray: async () => docs }
  }
  async updateOne(query, update, opts = {}) {
    this.updateOneCalls++
    await this._delay()
    let doc = this.docs.find(d => matches(d, query))
    if (!doc) {
      if (!opts.upsert) return { matchedCount: 0, modifiedCount: 0 }
      doc = { ...query, ...(update.$setOnInsert || {}) }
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
  // ONE simulated round-trip per bulkWrite CALL, regardless of how many ops
  // it carries -- that's the entire point of batching: many ops, one trip.
  async bulkWrite(ops, opts = {}) {
    this.bulkWriteCalls++
    await this._delay()
    let n = 0
    for (const op of ops) {
      if (!op.updateOne) continue
      const { filter, update, upsert } = op.updateOne
      let doc = this.docs.find(d => matches(d, filter))
      if (!doc) {
        if (!upsert) continue
        doc = { ...filter, ...(update.$setOnInsert || {}) }
        this.docs.push(doc)
      }
      Object.assign(doc, update.$set || {})
      n++
    }
    return { ok: 1, nUpserted: n }
  }
}
// Routes by collection name, exactly like the real getDb().collection(name)
// -- company-source.service.js reads/writes TWO distinct collections
// (jobsCol() and syncCol()); a fake that ignores `name` and always returns
// the same instance would silently merge sync-state writes into the jobs
// collection being measured here, corrupting both the doc count and the
// call counters this test asserts on.
class FakeDb {
  constructor(jobsCollection) {
    this.jobsCollection = jobsCollection
    this.syncCollection = new LatencyTrackingCollection(0) // not under test; keep inert/fast
  }
  collection(name) {
    return name === 'ingested_company_jobs' ? this.jobsCollection : this.syncCollection
  }
}

// Relative date: Release 16 keeps only roles posted in the last 60 days, so a fixed calendar date would
// silently age out of this test (and every job would be skipped as "too old").
const POSTED = () => new Date(Date.now() - 10 * 86400e3).toISOString()

function makeSyntheticJobs(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: 10_000 + i,
    title: `Synthetic Role ${i}`,
    location: { name: 'Remote' },
    absolute_url: `https://example.com/job/${i}`,
    content: 'synthetic job description',
    first_published: POSTED(),
  }))
}

const originalFetch = global.fetch
const JOB_COUNT = 1200 // exceeds the real live-measured max (OpenAI: 796) and cleanly exercises 3 chunks at CHUNK_SIZE=500

async function run() {
  const col = new LatencyTrackingCollection(50)
  const service = createCompanySourceService({ getDb: async () => new FakeDb(col) })
  const company = { company: 'BigBoardCo', domain: 'bigboard.example', careers_url: 'https://bigboard.example/careers', ats_provider: 'greenhouse', source_identifier: 'bigboard', ingestion_adapter: 'greenhouse', enabled: true, fortune500: null }

  // ---- First ingestion run: 1,200 brand-new jobs ----
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: makeSyntheticJobs(JOB_COUNT) }) })
  const wallStart = Date.now()
  const run1 = await service.ingestOne(company)
  const wallElapsed = Date.now() - wallStart

  assert(run1.ok === true && run1.job_count === JOB_COUNT, `first run reports all ${JOB_COUNT} jobs ingested`)
  assert(col.docs.length === JOB_COUNT, `all ${JOB_COUNT} jobs are actually persisted`)
  assert(col.findOneCalls === 0, 'zero findOne() calls -- the old read-then-write pattern is fully gone')
  assert(col.updateOneCalls === 0, 'zero per-job updateOne() calls -- every write goes through bulkWrite()')
  assert(col.bulkWriteCalls === Math.ceil(JOB_COUNT / 500), `exactly ${Math.ceil(JOB_COUNT / 500)} bulkWrite() calls for ${JOB_COUNT} jobs at a 500-op chunk size (bounded, not O(jobs))`)
  assert(wallElapsed < 1000, `ingesting ${JOB_COUNT} jobs takes ${wallElapsed}ms -- the old per-job sequential pattern would need ~${JOB_COUNT * 2 * 50}ms (${(JOB_COUNT * 2 * 50 / 1000).toFixed(0)}s) at this same simulated round-trip latency, which is what actually produced the real ~183s production 502`)

  const sample = col.docs.find(d => d.source_job_id === '10000')
  assert(sample != null, 'a specific synthetic job is present with the correct dedup key')
  assert(sample.first_seen_at === sample.last_seen_at, 'a newly-inserted job (via bulkWrite) has first_seen_at === last_seen_at, exactly like the old per-job path')
  assert(sample.status === 'active', 'a newly-inserted job (via bulkWrite) has status "active"')
  const firstRunFirstSeen = sample.first_seen_at

  // ---- Second ingestion run: same 1,200 jobs re-posted (simulates the next
  // hourly cron tick) -- first_seen_at must be PRESERVED, last_seen_at must
  // ADVANCE, with zero findOne() calls needed to achieve that. ----
  await new Promise(r => setTimeout(r, 5))
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: makeSyntheticJobs(JOB_COUNT) }) })
  col.findOneCalls = 0
  col.updateOneCalls = 0
  col.bulkWriteCalls = 0
  const run2 = await service.ingestOne(company)
  assert(run2.ok === true && run2.job_count === JOB_COUNT, 'second run (all jobs re-posted) also reports all jobs')
  assert(col.docs.length === JOB_COUNT, 'still exactly the same number of docs -- re-ingestion updates in place, never duplicates')
  assert(col.findOneCalls === 0, 'second run also makes zero findOne() calls')
  const sample2 = col.docs.find(d => d.source_job_id === '10000')
  assert(sample2.first_seen_at === firstRunFirstSeen, 're-ingested job KEEPS its original first_seen_at via $setOnInsert alone -- no read needed to preserve it')
  assert(sample2.last_seen_at !== firstRunFirstSeen, 're-ingested job gets an ADVANCED last_seen_at on the second run')

  global.fetch = originalFetch
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll company-source-bulk-write assertions passed.')
}

run()
