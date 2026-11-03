#!/usr/bin/env node
// Release 16 -- the new job code against a REAL MongoDB.
//
// Why this exists next to the offline tests: those run on an in-memory stand-in for the MongoDB driver
// (tests/_support/fake-mongo.mjs). A stand-in cannot notice what the real server rejects or reads
// differently: two update operators naming the same path, an upsert filter with $or, a duplicate-key error
// on the cadence claim, string range queries with $nor / $ne / $not / $type, bulkWrite batches, projections.
// This file replays the important flows against a real server and checks the real result.
//
//   A. the 3-hour cadence claim: 8 requests at once -> exactly one pull; due / not-due rules on real documents
//   B. the 60-day window: search filter and sweep filter partition 20 kinds of row exactly like the pure policy,
//      and the retention sweep deletes exactly the rows search would hide (plus closed roles older than 2 days)
//   C. ingestion end to end (stubbed ATS responses, real database): too-old roles skipped, undated roles never
//      re-stamped, a role missing from two successful pulls closed, a returning role revived, search/read path
//
// SAFETY: connects to NCJ_TEST_MONGO_URL (default the shared dev server mongodb://127.0.0.1:27018), uses ONE
// scratch database named ncj_jobs16_realmongo_<random> and drops it at the end (also on failure). It never
// touches any other database. No ATS is called (global.fetch is stubbed); nothing leaves this machine.
// If no MongoDB answers within 2.5 seconds the test prints SKIP and exits 0.
// Run with: node tests/jobs/release16-real-mongo.mjs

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
const sleep = ms => new Promise(r => setTimeout(r, ms))
const MIN = 60e3
const DAY = 86400e3
const dbName = `ncj_jobs16_realmongo_${randomBytes(4).toString('hex')}`
const db = client.db(dbName)
const originalFetch = global.fetch

try {
  const { createPullSchedule, PULL_STATE_ID } = await import('../../services/jobs/sources/pull-schedule.js')
  const { insideWindowFilter, outsideWindowFilter, isWithinWindow, windowCutoffIso } = await import('../../services/jobs/sources/job-age-policy.js')
  const { runRetentionSweep } = await import('../../services/maintenance/retention.service.js')
  const { buildRetentionPolicies } = await import('../../services/maintenance/retention.policy.js')
  const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')

  // ================================================================ A. the cadence claim
  {
    const col = db.collection('job_pull_state')
    let clock = Date.now()
    let runs = 0
    const warns = []
    const schedule = createPullSchedule({ getDb: async () => db, env: {}, now: () => clock, newRunId: () => `run-${++runs}`, log: { log() {}, warn: (...a) => warns.push(a.join(' ')) } })
    const claimMany = n => Promise.all(Array.from({ length: n }, () => schedule.tryClaim()))
    const state = () => col.findOne({ _id: PULL_STATE_ID })

    const first = await claimMany(8)
    assert(first.filter(c => c.claimed).length === 1 && first.filter(c => !c.claimed).length === 7, 'A1: eight simultaneous first requests: exactly ONE claims the pull')
    assert(warns.length === 0 && first.every(c => c.reason !== 'gate_error'), 'A2: the seven others were refused by the real duplicate-key error, which is the normal "not due" path (no gate failure)')
    assert(await col.countDocuments({}) === 1 && (await state()).last_status === 'running' && (await state()).run_id === first.find(c => c.claimed).run_id, 'A3: one state document, owned by the winner')
    const fin = await schedule.finish(first.find(c => c.claimed).run_id, { result: { companies: [{ ok: true }], writes: { jobs_total: 5 }, roles: { window_days: 60 } } })
    assert(fin.ok && fin.matched && (await state()).last_status === 'ok' && (await state()).last_summary.companies.ok === 1, 'A4: finishing the claimed run is recorded (real $set on a matching run_id)')
    const stale = await schedule.finish('some-other-run', { error: new Error('late') })
    assert(stale.ok && stale.matched === false && (await state()).last_status === 'ok', 'A5: a different run_id matches nothing and changes nothing')

    clock += 2 * 60 * MIN
    assert((await schedule.tryClaim()).claimed === false, 'A6: 2 hours after the start: not due')
    clock += 61 * MIN
    const again = await claimMany(6)
    assert(again.filter(c => c.claimed).length === 1 && again.find(c => c.claimed).reason === 'cadence', 'A7: 3 hours after the start: six simultaneous requests, exactly one claims (reason cadence)')

    const lastRun = (await state()).run_id
    await schedule.finish(lastRun, { error: new Error('boom') })
    assert((await state()).last_status === 'failed', 'A8: a failed run is recorded as failed')
    clock += 30 * MIN
    assert((await schedule.tryClaim()).claimed === false, 'A9: failed 30 minutes ago: not retried yet')
    clock += 16 * MIN
    const retry = await schedule.tryClaim()
    assert(retry.claimed === true && retry.reason === 'retry_failed', 'A10: failed 46 minutes ago: retried at the next hourly firing')

    // malformed documents must never block the pull (these are the shapes the $not/$type clause exists for)
    for (const [label, patch] of [['missing', { $unset: { last_started_at: '' } }], ['null', { $set: { last_started_at: null } }], ['a number', { $set: { last_started_at: 12345 } }], ['a BSON date', { $set: { last_started_at: new Date(clock) } }], ['a start time a day in the future', { $set: { last_started_at: new Date(clock + DAY).toISOString() } }]]) {
      await col.updateOne({ _id: PULL_STATE_ID }, { $set: { last_status: 'ok' } })
      await col.updateOne({ _id: PULL_STATE_ID }, patch)
      const c = await schedule.tryClaim()
      assert(c.claimed === true && c.reason !== 'gate_error', `A11: last_started_at ${label}: the pull is still claimed (reason ${c.reason})`)
    }
    await col.deleteMany({})
    assert((await schedule.tryClaim()).claimed === true && (await col.countDocuments({})) === 1, 'A12: delete the state document and the next request pulls (the documented "pull now")')
  }

  // ================================================================ B. the 60-day window: search filter, sweep filter, sweep
  {
    const jobs = db.collection('ingested_company_jobs')
    const NOW = Date.now()
    const ago = d => new Date(NOW - d * DAY).toISOString()
    const row = (label, over) => ({ dedup_key: label, source: 'direct:greenhouse:acme', status: 'active', date_unknown: false, first_seen_at: ago(30), last_seen_at: ago(0), last_verified_at: ago(0), posted_at: ago(5), ...over })
    const rows = [
      row('dated-new', {}),
      row('dated-59', { posted_at: ago(59) }),
      row('dated-61', { posted_at: ago(61) }),
      row('dated-400', { posted_at: ago(400) }),
      (() => { const r = row('legacy-new', { posted_at: ago(10) }); delete r.date_unknown; return r })(),
      (() => { const r = row('legacy-old', { posted_at: ago(100) }); delete r.date_unknown; return r })(),
      row('undated-new', { date_unknown: true, first_seen_at: ago(10), posted_at: ago(0) }),
      row('undated-old', { date_unknown: true, first_seen_at: ago(70), posted_at: ago(0) }),
      row('undated-no-first-seen', { date_unknown: true, first_seen_at: undefined, posted_at: ago(0) }),
      row('null-date', { posted_at: null }),
      (() => { const r = row('missing-date', {}); delete r.posted_at; return r })(),
      row('zero-1970', { posted_at: '1970-01-01T00:00:00.000Z' }),
      row('zero-year1', { posted_at: '0001-01-01T00:00:00.000Z' }),
      row('numeric-date', { posted_at: 12345 }),
      row('future', { posted_at: ago(-30) }),
      row('offset-in', { posted_at: `${ago(5).slice(0, 19)}-04:00` }),
      row('offset-out', { posted_at: `${ago(100).slice(0, 19)}-04:00` }),
      row('closed-3d', { status: 'stale', last_seen_at: ago(3) }),
      row('closed-1d', { status: 'stale', last_seen_at: ago(1) }),
      row('closed-and-old', { status: 'stale', last_seen_at: ago(1), posted_at: ago(90) }),
    ].map(r => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)))
    await jobs.insertMany(rows)
    const labels = async filter => (await jobs.find(filter, { projection: { dedup_key: 1 } }).toArray()).map(d => d.dedup_key).sort()
    const cutoff = windowCutoffIso(NOW, 60)
    const inside = await labels(insideWindowFilter(cutoff))
    const outside = await labels(outsideWindowFilter(cutoff))
    const all = rows.map(r => r.dedup_key).sort()
    const pureInside = rows.filter(r => isWithinWindow(r, NOW, 60)).map(r => r.dedup_key).sort()
    assert(inside.length + outside.length === all.length && [...inside, ...outside].sort().join() === all.join(), 'B1: the two filters partition all 20 rows on the real server: nothing in both, nothing in neither')
    assert(outside.join() === ['dated-400', 'dated-61', 'legacy-old', 'offset-out', 'undated-old', 'closed-and-old'].sort().join(), `B2: the rows outside the window are exactly the six too-old ones (got ${outside.join(', ')})`)
    assert(inside.join() === pureInside.join(), 'B3: the real server and the pure policy (isWithinWindow) agree on every one of the 20 rows')
    assert(['null-date', 'missing-date', 'zero-1970', 'zero-year1', 'numeric-date', 'undated-no-first-seen', 'future'].every(l => inside.includes(l)), 'B4: rows with no readable date (null, missing, 1970, year 1, a number, undated without first_seen_at) and a future date are kept and shown')

    const lines = []
    const summary = await runRetentionSweep({ db, now: NOW, mode: 'on', policies: buildRetentionPolicies({}), log: { log: l => lines.push(l), info: l => lines.push(l), warn: l => lines.push(l) }, sleep: async () => {} })
    const left = await labels({})
    const expectedGone = [...outside, 'closed-3d'].sort()
    assert(summary.totalDeleted === expectedGone.length && all.filter(l => !left.includes(l)).sort().join() === expectedGone.join(), `B5: the real sweep deleted exactly the rows outside the window plus the closed role not seen for 3 days (${summary.totalDeleted} rows)`)
    assert(left.includes('closed-1d') && left.includes('dated-59') && left.includes('offset-in') && left.length === all.length - expectedGone.length, 'B6: a role closed 1 day ago, a role posted 59 days ago and an offset-form date 5 days ago all survive')
    const dry = await runRetentionSweep({ db, now: NOW, mode: 'on', policies: buildRetentionPolicies({}), log: { log() {}, info() {}, warn() {} }, sleep: async () => {} })
    assert(dry.totalDeleted === 0, 'B7: a second sweep finds nothing more to delete')
    await jobs.deleteMany({})
  }

  // ================================================================ C. ingestion end to end
  {
    const ago = d => new Date(Date.now() - d * DAY).toISOString()
    const gh = (id, over = {}) => ({ id, title: `Role ${id}`, location: { name: 'Remote' }, absolute_url: `https://acme.example/${id}`, content: `<p>role ${id}</p>`, first_published: ago(3), ...over })
    const serve = list => { global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: list }) }) }
    const company = { company: 'Acme', domain: 'acme.example', careers_url: 'https://acme.example/careers', ats_provider: 'greenhouse', source_identifier: 'acme', ingestion_adapter: 'greenhouse', enabled: true }
    const lines = []
    const svc = createCompanySourceService({ getDb: async () => db, log: l => lines.push(l) })
    const jobs = db.collection('ingested_company_jobs')
    const sync = db.collection('company_source_sync_state')
    const byKey = id => jobs.findOne({ dedup_key: `direct:greenhouse:acme:${id}` })

    serve([gh(1), gh(2, { first_published: ago(59) }), gh(3, { first_published: ago(61) }), gh(4, { first_published: undefined }), gh(5, { first_published: ago(400) }), gh(6, { first_published: ago(10) })])
    const r1 = await svc.ingestOne(company)
    assert(r1.ok === true && r1.job_count === 4 && r1.jobs_skipped_too_old === 2 && r1.jobs_undated === 1 && r1.jobs_on_board === 6, 'C1: first pull on a real database: 6 on the board, 2 skipped as too old, 4 stored, 1 of them undated (no write was rejected)')
    const stored = await jobs.find({}).toArray()
    assert(stored.length === 4 && (await byKey(3)) === null && (await byKey(5)) === null, 'C2: the too-old roles were not stored')
    const d4 = await byKey(4)
    assert(d4.date_unknown === true && d4.posted_at === d4.first_seen_at, 'C3: the undated role is stored as date_unknown, its posted_at is the first-seen placeholder')
    assert((await byKey(1)).date_unknown === false && (await byKey(1)).posted_at.endsWith('Z'), 'C4: dated roles are stored date_unknown: false with a canonical UTC posted_at')

    await sleep(25)
    serve([gh(1), gh(2, { first_published: ago(59) }), gh(4, { first_published: undefined })]) // role 6 has left the board
    const r2 = await svc.ingestOne(company)
    const d4b = await byKey(4)
    assert(r2.ok && d4b.posted_at === d4.posted_at && d4b.first_seen_at === d4.first_seen_at && d4b.last_seen_at > d4.last_seen_at, 'C5: the second pull touches the undated role (last_seen_at moves) but never re-stamps its posted_at')
    assert(r2.jobs_closed === 0 && (await byKey(6)).status === 'active', 'C6: a role missing from ONE successful pull is still active')
    await sleep(25)
    const r3 = await svc.ingestOne(company)
    assert(r3.ok && r3.jobs_closed === 1 && (await byKey(6)).status === 'stale' && (await byKey(1)).status === 'active', 'C7: missing from TWO successful pulls in a row -> closed on the real server; the others stay active')
    await sleep(25)
    serve([gh(1), gh(2, { first_published: ago(59) }), gh(4, { first_published: undefined }), gh(6, { first_published: ago(10) })])
    const r4 = await svc.ingestOne(company)
    assert(r4.ok && (await byKey(6)).status === 'active', 'C8: a role that comes back is revived')
    const syncDoc = await sync.findOne({ source_identifier: 'acme' })
    assert(syncDoc.jobs_on_board === 4 && syncDoc.job_count === 4 && syncDoc.jobs_skipped_too_old === 0, 'C9: the sync state records the board size and what was kept')

    // legacy row (written by the old code): undated, posted_at re-stamped on every run, no date_unknown -> repaired by the next touch
    await jobs.updateOne({ dedup_key: 'direct:greenhouse:acme:4' }, { $unset: { date_unknown: '' }, $set: { posted_at: ago(0) } })
    await sleep(25)
    const r5 = await svc.ingestOne(company)
    const d4c = await byKey(4)
    assert(r5.ok && d4c.date_unknown === true && d4c.posted_at === d4c.first_seen_at, 'C10: a legacy undated row is repaired by the next pull (date_unknown true, posted_at back to first_seen_at)')

    // the read path: a role that has just aged out, but is still stored and active, is not served
    await jobs.insertOne({ dedup_key: 'direct:greenhouse:acme:old', source: 'direct:greenhouse:acme', source_job_id: 'old', title: 'Role old', company: 'Acme', location: 'Remote', status: 'active', date_unknown: false, posted_at: ago(100), first_seen_at: ago(100), last_seen_at: ago(0), last_verified_at: ago(0), application_url: 'https://acme.example/old', description: '' })
    const read = await svc.getActiveJobs({})
    assert(read.length === 4 && !read.some(j => j.title === 'Role old'), 'C11: getActiveJobs serves the four live roles inside the window, not the stored role posted 100 days ago')
    const undatedShown = read.find(j => j.title === 'Role 4')
    assert(undatedShown.posted_date_estimated === true && undatedShown.posted_at === d4c.first_seen_at, 'C12: the undated role is shown with the date it was first listed, flagged as an estimate')
    const found = await svc.searchActiveJobs({ query: 'Role', location: '' })
    assert(found.length === 4 && !found.some(j => j.title === 'Role old'), 'C13: the search path (index scan + hydration on the real server) agrees')

    // the 48-hour backstop on real data
    await jobs.updateOne({ dedup_key: 'direct:greenhouse:acme:2' }, { $set: { last_seen_at: ago(3) } })
    const closed = await svc.markStaleJobs()
    assert(closed >= 1 && (await byKey(2)).status === 'stale' && (await byKey(1)).status === 'active', 'C14: the global backstop closes an active role nobody has seen for 3 days (48 h rule), and only that one')
  }
} finally {
  global.fetch = originalFetch
  await client.db(dbName).dropDatabase().catch(e => console.error('could not drop the scratch database:', e?.message || e))
  await client.close().catch(() => {})
}

console.log(`\n${passed} passed, ${failures} failed (scratch database ${dbName} dropped)`)
process.exit(failures ? 1 : 0)
