#!/usr/bin/env node
// Release 16 -- "live roles only": when does a role that has left a company's careers page stop being
// shown?  (services/jobs/sources/closure-rule.js + the closure step of ingestOne() + the 48 h backstop.)
//
// The rule under test:
//   * per company, right after a SUCCESSFUL pull: an ACTIVE role of that company that was not seen in
//     the previous successful pull either (i.e. absent from two successful pulls in a row) becomes 'stale';
//   * a failed or skipped company is left completely alone (a failed pull is not evidence that roles closed);
//   * an empty board, or a sudden drop of more than half the board, closes nothing that pull (that
//     looks like a broken response, not 300 simultaneous closures);
//   * other companies' roles are never touched; a closure error never fails the pull;
//   * markStaleJobs() stays as a global backstop for companies that stopped being pulled at all,
//     now after 48 h (it was 26 h, tuned for an hourly pull).
//
// Fully offline: the ATS response is a stubbed global.fetch, Mongo is tests/_support/fake-mongo.mjs.
// Run with: node tests/jobs/company-source-closure.mjs

import { FakeDb } from '../_support/fake-mongo.mjs'

// Release 17: a 503 from the employer is now retried with a real (jittered) backoff. Several scenarios below use a
// permanent 503 on purpose ("a failed pull closes nothing"), so retries are switched off here -- they would only make
// the test wait. The retry behaviour itself is tested in tests/jobs/http-retry.mjs.
process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const HOUR = 3600e3

const rule = await import('../../services/jobs/sources/closure-rule.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const { shouldCloseForCompany, closureFilter, BACKSTOP_STALE_AFTER_MS, SHARP_DROP_MIN_PREVIOUS, SHARP_DROP_RATIO } = rule

// ---------------------------------------------------------------- 1. the pure rule
assert(BACKSTOP_STALE_AFTER_MS === 48 * HOUR, 'the global backstop is 48 hours (it was 26 h while the pull was hourly)')
assert(SHARP_DROP_MIN_PREVIOUS === 20 && SHARP_DROP_RATIO === 0.5, 'a "sharp drop" means: the board had more than 20 roles and now has fewer than half of them')
const v = o => shouldCloseForCompany({ hasPriorSuccess: true, fetchedCount: 50, previousOnBoard: 50, ...o })
assert(v({}).close === true && v({}).reason === 'ok', 'a normal pull closes what is missing')
assert(v({ hasPriorSuccess: false }).close === false && v({ hasPriorSuccess: false }).reason === 'first_successful_pull', 'the very first successful pull has nothing to compare with: closes nothing')
assert(v({ fetchedCount: 0 }).close === false && v({ fetchedCount: 0 }).reason === 'empty_pull', 'an empty pull closes nothing (an empty answer is more likely a broken response than an empty company)')
assert(v({ fetchedCount: 0, previousOnBoard: 0 }).close === false, '...even when the board was empty before too')
assert(v({ fetchedCount: 24, previousOnBoard: 50 }).close === false && v({ fetchedCount: 24, previousOnBoard: 50 }).reason === 'sharp_drop', '24 of 50 (less than half) is a sharp drop: closes nothing this time')
assert(v({ fetchedCount: 25, previousOnBoard: 50 }).close === true, 'exactly half is not a sharp drop')
assert(v({ fetchedCount: 1, previousOnBoard: 20 }).close === true, 'a board that had 20 roles or fewer is too small for the percentage test: 20 -> 1 still closes')
assert(v({ fetchedCount: 1, previousOnBoard: 21 }).close === false, 'a board that had 21 roles dropping to 1 is a sharp drop')
assert(v({ previousOnBoard: undefined }).close === true && v({ previousOnBoard: null }).close === true, 'no remembered board size -> no sharp-drop test, the normal rule applies')
const f = closureFilter({ sources: ['direct:greenhouse:acme'], before: '2026-11-03T09:00:00.000Z' })
assert(f.status === 'active' && f.source.$in.join() === 'direct:greenhouse:acme' && f.last_seen_at.$lt === '2026-11-03T09:00:00.000Z' && Object.keys(f).sort().join() === 'last_seen_at,source,status',
  'the closure filter is exactly: this company\'s source, status active, last seen before the previous successful pull')

// ---------------------------------------------------------------- 2. fixtures
const RUNS = (n) => Array.from({ length: n }, (_, i) => i)
const recent = d => new Date(Date.now() - d * 86400e3).toISOString()
const gh = (id, over = {}) => ({ id, title: `Role ${id}`, location: { name: 'Remote' }, absolute_url: `https://acme.example/${id}`, content: `<p>role ${id}</p>`, first_published: recent(3), ...over })
const serve = list => { global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: list }) }) }
const failFetch = () => { global.fetch = async () => ({ ok: false, status: 503 }) }
const company = { company: 'Acme', domain: 'acme.example', careers_url: 'https://acme.example/careers', ats_provider: 'greenhouse', source_identifier: 'acme', ingestion_adapter: 'greenhouse', enabled: true }
const other = { ...company, company: 'Other', source_identifier: 'other' }
const key = (c, id) => `direct:greenhouse:${c}:${id}`
const makeEnv = (opts = {}) => {
  const db = new FakeDb()
  const lines = []
  const svc = createCompanySourceService({ getDb: async () => db, log: l => lines.push(l), ...opts })
  const jobs = db.collection('ingested_company_jobs')
  const status = (c, id) => jobs.docs.find(d => d.dedup_key === key(c, id))?.status
  return { db, svc, jobs, sync: db.collection('company_source_sync_state'), lines, status }
}
const originalFetch = global.fetch

// ---------------------------------------------------------------- 3. two successful pulls in a row
{
  const { svc, status, sync } = makeEnv()
  serve([gh(1), gh(2), gh(3)])
  const r1 = await svc.ingestOne(company)
  assert(r1.ok && r1.job_count === 3 && r1.jobs_closed === 0 && [1, 2, 3].every(i => status('acme', i) === 'active'), 'pull 1 (first ever): 3 roles active, nothing closed')

  await sleep(5)
  serve([gh(1), gh(2)])  // role 3 has left the careers page
  const r2 = await svc.ingestOne(company)
  assert(r2.ok && r2.jobs_closed === 0 && status('acme', 3) === 'active', 'pull 2: role 3 is missing ONCE -> still shown (one miss may be a hiccup)')
  assert(sync.docs[0].last_successful_sync && sync.docs[0].jobs_on_board === 2, 'the sync state remembers how many roles the board had')

  await sleep(5)
  serve([gh(1), gh(2)])
  const r3 = await svc.ingestOne(company)
  assert(r3.ok && r3.jobs_closed === 1 && status('acme', 3) === 'stale', 'pull 3: role 3 is missing from TWO successful pulls in a row -> closed (stale)')
  assert(status('acme', 1) === 'active' && status('acme', 2) === 'active', 'roles still on the board stay active')

  await sleep(5)
  serve([gh(1), gh(2), gh(3)]) // it comes back
  const r4 = await svc.ingestOne(company)
  assert(r4.ok && status('acme', 3) === 'active' && r4.jobs_closed === 0, 'a role that reappears is revived to active by the normal touch')
}

// ---------------------------------------------------------------- 4. failed pulls prove nothing
{
  const { svc, status, sync } = makeEnv()
  serve([gh(1), gh(2), gh(3)])
  await svc.ingestOne(company)
  const firstSync = sync.docs[0].last_successful_sync

  await sleep(5)
  failFetch()
  const failed = await svc.ingestOne(company)
  assert(failed.ok === false && [1, 2, 3].every(i => status('acme', i) === 'active'), 'a failed pull closes nothing')
  assert(sync.docs[0].last_successful_sync === firstSync, 'a failed pull does not move last_successful_sync, so it is never counted as "a pull that did not contain the role"')

  await sleep(5)
  serve([gh(1), gh(2)]) // role 3 absent from this (the 2nd successful) pull only
  const r = await svc.ingestOne(company)
  assert(r.ok && r.jobs_closed === 0 && status('acme', 3) === 'active', 'pull ok, fail, ok: a role missing from one successful pull is still shown -- the failure in between does not count as a miss')

  await sleep(5)
  failFetch(); await svc.ingestOne(company)
  await sleep(5)
  failFetch(); await svc.ingestOne(company)
  assert(status('acme', 3) === 'active' && status('acme', 1) === 'active', 'any number of failed pulls closes nothing')
}

// ---------------------------------------------------------------- 5. an empty or collapsed board closes nothing
{
  const { svc, status, lines } = makeEnv()
  serve([gh(1), gh(2), gh(3)])
  await svc.ingestOne(company)
  await sleep(5); await svc.ingestOne(company)
  await sleep(5)
  serve([])
  const empty = await svc.ingestOne(company)
  assert(empty.ok && empty.jobs_closed === 0 && empty.closure_skipped === 'empty_pull' && [1, 2, 3].every(i => status('acme', i) === 'active'), 'an empty (but "successful") answer closes nothing and says why')

  const big = makeEnv()
  const hundred = RUNS(100).map(i => gh(1000 + i))
  serve(hundred); await big.svc.ingestOne(company)
  await sleep(5); serve(hundred); await big.svc.ingestOne(company)
  await sleep(5)
  serve(hundred.slice(0, 30))
  const drop = await big.svc.ingestOne(company)
  assert(drop.ok && drop.jobs_closed === 0 && drop.closure_skipped === 'sharp_drop', 'a board that falls from 100 to 30 roles closes nothing that pull (a broken response looks exactly like that)')
  assert(RUNS(100).every(i => big.status('acme', 1000 + i) === 'active'), 'all 100 roles are still shown after the suspicious pull')
  await sleep(5)
  serve(hundred.slice(0, 30))
  const confirmed = await big.svc.ingestOne(company)
  assert(confirmed.ok && confirmed.jobs_closed === 70 && big.status('acme', 1050) === 'stale' && big.status('acme', 1010) === 'active', 'when the smaller board is confirmed by the next pull, the 70 missing roles close then')
  void lines
}

// ---------------------------------------------------------------- 6. nobody else's roles are touched
{
  const { svc, status, jobs } = makeEnv()
  serve([gh(1), gh(2)]); await svc.ingestOne(other)         // Other's roles, seen in pull 1
  await sleep(5)
  serve([gh(1), gh(2), gh(3)]); await svc.ingestOne(company) // Acme pull 1
  await sleep(5)
  serve([gh(1)]); await svc.ingestOne(company)               // Acme pull 2: roles 2 and 3 missing once
  await sleep(5)
  serve([gh(1)]); await svc.ingestOne(company)               // Acme pull 3: 2 and 3 closed
  assert(status('acme', 2) === 'stale' && status('acme', 3) === 'stale', 'Acme\'s missing roles are closed')
  assert(status('other', 1) === 'active' && status('other', 2) === 'active', 'Other\'s roles (never pulled again) are NOT closed by Acme\'s pulls, however long ago they were seen')
  const closure = jobs.calls.filter(c => c.op === 'updateMany')
  assert(closure.length > 0 && closure.every(c => c.filter.source.$in.join() === 'direct:greenhouse:acme' && c.filter.status === 'active'), 'every closure query is scoped to the pulled company\'s own source and to active rows')
}

// ---------------------------------------------------------------- 7. a closure problem never fails the pull
{
  const { svc, jobs, sync } = makeEnv()
  serve([gh(1), gh(2)]); await svc.ingestOne(company)
  await sleep(5)
  jobs.failNext = { op: 'updateMany', error: new Error('closure boom') }
  serve([gh(1)])
  const r = await svc.ingestOne(company)
  assert(r.ok === true && /closure boom/.test(r.closure_error || ''), 'if the closure query fails the pull still succeeds and reports closure_error')
  assert(sync.docs[0].last_error === null && sync.docs[0].health === 'healthy', 'the company is still recorded as a success')

  const bare = makeEnv()
  bare.sync.findOne = async () => { throw new Error('sync read boom') }
  serve([gh(1)])
  const r2 = await bare.svc.ingestOne(company)
  assert(r2.ok === true && r2.jobs_closed === 0, 'if the previous sync state cannot be read the pull still succeeds and simply closes nothing')
}

// ---------------------------------------------------------------- 8. the first pull after the upgrade
{
  // pre-release state: the previous pull (an hourly one, started a few seconds before 1 h ago) saw roles 1
  // and 2; role 3 was last seen 5 h ago. (A role's last_seen_at is always AFTER the start of the pull that
  // saw it, hence the pull started a little earlier than the roles' last_seen_at.)
  const { svc, db, status } = makeEnv()
  const jobs = db.collection('ingested_company_jobs')
  const sync = db.collection('company_source_sync_state')
  const hoursAgo = h => new Date(Date.now() - h * HOUR).toISOString()
  for (const [id, seen] of [[1, 1], [2, 1], [3, 5]]) {
    jobs.docs.push({ _id: `id${id}`, dedup_key: key('acme', id), source: 'direct:greenhouse:acme', title: `Role ${id}`, status: 'active', first_seen_at: hoursAgo(100), last_seen_at: hoursAgo(seen), posted_at: recent(3), content_hash: 'old' })
  }
  sync.docs.push({ source_identifier: 'acme', ats_provider: 'greenhouse', last_successful_sync: hoursAgo(1.001), job_count: 3, health: 'healthy' })
  serve([gh(1)])
  const r = await svc.ingestOne(company)
  assert(r.ok && status('acme', 3) === 'stale' && status('acme', 2) === 'active', 'on the first pull after the upgrade: role 3 (missed the previous pull too) closes, role 2 (missed only this one) stays one more pull')
  assert(r.closure_skipped === undefined, 'the previous board size falls back to the old job_count field, so the sharp-drop test still works on legacy sync state')
}

// ---------------------------------------------------------------- 9. memory-skipped and unpulled companies
{
  const { svc, jobs, status } = makeEnv({ createGuard: () => ({ admit: async () => ({ ok: false, reason: 'hard_ceiling', rss_mb: 999, ceiling_mb: 400 }), limitMb: 512, softCeilingMb: 358, hardCeilingMb: 450, throttled: 0, skipped: 0 }) })
  serve([gh(1)])
  const res = await svc.ingestAll()
  assert(res.companies.every(c => c.skipped === true) && jobs.calls.filter(c => c.op === 'updateMany').length === 1, 'a company skipped for memory pressure is not pulled and not closed (only the global backstop sweep runs)')
  void status
}

// ---------------------------------------------------------------- 10. the global backstop
{
  const { svc, db } = makeEnv()
  const jobs = db.collection('ingested_company_jobs')
  const hoursAgo = h => new Date(Date.now() - h * HOUR).toISOString()
  jobs.docs.push(
    { dedup_key: 'a', status: 'active', last_seen_at: hoursAgo(30) },   // the OLD rule (26 h) would have closed this
    { dedup_key: 'b', status: 'active', last_seen_at: hoursAgo(47) },
    { dedup_key: 'c', status: 'active', last_seen_at: hoursAgo(49) },
    { dedup_key: 'd', status: 'active', last_seen_at: hoursAgo(500) },
    { dedup_key: 'e', status: 'stale', last_seen_at: hoursAgo(500) },
  )
  const n = await svc.markStaleJobs()
  const st = Object.fromEntries(jobs.docs.map(d => [d.dedup_key, d.status]))
  assert(n === 2 && st.a === 'active' && st.b === 'active' && st.c === 'stale' && st.d === 'stale', 'markStaleJobs(): only roles not seen for MORE than 48 h are closed (30 h and 47 h stay)')
  assert(jobs.calls.at(-1).filter.status === 'active' && typeof jobs.calls.at(-1).filter.last_seen_at.$lt === 'string', 'its query shape is unchanged: active rows, last_seen_at < cutoff')
}

global.fetch = originalFetch
console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
