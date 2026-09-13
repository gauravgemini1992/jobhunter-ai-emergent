#!/usr/bin/env node
// Sept 2026 — Directive #2 Step 3, Part 11: source health classification
// (Healthy / Warning / Failed / Disabled / Unknown). Section 1 unit-tests
// computeSourceHealth() as a pure function (no network, no Mongo) covering
// every branch. Section 2 integration-tests it through the real ingestOne()
// against a fake in-memory Mongo collection, proving the health value
// persisted to the sync-state document (and returned by coverageReport())
// actually reflects a real run's outcome, never a value invented at read
// time — the same standard company-source-ingestion.mjs already holds
// first_seen_at/last_seen_at to.
//
// Run with: node tests/jobs/company-source-health.mjs

import { createCompanySourceService, computeSourceHealth } from '../../services/jobs/sources/company-source.service.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

console.log('-- Section 1: computeSourceHealth() pure-function unit tests --')

assert(computeSourceHealth({ enabled: false, hasAttempted: true, hasError: true, hasEverSucceeded: true, lastJobCount: 50 }) === 'disabled',
  'a disabled registry entry is always "disabled", regardless of its sync history')
assert(computeSourceHealth({ enabled: true, hasAttempted: false, hasError: false, hasEverSucceeded: false, lastJobCount: 0 }) === 'unknown',
  'an enabled company never yet attempted is "unknown", never guessed as healthy or failed')
assert(computeSourceHealth({ enabled: true, hasAttempted: true, hasError: true, hasEverSucceeded: false, lastJobCount: 0 }) === 'failed',
  'an enabled company whose latest attempt errored, and which has NEVER once succeeded, is "failed"')
assert(computeSourceHealth({ enabled: true, hasAttempted: true, hasError: true, hasEverSucceeded: true, lastJobCount: 0 }) === 'warning',
  'an enabled company whose latest attempt errored but which HAS succeeded before is "warning" (a regression), not "failed"')
assert(computeSourceHealth({ enabled: true, hasAttempted: true, hasError: false, hasEverSucceeded: true, lastJobCount: 0 }) === 'warning',
  'a successful run that returned zero jobs is "warning" -- technically not an error, but a live board returning nothing is itself suspicious, never silently "healthy"')
assert(computeSourceHealth({ enabled: true, hasAttempted: true, hasError: false, hasEverSucceeded: true, lastJobCount: 42 }) === 'healthy',
  'a successful run with real jobs is "healthy"')

console.log('\n-- Section 2: ingestOne()/coverageReport() integration (fake Mongo, no network) --')

class FakeCollection {
  constructor() { this.docs = [] }
  async findOne(query) { return this.docs.find(d => matches(d, query)) || null }
  find(query = {}) {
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
  async bulkWrite(ops) {
    let n = 0
    for (const op of ops) {
      if (op.updateOne) { await this.updateOne(op.updateOne.filter, op.updateOne.update, { upsert: op.updateOne.upsert }); n++ }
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

async function run() {
  const originalFetch = global.fetch
  const fakeDb = new FakeDb()
  const service = createCompanySourceService({ getDb: async () => fakeDb })
  const syncCol = fakeDb.collection('company_source_sync_state')
  // Read the persisted sync-state doc directly, rather than through
  // coverageReport() -- that method cross-references registry.json (the
  // REAL file on disk), so a synthetic in-test company like these below
  // would never appear in its `items` list. That coupling is a pre-existing,
  // already-documented limitation (see company-source-ingestion.mjs's own
  // "coverageReport() reads from registry.json, not our in-test company
  // objects" comment) -- this test instead asserts on the same underlying
  // sync-state document coverageReport() itself would read from a real DB.
  const syncDocFor = (sourceIdentifier) => syncCol.docs.find(d => d.source_identifier === sourceIdentifier && d.ats_provider === 'greenhouse')
  const okResponse = (jobs) => ({ ok: true, status: 200, json: async () => ({ jobs }) })
  const company = { company: 'HealthCo', domain: 'healthco.example', careers_url: 'https://healthco.example/careers', ats_provider: 'greenhouse', source_identifier: 'healthco', ingestion_adapter: 'greenhouse', enabled: true, fortune500: null }

  // 1) First-ever run, succeeds with jobs -> healthy.
  global.fetch = async () => okResponse([{ id: 1, title: 'Role A', location: { name: 'Remote' }, absolute_url: 'https://x/1', content: '', first_published: null }])
  const run1 = await service.ingestOne(company)
  assert(run1.ok === true, 'HealthCo first run succeeds')
  let doc = syncDocFor('healthco')
  assert(doc?.health === 'healthy', `HealthCo's sync doc reports "healthy" after a successful run with jobs (got: ${doc?.health})`)
  assert(typeof doc.response_time_ms === 'number', 'the sync doc carries a real response_time_ms')
  assert(typeof doc.created_at === 'string', 'the sync doc got created_at set on its first-ever insert ($setOnInsert)')
  const firstCreatedAt = doc.created_at

  // 2) Second run for the SAME company, now failing -> warning (it has
  // succeeded before), never "failed".
  global.fetch = async () => ({ ok: false, status: 500 })
  const run2 = await service.ingestOne(company)
  assert(run2.ok === false, 'HealthCo second run fails')
  assert(typeof run2.response_time_ms === 'number', 'a FAILED run also reports a measured response_time_ms')
  doc = syncDocFor('healthco')
  assert(doc?.health === 'warning', `HealthCo's sync doc reports "warning" (regression) after a prior success followed by a failure, never "failed" (got: ${doc?.health})`)
  assert(doc.created_at === firstCreatedAt, 'created_at is set ONCE ever ($setOnInsert), never overwritten by a later run -- same discipline as first_seen_at')
  assert(doc.last_successful_sync != null, 'last_successful_sync from the FIRST run is preserved even though the second run failed')

  // 3) A company that has NEVER succeeded and just failed -> failed.
  global.fetch = async () => ({ ok: false, status: 404 })
  const neverWorkedCompany = { ...company, company: 'NeverWorkedCo', source_identifier: 'neverworked' }
  await service.ingestOne(neverWorkedCompany)
  doc = syncDocFor('neverworked')
  assert(doc?.health === 'failed', `a company that has never once succeeded reports "failed" after an error (got: ${doc?.health})`)

  // 4) A company that succeeds but returns zero jobs -> warning, never a
  // silently-"healthy" false positive.
  global.fetch = async () => okResponse([])
  const zeroJobsCompany = { ...company, company: 'ZeroJobsCo', source_identifier: 'zerojobsco' }
  await service.ingestOne(zeroJobsCompany)
  doc = syncDocFor('zerojobsco')
  assert(doc?.health === 'warning', `a company whose board returns zero jobs reports "warning", not "healthy" (got: ${doc?.health})`)

  // 5) coverageReport() end-to-end sanity: it must run cleanly against this
  // fake DB's now-populated sync-state collection and the REAL registry.json
  // (a live cross-reference, not the synthetic companies above -- see the
  // comment on syncDocFor()) without throwing, and every item it returns
  // must carry a valid health value.
  const coverage = await service.coverageReport()
  assert(coverage.items.length === coverage.total_registry_entries, 'coverageReport returns exactly one item per real registry.json entry')
  assert(coverage.items.every(i => ['healthy', 'warning', 'failed', 'disabled', 'unknown'].includes(i.health)), 'every real registry item gets a valid health classification, even with no sync history yet (falls back to "unknown")')

  // 5) A registry entry that is disabled always reports "disabled",
  // regardless of any real sync history it might already have (recomputed
  // live off the CURRENT registry `enabled` flag, per coverageReport()'s
  // own design -- simulated here by asking coverageReport with a
  // synthetic disabled registry item shape via the health function itself,
  // since coverageReport reads registry.json directly and this test must
  // not depend on/mutate the real file).
  assert(computeSourceHealth({ enabled: false, hasAttempted: true, hasError: false, hasEverSucceeded: true, lastJobCount: 999 }) === 'disabled',
    'disabling a company overrides even a perfect sync history -- "disabled" always wins')

  global.fetch = originalFetch
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll company-source-health assertions passed.')
}

run()
