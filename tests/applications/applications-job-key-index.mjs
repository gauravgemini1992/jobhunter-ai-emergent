#!/usr/bin/env node
// Release 17 -- the `applications` duplicate-guard index, against a REAL MongoDB.
//
// THE BUG (found while building the admin Applications page, reproduced here on the server this test runs against): the guard was
// created as UNIQUE + SPARSE on { userId, job_key }. Sparse does not help a compound index whose first field always exists, so every
// application was indexed and a missing or null job_key counted as one shared value: a person could keep exactly ONE application
// without a job_key. The "Add application" form stores job_key: null, so a user's SECOND manually added application failed with
// E11000, and so did an Apply on a job that has no source/id to build a key from.
//
// THE FIX (repositories/mongo/applications-indexes.js): a unique index that is PARTIAL on job_key being a string, created under a new
// name (uniq_userId_jobKey_str), with the old index retired. This file checks, on a real server:
//   A. the bug exists with the old index (so the fix is the thing that changes the outcome)
//   B. the repair on a collection that already holds data: nothing deleted or rewritten, old index gone, new index in place
//   C. after the repair: unlimited applications without a job_key, but the same job can still never be applied to twice by one user
//      (and two different users can apply to the same job)
//   D. running it again does nothing; a brand-new database gets just the new index
//   E. the branches that depend on the server version, on a fake driver: a server that can hold both indexes (new first, then drop
//      the old), a server that cannot (drop the old, then build the new; the old one is put back if that fails), a failure that leaves
//      the old index alone, nothing to do, a driver that throws
//   F. the real applications service on the repaired collection: three manual adds, two Apply clicks on one job, one job without a key
//      twice, two users on the same job
//   G. static: the boot code calls the repair, no longer creates the old index, and the migration copy of the plan matches
//
// SAFETY: connects to NCJ_TEST_MONGO_URL (default the shared dev server mongodb://127.0.0.1:27018), uses ONE scratch database named
// ncj_i_appsidx_<random> and drops it at the end (also on failure). If no MongoDB answers within 2.5 seconds it prints SKIP and exits 0.
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/applications/applications-job-key-index.mjs

import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { MongoClient } from 'mongodb'

const MONGO_ADDRESS = process.env.NCJ_TEST_MONGO_URL || 'mongodb://127.0.0.1:27018'
const client = new MongoClient(MONGO_ADDRESS, { serverSelectionTimeoutMS: 2500 })
try {
  await client.connect()
  await client.db('admin').command({ ping: 1 })
} catch (e) {
  console.log(`SKIP: no MongoDB answered at ${MONGO_ADDRESS} (${String(e?.message || e).slice(0, 80)}). Nothing was tested.`)
  await client.close().catch(() => {})
  process.exit(0)
}

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const dbName = `ncj_i_appsidx_${randomBytes(4).toString('hex')}`
const db = client.db(dbName)
const attempt = (p) => p.then(() => 'ok').catch((e) => (e?.code === 11000 ? 'E11000' : `ERR ${e?.code || e?.message}`))
const LEGACY = { name: 'uniq_userId_jobKey' }
const NEW = 'uniq_userId_jobKey_str'

try {
  const { ensureApplicationsJobKeyIndex, ensureApplicationsIndexes, APPLICATIONS_JOB_KEY_INDEX } = await import('../../repositories/mongo/applications-indexes.js')
  const info = await client.db('admin').command({ buildInfo: 1 })
  console.log(`# MongoDB ${info.version}, scratch database ${dbName}`)
  const indexNames = async (col) => (await col.indexes().catch(() => [])).map((i) => i.name).sort()
  const legacyIndex = (col) => col.createIndex({ userId: 1, job_key: 1 }, { unique: true, sparse: true, name: LEGACY.name })

  // ================================================================ A. the bug, with the old index
  {
    const col = db.collection('apps_legacy')
    await legacyIndex(col)
    const first = await attempt(col.insertOne({ userId: 'u1', job_key: null, company: 'A' }))
    const second = await attempt(col.insertOne({ userId: 'u1', job_key: null, company: 'B' }))
    const absent = await attempt(col.insertOne({ userId: 'u1', company: 'C' }))
    assert(first === 'ok' && second === 'E11000' && absent === 'E11000', `A1: with the old unique+sparse index a user's second application without a job_key is rejected (first ${first}, second ${second}, field absent ${absent})`)
  }

  // ================================================================ B. the repair on a collection that holds data
  const apps = db.collection('applications')
  await legacyIndex(apps)
  await apps.createIndex({ userId: 1, createdAt: -1 })
  const seed = [
    { userId: 'u1', job_key: null, company: 'Manual Co', role: 'Engineer', stage: 'saved', createdAt: '2026-10-01T00:00:00.000Z' },
    { userId: 'u1', job_key: 'greenhouse:123', company: 'Acme', role: 'Backend', stage: 'preparing', createdAt: '2026-10-02T00:00:00.000Z' },
    { userId: 'u2', job_key: 'greenhouse:123', company: 'Acme', role: 'Backend', stage: 'preparing', createdAt: '2026-10-03T00:00:00.000Z' },
  ]
  await apps.insertMany(seed.map((d) => ({ ...d })))
  const before = await apps.find({}, { projection: { _id: 0 } }).sort({ createdAt: 1 }).toArray()
  const result = await ensureApplicationsJobKeyIndex(db)
  assert(['replaced_legacy_first', 'created_then_dropped_legacy'].includes(result.action), `B1: the repair reports what it did (${result.action})`)
  const names = await indexNames(apps)
  assert(!names.includes(LEGACY.name) && names.includes(NEW), `B2: the old index is gone and the new one is in place (${names.join(', ')})`)
  const spec = (await apps.indexes()).find((i) => i.name === NEW)
  assert(spec.unique === true && !spec.sparse && JSON.stringify(spec.partialFilterExpression) === JSON.stringify({ job_key: { $type: 'string' } }) && JSON.stringify(spec.key) === JSON.stringify({ userId: 1, job_key: 1 }), 'B3: the new index is unique and partial on job_key being a string (not sparse)')
  const after = await apps.find({}, { projection: { _id: 0 } }).sort({ createdAt: 1 }).toArray()
  assert(JSON.stringify(after) === JSON.stringify(before) && after.length === 3, 'B4: no document was deleted, added or rewritten by the repair')
  assert((await indexNames(apps)).includes('userId_1_createdAt_-1'), 'B5: the other index of the collection was left alone')

  // ================================================================ C. behaviour after the repair
  const m2 = await attempt(apps.insertOne({ userId: 'u1', job_key: null, company: 'Second Manual' }))
  const m3 = await attempt(apps.insertOne({ userId: 'u1', job_key: null, company: 'Third Manual' }))
  const m4 = await attempt(apps.insertOne({ userId: 'u1', company: 'Field Absent' }))
  assert(m2 === 'ok' && m3 === 'ok' && m4 === 'ok', `C1: a user can now add as many applications without a job_key as they like (${m2}, ${m3}, ${m4})`)
  const dup = await attempt(apps.insertOne({ userId: 'u1', job_key: 'greenhouse:123', company: 'Acme again' }))
  assert(dup === 'E11000', `C2: the same user still cannot get a second application for the same job (${dup})`)
  const other = await attempt(apps.insertOne({ userId: 'u3', job_key: 'greenhouse:123', company: 'Acme' }))
  const otherJob = await attempt(apps.insertOne({ userId: 'u1', job_key: 'greenhouse:456', company: 'Beta' }))
  assert(other === 'ok' && otherJob === 'ok', `C3: a different user, or a different job, is not blocked (${other}, ${otherJob})`)
  const lookup = await apps.find({ userId: 'u1', job_key: 'greenhouse:123' }).explain('queryPlanner')
  assert(JSON.stringify(lookup).includes('IXSCAN'), 'C4: the "already applied to this job?" lookup is answered from an index')

  // ================================================================ D. idempotence, and a brand-new database
  const again = await ensureApplicationsJobKeyIndex(db)
  const namesAgain = await indexNames(apps)
  assert(again.action === 'already_in_place' && JSON.stringify(namesAgain) === JSON.stringify(names), `D1: running it again changes nothing (${again.action})`)
  const fresh = client.db(`${dbName}_fresh`)
  const freshResult = await ensureApplicationsIndexes(fresh)
  const freshNames = await indexNames(fresh.collection('applications'))
  assert(freshResult.action === 'created' && freshNames.includes(NEW) && !freshNames.includes(LEGACY.name) && freshNames.includes('userId_1_createdAt_-1') && freshNames.includes('userId_1_status_1'), `D2: a brand-new database gets the new guard and the two plain indexes, never the old one (${freshNames.join(', ')})`)
  await fresh.dropDatabase()

  // ================================================================ E. the version-dependent branches, on a fake driver
  const fake = ({ present = [], createFails = [], dropFails = false } = {}) => {
    const log = []
    let indexes = present === null ? null : present.map((name) => ({ name })) // null = the collection does not exist yet
    const col = {
      async indexes() { if (indexes === null) { const e = new Error('ns does not exist'); e.code = 26; throw e } return indexes },
      async createIndex(key, options) {
        log.push(['create', options.name, options.unique, JSON.stringify(options.partialFilterExpression)])
        const fail = createFails.shift()
        if (fail) throw Object.assign(new Error(fail.message || 'boom'), { code: fail.code })
        indexes = [...(indexes || []), { name: options.name }]
        return options.name
      },
      async dropIndex(name) {
        log.push(['drop', name])
        if (dropFails) throw Object.assign(new Error('cannot drop'), { code: 27 })
        indexes = indexes.filter((i) => i.name !== name)
      },
    }
    return { db: { collection: () => col }, log, names: () => (indexes || []).map((i) => i.name) }
  }
  {
    const f = fake({ present: [LEGACY.name] })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    assert(r.action === 'created_then_dropped_legacy' && f.log.map((l) => l[0]).join(',') === 'create,drop' && f.names().join() === NEW, 'E1: a server that can hold both indexes: the new one is built first, then the old one dropped (the guard is never absent)')
  }
  for (const code of [85, 86]) {
    const f = fake({ present: [LEGACY.name], createFails: [{ code, message: 'Index already exists with a different name' }] })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    assert(r.action === 'replaced_legacy_first' && f.log.map((l) => l.join(':')).join(' | ').startsWith('create:uniq_userId_jobKey_str') && f.log.map((l) => l[0]).join(',') === 'create,drop,create' && f.names().join() === NEW, `E2: a server that refuses a second index on the same keys (code ${code}): the old one is dropped and the new one built right after`)
  }
  {
    const f = fake({ present: [LEGACY.name], createFails: [{ code: 11000, message: 'E11000 duplicate key while building the index' }] })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    assert(r.action === 'create_failed' && f.names().join() === LEGACY.name && !f.log.some((l) => l[0] === 'drop'), 'E3: any other failure to build the new index leaves the old one in place (nothing is dropped)')
  }
  {
    const f = fake({ present: [NEW, LEGACY.name] })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    assert(r.action === 'dropped_legacy' && f.log.map((l) => l[0]).join(',') === 'drop' && f.names().join() === NEW, 'E4: both present (an interrupted run): just the old one is dropped, nothing is rebuilt')
  }
  {
    const f = fake({ present: [NEW] })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    assert(r.action === 'already_in_place' && f.log.length === 0, 'E5: only the new one present: nothing is done')
  }
  {
    const f = fake({ present: null })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    assert(r.action === 'created' && f.log.map((l) => l[0]).join(',') === 'create', 'E6: the collection does not exist yet: the new index is created (which creates the collection)')
  }
  {
    const f = fake({ present: [LEGACY.name], dropFails: true })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    assert(r.action === 'failed' && f.names().includes(NEW) && f.names().includes(LEGACY.name), 'E7: a failing drop never throws out of the repair, and both guards are still in place (nothing is lost)')
    let threw = false
    try { await ensureApplicationsJobKeyIndex({ collection() { throw new Error('driver exploded') } }) } catch { threw = true }
    assert(threw === false, 'E8: whatever the driver does, the repair resolves instead of throwing (the site must keep booting)')
  }
  {
    const f = fake({ present: [LEGACY.name] })
    await ensureApplicationsJobKeyIndex(f.db)
    const createCall = f.log.find((l) => l[0] === 'create')
    assert(createCall[1] === NEW && createCall[2] === true && createCall[3] === '{"job_key":{"$type":"string"}}', 'E9: the index asked for is unique and partial on job_key being a string, under the new name')
    assert(Object.isFrozen(APPLICATIONS_JOB_KEY_INDEX) && APPLICATIONS_JOB_KEY_INDEX.name === NEW && APPLICATIONS_JOB_KEY_INDEX.legacyName === LEGACY.name, 'E10: the index spec is frozen and names both indexes')
  }
  {
    // A server that refuses two indexes on the same keys, and then cannot build the new one after the old one was dropped
    // (for instance a duplicate slipped in during those milliseconds): the old guard is put back, the collection is never left bare.
    const f = fake({ present: [LEGACY.name], createFails: [{ code: 85, message: 'Index already exists with a different name' }, { code: 11000, message: 'E11000 duplicate key while building the index' }] })
    const r = await ensureApplicationsJobKeyIndex(f.db)
    const legacyRestore = f.log[3]
    assert(r.action === 'replace_failed' && f.log.map((l) => l[0]).join(',') === 'create,drop,create,create' && legacyRestore[1] === LEGACY.name && legacyRestore[2] === true && f.names().join() === LEGACY.name, 'E11: if the new index cannot be built after the old one was dropped, the old one is put back (the guard is never left absent)')
    const g = fake({ present: [LEGACY.name], createFails: [{ code: 86, message: 'IndexKeySpecsConflict' }, { code: 11000, message: 'E11000 duplicate key' }, { code: 6, message: 'connection lost' }] })
    let threwRestore = false
    let rg
    try { rg = await ensureApplicationsJobKeyIndex(g.db) } catch { threwRestore = true }
    assert(threwRestore === false && rg.action === 'replace_failed', 'E12: even when putting the old index back fails too, the repair resolves with the failure (the next boot tries again)')
  }

  // ================================================================ F. the real applications service on the repaired collection
  // The repository reads the database through the same process-global cache mongo.client.js uses, so pointing the cache at the
  // scratch database runs the REAL service and repository against it (no boot-time seeding is started: indexed is true).
  process.env.MONGO_URL = MONGO_ADDRESS
  process.env.DB_NAME = dbName
  const svcDb = client.db(`${dbName}_svc`)
  global.__jobhunter_mongo__ = { client, db: svcDb, indexed: true }
  await ensureApplicationsIndexes(svcDb)
  const { applicationsService } = await import('../../services/applications/applications.service.js')
  const manual = []
  for (const c of ['Manual One', 'Manual Two', 'Manual Three']) manual.push(await attempt(applicationsService.create('user_a', { company: c, role: 'Engineer' })))
  assert(manual.join() === 'ok,ok,ok', `F1: the real service lets a user add three applications by hand (${manual.join()})`)
  const job = { source: 'Greenhouse', external_id: 777, title: 'Platform Engineer', company: 'Acme', url: 'https://boards.greenhouse.io/acme/jobs/777' }
  const [c1, c2] = [await applicationsService.applyToJob({ userId: 'user_a', job }), await applicationsService.applyToJob({ userId: 'user_a', job })]
  assert(c1.created === true && c2.created === false && c1.application.id === c2.application.id, 'F2: two Apply clicks on one job give one application (the second returns the first)')
  const race = await Promise.all([1, 2, 3, 4, 5].map(() => applicationsService.applyToJob({ userId: 'user_race', job: { ...job, external_id: 888 } })))
  assert(race.filter((r) => r.created).length === 1 && new Set(race.map((r) => r.application.id)).size === 1, `F3: five Apply clicks at once on one job still give exactly one application (${race.filter((r) => r.created).length} created)`)
  const other2 = await applicationsService.applyToJob({ userId: 'user_b', job })
  assert(other2.created === true && other2.application.id !== c1.application.id, 'F4: a different user applying to the same job gets their own application')
  const keyless = { title: 'Some role', company: 'No Id Ltd', url: 'https://example.com/jobs/1' }
  const k1 = await applicationsService.applyToJob({ userId: 'user_c', job: keyless })
  const k2 = await applicationsService.applyToJob({ userId: 'user_c', job: { ...keyless, title: 'Another role' } })
  assert(k1.created === true && k2.created === true && k1.application.id !== k2.application.id, 'F5: two Apply clicks on jobs that have no source/id both work (before the fix the second failed)')
  const listed = await applicationsService.list('user_a')
  assert((listed.items || listed).length === 4, `F6: the person's list holds all four applications (${(listed.items || listed).length})`)
  await svcDb.dropDatabase()

  // ================================================================ G. static: the boot code and the migration copy
  const clientSrc = readFileSync(new URL('../../repositories/mongo/mongo.client.js', import.meta.url), 'utf8')
  assert(/ensureApplicationsJobKeyIndex\(db\)/.test(clientSrc) && /from '\.\/applications-indexes\.js'/.test(clientSrc), 'G1: the boot index code calls the repair')
  assert(!/name:\s*'uniq_userId_jobKey'/.test(clientSrc) && !/sparse:\s*true,\s*name:\s*'uniq_userId_jobKey'/.test(clientSrc), 'G2: the boot code no longer creates the old sparse index')
  assert(/\['applications',\s*\[\{ userId: 1, createdAt: -1 \}, \{ userId: 1, status: 1 \}\]\]/.test(clientSrc), 'G3: the plain indexes of the collection are still created')
  const { INDEX_PLAN, checkDrift } = await import('../../scripts/migration/lib/index-plan.mjs')
  const planned = INDEX_PLAN.applications.find((s) => JSON.stringify(s.key) === JSON.stringify({ userId: 1, job_key: 1 }))
  assert(planned && planned.options.name === NEW && planned.options.unique === true && !planned.options.sparse && JSON.stringify(planned.options.partialFilterExpression) === JSON.stringify({ job_key: { $type: 'string' } }), 'G4: the migration tool\'s copy of the plan asks for the same partial index')
  assert(checkDrift().ok === true, 'G5: the migration tool\'s drift check still finds every collection in the boot code')
} catch (e) {
  failures++
  console.error(`FAIL: the test itself crashed: ${e?.stack || e}`)
} finally {
  for (const name of [dbName, `${dbName}_svc`, `${dbName}_fresh`]) { try { await client.db(name).dropDatabase() } catch { /* nothing to clean */ } }
  await client.close().catch(() => {})
}

console.log(`\napplications-job-key-index: ${passed} passed, ${failures} failed`)
if (failures > 0) process.exit(1)
process.exit(0)
