#!/usr/bin/env node
// Release 16 -- "pull new listings once every 3 hours": the in-app cadence gate
// (services/jobs/sources/pull-schedule.js + the wiring in app/api/[[...path]]/route.js).
//
// The Render cron job that calls POST /api/cron/ingest-company-jobs stays HOURLY (it also processes
// reminders, and the endpoint runs the hourly housekeeping first). The endpoint itself decides whether a
// company-job pull is due: one small document (collection job_pull_state, _id 'company-ingestion') says
// when the last pull started and how it ended. What is pinned down here:
//
//   * the due rules (first run; 3 h minus 10 min of slack; a run that failed or never finished is retried
//     after 45 min; a start time in the future never blocks anything) and INGEST_EVERY_HOURS (1..24);
//   * the claim is ATOMIC: two requests at the same moment start ONE pull (upsert on _id + the due
//     conditions; a duplicate-key error means "someone else just claimed it");
//   * the gate FAILS OPEN: a broken gate (database hiccup) never stops jobs from being pulled;
//   * finishing a run is filtered by run_id, so a late or superseded run can never overwrite a newer one;
//   * the endpoint's "not due" answer, and that housekeeping still runs before the gate every hour.
//
// Fully offline: Mongo is tests/_support/fake-mongo.mjs, the clock and run ids are injected.
// Run with: node tests/jobs/job-pull-schedule.mjs

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeDb, matchesQuery } from '../_support/fake-mongo.mjs'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const MIN = 60e3
const HOUR = 3600e3
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const mod = await import('../../services/jobs/sources/pull-schedule.js')
const {
  PULL_STATE_ID, DEFAULT_INGEST_EVERY_HOURS, MIN_INGEST_EVERY_HOURS, MAX_INGEST_EVERY_HOURS,
  CADENCE_SLACK_MS, STUCK_AFTER_MS, FUTURE_SKEW_MS,
  resolveIngestEveryHours, pullDueDecision, nextDueAtIso, claimFilter, summarizeRun, classifyRun, createPullSchedule,
} = mod
const { COLLECTIONS } = await import('../../packages/config/constants.js')

// ---------------------------------------------------------------- 0. constants
assert(PULL_STATE_ID === 'company-ingestion', 'the state document is _id "company-ingestion"')
assert(COLLECTIONS.JOB_PULL_STATE === 'job_pull_state', 'the collection is job_pull_state, registered in COLLECTIONS')
assert(DEFAULT_INGEST_EVERY_HOURS === 3 && MIN_INGEST_EVERY_HOURS === 1 && MAX_INGEST_EVERY_HOURS === 24, 'default 3 hours, allowed range 1..24')
assert(CADENCE_SLACK_MS === 10 * MIN, 'a pull is due 10 minutes before the nominal gap (the hourly cron fires with jitter)')
assert(STUCK_AFTER_MS === 45 * MIN, 'a run that failed or never finished is retried after 45 minutes')
assert(FUTURE_SKEW_MS === 5 * MIN, 'a start time up to 5 minutes in the future is tolerated, more than that is ignored')

// ---------------------------------------------------------------- 1. INGEST_EVERY_HOURS
const hrs = v => resolveIngestEveryHours({ INGEST_EVERY_HOURS: v })
assert(resolveIngestEveryHours({}) === 3 && resolveIngestEveryHours(null) === 3, 'unset -> 3 hours')
assert(hrs('3') === 3 && hrs('1') === 1 && hrs('24') === 24 && hrs('6') === 6, 'whole hours inside 1..24 are used as given')
assert(hrs(' 6 ') === 6 && hrs(4) === 4, 'surrounding spaces and a plain number are fine')
assert(hrs('25') === 24 && hrs('999') === 24, 'above 24 is clamped to 24 (a typo can never switch pulling off for weeks)')
assert(hrs('0') === 1 && hrs('0.5') === 1, '0 and below 1 are clamped to 1: the smallest allowed, i.e. "every hourly run"')
assert(hrs('2.5') === 2.5, 'fractions are accepted (the cron is hourly, so the real gap rounds up to the next firing)')
assert(['', 'abc', '-2', '3h', 'NaN', '1e2', 'Infinity', '  '].every(v => hrs(v) === 3), 'unreadable values fall back to 3 hours')

// ---------------------------------------------------------------- 2. the due rules (pure)
const NOW = Date.parse('2026-11-03T12:00:00.000Z')
const agoIso = m => new Date(NOW - m * MIN).toISOString()
const st = (status, minutesAgo, extra = {}) => ({ _id: PULL_STATE_ID, last_started_at: agoIso(minutesAgo), ...(status === undefined ? {} : { last_status: status }), ...extra })
const dec = (state, hours = 3) => pullDueDecision(state, NOW, hours)
const dueWith = (state, reason, hours = 3) => { const d = dec(state, hours); return d.due === true && d.reason === reason }
const notDue = (state, hours = 3) => dec(state, hours).due === false

assert(dueWith(null, 'first_run') && dueWith(undefined, 'first_run'), 'no state document yet -> due (first run ever, or the operator reset it by deleting the document)')
assert(dueWith({ _id: PULL_STATE_ID }, 'no_start_time') && dueWith({ _id: PULL_STATE_ID, last_started_at: null }, 'no_start_time') && dueWith({ _id: PULL_STATE_ID, last_started_at: 12345 }, 'no_start_time') && dueWith({ _id: PULL_STATE_ID, last_started_at: new Date(NOW) }, 'no_start_time'),
  'a state document without a readable start time (missing, null, a number, a Date) -> due: it can never block pulls')
assert(dueWith(st('ok', 171), 'cadence') && dueWith(st('ok', 180), 'cadence') && dueWith(st('ok', 1000), 'cadence'), 'a finished pull more than 170 minutes ago (3 h minus 10 min) -> due')
assert(notDue(st('ok', 170)) && notDue(st('ok', 169)) && notDue(st('ok', 120)) && notDue(st('ok', 60)) && notDue(st('ok', 0)), 'a finished pull 170 minutes ago or less -> not due (the boundary itself waits; the hourly cron then catches it)')
assert(notDue(st('ok', 46)) && notDue(st('ok', 100)), 'a pull that finished fine is NOT retried early')
assert(notDue(st('running', 0)) && notDue(st('running', 30)) && notDue(st('running', 45)), 'a pull that is running (started 45 minutes ago or less) -> not due: no second pull on top of it')
assert(dueWith(st('running', 46), 'retry_unfinished') && dueWith(st('running', 100), 'retry_unfinished'), 'a pull that started more than 45 minutes ago and never finished -> due (the process died or timed out)')
assert(notDue(st('failed', 30)) && notDue(st('failed', 45)), 'a failed pull is not retried within 45 minutes')
assert(dueWith(st('failed', 46), 'retry_failed') && dueWith(st('failed', 100), 'retry_failed'), 'a failed pull is retried after 45 minutes, at the next hourly firing -- not 3 hours later')
assert(dueWith(st('running', 171), 'retry_unfinished') && dueWith(st('failed', 171), 'retry_failed'), 'both rules apply to an old unfinished/failed pull; the reason names the problem, not the calendar')
assert(notDue(st('weird', 100)) && dueWith(st('weird', 171), 'cadence') && notDue(st(undefined, 100)) && dueWith(st(undefined, 171), 'cadence'), 'an unknown or missing status counts as a finished pull')
assert(notDue(st('ok', -1)) && notDue(st('ok', -5)), 'a start time up to 5 minutes in the future (a tiny clock step) -> not due')
assert(dueWith(st('ok', -6), 'clock_skew') && dueWith(st('running', -600), 'clock_skew') && dueWith(st('ok', -60 * 24), 'clock_skew'), 'a start time more than 5 minutes in the future (clock step, hand edit) -> due: it must never block pulls for hours or days')
// other gaps: threshold is hours*60 - 10 minutes
assert(notDue(st('ok', 50), 1) && dueWith(st('ok', 51), 'cadence', 1) && dueWith(st('failed', 46), 'retry_failed', 1) && notDue(st('failed', 45), 1), 'INGEST_EVERY_HOURS=1: every hourly firing pulls (51 min is due, a failed pull retries after 45)')
assert(notDue(st('ok', 110), 2) && dueWith(st('ok', 111), 'cadence', 2), 'INGEST_EVERY_HOURS=2: due after 110 minutes')
assert(notDue(st('ok', 1430), 24) && dueWith(st('ok', 1431), 'cadence', 24), 'INGEST_EVERY_HOURS=24: due after 1430 minutes')

// when would the next request be accepted? (only informational: it goes in the "not due" answer)
const iso = ms => new Date(ms).toISOString()
const startedAt = NOW - 30 * MIN
const nd = (state, hours = 3) => nextDueAtIso(state, hours, NOW)
assert(nd(st('ok', 30)) === iso(startedAt + 170 * MIN), 'next due after a finished pull = start + 170 minutes')
assert(nd(st('running', 30)) === iso(startedAt + 45 * MIN) && nd(st('failed', 30)) === iso(startedAt + 45 * MIN), 'next due after a running/failed pull = start + 45 minutes')
assert(nd(st('failed', 30), 1) === iso(startedAt + 45 * MIN) && nd(st('ok', 30), 1) === iso(startedAt + 50 * MIN), 'with INGEST_EVERY_HOURS=1 the earlier of the two applies')
assert(nd(st('ok', 30), 24) === iso(startedAt + 1430 * MIN), 'INGEST_EVERY_HOURS=24 -> start + 1430 minutes')
assert(nd(null) === null && nd({ _id: PULL_STATE_ID }) === null && nd(st('ok', -600)) === null, 'nothing to wait for (no state, no start time, a start time in the future) -> null')

// ---------------------------------------------------------------- 3. the MongoDB claim filter says exactly the same
{
  const filterAt = (hours, now = NOW) => claimFilter(now, hours)
  const f = filterAt(3)
  assert(f._id === PULL_STATE_ID && Array.isArray(f.$or) && f.$or.length === 4 && Object.keys(f).sort().join() === '$or,_id', 'claim filter = _id plus an $or of four due conditions')
  const statuses = [undefined, 'running', 'ok', 'failed', 'weird']
  const gaps = [-60 * 24, -600, -6, -5, -1, 0, 1, 30, 44, 45, 46, 49, 50, 51, 100, 109, 110, 111, 169, 170, 171, 172, 600, 1000, 1429, 1430, 1431, 5000]
  const hoursList = [1, 2, 3, 6, 24]
  const mismatches = []
  let checked = 0
  for (const hours of hoursList) for (const status of statuses) for (const gap of gaps) {
    const doc = st(status, gap)
    checked++
    if (matchesQuery(doc, filterAt(hours)) !== pullDueDecision(doc, NOW, hours).due) mismatches.push(`${hours}h/${status}/${gap}min`)
  }
  for (const hours of hoursList) for (const bad of [{}, { last_started_at: null }, { last_started_at: 12345 }, { last_started_at: new Date(NOW) }, { last_started_at: undefined, last_status: 'running' }]) {
    const doc = { _id: PULL_STATE_ID, ...bad }
    checked++
    if (matchesQuery(doc, filterAt(hours)) !== pullDueDecision(doc, NOW, hours).due) mismatches.push(`${hours}h/${JSON.stringify(bad)}`)
  }
  assert(checked > 700 && mismatches.length === 0, `the claim filter and the pure decision agree on ${checked} states (statuses x gaps x INGEST_EVERY_HOURS, plus malformed documents)${mismatches.length ? ' -- ' + mismatches.slice(0, 5).join(', ') : ''}`)
  assert(!matchesQuery({ _id: 'something-else', last_started_at: agoIso(1000), last_status: 'ok' }, filterAt(3)), 'the claim filter only ever matches its own document')
}

// ---------------------------------------------------------------- 4. summaries
{
  const companies = [{ company: 'A', ok: true }, { company: 'B', ok: true }, { company: 'C', ok: false, error: 'http_503' }, { company: 'D', ok: false, skipped: true, error: 'skipped_memory_pressure' }]
  const result = {
    ran_at: '2026-11-03T12:05:00.000Z', companies, memory: { before: {}, after: {} },
    writes: { jobs_total: 900, jobs_rewritten: 40, jobs_unchanged: 860, approx_upload_mb: 1.2, junk: 'x' },
    roles: { window_days: 60, jobs_on_board: 1500, jobs_skipped_too_old: 600, jobs_undated: 12, jobs_closed: 31, backstop_closed: 0, closure_errors: 0, closure_skipped: { empty_pull: 1 } },
  }
  const s = summarizeRun(result)
  assert(s.companies.total === 4 && s.companies.ok === 2 && s.companies.failed === 1 && s.companies.skipped === 1, 'summary counts companies: ok / failed / skipped')
  assert(s.writes.jobs_total === 900 && s.roles.jobs_skipped_too_old === 600 && s.roles.window_days === 60 && s.ran_at === '2026-11-03T12:05:00.000Z', 'summary keeps the headline numbers')
  assert(!('junk' in s.writes) && !('closure_skipped' in s.roles) && !('memory' in s), 'summary keeps only plain numbers: no per-company rows, no nested extras')
  const big = { companies: Array.from({ length: 300 }, (_, i) => ({ company: `Company number ${i}`, ok: true, error: 'x'.repeat(200) })), writes: {}, roles: {} }
  assert(JSON.stringify(summarizeRun(big)).length < 700, 'the summary of a 300-company run is tiny (the state is ONE small document)')
  assert(summarizeRun(null) === null && summarizeRun(undefined) === null && summarizeRun('x') === null, 'no result -> no summary')
  assert(classifyRun(result) === 'ok', 'a run where some companies were pulled is "ok" (single failed companies are retried by the next pull, they do not make the run a failure)')
  assert(classifyRun({ companies: [{ ok: false }, { ok: false, skipped: true }] }) === 'failed', 'a run in which not one company could be pulled is "failed" (outage, memory pressure): retried after 45 minutes')
  assert(classifyRun({ companies: [] }) === 'ok' && classifyRun({}) === 'ok' && classifyRun(null) === 'ok' && classifyRun(undefined) === 'ok', 'nothing to pull, or an unknown result shape -> "ok" (never invent a failure)')
}

// ---------------------------------------------------------------- 5. the claim, against a fake database
function makeEnv({ start = NOW, env = {}, seed } = {}) {
  const clock = { t: start }
  const db = new FakeDb(seed || {})
  const logs = []
  const warns = []
  let runCounter = 0
  const schedule = createPullSchedule({
    getDb: async () => db, env, now: () => clock.t,
    newRunId: () => `run-${++runCounter}`,
    log: { log: (...a) => logs.push(a.join(' ')), warn: (...a) => warns.push(a.join(' ')) },
  })
  const col = () => db.collection(COLLECTIONS.JOB_PULL_STATE)
  const state = () => col().docs.find(d => d._id === PULL_STATE_ID)
  return { clock, db, schedule, logs, warns, col, state }
}
const okResult = { ran_at: 'x', companies: [{ company: 'A', ok: true }, { company: 'B', ok: false, error: 'http_500' }], writes: { jobs_total: 10 }, roles: { window_days: 60, jobs_closed: 2 } }

{
  // -- first run, exact write shape
  const e = makeEnv()
  const c1 = await e.schedule.tryClaim()
  assert(c1.claimed === true && c1.reason === 'first_run' && c1.run_id === 'run-1' && c1.every_hours === 3, 'first call ever: claimed, reason first_run')
  const s1 = e.state()
  assert(s1 && s1._id === PULL_STATE_ID && s1.last_status === 'running' && s1.run_id === 'run-1' && s1.last_started_at === iso(NOW) && s1.last_finished_at === null && s1.every_hours === 3 && s1.created_at === iso(NOW),
    'the claim creates the state document: running, started now, not finished, run id, created_at')
  const call = e.col().calls.find(c => c.op === 'updateOne')
  assert(call && call.options.upsert === true && call.filter._id === PULL_STATE_ID && Array.isArray(call.filter.$or), 'the claim is ONE updateOne upsert whose filter is the _id plus the due conditions')
  const setKeys = Object.keys(call.update.$set || {})
  const onInsertKeys = Object.keys(call.update.$setOnInsert || {})
  assert(setKeys.every(k => !onInsertKeys.includes(k)) && onInsertKeys.join() === 'created_at', '$set and $setOnInsert never name the same path (MongoDB would reject the write)')
  assert(Object.keys(e.db.collections).join() === COLLECTIONS.JOB_PULL_STATE, 'the gate touches only its own collection')

  // -- immediately again: not due, nothing changes
  const callsBefore = e.col().calls.length
  e.clock.t = NOW + 20 * MIN
  const c2 = await e.schedule.tryClaim()
  assert(e.col().calls.slice(callsBefore).map(c => c.op).join() === 'findOne', 'a call that is clearly not due only READS the state document: no write is even attempted')
  assert(c2.claimed === false && c2.reason === 'not_due' && c2.every_hours === 3, 'a second call while the first is running: not claimed, reason not_due')
  assert(c2.next_due_at === iso(NOW + 45 * MIN), 'its next_due_at is start + 45 minutes (a pull that never finishes is retried then)')
  assert(e.state().run_id === 'run-1' && e.state().last_started_at === iso(NOW) && e.state().last_status === 'running', 'a refused claim leaves the state document exactly as it was')

  // -- finish ok, then the cadence
  const f1 = await e.schedule.finish('run-1', { result: okResult })
  assert(f1.ok === true && f1.matched === true && f1.status === 'ok', 'finish: matched the claimed run, status ok')
  const s2 = e.state()
  assert(s2.last_status === 'ok' && s2.last_finished_at === iso(NOW + 20 * MIN) && s2.last_ok_at === iso(NOW + 20 * MIN) && s2.last_error === null, 'finished: status ok, finished_at, last_ok_at, no error')
  assert(s2.last_summary.companies.total === 2 && s2.last_summary.companies.ok === 1 && s2.last_summary.roles.jobs_closed === 2, 'finished: a compact summary of the run is kept for the operator')
  assert(s2.last_started_at === iso(NOW) && s2.run_id === 'run-1', 'finish does not move the start time')

  e.clock.t = NOW + 2 * HOUR
  const c3 = await e.schedule.tryClaim()
  assert(c3.claimed === false && c3.next_due_at === iso(NOW + 170 * MIN), '2 hours after the start: not due; next_due_at = start + 170 minutes')
  e.clock.t = NOW + 3 * HOUR
  const c4 = await e.schedule.tryClaim()
  assert(c4.claimed === true && c4.reason === 'cadence' && c4.run_id === 'run-2', '3 hours after the start: claimed (reason cadence), a new run id')
  assert(e.state().run_id === 'run-2' && e.state().last_status === 'running' && e.state().last_started_at === iso(NOW + 3 * HOUR) && e.state().last_finished_at === null && e.state().created_at === iso(NOW),
    'the new claim resets the run fields; created_at stays the original')
  assert(e.state().last_ok_at === iso(NOW + 20 * MIN) && e.state().last_summary.companies.total === 2, 'the previous run\'s last_ok_at and summary are kept until the new run replaces them')
}

{
  // -- a failed run is retried after 45 minutes, not after 3 hours
  const e = makeEnv()
  await e.schedule.tryClaim()
  e.clock.t = NOW + 5 * MIN
  const f = await e.schedule.finish('run-1', { error: new Error('mongo timed out '.repeat(40)) })
  assert(f.ok === true && f.status === 'failed', 'finish with an error -> status failed')
  assert(e.state().last_status === 'failed' && typeof e.state().last_error === 'string' && e.state().last_error.length <= 200 && e.state().last_ok_at === undefined, 'a failed run records a short error (max 200 characters) and no last_ok_at')
  e.clock.t = NOW + 30 * MIN
  assert((await e.schedule.tryClaim()).claimed === false, 'a failed run is not retried after 30 minutes')
  e.clock.t = NOW + 46 * MIN
  const r = await e.schedule.tryClaim()
  assert(r.claimed === true && r.reason === 'retry_failed' && r.run_id === 'run-2', 'a failed run is retried after 46 minutes (reason retry_failed)')
}

{
  // -- a run that never finished (process killed) is retried after 45 minutes
  const e = makeEnv()
  await e.schedule.tryClaim()
  e.clock.t = NOW + 30 * MIN
  assert((await e.schedule.tryClaim()).claimed === false, 'an unfinished run is left alone for 45 minutes')
  e.clock.t = NOW + 46 * MIN
  const r = await e.schedule.tryClaim()
  assert(r.claimed === true && r.reason === 'retry_unfinished', 'an unfinished run is retried after 46 minutes (reason retry_unfinished)')
  // ...and the superseded run, finishing late, cannot overwrite the new run
  e.clock.t = NOW + 50 * MIN
  const late = await e.schedule.finish('run-1', { result: okResult })
  assert(late.ok === true && late.matched === false, 'a superseded run finishing late matches nothing')
  assert(e.state().run_id === 'run-2' && e.state().last_status === 'running' && e.state().last_finished_at === null, 'the newer run\'s state is untouched by the late finish (filtered by run_id)')
  assert(e.logs.concat(e.warns).some(l => /run-1/.test(l) && /superseded|replaced|newer/i.test(l)), 'the late finish is logged as superseded')
  const done = await e.schedule.finish('run-2', { result: okResult })
  assert(done.matched === true && e.state().last_status === 'ok', 'the current run finishes normally')
}

{
  // -- a run where nothing could be pulled is a failed run, even though ingestion returned normally
  const e = makeEnv()
  await e.schedule.tryClaim()
  const f = await e.schedule.finish('run-1', { result: { companies: [{ ok: false, error: 'http_503' }, { ok: false, skipped: true }], writes: {}, roles: {} } })
  assert(f.status === 'failed' && e.state().last_status === 'failed', 'ingestion returned but not one company was pulled -> recorded as failed (retried after 45 minutes)')
  assert(e.state().last_error && /no company/i.test(e.state().last_error), 'the recorded reason says that no company could be pulled')
}

{
  // -- INGEST_EVERY_HOURS is read on every call
  const e1 = makeEnv({ env: { INGEST_EVERY_HOURS: '1' } })
  await e1.schedule.tryClaim(); await e1.schedule.finish('run-1', { result: okResult })
  e1.clock.t = NOW + 51 * MIN
  const a = await e1.schedule.tryClaim()
  assert(a.claimed === true && a.every_hours === 1, 'INGEST_EVERY_HOURS=1: the next hourly firing pulls again')
  const e6 = makeEnv({ env: { INGEST_EVERY_HOURS: '6' } })
  await e6.schedule.tryClaim(); await e6.schedule.finish('run-1', { result: okResult })
  e6.clock.t = NOW + 3 * HOUR
  const b1 = await e6.schedule.tryClaim()
  assert(b1.claimed === false && b1.next_due_at === iso(NOW + 350 * MIN) && b1.every_hours === 6, 'INGEST_EVERY_HOURS=6: 3 hours later is not due; next_due_at = start + 350 minutes')
  e6.clock.t = NOW + 351 * MIN
  assert((await e6.schedule.tryClaim()).claimed === true, 'INGEST_EVERY_HOURS=6: due after 351 minutes')
  const eBad = makeEnv({ env: { INGEST_EVERY_HOURS: 'often' } })
  await eBad.schedule.tryClaim(); await eBad.schedule.finish('run-1', { result: okResult })
  eBad.clock.t = NOW + 2 * HOUR
  assert((await eBad.schedule.tryClaim()).claimed === false && eBad.state().every_hours === 3, 'an unreadable INGEST_EVERY_HOURS means 3 hours')
}

{
  // -- the claim is atomic: concurrent requests start ONE pull
  const e = makeEnv()
  const first = await Promise.all([e.schedule.tryClaim(), e.schedule.tryClaim(), e.schedule.tryClaim(), e.schedule.tryClaim(), e.schedule.tryClaim()])
  assert(first.filter(c => c.claimed).length === 1 && first.filter(c => !c.claimed).length === 4, 'five simultaneous FIRST requests: exactly one claims, four are told "not due"')
  assert(e.col().docs.length === 1 && e.state().run_id === first.find(c => c.claimed).run_id, 'and there is still exactly one state document, owned by the winner')
  assert(first.filter(c => !c.claimed).every(c => c.reason === 'not_due' && c.next_due_at === iso(NOW + 45 * MIN)), 'the losers see the winner\'s state: not due, next_due_at = start + 45 minutes')
  assert(e.warns.length === 0, 'losing the race (a duplicate-key error on the upsert) is the normal "not due" path, not a gate failure: no warning')
  assert(e.col().calls.filter(c => c.op === 'updateOne').length === 5, 'all five really reached the atomic write (no request was turned away by the cheap pre-read)')
  await e.schedule.finish(first.find(c => c.claimed).run_id, { result: okResult })

  e.clock.t = NOW + 4 * HOUR
  const later = await Promise.all([e.schedule.tryClaim(), e.schedule.tryClaim(), e.schedule.tryClaim()])
  assert(later.filter(c => c.claimed).length === 1, 'three simultaneous requests when a pull is DUE: exactly one claims')
  assert(e.col().docs.length === 1 && e.state().last_started_at === iso(NOW + 4 * HOUR), 'still one document, started at the new time')
}

{
  // -- fail open: a broken gate never stops the jobs from being pulled
  const e = makeEnv()
  e.col() // create the collection so the next write can be made to fail
  e.col().failNext = { op: 'updateOne', error: Object.assign(new Error('connection reset by peer'), { code: 'ECONNRESET' }) }
  const c = await e.schedule.tryClaim()
  assert(c.claimed === true && c.reason === 'gate_error' && /connection reset/.test(c.error) && typeof c.run_id === 'string', 'an unexpected database error while claiming -> claimed anyway (reason gate_error)')
  assert(e.warns.some(w => /gate/i.test(w) && /connection reset/.test(w)), 'and it is logged as a warning')
  assert((await e.schedule.finish(c.run_id, { result: okResult })).matched === false, 'finishing such a run matches nothing, and never throws')

  const dead = createPullSchedule({ getDb: async () => { throw new Error('mongo down') }, env: {}, now: () => NOW, newRunId: () => 'run-x', log: { log() {}, warn() {} } })
  const d = await dead.tryClaim()
  assert(d.claimed === true && d.reason === 'gate_error' && /mongo down/.test(d.error), 'no database handle at all -> claimed anyway')
  const df = await dead.finish('run-x', { error: new Error('boom') })
  assert(df.ok === false && /mongo down/.test(df.error), 'finish with no database -> returns { ok: false } instead of throwing')

  // a read that fails before the claim must not stop a normal claim
  const e2 = makeEnv()
  e2.col().failNext = { op: 'findOne', error: new Error('read hiccup') }
  const c2 = await e2.schedule.tryClaim()
  assert(c2.claimed === true && c2.reason === 'first_run', 'a failing pre-read does not matter: the atomic claim decides')

  // a not-acknowledged / odd write result fails open too
  const odd = createPullSchedule({
    getDb: async () => ({ collection: () => ({ findOne: async () => null, updateOne: async () => ({ acknowledged: false }) }) }),
    env: {}, now: () => NOW, newRunId: () => 'run-odd', log: { log() {}, warn() {} },
  })
  const oddClaim = await odd.tryClaim()
  assert(oddClaim.claimed === true && oddClaim.reason === 'gate_error', 'a write result that says neither matched nor upserted -> fail open')
  // the driver may describe a duplicate key by code or by code name
  let reads = 0
  const named = createPullSchedule({
    // the first read finds nothing (so the claim is attempted), the write then loses the race, the second read shows the winner
    getDb: async () => ({ collection: () => ({
      findOne: async () => (++reads === 1 ? null : { _id: PULL_STATE_ID, last_started_at: iso(NOW), last_status: 'running' }),
      updateOne: async () => { throw Object.assign(new Error('dup'), { codeName: 'DuplicateKey' }) },
    }) }),
    env: {}, now: () => NOW, newRunId: () => 'run-named', log: { log() {}, warn() {} },
  })
  const namedClaim = await named.tryClaim()
  assert(namedClaim.claimed === false && namedClaim.next_due_at === iso(NOW + 45 * MIN), 'a DuplicateKey code name counts as "not claimed" as well, and the winner\'s state gives next_due_at')
}

{
  // -- hand edits: delete the document = pull now; garbage in it never blocks
  const e = makeEnv({ seed: { job_pull_state: [{ _id: PULL_STATE_ID, last_started_at: iso(NOW - 10 * MIN), last_status: 'ok', run_id: 'old', every_hours: 3 }] } })
  assert((await e.schedule.tryClaim()).claimed === false, 'a pull 10 minutes ago: not due')
  e.col().docs.length = 0
  assert((await e.schedule.tryClaim()).claimed === true, 'the operator deletes the state document -> the next hourly firing pulls')
  const e2 = makeEnv({ seed: { job_pull_state: [{ _id: PULL_STATE_ID, last_started_at: iso(NOW + 24 * HOUR), last_status: 'ok', run_id: 'future' }] } })
  const c = await e2.schedule.tryClaim()
  assert(c.claimed === true && c.reason === 'clock_skew', 'a start time a day in the future (clock step, hand edit) does not block pulls for a day')
  const e3 = makeEnv({ seed: { job_pull_state: [{ _id: PULL_STATE_ID, last_started_at: 'yesterday-ish', last_status: 'ok' }] } })
  // unreadable text still compares as text; it sorts after any digit, so it is "in the future" -> treated as skew
  assert((await e3.schedule.tryClaim()).claimed === true, 'unreadable text in last_started_at does not block pulls either')
}

// ---------------------------------------------------------------- 6. runIfDue(): what the endpoint calls
{
  const e = makeEnv()
  let calls = 0
  const ingest = async () => { calls++; await new Promise(r => setImmediate(r)); return { ...okResult } }
  const r1 = await e.schedule.runIfDue(ingest)
  assert(calls === 1 && r1.companies?.length === 2 && r1.writes.jobs_total === 10, 'due: the pull ran and its result is returned unchanged')
  assert(r1.pull && r1.pull.run_id === 'run-1' && r1.pull.reason === 'first_run' && r1.pull.every_hours === 3 && Object.keys(r1.pull).sort().join() === 'every_hours,reason,run_id', 'the result gains a small "pull" block (run id, reason, cadence) so the cron log shows why it ran')
  assert(e.state().last_status === 'ok' && e.state().run_id === 'run-1', 'and the run was recorded as finished ok')

  e.clock.t = NOW + HOUR
  const r2 = await e.schedule.runIfDue(ingest)
  assert(calls === 1, 'an hour later: the pull function was NOT called')
  assert(JSON.stringify(Object.keys(r2).sort()) === JSON.stringify(['next_due_at', 'ok', 'reason', 'skipped']) && r2.ok === true && r2.skipped === true && r2.reason === 'not_due' && r2.next_due_at === iso(NOW + 170 * MIN),
    'not due: the answer is exactly { ok: true, skipped: true, reason: "not_due", next_due_at }')
  assert(e.logs.some(l => /not due/i.test(l) && /next due/i.test(l)), 'and a "not due" line is logged')

  // thrown pull: rethrown, recorded as failed, retried after 45 minutes
  e.clock.t = NOW + 3 * HOUR
  const boom = new Error('adapter exploded')
  let thrown = null
  try { await e.schedule.runIfDue(async () => { throw boom }) } catch (err) { thrown = err }
  assert(thrown === boom, 'a pull that throws: the SAME error reaches the caller (the endpoint answers 500 as before)')
  assert(e.state().last_status === 'failed' && /adapter exploded/.test(e.state().last_error) && e.state().run_id === 'run-2', 'and the run is recorded as failed with the error text')
  e.clock.t = NOW + 3 * HOUR + 46 * MIN
  const retried = await e.schedule.runIfDue(ingest)
  assert(calls === 2 && retried.pull.reason === 'retry_failed', 'the next hourly firing retries it (reason retry_failed)')

  // all-failed result is recorded failed, and is retried
  const e2 = makeEnv()
  await e2.schedule.runIfDue(async () => ({ companies: [{ ok: false }, { ok: false }], writes: {}, roles: {} }))
  assert(e2.state().last_status === 'failed', 'a result in which no company succeeded is recorded as failed')

  // gate down: the pull still runs
  let ran = 0
  const dead = createPullSchedule({ getDb: async () => { throw new Error('mongo down') }, env: {}, now: () => NOW, newRunId: () => 'run-dead', log: { log() {}, warn() {} } })
  const rd = await dead.runIfDue(async () => { ran++; return { companies: [{ ok: true }], writes: {}, roles: {} } })
  assert(ran === 1 && rd.pull.reason === 'gate_error' && /mongo down/.test(rd.pull.error), 'gate unavailable: the pull runs anyway and says why in the "pull" block')

  // concurrency end to end
  const e3 = makeEnv()
  let c3 = 0
  const slow = async () => { c3++; await new Promise(r => setTimeout(r, 15)); return { companies: [{ ok: true }], writes: {}, roles: {} } }
  const outs = await Promise.all([e3.schedule.runIfDue(slow), e3.schedule.runIfDue(slow), e3.schedule.runIfDue(slow)])
  assert(c3 === 1 && outs.filter(o => o.skipped).length === 2, 'three simultaneous endpoint calls run the pull once; the other two answer "skipped"')
}

// ---------------------------------------------------------------- 7. a day and a half of hourly firings
{
  const rng = (() => { let s = 12345; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 } })()
  const simulate = async (hours, firings, failAt = new Set()) => {
    const e = makeEnv({ env: hours ? { INGEST_EVERY_HOURS: String(hours) } : {} })
    const started = []
    for (let i = 0; i < firings; i++) {
      e.clock.t = NOW + i * HOUR + Math.round((rng() * 8 - 4) * MIN) // the cron fires within +-4 minutes of the hour
      try {
        await e.schedule.runIfDue(async () => {
          started.push(e.clock.t)
          if (failAt.has(started.length)) throw new Error('simulated failure')
          return { companies: [{ ok: true }], writes: {}, roles: {} }
        })
      } catch { /* a failed pull */ }
    }
    return started
  }
  const gaps = list => list.slice(1).map((t, i) => (t - list[i]) / MIN)
  const d3 = await simulate(undefined, 48)
  assert(d3.length === 16, `48 hourly firings with INGEST_EVERY_HOURS unset pull 16 times (every third hour), not 48 (${d3.length})`)
  assert(gaps(d3).every(g => g >= 172 && g <= 188), `...and never closer than ~3 hours: gaps ${Math.min(...gaps(d3)).toFixed(0)}-${Math.max(...gaps(d3)).toFixed(0)} minutes`)
  const d1 = await simulate(1, 24)
  assert(d1.length === 24, 'INGEST_EVERY_HOURS=1: every hourly firing pulls (24 of 24)')
  const d6 = await simulate(6, 48)
  assert(d6.length === 8, 'INGEST_EVERY_HOURS=6: 8 pulls in 48 hourly firings')
  const dFail = await simulate(undefined, 12, new Set([2]))
  assert(dFail.length === 5 && gaps(dFail)[1] >= 52 && gaps(dFail)[1] <= 68, `a failed second pull is retried at the next firing (about an hour later), then the 3-hour rhythm resumes: ${dFail.length} pulls in 12 firings, gaps ${gaps(dFail).map(g => g.toFixed(0)).join('/')} min`)
}

// ---------------------------------------------------------------- 8. wiring: the route, the cron script, package.json
{
  const read = rel => readFileSync(path.join(root, rel), 'utf8')
  const route = read('app/api/[[...path]]/route.js')
  const start = route.indexOf("route === '/cron/ingest-company-jobs'")
  const end = route.indexOf("route === '/cron/process-reminders'")
  const block = route.slice(start, end)
  const iAuth = block.indexOf('CRON_SECRET')
  const iMaint = block.indexOf('runHourly')
  const iGate = block.indexOf('runIfDue(')
  const iIngest = block.indexOf('ingestAll(')
  assert(start > -1 && end > start && iAuth > -1 && iMaint > iAuth && iGate > iMaint && iIngest > iGate, 'the ingestion route: CRON_SECRET check, then housekeeping, then the cadence gate, with the pull passed INTO the gate')
  assert(/pull-schedule/.test(block) && /pullSchedule\.runIfDue\(\s*\(\)\s*=>\s*companySourceService\.ingestAll\(\)\s*\)/.test(block), 'the route hands ingestAll() to pullSchedule.runIfDue() (the pull can only start through the gate)')
  assert((block.match(/ingestAll\(/g) || []).length === 1, 'there is exactly one ingestAll() call in the route and it is the gated one')
  assert(/try\s*\{[^{}]*runHourly[^{}]*\}\s*catch/.test(block), 'housekeeping still runs on EVERY hourly call, before the gate, and can never fail it')

  const constants = read('packages/config/constants.js')
  assert(/JOB_PULL_STATE:\s*'job_pull_state'/.test(constants), 'constants.js registers JOB_PULL_STATE')
  const svcRaw = read('services/jobs/sources/pull-schedule.js')
  const svc = svcRaw.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n').replace(/\s\/\/\s.*$/gm, '') // code only: the header comment talks about deleting the document by hand
  assert(!/\bdeleteMany\b|\bdrop\(|\bdeleteOne\b|\bbulkWrite\b|\binsertOne\b/.test(svc), 'the gate\'s code never deletes anything and only ever writes with updateOne')
  assert(/COLLECTIONS\.JOB_PULL_STATE/.test(svc) && !/ingested_company_jobs|INGESTED_COMPANY_JOBS|COMPANY_SOURCE_SYNC_STATE/.test(svc), 'the gate reads and writes only its own collection')
  const pkg = JSON.parse(read('package.json'))
  assert(pkg.scripts['test:job-pull-schedule'] === 'node tests/jobs/job-pull-schedule.mjs', 'package.json has test:job-pull-schedule')
}

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
