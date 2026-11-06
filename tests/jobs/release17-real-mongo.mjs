#!/usr/bin/env node
// Release 17 -- paging the whole in-window list of a Workday tenant and a SmartRecruiters company, against a REAL MongoDB.
//
// Why this exists next to tests/jobs/company-source-paging.mjs: that one runs on an in-memory stand-in for the driver
// (tests/_support/fake-mongo.mjs), which cannot notice what the real server rejects or reads differently: a projection
// that mixes inclusions with _id: 0, a $in query on `source`, bulkWrite batches of touches (no upsert) next to upserts,
// estimatedDocumentCount(), two update operators on one path. This file replays the important flows against a real server:
//
//   A. a fake 450-listing Workday tenant and a fake 300-listing SmartRecruiters company, pulled repeatedly: the first pull
//      stores what the detail budgets allow, the second adds the rest WITHOUT fetching any known role again, nothing is
//      closed, and the counts in the database match the lists
//   B. a third identical pull rewrites nothing
//   C. closure on real documents: roles gone from the list are closed by the second COMPLETE pull that lacks them, never
//      by a partial one
//   D. the storage guard against the real document count
//   E. the one-query known-roles lookup returns only the few fields the adapters compare
//
// SAFETY: connects to NCJ_TEST_MONGO_URL (default the shared dev server mongodb://127.0.0.1:27018), uses ONE scratch
// database named ncj_a_realmongo17_<random> and drops it at the end (also on failure). It never touches any other
// database. No employer is called (global.fetch is stubbed); nothing leaves this machine. If no MongoDB answers within
// 2.5 seconds the test prints SKIP and exits 0.
// Run with: node tests/jobs/release17-real-mongo.mjs

process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
process.env.COMPANY_SOURCE_DETAIL_CONCURRENCY = '8'
// Nov 2026: these flows are about paging, budgets and closure with fake employers whose roles sit in any city. The region rule (only India, Australia, the UK and the UAE) has its own suites, so it is switched off here.
process.env.JOB_REGIONS = 'ALL'

import { randomBytes } from 'node:crypto'
import { MongoClient } from 'mongodb'

const URL = process.env.NCJ_TEST_MONGO_URL || 'mongodb://127.0.0.1:27018'
const client = new MongoClient(URL, { serverSelectionTimeoutMS: 2500 })
try {
  await client.connect()
  await client.db('admin').command({ ping: 1 })
} catch (e) {
  console.log(`SKIP: no MongoDB answered at ${URL} (${String(e?.message || e).slice(0, 80)}). Nothing was tested.`)
  await client.close().catch(() => {})
  process.exit(0)
}

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const tick = () => new Promise(r => setTimeout(r, 4)) // two pulls never share a millisecond
const dbName = `ncj_a_realmongo17_${randomBytes(4).toString('hex')}`
const db = client.db(dbName)
const originalFetch = global.fetch
const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = String(v) }

try {
  const { createCompanySourceService, loadKnownBySource } = await import('../../services/jobs/sources/company-source.service.js')
  const { fakeWorkday, fakeSr, recent } = await import('../_support/fake-ats.mjs')

  const REAL = Date.now() // the service stamps the real clock; the fakes' ages are relative to it
  const withNow = rows => rows.map(r => ({ ...r, now: REAL }))
  const JOBS = 'ingested_company_jobs'
  const SYNC = 'company_source_sync_state'
  const jobs = db.collection(JOBS)
  const wdCompany = { company: 'RealWd', tenant: 'realwd', wd_shard: 'wd5', site_name: 'Careers', careers_url: 'https://realwd.example/careers', source_identifier: 'realwd', ats_provider: 'workday', ingestion_adapter: 'workday', enabled: true }
  const srCompany = { company: 'RealSr', source_identifier: 'RealSr', careers_url: 'https://realsr.example', ats_provider: 'smartrecruiters', ingestion_adapter: 'smartrecruiters', enabled: true }
  const wdSource = 'direct:workday:realwd/Careers'
  const srSource = 'direct:smartrecruiters:RealSr'
  const svc = createCompanySourceService({ getDb: async () => db, log: () => {} })

  let wdRows = withNow(recent(450, { prefix: 'W' }))
  let srRows = withNow(recent(300, { prefix: 'S' }))
  let wdFake = fakeWorkday(wdRows)
  let srFake = fakeSr(srRows)
  const install = () => {
    global.fetch = async (url, opts) => (String(url).includes('realwd') ? wdFake.handler(url, opts) : srFake.handler(url, opts))
  }
  const swapLists = (w, s) => { if (w) { wdRows = w; wdFake = fakeWorkday(w) } if (s) { srRows = s; srFake = fakeSr(s) } install() }
  install()
  const count = filter => jobs.countDocuments(filter)

  // ================================================================ A. two pulls fill the store, no role is fetched twice
  setEnv('WORKDAY_DETAIL_BUDGET_PER_RUN', 250)
  setEnv('SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN', 150)
  const w1 = await svc.ingestOne(wdCompany)
  const s1 = await svc.ingestOne(srCompany)
  assert(w1.ok && w1.partial === 'detail_budget' && w1.details_fetched === 250 && w1.job_count === 250 && w1.listings > 250, 'A1: pull 1 of the 450-listing Workday tenant: the budget of 250 details is spent, the 250 NEWEST roles are stored, the pull says it is partial')
  assert(s1.ok && s1.partial === 'detail_budget' && s1.details_fetched === 150 && s1.job_count === 150, 'A1: pull 1 of the 300-listing SmartRecruiters company: 150 stored, partial')
  assert(await count({ source: wdSource }) === 250 && await count({ source: srSource }) === 150, 'A1: the database holds exactly 250 + 150 rows')
  const wd1 = await jobs.find({ source: wdSource }, { projection: { _id: 0, source_job_id: 1 } }).toArray()
  assert(wd1.every(d => Number(d.source_job_id.slice(1)) < 250), 'A1: the stored Workday roles are the first 250 of the list (newest first)')
  const sync1 = await db.collection(SYNC).findOne({ source_identifier: 'realwd' })
  assert(sync1 && sync1.last_complete_sync === null && sync1.last_partial_reason === 'detail_budget' && sync1.last_successful_sync, 'A1: the sync document says "no complete pull yet" and why')
  assert(await count({ status: 'stale' }) === 0, 'A1: nothing is closed')

  await tick()
  const w2 = await svc.ingestOne(wdCompany)
  const s2 = await svc.ingestOne(srCompany)
  assert(w2.ok && !w2.partial && w2.details_skipped === 250 && w2.details_fetched === 200 && w2.job_count === 450 && w2.listings === 450, 'A2: pull 2 of the Workday tenant: the 250 known roles cost no detail call, the last 200 are fetched, the list is complete')
  assert(s2.ok && !s2.partial && s2.details_skipped === 150 && s2.details_fetched === 150 && s2.job_count === 300, 'A2: pull 2 of the SmartRecruiters company: 150 skipped, 150 fetched, complete')
  assert(wdFake.calls.detail.length === 450 && new Set(wdFake.calls.detail).size === 450 && srFake.calls.detail.length === 300 && new Set(srFake.calls.detail).size === 300, 'A2: 450 + 300 detail calls over the two pulls for 450 + 300 roles: not one role was fetched twice')
  assert(await count({ source: wdSource }) === 450 && await count({ source: srSource }) === 300 && await count({ status: 'active' }) === 750 && await count({ status: 'stale' }) === 0, 'A2: 450 + 300 rows, all active, none closed')
  assert(!w2.jobs_closed && !s2.jobs_closed, 'A2: nothing was closed by pull 2')
  const sync2 = await db.collection(SYNC).findOne({ source_identifier: 'realwd' })
  assert(sync2.last_complete_sync === sync2.last_successful_sync && sync2.complete_jobs_on_board === 450 && sync2.job_count === 450 && sync2.last_partial_reason === null, 'A2: the sync document now records a complete pull of 450 roles')
  const docs = await jobs.find({ source: wdSource }).toArray()
  assert(docs.every(d => d.detail_ok === true && typeof d.content_hash === 'string' && d.first_seen_at && d.description.startsWith('<p>desc W') && Number.isFinite(Date.parse(d.posted_at)) && d.date_unknown === false && d.dedup_key === `${wdSource}:${d.source_job_id}`.toLowerCase()), 'A2: every stored role is a complete canonical row (description, content_hash, first_seen_at, real date, dedup_key)')
  assert(new Set(docs.map(d => d.dedup_key)).size === 450, 'A2: no duplicate dedup_key')

  // ================================================================ B. an identical pull rewrites nothing
  const before = new Map((await jobs.find({ source: { $in: [wdSource, srSource] } }).toArray()).map(d => [d.dedup_key, d]))
  await tick()
  const w3 = await svc.ingestOne(wdCompany)
  const s3 = await svc.ingestOne(srCompany)
  assert(w3.details_fetched === 0 && w3.details_skipped === 450 && w3.jobs_rewritten === 0 && w3.jobs_unchanged === 450 && s3.details_fetched === 0 && s3.jobs_rewritten === 0 && s3.jobs_unchanged === 300, 'B1: pull 3 (same lists): no detail call, no role rewritten, all 750 touched')
  const after = await jobs.find({ source: { $in: [wdSource, srSource] } }).toArray()
  let same = after.length === 750, newer = true
  for (const d of after) {
    const o = before.get(d.dedup_key)
    if (!o || o.content_hash !== d.content_hash || o.first_seen_at !== d.first_seen_at || o.posted_at !== d.posted_at || o.description !== d.description || o.created_at !== d.created_at) same = false
    if (!(d.last_seen_at > o.last_seen_at) || d.status !== 'active') newer = false
  }
  assert(same, 'B1: content_hash, first_seen_at, posted_at, description and created_at of all 750 stored roles are unchanged (output stability)')
  assert(newer, 'B1: and every role\'s last_seen_at moved forward (the touches reached the real documents)')

  const syncB = await db.collection(SYNC).findOne({ source_identifier: 'realwd' }) // after the third complete pull

  // ================================================================ C. closure on real documents
  const goneIds = new Set(Array.from({ length: 20 }, (_, i) => `W${100 + i}`))
  const extra = withNow(recent(5, { prefix: 'NEW', spanDays: 1 }))
  const wdAll = wdRows // the 450 of the first pulls
  // pull 1 of the changed list is PARTIAL (budget 0: the 5 new roles are deferred): it must not count as a first miss
  swapLists([...extra, ...wdAll.filter(r => !goneIds.has(r.id))], null)
  setEnv('WORKDAY_DETAIL_BUDGET_PER_RUN', 0)
  await tick()
  const c1 = await svc.ingestOne(wdCompany)
  setEnv('WORKDAY_DETAIL_BUDGET_PER_RUN', 250)
  assert(c1.partial === 'detail_budget' && c1.closure_skipped === 'incomplete_pull' && c1.jobs_closed === 0 && c1.details_deferred === 5 && c1.details_skipped === 430, 'C1: a partial pull (5 new roles deferred, 20 roles gone from the list) closes nothing')
  const syncC1 = await db.collection(SYNC).findOne({ source_identifier: 'realwd' })
  assert(syncC1.last_complete_sync === syncB.last_complete_sync && syncB.last_complete_sync === syncB.last_successful_sync && syncC1.last_successful_sync > syncB.last_successful_sync && syncC1.complete_jobs_on_board === 450 && syncC1.last_partial_reason === 'detail_budget', 'C1: the sync document keeps the last COMPLETE pull (clock and 450 on the board)')
  assert(await count({ source: wdSource, status: 'stale' }) === 0, 'C1: the 20 missing roles are still active in the database')
  await tick()
  const c2 = await svc.ingestOne(wdCompany)
  assert(c2.ok && !c2.partial && c2.details_fetched === 5 && c2.details_skipped === 430 && c2.jobs_closed === 0 && c2.jobs_on_board === 435, 'C2: the first COMPLETE pull without the 20 roles: the 5 new roles are fetched, nothing is closed (one miss is never enough; the partial pull before it was not a miss)')
  assert(await count({ source: wdSource, status: 'active' }) === 455, 'C2: 455 Workday rows, all active')
  await tick()
  const c3 = await svc.ingestOne(wdCompany)
  assert(c3.jobs_closed === 20, 'C3: the second COMPLETE pull without them closes exactly those 20')
  const stale = await jobs.find({ status: 'stale' }, { projection: { _id: 0, source_job_id: 1, source: 1 } }).toArray()
  assert(stale.length === 20 && stale.every(d => d.source === wdSource && goneIds.has(d.source_job_id)), 'C3: the 20 stale rows are exactly the roles that left the list, all of this tenant; the SmartRecruiters rows are untouched')
  assert(await count({ source: wdSource, status: 'active' }) === 435 && await count({ source: srSource, status: 'active' }) === 300, 'C3: 435 Workday roles stay open (including every role beyond position 100) and 300 SmartRecruiters roles')
  // a role that comes back is revived by the touch, without a detail call
  swapLists([...extra, ...wdAll], null)
  await tick()
  const c4 = await svc.ingestOne(wdCompany)
  assert(c4.details_fetched === 0 && c4.jobs_closed === 0 && await count({ source: wdSource, status: 'active' }) === 455 && await count({ source: wdSource, status: 'stale' }) === 0, 'C4: the 20 roles that came back are revived by a plain touch (no detail call, 455 active)')

  // ================================================================ D. the storage guard against the real document count
  const total = await jobs.estimatedDocumentCount()
  assert(total === 755, `D1: estimatedDocumentCount() answers on the real server (${total} rows)`)
  const wd2Company = { ...wdCompany, company: 'RealWd2', tenant: 'realwd2', source_identifier: 'realwd2' }
  const wd2Rows = withNow(recent(40, { prefix: 'Q' }))
  const wd2Fake = fakeWorkday(wd2Rows)
  global.fetch = async (url, opts) => wd2Fake.handler(url, opts)
  setEnv('JOB_STORE_MAX_ROWS', total + 10)
  setEnv('WORKDAY_DETAIL_BUDGET_PER_RUN', 150)
  const d1 = await svc.ingestOne(wd2Company)
  assert(d1.ok && d1.job_count === 10 && d1.refused_storage_cap === 30 && wd2Fake.calls.detail.length === 10 && await jobs.estimatedDocumentCount() === total + 10, 'D1: with a cap 10 above the real row count only 10 of 40 new roles are added, 30 are refused and not fetched')
  await tick()
  const d2 = await svc.ingestOne(wd2Company)
  assert(d2.details_skipped === 10 && d2.refused_storage_cap === 30 && await count({ source: 'direct:workday:realwd2/Careers', status: 'active' }) === 10, 'D1: at the cap the known roles keep being touched and the others stay refused')
  setEnv('JOB_STORE_MAX_ROWS', undefined)
  install()

  // ================================================================ E. the one-query known-roles lookup on the real server
  const known = await loadKnownBySource(jobs, [wdSource, srSource, 'direct:workday:nobody/Careers'])
  assert(known.get(wdSource).size === 455 && known.get(srSource).size === 300 && known.get('direct:workday:nobody/Careers').size === 0, 'E1: one query returns every stored role of every asked source (stale ones too: a returning role is revived by the touch)')
  const one = known.get(wdSource).get('W7')
  assert(Object.keys(one).sort().join() === 'date_unknown,detail_ok,location,posted_at,source,source_job_id,title' && one.title === 'Role W7', 'E1: only the projected fields come back from the real server (no _id, no description, no metadata)')

  // ================================================================ F. who starts first (run-order.js), whole registry, real server
  // Every board is empty and the guard stops each run after 60% of the companies: the companies a stopped run left out must go
  // first in the next one. The sync state is read with a projection on the real server, and it is the real documents' timestamps
  // that decide.
  {
    global.fetch = async () => ({ ok: true, status: 200, headers: new Map(), json: async () => ({ jobs: [], content: [], jobPostings: [], total: 0 }), text: async () => '' })
    // Release 24: the heavy lane (COMPANY_SOURCE_HEAVY_LANE, tests/jobs/company-source-heavy-lane.mjs) makes a heavy board wait for its turn, so it passes
    // the guard later than its place in the queue; this section counts places in the queue itself, so it runs with the lane off.
    process.env.COMPANY_SOURCE_HEAVY_LANE = 'off'
    const { loadLastAttempts, syncKeyOfCompany } = await import('../../services/jobs/sources/run-order.js')
    const registry = createCompanySourceService({ getDb: async () => db, log: () => {} }).listRegistry().filter(c => c.enabled)
    const N = registry.length
    const K = Math.ceil(N * 0.6)
    const stopAfter = k => {
      let n = 0
      return { limitMb: 512, softCeilingMb: 358.4, hardCeilingMb: 450.6, throttled: 0, get skipped() { return Math.max(0, n - k) }, async admit() { n++; return n <= k ? { ok: true, release() {} } : { ok: false, reason: 'wait_budget_exhausted', rss_mb: 400, ceiling_mb: 358.4 } } }
    }
    const PINNED = 1_800_000_000_000
    const sync = db.collection(SYNC)
    const campaign = async (overdueAfterMs, runs) => {
      await sync.deleteMany({})
      const seen = []
      for (let r = 1; r <= runs; r++) {
        const s = createCompanySourceService({ getDb: async () => db, createGuard: () => stopAfter(K), log: () => {}, windowNow: () => PINNED, overdueAfterMs })
        const res = await s.ingestAll()
        seen.push({ queue: res.queue, ran: res.companies.filter(c => c.ok).length, skipped: res.companies.filter(c => c.skipped).length })
        await new Promise(resolve => setTimeout(resolve, 8)) // every attempt of this run is older than the 1 ms threshold when the next run starts
      }
      return seen
    }
    // F1-F3 are about the overdue rule of Release 17 itself (a run cut by COUNT: every company costs one place), so they pin the order of
    // Release 17; F4 below runs the Release 19 default (quick boards first, see tests/jobs/company-source-run-order.mjs section F).
    process.env.COMPANY_SOURCE_CHEAP_FIRST = 'off'
    const off = await campaign(0, 2)
    const attemptsOff = await loadLastAttempts(sync)
    assert(off[0].ran === K && off[1].ran === K && attemptsOff.size === K && off.every(o => o.queue.overdue === 0), `F1: WITHOUT the rule two runs that each stop after ${K} of ${N} companies reach the same ${attemptsOff.size} companies (${N - attemptsOff.size} never pulled)`)
    const on = await campaign(1, 2)
    const attemptsOn = await loadLastAttempts(sync)
    assert(on[0].ran === K && on[1].ran === K && on[0].queue.overdue === 0 && on[1].queue.overdue === N && on[1].queue.never_attempted === N - K,
      `F2: WITH the rule the second run finds all ${N} companies overdue (${K} last attempted before it started, ${N - K} never attempted, which are the ones the first run left out) and starts the never-attempted ones first`)
    assert(attemptsOn.size === N, `F2: ...so after two runs that each stop after ${K}, every one of the ${N} companies has been pulled (${attemptsOn.size})`)
    const stamps = registry.map(c => attemptsOn.get(syncKeyOfCompany(c)))
    assert(stamps.every(Number.isFinite), 'F3: the timestamps that decided are the real documents\' last_attempted_sync values, read back through the projection')

    // F4 (Release 19): the default order against real sync documents. The situation of 4 Nov: every paging company (Workday, SmartRecruiters)
    // last attempted 20 hours ago, every quick one 8 hours ago. The lead (one paging company) starts, then ALL the quick ones.
    delete process.env.COMPANY_SOURCE_CHEAP_FIRST
    const isPaging = c => c.ats_provider === 'workday' || c.ats_provider === 'smartrecruiters'
    const Q = registry.filter(c => !isPaging(c)).length
    await sync.deleteMany({})
    await sync.insertMany(registry.map(c => ({ company: c.company, source_identifier: c.source_identifier, ats_provider: c.ats_provider, last_attempted_sync: new Date(Date.now() - (isPaging(c) ? 20 : 8) * 3_600_000).toISOString() })))
    const s4 = createCompanySourceService({ getDb: async () => db, createGuard: () => stopAfter(1 + Q), log: () => {}, windowNow: () => PINNED })
    const started4 = []
    const real4 = s4.ingestOne.bind(s4)
    s4.ingestOne = async (c, r) => { started4.push(c); return real4(c, r) }
    const res4 = await s4.ingestAll()
    assert(started4.length === 1 + Q && isPaging(started4[0]) && started4.slice(1).every(c => !isPaging(c)) && new Set(started4.slice(1).map(c => c.company)).size === Q,
      `F4: Release 19 default on real documents: the longest-waiting paging company starts first, then all ${Q} quick ones, though every paging company has waited 12 hours longer`)
    assert(res4.queue.cheap_first === true && res4.queue.overdue === N && res4.queue.urgent === 0 && res4.queue.urgent_after_h === 24, `F4: ...and the queue report says so: ${JSON.stringify(res4.queue)}`)
  }
} finally {
  global.fetch = originalFetch
  for (const k of ['JOB_STORE_MAX_ROWS', 'WORKDAY_DETAIL_BUDGET_PER_RUN', 'SMARTRECRUITERS_DETAIL_BUDGET_PER_RUN', 'COMPANY_SOURCE_HEAVY_LANE']) delete process.env[k]
  try { await db.dropDatabase() } catch { /* best effort */ }
  await client.close().catch(() => {})
}

console.log(`\n${passed} passed, ${failures} failed (scratch database ${dbName} dropped)`)
if (failures) process.exit(1)
