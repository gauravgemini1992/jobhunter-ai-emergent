#!/usr/bin/env node
// Release 16 -- "keep only roles posted in the last 60 days": what ingestion stores, what a role with no
// posting date is stored as, and what the read path shows.
// (services/jobs/sources/company-source.service.js + job-age-policy.js; the pure policy has its own test,
// tests/jobs/job-age-policy.mjs -- this file proves the WIRING, end to end against an in-memory Mongo.)
//
// Gaurav's rule: only LIVE roles posted in the last 60 days (he first said 30, then replaced it after
// seeing roles older than 365 days on the site). Before this release a role stayed active for ever, and a
// role the ATS gave no date for was re-stamped "posted today" on every run.
//
//   1. ingestion does not store a dated role older than the window (and counts it);
//   2. ...nor refresh one we already hold; reads hide it at once;
//   3. the window is JOB_MAX_AGE_DAYS (and an option), clamped;
//   4. an undated role is stored date_unknown: true, its posted_at only the first-seen placeholder, never
//      re-stamped; it is shown with that date flagged posted_date_estimated; judged by first_seen_at;
//   5. rows from before this release are repaired on their first touch; a real stored date is sticky;
//   6. dates are stored as canonical UTC text; a future date counts as now;
//   7. the read path (getActiveJobs) applies the window to every kind of row;
//   8. the coverage report counts a board of only-old roles as healthy.
//
// Fully offline: the ATS answer is a stubbed global.fetch, Mongo is tests/_support/fake-mongo.mjs.
// Run with: node tests/jobs/company-source-window.mjs

import { FakeDb } from '../_support/fake-mongo.mjs'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const DAY = 86400e3

const { createCompanySourceService, undatedFix } = await import('../../services/jobs/sources/company-source.service.js')

// ---------------------------------------------------------------- fixtures
const ago = d => new Date(Date.now() - d * DAY).toISOString()
const gh = (id, over = {}) => ({ id, title: `Role ${id}`, location: { name: 'Remote' }, absolute_url: `https://acme.example/${id}`, content: `<p>role ${id}</p>`, first_published: ago(3), ...over })
const serve = list => { global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: list }) }) }
const company = { company: 'Acme', domain: 'acme.example', careers_url: 'https://acme.example/careers', ats_provider: 'greenhouse', source_identifier: 'acme', ingestion_adapter: 'greenhouse', enabled: true }
const key = id => `direct:greenhouse:acme:${id}`
const makeEnv = (opts = {}) => {
  const db = new FakeDb()
  const svc = createCompanySourceService({ getDb: async () => db, log: () => {}, ...opts })
  const jobs = db.collection('ingested_company_jobs')
  const doc = id => jobs.docs.find(d => d.dedup_key === key(id))
  return { db, svc, jobs, sync: db.collection('company_source_sync_state'), doc }
}
const originalFetch = global.fetch
const savedEnv = process.env.JOB_MAX_AGE_DAYS
delete process.env.JOB_MAX_AGE_DAYS

// ---------------------------------------------------------------- 1. old roles are not stored
{
  const { svc, jobs, sync, doc } = makeEnv()
  serve([gh(1, { first_published: ago(3) }), gh(2, { first_published: ago(59) }), gh(3, { first_published: ago(61) }), gh(4, { first_published: ago(400) }), gh(5, { first_published: ago(1000) })])
  const r = await svc.ingestOne(company)
  assert(r.ok && r.jobs_on_board === 5 && r.job_count === 2 && r.jobs_skipped_too_old === 3 && r.jobs_undated === 0, 'a board of 5 roles (3 days, 59 days, 61 days, 400 days, 1000 days old): 2 are kept, 3 are skipped as too old, and the result says so')
  assert(jobs.docs.length === 2 && doc(1) && doc(2) && !doc(3) && !doc(4) && !doc(5), 'only the 3-day and the 59-day role are stored; the 61-, 400- and 1000-day-old ones never reach the database')
  assert(sync.docs[0].job_count === 2 && sync.docs[0].jobs_on_board === 5 && sync.docs[0].jobs_skipped_too_old === 3 && sync.docs[0].jobs_undated === 0, 'the sync state records kept / on the board / skipped, so coverage can tell "nothing recent" from "nothing there"')
  assert(sync.docs[0].health === 'healthy', 'the board is "healthy": its health counts what the careers page listed, not what survived the window')
  const written = jobs.calls.filter(c => c.op === 'bulkWrite').flatMap(c => c.ops)
  assert(written.length === 2, 'exactly 2 write operations were sent (nothing is written for a skipped role)')
}

// ---------------------------------------------------------------- 2. an old role we already hold is left alone, and hidden
{
  const { svc, jobs, doc } = makeEnv()
  serve([gh(1), gh(2, { first_published: ago(70) })])
  // pretend role 2 was stored earlier, back when it was still inside the window
  const T0 = ago(0.5)
  jobs.docs.push({ _id: 'x2', dedup_key: key(2), source: 'direct:greenhouse:acme', title: 'Role 2', status: 'active', posted_at: ago(70), first_seen_at: ago(40), last_seen_at: T0, last_verified_at: T0, content_hash: 'whatever' })
  await sleep(5)
  const r = await svc.ingestOne(company)
  assert(r.ok && r.jobs_skipped_too_old === 1 && r.job_count === 1, 'a role that has aged out on the board is counted as skipped')
  assert(doc(2).last_seen_at === T0 && doc(2).content_hash === 'whatever', 'and its stored row is neither refreshed nor rewritten (it is left for the retention sweep)')
  const shown = await svc.getActiveJobs({})
  assert(shown.length === 1 && shown[0].source_job_id === '1', 'the read path hides it at once, although its status is still "active"')
}

// ---------------------------------------------------------------- 3. the size of the window
{
  const a = makeEnv({ maxAgeDays: 14 })
  serve([gh(1, { first_published: ago(10) }), gh(2, { first_published: ago(20) })])
  const r = await a.svc.ingestOne(company)
  assert(r.job_count === 1 && r.jobs_skipped_too_old === 1 && a.doc(1) && !a.doc(2), 'maxAgeDays: 14 keeps the 10-day-old role and skips the 20-day-old one')

  process.env.JOB_MAX_AGE_DAYS = '30'
  const b = makeEnv()
  serve([gh(1, { first_published: ago(25) }), gh(2, { first_published: ago(35) })])
  const rb = await b.svc.ingestOne(company)
  assert(rb.job_count === 1 && b.doc(1) && !b.doc(2), 'JOB_MAX_AGE_DAYS=30 in the environment moves the window (read on every pull, no restart of the service object)')
  delete process.env.JOB_MAX_AGE_DAYS
}
// the clamp, said precisely
{
  process.env.JOB_MAX_AGE_DAYS = '3'
  const { svc, doc } = makeEnv()
  serve([gh(1, { first_published: ago(13) }), gh(2, { first_published: ago(15) })])
  await svc.ingestOne(company)
  assert(doc(1) && !doc(2), 'with JOB_MAX_AGE_DAYS=3 the window is clamped to 14 days: a 13-day-old role stays, a 15-day-old one goes')
  delete process.env.JOB_MAX_AGE_DAYS
}

// ---------------------------------------------------------------- 4. a role with no posting date
{
  const { svc, jobs, doc } = makeEnv()
  serve([gh(1), gh(2, { first_published: undefined })]) // role 2 has no date at all
  const r1 = await svc.ingestOne(company)
  const d2 = { ...doc(2) } // a copy: the stored row is updated in place by the next pulls
  assert(r1.ok && r1.jobs_undated === 1 && r1.jobs_skipped_too_old === 0 && r1.job_count === 2, 'an undated role is stored (never "too old" at first sight) and counted as undated')
  assert(d2.date_unknown === true && d2.posted_at === d2.first_seen_at && d2.first_seen_at === d2.last_seen_at, 'it carries date_unknown: true and a posted_at that is only the moment we first listed it')
  assert(doc(1).date_unknown === false, 'a dated role is flagged date_unknown: false')

  await sleep(5)
  const r2 = await svc.ingestOne(company)
  assert(r2.ok && r2.jobs_unchanged === 2 && doc(2).posted_at === d2.posted_at && doc(2).first_seen_at === d2.first_seen_at && doc(2).last_seen_at > d2.last_seen_at,
    'pull 2: its posted_at is NOT moved forward any more (it used to be re-stamped "now" on every run, so it looked posted today for ever); only last_seen_at advances')

  await sleep(5)
  await svc.ingestOne(company)
  assert(doc(2).posted_at === d2.posted_at, 'pull 3: still not re-stamped')

  const shown = await svc.getActiveJobs({})
  const s2 = shown.find(j => j.source_job_id === '2'), s1 = shown.find(j => j.source_job_id === '1')
  assert(s2.posted_date_estimated === true && s2.posted_at === d2.first_seen_at && s2.date_unknown === true, 'readers get the date we first listed it, flagged posted_date_estimated: true')
  assert(!('posted_date_estimated' in s1) && s1.posted_at === doc(1).posted_at, 'a dated role is returned untouched (no new field)')
  assert(jobs.docs.find(x => x.dedup_key === key(2)).posted_at === d2.posted_at, 'and reading never modifies the stored row')
}

// ---------------------------------------------------------------- 5. undated roles are judged by when WE first saw them
{
  const { svc, jobs } = makeEnv()
  const stored = (id, over) => jobs.docs.push({ _id: `u${id}`, dedup_key: key(id), source: 'direct:greenhouse:acme', title: `Role ${id}`, status: 'active', date_unknown: true, last_seen_at: ago(0.1), ...over })
  stored(1, { first_seen_at: ago(59), posted_at: ago(59) })
  stored(2, { first_seen_at: ago(61), posted_at: ago(61) })
  stored(3, { first_seen_at: ago(5), posted_at: ago(0.1) }) // placeholder drifted from first_seen_at: the window follows first_seen_at
  stored(4, { first_seen_at: ago(90), posted_at: ago(1) }) // posted_at looks fresh, but we have been listing it for 90 days
  const shown = (await svc.getActiveJobs({})).map(j => j.title).sort().join()
  assert(shown === 'Role 1,Role 3', 'undated roles: first listed 59 and 5 days ago are shown; first listed 61 and 90 days ago are hidden (a fresh-looking posted_at placeholder cannot keep a role alive)')
}

// ---------------------------------------------------------------- 6. rows from before this release are repaired on their first touch
{
  const { svc, jobs, doc } = makeEnv()
  serve([gh(1, { first_published: undefined })])
  await svc.ingestOne(company) // build the right hash for an undated role
  const hash = doc(1).content_hash
  jobs.docs.length = 0
  // what the OLD code left behind for an undated role: no date_unknown, posted_at re-stamped to the last run
  const lastRun = ago(0.2)
  const firstSeen = ago(40)
  jobs.docs.push({ _id: 'legacy1', dedup_key: key(1), source: 'direct:greenhouse:acme', title: 'Role 1', status: 'active', content_hash: hash, first_seen_at: firstSeen, last_seen_at: lastRun, last_verified_at: lastRun, posted_at: lastRun })
  await sleep(5)
  const r = await svc.ingestOne(company)
  const d = doc(1)
  assert(r.jobs_unchanged === 1 && d.date_unknown === true && d.posted_at === firstSeen && d.first_seen_at === firstSeen,
    'a legacy undated row (content unchanged) is repaired by the cheap touch: date_unknown becomes true and posted_at goes back to first_seen_at')
  const touch = jobs.calls.filter(c => c.op === 'bulkWrite').at(-1).ops[0].updateOne
  assert(!touch.upsert && Object.keys(touch.update.$set).sort().join() === 'date_unknown,last_seen_at,last_verified_at,posted_at,status', 'the repair rides on the touch (no upsert, no full rewrite): exactly 5 small fields')
  await sleep(5)
  await svc.ingestOne(company)
  const touch2 = jobs.calls.filter(c => c.op === 'bulkWrite').at(-1).ops[0].updateOne
  assert(Object.keys(touch2.update.$set).sort().join() === 'last_seen_at,last_verified_at,status', 'the next pull is a plain touch again: the repair happens once')
}

// the pure repair rule
{
  assert(undatedFix(undefined) === null && undatedFix(null) === null, 'undatedFix: no stored copy was read -> nothing to repair')
  assert(undatedFix({ date_unknown: false, posted_at: 'x', first_seen_at: 'y' }) === null, 'undatedFix: a REAL date stored by this release is never overwritten by an undated pull (sticky)')
  assert(undatedFix({ date_unknown: true, posted_at: 'f', first_seen_at: 'f' }) === null, 'undatedFix: a row already in shape needs nothing')
  assert(JSON.stringify(undatedFix({ date_unknown: true, posted_at: 'z', first_seen_at: 'f' })) === '{"posted_at":"f"}', 'undatedFix: a drifted placeholder goes back to first_seen_at')
  assert(JSON.stringify(undatedFix({ posted_at: 'z', first_seen_at: 'f' })) === '{"date_unknown":true,"posted_at":"f"}', 'undatedFix: a legacy row gets both')
  assert(JSON.stringify(undatedFix({ posted_at: 'z' })) === '{"date_unknown":true}' && undatedFix({ date_unknown: true, posted_at: 'z' }) === null, 'undatedFix: without first_seen_at it flags the row and never invents a date')
}

// ---------------------------------------------------------------- 6b. a real stored date is sticky; an undated role that gets a date
{
  const { svc, doc } = makeEnv()
  const real = ago(10)
  serve([gh(1, { first_published: real })])
  await svc.ingestOne(company)
  assert(doc(1).posted_at === real && doc(1).date_unknown === false, 'a dated role is stored with its real date')

  await sleep(5)
  serve([gh(1, { first_published: undefined })]) // the ATS (or a failed detail call) stops giving the date
  const r = await svc.ingestOne(company)
  assert(r.ok && r.jobs_undated === 1 && doc(1).posted_at === real && doc(1).date_unknown === false, 'sticky: a later undated pull of the same role keeps its real date and its date_unknown: false')

  const u = makeEnv()
  serve([gh(1, { first_published: undefined })])
  await u.svc.ingestOne(company)
  const placeholder = u.doc(1).posted_at
  assert(u.doc(1).date_unknown === true, 'precondition: stored as undated')
  await sleep(5)
  serve([gh(1, { first_published: ago(7) })])
  const r2 = await u.svc.ingestOne(company)
  assert(r2.jobs_rewritten === 1 && u.doc(1).date_unknown === false && u.doc(1).posted_at !== placeholder && Date.parse(u.doc(1).posted_at) < Date.now() - 6 * DAY, 'an undated role that later gets a real date becomes a dated role (date_unknown: false, the real posted_at)')
}

// ---------------------------------------------------------------- 7. dates are stored as canonical UTC text; the future counts as now
{
  const { svc, doc } = makeEnv()
  const offsetForm = new Date(Date.now() - 20 * DAY)
  const pad = n => String(n).padStart(2, '0')
  const local = new Date(offsetForm.getTime() - 4 * 3600e3) // wall clock at UTC-4
  const greenhouseStyle = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}-04:00`
  const future = new Date(Date.now() + 5 * DAY).toISOString()
  serve([gh(1, { first_published: greenhouseStyle }), gh(2, { first_published: future })])
  const r = await svc.ingestOne(company)
  assert(r.ok && r.job_count === 2 && r.jobs_skipped_too_old === 0, 'a role with an offset-form date and one with a date in the future are both kept')
  assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(doc(1).posted_at) && Math.abs(Date.parse(doc(1).posted_at) - Date.parse(greenhouseStyle)) === 0, 'the offset-form date is stored as the same instant in canonical UTC text, so text comparison against the cutoff is exact')
  assert(doc(2).posted_at === future && doc(2).date_unknown === false, 'a future date is stored as given (an employer\'s scheduled start is not a reason to hide the role)')

  // a row stored by the old code in offset form is normalised by its first touch, once
  const n = makeEnv()
  serve([gh(1, { first_published: greenhouseStyle })])
  await n.svc.ingestOne(company)
  const hash = n.doc(1).content_hash
  n.jobs.docs[0].posted_at = greenhouseStyle // as the old code stored it
  await sleep(5)
  const r2 = await n.svc.ingestOne(company)
  assert(r2.jobs_unchanged === 1 && n.doc(1).posted_at === new Date(greenhouseStyle).toISOString() && n.doc(1).content_hash === hash, 'a legacy offset-form posted_at is rewritten in canonical UTC by the cheap touch, with the content hash unchanged')
}

// ---------------------------------------------------------------- 8. the read path applies the window to every kind of row
{
  const { svc, jobs } = makeEnv()
  const row = (id, over) => jobs.docs.push({ _id: `r${id}`, dedup_key: key(id), source: 'direct:greenhouse:acme', title: `Role ${id}`, status: 'active', first_seen_at: ago(1), last_seen_at: ago(0.1), ...over })
  row(1, { posted_at: ago(2), date_unknown: false })
  row(2, { posted_at: ago(75), date_unknown: false })
  row(3, { posted_at: ago(75) })                            // legacy row, no date_unknown field
  row(4, { posted_at: ago(2) })                             // legacy row, recent
  row(5, { posted_at: null })                               // no date at all: kept (it cannot be judged old)
  row(8, { posted_at: '1970-01-01T00:00:00.000Z' })        // a "zero date" is not a date: kept, never "ancient"
  row(6, { posted_at: new Date(Date.now() + 9 * DAY).toISOString() }) // the future counts as now
  row(7, { posted_at: ago(2), status: 'stale' })            // closed
  const shown = (await svc.getActiveJobs({})).map(j => j.title).sort().join()
  assert(shown === 'Role 1,Role 4,Role 5,Role 6,Role 8', 'getActiveJobs shows recent roles (dated, legacy), keeps ones with no date, a zero date or a future date, and hides the 75-day-old ones and the closed one')
  const viaSearch = (await svc.searchActiveJobs({ query: '' })).map(j => j.title).sort().join()
  assert(viaSearch === shown, 'searchActiveJobs returns exactly the same set (through the search index)')
  const withLoc = await svc.getActiveJobs({ location: 'nowhere' })
  assert(withLoc.every(j => j.workplace_type === 'remote'), 'the location narrowing still applies after the window')
}

// ---------------------------------------------------------------- 9. kill switch (change-only writes off): the same rules, by full upserts
{
  const { svc, doc } = makeEnv({ changeOnlyWrites: false })
  serve([gh(1), gh(2, { first_published: ago(90) }), gh(3, { first_published: undefined })])
  const r = await svc.ingestOne(company)
  assert(r.job_count === 2 && r.jobs_skipped_too_old === 1 && !doc(2) && doc(3).date_unknown === true && doc(3).posted_at === doc(3).first_seen_at, 'with change-only writes off, old roles are still skipped and an undated role is still stored with a placeholder')
  const p = doc(3).posted_at
  await sleep(5)
  await svc.ingestOne(company)
  assert(doc(3).posted_at === p && doc(3).last_seen_at > p, '...and its placeholder is still not re-stamped by a full upsert')
}

// ---------------------------------------------------------------- 10. coverage: a board of only old roles is a working source
{
  const { svc } = makeEnv()
  const entry = svc.listRegistry().find(c => c.enabled && c.ingestion_adapter === 'greenhouse')
  serve([gh(1, { first_published: ago(100) }), gh(2, { first_published: ago(200) }), gh(3, { first_published: ago(300) })])
  const r = await svc.ingestOne(entry)
  assert(r.ok && r.job_count === 0 && r.jobs_on_board === 3 && r.jobs_skipped_too_old === 3, 'a company whose three listed roles are all older than the window: nothing kept, three skipped')
  const cov = await svc.coverageReport()
  const item = cov.items.find(i => i.company === entry.company)
  assert(item.health === 'healthy' && item.job_count === 0 && item.jobs_on_board === 3 && item.jobs_skipped_too_old === 3, `its coverage item is "healthy" (the board has roles), says 0 kept / 3 on the board / 3 skipped (got ${item.health})`)
  assert(cov.total_jobs_ingested >= 0 && cov.items.every(i => 'jobs_on_board' in i && 'jobs_skipped_too_old' in i), 'every coverage item carries the two new counters (0 for a company never pulled)')
}

global.fetch = originalFetch
if (savedEnv === undefined) delete process.env.JOB_MAX_AGE_DAYS; else process.env.JOB_MAX_AGE_DAYS = savedEnv
console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
