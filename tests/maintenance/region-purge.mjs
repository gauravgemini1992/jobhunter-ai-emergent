#!/usr/bin/env node
// Nov 2026 -- the one-time clean-up behind "only India, Australia, the UK and the UAE for now" (services/maintenance/region-purge.js).
//
// THIS STEP DELETES DATA, so this suite is deliberately strict about what it must never do:
//   * it deletes nothing unless JOB_REGIONS_PURGE=on -- unset, empty, a typo, "dry-run" are all a counting-only dry run;
//   * it deletes only a role whose location text the rule judges 'out' -- never 'in', never 'unplaced' ("Remote", empty), never 'unknown'
//     (a name nobody could read: it may well be an Indian suburb, and a deletion cannot be undone);
//   * it stops the moment the rule looks broken (nothing kept in a big scan: a tripwire), when writes are blocked (Atlas 8000), when a batch
//     deletes nothing, at its per-run cap and at its time budget;
//   * a row rewritten between the lookup and the delete (a pull that has just refreshed it) survives;
//   * it never throws into the hourly request, and the kill switch (JOB_REGIONS=ALL) stops it too.
//
// Fully offline: the shared in-memory Mongo fake (tests/_support/fake-mongo.mjs). Nothing here touches a real database.
//
// Run with: node tests/maintenance/region-purge.mjs

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')

const savedPurge = process.env.JOB_REGIONS_PURGE
const savedRegions = process.env.JOB_REGIONS
delete process.env.JOB_REGIONS_PURGE
delete process.env.JOB_REGIONS

const { FakeDb } = await import('../_support/fake-mongo.mjs')
const { runRegionPurge, resolveRegionPurgeMode, resolveRegionPurgeSettings, REGION_PURGE_COLLECTION } = await import('../../services/maintenance/region-purge.js')
const { resolveRegionConfig } = await import('../../services/jobs/sources/job-region-policy.js')
const { createMaintenanceService } = await import('../../services/maintenance/maintenance.service.js')

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const noSleep = async () => {}
const silent = { log() {}, warn() {}, error() {} }
function recordingLog() { const lines = []; return { lines, log: (...a) => lines.push(a.join(' ')), warn: (...a) => lines.push('WARN ' + a.join(' ')), error: (...a) => lines.push('ERROR ' + a.join(' ')) } }

const DEFAULT = resolveRegionConfig({})
const IN_LOCS = ['Pune', 'Bengaluru, Karnataka, India', 'London', 'Sydney, NSW', 'Dubai', 'Remote - India', 'Hybrid - Bengaluru', 'Manchester, UK', 'Melbourne', 'Abu Dhabi, UAE']
const OUT_LOCS = ['Austin, TX', 'Dublin, Ireland', 'Remote - USA', 'London, Ontario', 'Indiana', 'Perth Amboy, NJ', 'Berlin', 'Singapore', 'Toronto, Canada', 'San Francisco, CA']
const UNPLACED_LOCS = ['Remote', 'Worldwide', 'Not specified', '']
const UNKNOWN_LOCS = ['Corporate Park Phase 2', '2 Locations', 'Building 5, Tech Park']
const STATUSES = ['live', 'live', 'stale', 'closed']

// n documents following `pattern` (an array of 'in' | 'out' | 'unplaced' | 'unknown', repeated). Each gets a distinct id, a status and a location of its kind.
function makeStore(n, pattern = ['in', 'out', 'out', 'unplaced', 'out', 'unknown']) {
  const pools = { in: IN_LOCS, out: OUT_LOCS, unplaced: UNPLACED_LOCS, unknown: UNKNOWN_LOCS }
  const counters = { in: 0, out: 0, unplaced: 0, unknown: 0 }
  const docs = []
  for (let i = 0; i < n; i++) {
    const kind = pattern[i % pattern.length]
    const pool = pools[kind]
    const location = pool[counters[kind]++ % pool.length]
    docs.push({ _id: `r${i}`, kind, location, status: STATUSES[i % STATUSES.length], title: `Role ${i}` })
  }
  return docs
}
const dbOf = docs => new FakeDb({ [REGION_PURGE_COLLECTION]: docs })
const colOf = db => db.collection(REGION_PURGE_COLLECTION)
const remaining = db => colOf(db).docs
const idsOfKind = (docs, kind) => new Set(docs.filter(d => d.kind === kind).map(d => d._id))

// ------------------------------------------------------------------------------------------------ 1. settings
for (const raw of [undefined, null, '', ' ', 'banana', 'maybe', 'dry-run', 'dry', 'DRY-RUN', 'onn', 'enable', 'delete', 'yes please']) {
  assert(resolveRegionPurgeMode(raw) === 'dry-run', `JOB_REGIONS_PURGE=${JSON.stringify(raw)} is a dry run (it must never delete by accident)`)
}
for (const raw of ['on', 'ON', ' On ', '1', 'true', 'TRUE', 'yes']) assert(resolveRegionPurgeMode(raw) === 'on', `JOB_REGIONS_PURGE=${JSON.stringify(raw)} deletes`)
for (const raw of ['off', 'OFF', '0', 'false', 'no', 'disabled']) assert(resolveRegionPurgeMode(raw) === 'off', `JOB_REGIONS_PURGE=${JSON.stringify(raw)} does nothing`)
{
  const d = resolveRegionPurgeSettings({})
  assert(d.mode === 'dry-run' && d.maxPerRun === 6000 && d.timeBudgetMs === 8000, 'defaults: dry run, 6000 deletes per run, 8 s')
  const s = (k, v) => resolveRegionPurgeSettings({ [k]: v })
  assert(s('JOB_REGIONS_PURGE_MAX_PER_RUN', '50').maxPerRun === 100 && s('JOB_REGIONS_PURGE_MAX_PER_RUN', '99999').maxPerRun === 20000, 'the per-run cap is clamped into 100..20000')
  assert(s('JOB_REGIONS_PURGE_MAX_PER_RUN', 'abc').maxPerRun === 6000 && s('JOB_REGIONS_PURGE_MAX_PER_RUN', '0').maxPerRun === 6000 && s('JOB_REGIONS_PURGE_MAX_PER_RUN', '-5').maxPerRun === 6000, 'an unreadable, zero or negative cap falls back to the default (it can neither disable nor unbound the cap)')
  assert(s('JOB_REGIONS_PURGE_MAX_PER_RUN', '250.7').maxPerRun === 250, 'a fractional cap is rounded down')
  assert(s('JOB_REGIONS_PURGE_TIME_BUDGET_MS', '10').timeBudgetMs === 1000 && s('JOB_REGIONS_PURGE_TIME_BUDGET_MS', '999999').timeBudgetMs === 30000 && s('JOB_REGIONS_PURGE_TIME_BUDGET_MS', 'x').timeBudgetMs === 8000, 'the time box is clamped into 1 s..30 s, unreadable -> 8 s')
  assert(resolveRegionPurgeSettings({ JOB_REGIONS_PURGE: 'on' }).mode === 'on' && resolveRegionPurgeSettings(undefined).mode === 'dry-run' && resolveRegionPurgeSettings(null).maxPerRun === 6000, 'settings are read from the environment object, missing environment is the default')
}

// ------------------------------------------------------------------------------------------------ 2. the default is a dry run
{
  const docs = makeStore(1500) // 750 of them are out of region: more than one default batch (500), so a dry run that wrongly queued deletes would flush
  const db = dbOf(docs)
  const L = recordingLog()
  const res = await runRegionPurge({ db, log: L, sleep: noSleep }) // no mode given and JOB_REGIONS_PURGE unset
  const col = colOf(db)
  assert(res.mode === 'dry-run', 'with no mode given and the setting unset the run is a dry run')
  assert(remaining(db).length === 1500 && !col.calls.some(c => c.op === 'deleteMany'), 'a dry run deletes nothing and does not even send a delete (even with more roles to delete than one batch)')
  const expectOut = docs.filter(d => d.kind === 'out').length
  assert(res.scanned === 1500 && res.out === expectOut && res.wouldDelete === expectOut && res.deleted === 0, `a dry run counts what it WOULD delete (${res.wouldDelete} of ${res.scanned})`)
  assert(res.in === docs.filter(d => d.kind === 'in').length && res.unplaced === docs.filter(d => d.kind === 'unplaced').length && res.unknown === docs.filter(d => d.kind === 'unknown').length, 'it reports how many roles are in, unplaced and unknown too')
  assert(res.complete === true && res.tripwire === false && res.capped === false && res.blocked === false && !res.error, 'a dry run over the whole store is complete')
  assert(res.rule === 'IN,AU,GB,AE', 'the summary names the rule')
  assert(L.lines.length === 1 && L.lines[0].startsWith('[region-purge] {') && /dry run: nothing was deleted; \d+ of 1500 scanned roles are in other countries/.test(L.lines[0]) && /JOB_REGIONS_PURGE=on/.test(L.lines[0]), 'one log line with the counts and how to switch it on')
  const f = col.calls.find(c => c.op === 'find')
  assert(f && same(f.filter, {}) && same(f.options.projection, { _id: 1, location: 1 }), 'it reads only _id and location of each role (a cheap scan)')
}

// ------------------------------------------------------------------------------------------------ 3. off / rule off: nothing is even read
{
  const db = dbOf(makeStore(50))
  const res = await runRegionPurge({ db, mode: 'off', log: silent })
  assert(res.skipped === 'off' && res.scanned === 0 && colOf(db).calls.length === 0, 'mode off: skipped, the database is not touched')
  const res2 = await runRegionPurge({ db, mode: 'on', config: resolveRegionConfig({ JOB_REGIONS: 'ALL' }), log: silent })
  assert(res2.skipped === 'region_rule_off' && res2.rule === 'off' && colOf(db).calls.length === 0 && remaining(db).length === 50, 'the region rule switched off (JOB_REGIONS=ALL, the kill switch) also stops the purge: nothing read, nothing deleted')
}

// ------------------------------------------------------------------------------------------------ 4. on: deletes only what the rule judges 'out'
{
  const docs = makeStore(1200)
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', batchSize: 100, log: silent, sleep: noSleep })
  const left = remaining(db)
  const outIds = idsOfKind(docs, 'out')
  assert(res.deleted === outIds.size && res.complete === true && !res.error, `mode on deleted all ${outIds.size} roles of other countries in one complete run`)
  assert(left.every(d => !outIds.has(d._id)), 'no out-of-region role is left')
  const keepKinds = new Set(left.map(d => d.kind))
  assert(left.length === 1200 - outIds.size && !keepKinds.has('out'), `${left.length} roles are left: every in, unplaced and unknown role`)
  assert(['in', 'unplaced', 'unknown'].every(k => idsOfKind(docs, k).size === left.filter(d => d.kind === k).length), 'each kept kind is untouched: not one in, unplaced or unknown role was deleted')
  const deletes = colOf(db).calls.filter(c => c.op === 'deleteMany')
  assert(deletes.length === Math.ceil(outIds.size / 100), `deletes went out in batches of 100 (${deletes.length} calls)`)
  assert(deletes.every(c => Array.isArray(c.filter._id?.$in) && c.filter._id.$in.length >= 1 && c.filter._id.$in.length <= 100 && Array.isArray(c.filter.location?.$in)), 'every delete names explicit _id values AND their location texts')
  assert(deletes.every(c => Object.keys(c.filter).sort().join() === '_id,location'), 'a delete filter is never wider than the two lists')
  const live = docs.filter(d => d.kind === 'out')
  assert(['live', 'stale', 'closed'].every(s => live.some(d => d.status === s)), 'the out-of-region roles of every status (live, stale, closed) were in the store')
  assert(!left.some(d => d.kind === 'out'), 'roles of every status went: a live role of another country is exactly what this is for')
}
{
  // look-alikes and borderline texts: the decision is the classifier's, but none of these may ever be deleted
  const keepers = ['London', 'Hybrid - Bengaluru', 'Remote', '', 'Worldwide', 'Corporate Park Phase 2', '2 Locations', 'Pune, MH, India; Remote', 'Mumbai / Remote (US)', 'Remote (APAC)', 'Remote - EMEA']
  const goners = ['Austin, TX', 'Indiana', 'London, Ontario', 'Perth Amboy, NJ', 'Dublin', 'USA / Remote', 'Remote - Europe']
  const docs = [
    ...keepers.map((location, i) => ({ _id: `k${i}`, location })),
    { _id: 'k-missing' }, { _id: 'k-null', location: null },
    ...goners.map((location, i) => ({ _id: `g${i}`, location })),
  ]
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', log: silent, sleep: noSleep })
  const left = new Set(remaining(db).map(d => d._id))
  assert(keepers.every((_, i) => left.has(`k${i}`)) && left.has('k-missing') && left.has('k-null'), 'texts that are in, unplaced, unknown, empty, missing or null survive')
  assert(goners.every((_, i) => !left.has(`g${i}`)) && res.deleted === goners.length, `the ${goners.length} out-of-region look-alikes are deleted, nothing else`)
}

// ------------------------------------------------------------------------------------------------ 5. the tripwire: a broken rule must not empty the store
{
  const docs = makeStore(1300, ['out'])
  const db = dbOf(docs)
  const L = recordingLog()
  const res = await runRegionPurge({ db, mode: 'on', log: L, sleep: noSleep })
  assert(res.tripwire === true && res.deleted === 0 && remaining(db).length === 1300 && res.complete === false, 'a store of 1,300 roles in which nothing at all is kept: the tripwire fires and nothing is deleted')
  assert(!colOf(db).calls.some(c => c.op === 'deleteMany'), 'not even a delete is sent')
  assert(/TRIPWIRE/.test(L.lines[0]) && /not one scanned role was judged in/.test(L.lines[0]), 'the log line says why')
  const dry = await runRegionPurge({ db: dbOf(docs), mode: 'dry-run', log: L, sleep: noSleep })
  assert(dry.tripwire === true && dry.wouldDelete === 1300 && /TRIPWIRE/.test(L.lines[1]), 'a dry run flags the broken rule too, so the log read before switching the purge on already shows it')
}
{
  const docs = makeStore(400, ['out'])
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', log: silent, sleep: noSleep })
  assert(res.deleted === 0 && remaining(db).length === 400 && res.tripwire === false, 'a tiny store that keeps nothing deletes nothing on so little evidence (and is not a tripwire)')
}
{
  // The oldest rows of a store can all belong to one country. 1,500 leading roles of other countries must not fool the tripwire as long as the
  // scan then finds a role the rule keeps.
  const lead = makeStore(1500, ['out'])
  const tail = makeStore(40, ['in', 'out']).map(d => ({ ...d, _id: 't' + d._id }))
  const docs = [...lead, ...tail]
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', log: silent, sleep: noSleep, batchSize: 200 })
  const left = remaining(db)
  assert(res.tripwire === false && res.deleted === 1520 && left.length === 20 && left.every(d => d.kind === 'in'), '1,500 leading out-of-region rows followed by a kept role: the purge proceeds and deletes all 1,520 (not stuck on the first 1,000 rows)')
}
{
  // ... but a run that is holding as many roles as it may delete per run and still has kept none stops.
  const docs = makeStore(700, ['out'])
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', maxPerRun: 100, log: silent, sleep: noSleep })
  assert(res.tripwire === true && res.deleted === 0 && remaining(db).length === 700, 'holding as many roles to delete as one run may delete, with none kept: tripwire, nothing deleted')
}

{
  // Review (5 Nov 2026): roles that name no place, or a place nobody can read, are no proof that the rule can tell the four countries from the rest.
  // A broken word list would look exactly like this store: everything with a place is out or unknown, and only "Remote" and empty are left.
  const docs = makeStore(1300, ['out', 'out', 'unplaced', 'unknown'])
  const db = dbOf(docs)
  const L = recordingLog()
  const res = await runRegionPurge({ db, mode: 'on', log: L, sleep: noSleep })
  assert(res.in === 0 && res.unplaced > 0 && res.unknown > 0 && res.out > 0, 'the store holds roles of other countries, "Remote", unreadable places and not one role of the four countries')
  assert(res.tripwire === true && res.deleted === 0 && remaining(db).length === 1300 && res.complete === false, 'TRIPWIRE: with not one role judged in, nothing is deleted (roles that name no place, or an unreadable one, are no proof that the rule works)')
  assert(!colOf(db).calls.some(c => c.op === 'deleteMany') && /TRIPWIRE/.test(L.lines[0]) && /judged in/.test(L.lines[0]), 'not even a delete is sent, and the log line says why')
  const dry = await runRegionPurge({ db: dbOf(docs), mode: 'dry-run', log: silent })
  assert(dry.tripwire === true && dry.wouldDelete === res.out, 'a dry run over the same store flags it too')
  // the same store with ONE role of the four countries in it: the rule has proved that it tells them apart
  const withOne = [...docs, { _id: 'the-one', kind: 'in', location: 'Pune' }]
  const db2 = dbOf(withOne)
  const res2 = await runRegionPurge({ db: db2, mode: 'on', log: silent, sleep: noSleep })
  assert(res2.tripwire === false && res2.deleted === res.out && remaining(db2).length === 1301 - res.out, 'one role judged in is enough: the purge then deletes every role of another country (and nothing else)')
}
{
  // The roles held back until a kept one turns up are deleted in slices of one batch, with the pause between them, not in one huge call.
  const lead = makeStore(1500, ['out'])
  const tail = makeStore(40, ['in', 'out']).map(d => ({ ...d, _id: 't' + d._id }))
  const db = dbOf([...lead, ...tail])
  const sleeps = []
  const res = await runRegionPurge({ db, mode: 'on', batchSize: 200, pauseMs: 7, log: silent, sleep: async ms => { sleeps.push(ms) } })
  const deletes = colOf(db).calls.filter(c => c.op === 'deleteMany')
  const largest = Math.max(...deletes.map(c => c.filter._id.$in.length))
  assert(res.deleted === 1520 && res.complete === true, 'all 1,520 roles of other countries are deleted')
  assert(largest <= 200 && deletes.length >= 8, `in slices of at most 200 ids, never in one call (${deletes.length} deletes, the largest names ${largest} ids)`)
  assert(sleeps.length >= deletes.length - 1 && sleeps.every(ms => ms === 7), `with the pause between slices (${sleeps.length} pauses of 7 ms)`)
}
{
  // ... and the slices obey the time box: a run that is out of time stops between two slices, drops what is left, and says so.
  const lead = makeStore(1500, ['out'])
  const tail = makeStore(40, ['in', 'out']).map(d => ({ ...d, _id: 't' + d._id }))
  const db = dbOf([...lead, ...tail])
  let t = 0
  const res = await runRegionPurge({ db, mode: 'on', batchSize: 200, pauseMs: 1, timeBudgetMs: 2500, clock: () => t, sleep: async () => { t += 1000 }, log: silent })
  assert(res.timeBudgetExhausted === true && res.complete === false && res.deleted === 600, `three slices fit in the time box (2.5 s, each pause costs 1 s); the run then stops (deleted ${res.deleted})`)
  assert(remaining(db).length === 1540 - 600, 'the roles it did not get to are all still there (the next hourly run takes them)')
  const res2 = await runRegionPurge({ db, mode: 'on', batchSize: 200, pauseMs: 1, log: silent, sleep: noSleep })
  assert(res2.complete === true && remaining(db).every(d => d.kind === 'in'), 'and the next run finishes the job')
}

{
  // The time box also covers the LAST flush: here the whole store is read within the time box (nothing is deleted while the scan is still waiting
  // for a role judged in), and it is the final flush that runs out of time. It must say so, or "complete" would claim a finished job.
  const docs = [...makeStore(500, ['out']), { _id: 'the-one', kind: 'in', location: 'Pune' }]
  const db = dbOf(docs)
  let t = 0
  const res = await runRegionPurge({ db, mode: 'on', batchSize: 100, pauseMs: 1, timeBudgetMs: 2500, clock: () => t, sleep: async () => { t += 1000 }, log: silent })
  assert(res.scanned === 501 && res.deleted === 300, `the scan itself fits in the time box; the final flush deletes three slices and stops (deleted ${res.deleted})`)
  assert(res.timeBudgetExhausted === true && res.complete === false, 'the final flush says it ran out of time, and the run is NOT complete')
  assert(remaining(db).length === 501 - 300, 'the other 200 roles are still there for the next run')
}
{
  // A store with no role of another country and none of the four countries either (only "Remote" and unreadable places) has nothing to delete:
  // that is a finished job, not a broken rule.
  const docs = makeStore(1300, ['unplaced', 'unknown'])
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', log: silent, sleep: noSleep })
  assert(res.in === 0 && res.out === 0 && res.scanned === 1300 && res.tripwire === false && res.complete === true && res.deleted === 0, 'a big store with nothing to delete (no role judged out) is complete, not a tripwire')
}
{
  // The hold limit is exact: a run may hold as many roles as it may delete in one run, never one more.
  const hundred = [...makeStore(100, ['out']), { _id: 'the-one', kind: 'in', location: 'Pune' }]
  const dbA = dbOf(hundred)
  const a = await runRegionPurge({ db: dbA, mode: 'on', maxPerRun: 100, log: silent, sleep: noSleep })
  assert(a.tripwire === false && a.deleted === 100 && remaining(dbA).length === 1 && a.complete === true, 'exactly as many roles held as one run may delete, then a role judged in: they all go')
  const hundredAndOne = [...makeStore(101, ['out']), { _id: 'the-one', kind: 'in', location: 'Pune' }]
  const dbB = dbOf(hundredAndOne)
  const b = await runRegionPurge({ db: dbB, mode: 'on', maxPerRun: 100, log: silent, sleep: noSleep })
  assert(b.tripwire === true && b.deleted === 0 && remaining(dbB).length === 102, 'one more than that, with the first role judged in still to come: tripwire, nothing deleted (a run never deletes more than its cap)')
}

// ------------------------------------------------------------------------------------------------ 6. the per-run cap
{
  const docs = makeStore(400, ['in', 'out', 'out', 'out']) // 100 in, 300 out
  const db = dbOf(docs)
  const runs = []
  for (let i = 0; i < 6 && !(runs.at(-1)?.complete && runs.at(-1)?.out === 0); i++) {
    runs.push(await runRegionPurge({ db, mode: 'on', maxPerRun: 100, batchSize: 40, log: silent, sleep: noSleep }))
  }
  assert(runs[0].deleted === 100 && runs[0].capped === true && runs[0].complete === false, 'run 1: stops at exactly 100 deletes and says it was capped')
  assert(runs[1].deleted === 100 && runs[1].capped === true, 'run 2: the next 100')
  assert(runs[2].deleted === 100 && runs[2].capped === false && runs[2].complete === true, 'run 3: the last 100, complete')
  assert(remaining(db).length === 100 && remaining(db).every(d => d.kind === 'in'), 'after the third run only the 100 roles of the four countries are left')
  assert(runs[3] && runs[3].deleted === 0 && runs[3].out === 0 && runs[3].complete === true, 'a further run has nothing to do and is complete')
}

// ------------------------------------------------------------------------------------------------ 7. the time box
{
  const docs = makeStore(400, ['in', 'out', 'out', 'out'])
  const db = dbOf(docs)
  let t = 0
  const clock = () => t++ // one tick per call: the start, then one check per scanned role
  const res = await runRegionPurge({ db, mode: 'on', timeBudgetMs: 50, clock, batchSize: 500, log: silent, sleep: noSleep })
  const firstFifty = docs.slice(0, 50)
  const wantDeleted = firstFifty.filter(d => d.kind === 'out').length
  assert(res.timeBudgetExhausted === true && res.complete === false && res.scanned === 50, 'a run past its time box stops scanning (here after 50 roles) and says so')
  assert(res.deleted === wantDeleted && remaining(db).length === 400 - wantDeleted, `it still deletes what it had already judged (${wantDeleted}) and nothing it had not read`)
  assert(firstFifty.filter(d => d.kind === 'out').every(d => !remaining(db).some(r => r._id === d._id)) && docs.slice(50).every(d => remaining(db).some(r => r._id === d._id)), 'every role after the cut is still there')
}

{
  // Full batches are deleted WHILE the scan goes on, not all at the end: a run that is stopped by its time box has already deleted every full batch,
  // and only the last part-batch waits for the final flush.
  const docs = [{ _id: 'the-one', kind: 'in', location: 'Pune' }, ...makeStore(2000, ['out'])]
  const db = dbOf(docs)
  let t = 0
  const clock = () => t++ // the start, then one check per scanned role
  const res = await runRegionPurge({ db, mode: 'on', timeBudgetMs: 700, clock, batchSize: 500, pauseMs: 1, log: silent, sleep: noSleep })
  assert(res.timeBudgetExhausted === true && res.scanned === 700 && res.deleted === 699, `the scan stops after 700 roles and every role judged out before that is deleted (${res.deleted} of the 699 seen), the first 500 of them during the scan`)
  const deletes = colOf(db).calls.filter(c => c.op === 'deleteMany')
  assert(deletes.length === 2 && deletes[0].filter._id.$in.length === 500 && deletes[1].filter._id.$in.length === 199, 'in two deletes: a full batch of 500 as soon as it was full, then the 199 that were left at the end')
}

// ------------------------------------------------------------------------------------------------ 8. a blocked cluster, a stalled batch, a refreshed row
{
  for (const err of [Object.assign(new Error('boom'), { code: 8000 }), new Error('you are over your space quota'), new Error('Writes are blocked for this cluster')]) {
    const docs = makeStore(600)
    const db = dbOf(docs)
    colOf(db).failNext = { op: 'deleteMany', error: err }
    const res = await runRegionPurge({ db, mode: 'on', batchSize: 50, log: silent, sleep: noSleep })
    assert(res.blocked === true && res.error === 'writes_blocked' && res.complete === false && res.deleted === 0, `a write-blocked cluster (${err.code ?? err.message}) stops the run at once and says so`)
    assert(colOf(db).calls.filter(c => c.op === 'deleteMany').length === 1 && remaining(db).length === 600, 'only one delete was attempted and nothing was lost')
  }
  const docs = makeStore(600)
  const db = dbOf(docs)
  colOf(db).failNext = { op: 'deleteMany', error: new Error('network down '.repeat(50)) }
  const res = await runRegionPurge({ db, mode: 'on', batchSize: 50, log: silent, sleep: noSleep })
  assert(res.blocked === false && typeof res.error === 'string' && res.error.length <= 200 && res.complete === false, 'any other database error is reported in the summary (cut to 200 characters), never thrown')
}
{
  // a pull rewrote EVERY row of the batch between the lookup and the delete: the delete matches nothing and the run stops
  const docs = makeStore(600)
  const db = dbOf(docs)
  const col = colOf(db)
  const real = col.deleteMany.bind(col)
  col.deleteMany = async filter => {
    for (const d of col.docs) if (filter._id.$in.includes(d._id)) d.location = 'Mumbai'
    return real(filter)
  }
  const res = await runRegionPurge({ db, mode: 'on', batchSize: 50, log: silent, sleep: noSleep })
  assert(res.deleted === 0 && /stalled/.test(res.error || '') && res.complete === false, 'a batch that deleted nothing stops the run ("stalled")')
  assert(remaining(db).length === 600 && remaining(db).filter(d => d.location === 'Mumbai').length >= 1, 'the refreshed rows are all still there')
}
{
  // ... and when only SOME rows were rewritten, those survive and the rest of the batch goes
  const docs = makeStore(600)
  const db = dbOf(docs)
  const col = colOf(db)
  const real = col.deleteMany.bind(col)
  let rewrittenId = null
  col.deleteMany = async filter => {
    if (!rewrittenId) { rewrittenId = filter._id.$in[0]; col.docs.find(d => d._id === rewrittenId).location = 'Hyderabad, Telangana, India' }
    return real(filter)
  }
  const res = await runRegionPurge({ db, mode: 'on', batchSize: 100, log: silent, sleep: noSleep })
  const survivor = remaining(db).find(d => d._id === rewrittenId)
  const outCount = docs.filter(d => d.kind === 'out').length
  assert(survivor && survivor.location === 'Hyderabad, Telangana, India', 'a role whose location changed between the lookup and the delete (a pull has just refreshed it) survives')
  assert(res.deleted === outCount - 1 && res.complete === true, `every other role of the batch is deleted (${res.deleted} of ${outCount}), and the run completes`)
}

// ------------------------------------------------------------------------------------------------ 9. what the summary and the log carry
{
  const unknowns = ['Alpha Park', 'Alpha Park', 'Beta Park', 'Gamma Park', 'Delta Park', 'Epsilon Park', 'Zeta Park', 'Eta Park', 'Alpha Park', 'Q'.repeat(90)]
  const docs = [
    ...makeStore(30, ['in', 'out']),
    ...unknowns.map((location, i) => ({ _id: `u${i}`, kind: 'unknown', location })),
  ]
  const db = dbOf(docs)
  const L = recordingLog()
  const res = await runRegionPurge({ db, mode: 'dry-run', log: L })
  assert(res.unknown === unknowns.length && res.unknownSamples.length === 5, 'at most five unreadable location texts are listed')
  assert(new Set(res.unknownSamples).size === 5 && res.unknownSamples[0] === 'Alpha Park', 'the samples are distinct and in the order seen')
  const db2 = dbOf([...makeStore(30, ['in', 'out']), { _id: 'long', kind: 'unknown', location: 'Q'.repeat(90) }])
  const res2 = await runRegionPurge({ db: db2, mode: 'dry-run', log: silent })
  assert(res2.unknownSamples.length === 1 && res2.unknownSamples[0].length === 60, 'a long unreadable text is cut to 60 characters')
  assert(!/\bkind\b/.test(L.lines[0]) && !/Role \d/.test(L.lines[0]) && L.lines[0].length < 1500, 'the log line carries counts and a few samples, never role titles or ids')
}
{
  const throwingLog = { log() { throw new Error('log sink is down') }, warn() {}, error() {} }
  let threw = null
  let res = null
  try { res = await runRegionPurge({ db: dbOf(makeStore(100)), mode: 'on', log: throwingLog, sleep: noSleep }) } catch (e) { threw = e }
  assert(!threw && res && res.deleted > 0, 'a failing log sink never fails the run')
}

{
  // up to eight distinct texts of roles judged OUT are listed, so the log read before switching the purge on shows what would go
  const outTexts = Array.from({ length: 60 }, (_, i) => `Springfield ${i}, TX`)
  const docs = [{ _id: 'in1', location: 'Pune' }, { _id: 'un1', location: 'Alpha Park' }, { _id: 'pl1', location: 'Remote' }, ...outTexts.map((location, i) => ({ _id: `o${i}`, location })), ...outTexts.map((location, i) => ({ _id: `d${i}`, location }))]
  const L = recordingLog()
  const res = await runRegionPurge({ db: dbOf(docs), mode: 'dry-run', log: L })
  assert(Array.isArray(res.outSamples) && res.outSamples.length === 8 && new Set(res.outSamples).size === 8 && res.outSamples.every(t => outTexts.includes(t)), 'eight DISTINCT texts of roles judged out are listed (not Pune, not Remote, not the unreadable one)')
  const reversed = await runRegionPurge({ db: dbOf([...docs].reverse()), mode: 'dry-run', log: silent })
  assert(same([...res.outSamples].sort(), [...reversed.outSamples].sort()), 'the same eight come out whatever the order of the store (a fair picture, not "the first eight rows")')
  const different = await runRegionPurge({ db: dbOf([...docs.slice(0, 3), ...Array.from({ length: 60 }, (_, i) => ({ _id: `x${i}`, location: `Riverside ${i}, NJ` }))]), mode: 'dry-run', log: silent })
  assert(different.outSamples.length === 8 && different.outSamples.every(t => /^Riverside \d+, NJ$/.test(t)), 'and they follow the store')
  assert(L.lines[0].includes(res.outSamples[0]) && L.lines[0].includes('"outSamples"'), 'the log line carries them')
  const onRes = await runRegionPurge({ db: dbOf(docs), mode: 'on', log: silent, sleep: noSleep })
  assert(onRes.outSamples.length === 8 && same(onRes.outSamples, res.outSamples), 'a run that deletes lists the same samples as the dry run over the same store')
  const few = await runRegionPurge({ db: dbOf([{ _id: 'a', location: 'Pune' }, { _id: 'b', location: 'Austin, TX' }, { _id: 'c', location: 'Austin, TX' }, { _id: 'd', location: 'Berlin' }]), mode: 'dry-run', log: silent })
  assert(same([...few.outSamples].sort(), ['Austin, TX', 'Berlin']), 'fewer than eight distinct texts: all of them, once each')
  const longOne = await runRegionPurge({ db: dbOf([{ _id: 'a', location: 'Pune' }, { _id: 'b', location: `Austin, TX ${'x'.repeat(100)}` }]), mode: 'dry-run', log: silent })
  assert(longOne.outSamples.length === 1 && longOne.outSamples[0].length === 60, 'a long text is cut to 60 characters')
  const none = await runRegionPurge({ db: dbOf([{ _id: 'a', location: 'Pune' }, { _id: 'b', location: 'Remote' }]), mode: 'dry-run', log: silent })
  assert(same(none.outSamples, []), 'nothing out: an empty list')
}

// ------------------------------------------------------------------------------------------------ 10. it never throws
{
  let threw = null
  let a, b, c, d
  try {
    a = await runRegionPurge({ db: null, mode: 'on', log: silent })
    b = await runRegionPurge({ db: undefined, mode: 'dry-run', log: silent })
    c = await runRegionPurge({ db: { collection() { throw new Error('no such collection') } }, mode: 'on', log: silent })
    const failing = dbOf(makeStore(10))
    colOf(failing).failNext = { op: 'find', error: new Error('cursor died') }
    d = await runRegionPurge({ db: failing, mode: 'on', log: silent })
  } catch (e) { threw = e }
  assert(!threw, `a missing, broken or failing database never makes the purge throw${threw ? ': ' + threw.message : ''}`)
  assert(a?.error && b?.error && c?.error === 'no such collection' && d?.error === 'cursor died' && [a, b, c, d].every(r => r.deleted === 0 && r.complete === false), 'each of them is reported as an error in the summary and nothing is deleted')
}

// ------------------------------------------------------------------------------------------------ 11. it follows the settings
{
  const docs = [
    { _id: 'a', location: 'London' }, { _id: 'b', location: 'Pune' }, { _id: 'c', location: 'Dubai' }, { _id: 'd', location: 'Sydney' },
    { _id: 'e', location: 'Remote' }, { _id: 'f', location: 'Austin, TX' },
  ]
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', config: resolveRegionConfig({ JOB_REGIONS: 'IN' }), log: silent, sleep: noSleep })
  const left = remaining(db).map(d => d._id).sort().join()
  assert(res.rule === 'IN' && left === 'b,e' && res.deleted === 4, 'with only India allowed London, Dubai, Sydney and Austin go; Pune and "Remote" stay')
}
{
  const docs = [{ _id: 'a', location: 'Pune' }, { _id: 'b', location: 'Remote' }, { _id: 'c', location: '' }, { _id: 'd', location: 'Austin, TX' }, { _id: 'e', location: 'Corporate Park Phase 2' }]
  const db = dbOf(docs)
  const res = await runRegionPurge({ db, mode: 'on', config: resolveRegionConfig({ JOB_REGIONS_KEEP_UNPLACED: 'off' }), log: silent, sleep: noSleep })
  assert(remaining(db).map(d => d._id).sort().join() === 'a,b,c,e' && res.deleted === 1, 'even with keep-unplaced switched off the purge deletes only roles that name a foreign place ("Remote" and empty are left to age out)')
}

// ------------------------------------------------------------------------------------------------ 12. inside the hourly maintenance
{
  const env = base => ({ DB_USAGE_REPORT: 'off', RETENTION_SWEEP: 'off', ...base })
  const mk = (docs, e) => {
    const db = dbOf(docs)
    return { db, svc: createMaintenanceService({ getDb: async () => db, env: env(e), log: silent, sleep: noSleep }) }
  }
  const docs = makeStore(600)
  const outCount = docs.filter(d => d.kind === 'out').length

  let { db, svc } = mk(docs, {})
  let res = await svc.runHourly()
  assert(res.ok === true && res.regionPurge?.mode === 'dry-run' && res.regionPurge.wouldDelete === outCount && res.regionPurge.deleted === 0 && remaining(db).length === 600, 'runHourly with nothing set runs the purge as a dry run: counted, nothing deleted')

  ;({ db, svc } = mk(docs, { JOB_REGIONS_PURGE: 'on' }))
  res = await svc.runHourly()
  assert(res.regionPurge?.mode === 'on' && res.regionPurge.deleted === outCount && remaining(db).length === 600 - outCount, 'runHourly with JOB_REGIONS_PURGE=on deletes the roles of other countries')

  ;({ db, svc } = mk(docs, { JOB_REGIONS_PURGE: 'on', JOB_REGIONS: 'ALL' }))
  res = await svc.runHourly()
  assert(res.regionPurge?.skipped === 'region_rule_off' && remaining(db).length === 600, 'JOB_REGIONS=ALL (the kill switch) stops the purge even when it is switched on')

  ;({ db, svc } = mk(docs, { JOB_REGIONS_PURGE: 'on', JOB_REGIONS_PURGE_MAX_PER_RUN: '100' }))
  res = await svc.runHourly()
  assert(res.regionPurge?.capped === true && res.regionPurge.deleted === 100 && remaining(db).length === 500, 'the per-run cap setting reaches the purge (100 deletes per run)')

  ;({ db, svc } = mk(docs, { JOB_REGIONS_PURGE: 'off' }))
  res = await svc.runHourly()
  assert(res.regionPurge?.skipped === 'off' && colOf(db).calls.length === 0, 'JOB_REGIONS_PURGE=off: the purge does not even read')

  ;({ db, svc } = mk(docs, { MAINTENANCE_ENABLED: 'off', JOB_REGIONS_PURGE: 'on' }))
  res = await svc.runHourly()
  assert(res.skipped === true && remaining(db).length === 600, 'MAINTENANCE_ENABLED=off skips the whole housekeeping, the purge included')

  const broken = { collection() { throw new Error('collection exploded') } }
  const svcBroken = createMaintenanceService({ getDb: async () => broken, env: env({ JOB_REGIONS_PURGE: 'on' }), log: silent, sleep: noSleep })
  let threw = null
  try { res = await svcBroken.runHourly() } catch (e) { threw = e }
  assert(!threw && res.ok === true && res.regionPurge?.error === 'collection exploded', 'a failing purge never throws out of runHourly (the ingestion request goes on)')
}

// ------------------------------------------------------------------------------------------------ 13. what the source is allowed to do (static guard)
{
  const src = readFileSync(path.join(root, 'services/maintenance/region-purge.js'), 'utf8')
  const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
  assert((code.match(/\.deleteMany\(/g) || []).length === 1, 'region-purge.js sends deletes from exactly one place')
  assert(/deleteMany\(\{ location: \{ \$in: places \}, _id: \{ \$in: ids \} \}\)/.test(code), 'that delete names explicit ids AND their location texts')
  assert(!/\.(drop|dropIndex|insertOne|insertMany|updateOne|updateMany|bulkWrite|replaceOne|findOneAndDelete|findOneAndUpdate|deleteOne|createIndex|rename)\(/.test(code), 'region-purge.js can do nothing but find and deleteMany')
  assert(/if \(verdict !== 'out'\) continue/.test(code), "only a role whose verdict is 'out' can reach the delete list")
  assert(/mode = resolveRegionPurgeMode\(process\.env\.JOB_REGIONS_PURGE\)/.test(code), 'the default mode comes from the setting, and an unset setting is a dry run')
  const maint = readFileSync(path.join(root, 'services/maintenance/maintenance.service.js'), 'utf8')
  assert(maint.indexOf('runRetentionSweep({') > 0 && maint.indexOf('runRegionPurge({') > maint.indexOf('runRetentionSweep({'), 'the purge runs after the retention sweep (the sweep frees its space first)')
  assert(/try\s*\{\s*result\.regionPurge = await runRegionPurge\(\{[\s\S]*?\}\s*catch \(e\)/.test(maint), 'the purge call in maintenance.service.js is wrapped in try/catch')
}

if (savedPurge === undefined) delete process.env.JOB_REGIONS_PURGE; else process.env.JOB_REGIONS_PURGE = savedPurge
if (savedRegions === undefined) delete process.env.JOB_REGIONS; else process.env.JOB_REGIONS = savedRegions

console.log(failures ? `\n${failures} FAILED` : '\nall region-purge checks passed')
process.exit(failures ? 1 : 0)
