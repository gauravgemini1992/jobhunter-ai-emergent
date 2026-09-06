#!/usr/bin/env node
// Phase 6B dry-run test suite for scripts/migration/migrate.mjs.
//
// Runs entirely against two disposable, ephemeral, local MongoDB instances
// (mongodb-memory-server — a real mongod binary, downloaded once, run
// locally, never reachable from outside this machine, never Atlas, never
// Emergent). No production credential, URL, or document is read anywhere
// in this file. All data is synthetic (see fixtures/build-fixtures.mjs).
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error (couldn't even start the disposable mongods).

import { MongoMemoryServer } from 'mongodb-memory-server'
import { MongoClient, ObjectId } from 'mongodb'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import * as Migrate from './migrate.mjs'
import * as Manifest from './lib/manifest.mjs'
import { checkDrift, diffIndexes } from './lib/index-plan.mjs'
import { fingerprintSample, fieldShape } from './lib/fingerprint.mjs'
import { scanForSecrets } from './lib/redact.mjs'
import { FULL_MIGRATION_ORDER, classify } from './lib/classification.mjs'
import {
  buildFixtureSet, seedFixtures, SYNTHETIC_USERS,
  withDuplicateId, withDuplicateEventId, withMissingUserId, destinationConflictDoc,
} from './fixtures/build-fixtures.mjs'

// NOTE: this test process itself owns long-lived child processes (the two
// mongod instances started below via mongodb-memory-server). Spawning the
// migrate.mjs CLI with the *synchronous* child_process APIs
// (execFileSync/spawnSync) from a process that already owns other active
// child handles was observed to hang indefinitely in this environment even
// though the spawned CLI process itself exits cleanly (confirmed by
// running the identical command directly in a shell, and via execFileSync
// from a separate, unrelated process — both completed in ~1-1.5s). The
// async execFile below avoids the deadlock by letting libuv's event loop
// interleave the CLI subprocess's I/O with the already-running mongod
// child processes instead of blocking synchronously across both.
const execFileAsync = promisify(execFile)

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MIGRATE_CLI = path.join(__dirname, 'migrate.mjs')
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-migration-test-'))

const results = []
const outputBuffer = []
const origLog = console.log
const origErr = console.error
console.log = (...a) => { outputBuffer.push(a.map(String).join(' ')); origLog(...a) }
console.error = (...a) => { outputBuffer.push(a.map(String).join(' ')); origErr(...a) }

function record(name, pass, detail) {
  results.push({ name, pass, detail: detail || '' })
  origLog(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

function manifestPathFor(label) { return path.join(TMP_DIR, `manifest-${label}.json`) }

async function freshDbPair(sourceClient, destClient, label) {
  const sourceDb = sourceClient.db(`src_${label}_${Date.now()}`)
  const destDb = destClient.db(`dryrun_${label}_${Date.now()}`) // must satisfy the disposable-name pattern
  return { sourceDb, destDb, runId: `${label}-${Date.now()}` }
}

async function main() {
  origLog('Starting two disposable, ephemeral local MongoDB instances (mongodb-memory-server)...')
  const sourceServer = await MongoMemoryServer.create({ instance: { dbName: 'source_placeholder' } })
  const destServer = await MongoMemoryServer.create({ instance: { dbName: 'dryrun_dest_placeholder' } })
  const sourceClient = new MongoClient(sourceServer.getUri())
  const destClient = new MongoClient(destServer.getUri())
  await sourceClient.connect()
  await destClient.connect()
  origLog(`Source instance: ${new URL(sourceServer.getUri()).host} (local, ephemeral, disposable)`)
  origLog(`Dest instance:   ${new URL(destServer.getUri()).host} (local, ephemeral, disposable)`)

  try {
    // =====================================================================
    // 0. Sanity: index-plan drift check, classification exhaustiveness
    // =====================================================================
    const drift = checkDrift()
    record('0. index-plan.mjs matches mongo.client.js (no drift)', drift.ok, drift.ok ? '' : `missing: ${drift.missingFromSource.join(', ')} — ${drift.note || ''}`)

    const seen = new Set()
    let noOverlap = true
    for (const step of FULL_MIGRATION_ORDER) {
      if (seen.has(step)) noOverlap = false
      seen.add(step)
    }
    record('0. FULL_MIGRATION_ORDER has no duplicate collection names', noOverlap)

    // =====================================================================
    // A. Complete migration (also covers F, G, H, I inline)
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'complete')
      const manifestPath = manifestPathFor('complete')
      const fixtures = buildFixtureSet()
      await seedFixtures(sourceDb, fixtures)

      const manifest = Manifest.newManifest(runId, { sourceDbName: sourceDb.databaseName, destDbName: destDb.databaseName })
      const results_ = await Migrate.runFullMigration(sourceDb, destDb, manifest, manifestPath, { runId })
      const anyFailed = results_.some(r => r.status === 'FAILED')
      record('A. Complete migration: every migratable collection reaches PROMOTED/RECONCILED', !anyFailed, anyFailed ? JSON.stringify(results_.filter(r => r.status === 'FAILED')) : `${results_.length} collections processed`)

      // F. _id preservation + G. application-level id preservation
      const resumeFixture = fixtures.resumes[0]
      const promotedResume = await destDb.collection('resumes').findOne({ _id: resumeFixture._id })
      record('F. Mongo _id preserved exactly through promotion', !!promotedResume && String(promotedResume._id) === String(resumeFixture._id))
      record('G. Application-level id preserved exactly through promotion', !!promotedResume && promotedResume.id === resumeFixture.id)

      // H. Encrypted-data byte preservation
      record('H. Encrypted resume text byte-identical after migration', !!promotedResume && promotedResume.encrypted_text === resumeFixture.encrypted_text)

      // I. Index reconciliation — spot check a few collections including
      // the one unique+sparse constraint in the whole schema.
      const peIndexes = await destDb.collection('payment_events').indexes()
      const peDiff = diffIndexes('payment_events', peIndexes)
      record('I. payment_events.eventId unique+sparse index created on destination', peDiff.upToDate, JSON.stringify(peDiff))
      const resumeIndexes = await destDb.collection('resumes').indexes()
      const resumeDiff = diffIndexes('resumes', resumeIndexes)
      record('I. resumes index created on destination', resumeDiff.upToDate, JSON.stringify(resumeDiff))

      // K/L. Config reconciliation — pricing_plans, including deprecated codes
      const promotedPlans = await destDb.collection('pricing_plans').find({}).toArray()
      const promotedCodes = new Set(promotedPlans.map(p => p.code))
      const allCodesPresent = [...fixtures.pricing_plans.map(p => p.code)].every(c => promotedCodes.has(c))
      record('K/L. pricing_plans reconciliation inserted all current + deprecated codes', allCodesPresent, `codes present: ${[...promotedCodes].join(',')}`)
      const pricingState = Manifest.getCollectionState(manifest, 'pricing_plans')
      record('K. pricing_plans used RECONCILED status, never PROMOTED (never rename-to-promote)', pricingState.status === Manifest.STATUS.RECONCILED)
      const fcState = Manifest.getCollectionState(manifest, 'feature_registry')
      record('K. feature_registry used RECONCILED status, never PROMOTED', fcState.status === Manifest.STATUS.RECONCILED)
      const scState = Manifest.getCollectionState(manifest, 'system_config')
      record('K. system_config used RECONCILED status, never PROMOTED', scState.status === Manifest.STATUS.RECONCILED)

      // Config carve-out: re-run reconcile after simulating a destination-set
      // razorpay_plan_id, and confirm it survives a second reconcile untouched.
      await destDb.collection('pricing_plans').updateOne({ code: 'premium_monthly' }, { $set: { razorpay_plan_id: 'plan_SYNTH_DEST_ONLY', razorpay_plan_synced_at: new Date().toISOString() } })
      const stagingNameForPricing = pricingState.stagingCollectionName
      await Migrate.reconcileConfigCollection(destDb, 'pricing_plans', stagingNameForPricing)
      const afterSecondReconcile = await destDb.collection('pricing_plans').findOne({ code: 'premium_monthly' })
      record('Carve-out: razorpay_plan_id survives a second reconcile untouched', afterSecondReconcile.razorpay_plan_id === 'plan_SYNTH_DEST_ONLY')

      // M. Staging cleanup after a complete, successful run.
      const beforeCleanupCollections = (await destDb.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name)
      const stagingBefore = beforeCleanupCollections.filter(n => n.includes('__staging_'))
      const cleanup = await Migrate.cleanupStaging(destDb, manifest, { runId, force: true })
      const afterCleanupCollections = (await destDb.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name)
      const stagingAfter = afterCleanupCollections.filter(n => n.includes('__staging_'))
      record('M. cleanup-staging removes staging collections after a successful run', stagingBefore.length > 0 && stagingAfter.length === 0, `before=${stagingBefore.length} after=${stagingAfter.length}`)
    }

    // =====================================================================
    // B, C, D. Interrupted migration / resume / retry-completed
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'interrupt')
      const manifestPath = manifestPathFor('interrupt')
      const fixtures = buildFixtureSet()
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, { sourceDbName: sourceDb.databaseName, destDbName: destDb.databaseName })

      // B. Interrupt partway through 'notifications' (6 docs: 3 users x 2).
      const interrupted = await Migrate.migrateOneCollection(sourceDb, destDb, 'notifications', manifest, manifestPath, { runId, injectFailureAfter: 2 })
      record('B. Interrupted migration: injected failure surfaces as FAILED, not a crash', interrupted.status === 'FAILED')
      const stateAfterInterrupt = Manifest.getCollectionState(manifest, 'notifications')
      record('B. Manifest records FAILED + errorCategory for the interrupted collection', stateAfterInterrupt.status === Manifest.STATUS.FAILED && !!stateAfterInterrupt.errorCategory)
      const realNotificationsExists = (await destDb.listCollections({ name: 'notifications' }, { nameOnly: true }).toArray()).length > 0
      record('B. Real "notifications" collection was never created/touched by the interrupted attempt', !realNotificationsExists)

      // C. Resume after interruption — re-run the same collection cleanly.
      const resumed = await Migrate.migrateOneCollection(sourceDb, destDb, 'notifications', manifest, manifestPath, { runId })
      record('C. Resume after interruption: re-run of the same collection succeeds', resumed.status === 'PROMOTED' || resumed.status === 'RECONCILED')
      const resumedCount = await destDb.collection('notifications').countDocuments()
      record('C. Resumed collection has the full, correct document count (no partial data from the aborted attempt)', resumedCount === fixtures.notifications.length, `expected ${fixtures.notifications.length}, got ${resumedCount}`)

      // Continue the rest of the run (simulates "process restarted, continue
      // the whole migration") — every already-PROMOTED collection (just
      // 'notifications' so far) must be skipped, not re-copied.
      const restOfRun = await Migrate.runFullMigration(sourceDb, destDb, manifest, manifestPath, { runId })
      const notificationsResult = restOfRun.find(r => r.name === 'notifications')
      record('C. Full-run resume skips the already-promoted collection (ALREADY_DONE)', notificationsResult?.status === 'ALREADY_DONE')
      const anyFailedInRest = restOfRun.some(r => r.status === 'FAILED')
      record('C. Rest of the run completes cleanly after resuming', !anyFailedInRest, anyFailedInRest ? JSON.stringify(restOfRun.filter(r => r.status === 'FAILED')) : '')

      // D. Retry an already-completed collection explicitly — must be a
      // safe no-op, never a duplicate insert or a crash.
      const beforeRetryCount = await destDb.collection('notifications').countDocuments()
      const retryResult = await Migrate.migrateOneCollection(sourceDb, destDb, 'notifications', manifest, manifestPath, { runId })
      const afterRetryCount = await destDb.collection('notifications').countDocuments()
      record('D. Retrying an already-promoted collection is a safe no-op (ALREADY_DONE, no change)', retryResult.status === 'ALREADY_DONE' && beforeRetryCount === afterRetryCount)
    }

    // =====================================================================
    // E. Duplicate detection (duplicate application-level `id` within a
    // staged collection). A duplicate native Mongo `_id` cannot be fixtured
    // at all — MongoDB itself refuses a second insert with a repeated `_id`
    // within one collection, so that case is structurally impossible to
    // reach via seeding (see build-fixtures.mjs's withDuplicateId() comment).
    // The real, reachable data-quality bug is two documents sharing the
    // same *application-level* `id` (a plain field with no database-level
    // uniqueness constraint) — that is what withDuplicateId() fixtures and
    // what verifyStagedCollection()'s DUPLICATE_APPLICATION_ID check exists
    // to catch, at verification time (staging itself succeeds, since `_id`
    // stays distinct on each document).
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'dupe')
      const manifestPath = manifestPathFor('dupe')
      const fixtures = withDuplicateId(buildFixtureSet(), 'ai_feedback')
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      const result = await Migrate.migrateOneCollection(sourceDb, destDb, 'ai_feedback', manifest, manifestPath, { runId })
      record('E. Duplicate application-level id is caught at verification, never silently promoted', result.status === 'FAILED')
      const state = Manifest.getCollectionState(manifest, 'ai_feedback')
      record('E. Duplicate-application-id collection never reaches PROMOTED', state.status !== Manifest.STATUS.PROMOTED)
    }
    {
      // Duplicate payment_events.eventId — the zero-tolerance schema case.
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'dupe-event')
      const manifestPath = manifestPathFor('dupe-event')
      const fixtures = withDuplicateEventId(buildFixtureSet())
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      const result = await Migrate.migrateOneCollection(sourceDb, destDb, 'payment_events', manifest, manifestPath, { runId })
      record('E. Duplicate payment_events.eventId is detected and blocks promotion', result.status === 'FAILED' && /DUPLICATE_EVENT_ID/.test(result.reason || ''), result.reason)
    }

    // =====================================================================
    // J. Destination conflict — a real collection already exists at the
    // target name; promotion must archive it, never silently drop it.
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'conflict')
      const manifestPath = manifestPathFor('conflict')
      const fixtures = buildFixtureSet()
      await seedFixtures(sourceDb, fixtures)
      const preExisting = destinationConflictDoc('career_profiles')
      await destDb.collection('career_profiles').insertOne(preExisting)

      const manifest = Manifest.newManifest(runId, {})
      const result = await Migrate.migrateOneCollection(sourceDb, destDb, 'career_profiles', manifest, manifestPath, { runId })
      record('J. Destination conflict: promotion still succeeds', result.status === 'PROMOTED')
      const allCollections = (await destDb.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name)
      const archived = allCollections.find(n => n.startsWith('career_profiles__archived_'))
      record('J. Pre-existing destination collection was archived (renamed), not dropped', !!archived)
      if (archived) {
        const archivedDoc = await destDb.collection(archived).findOne({ _id: preExisting._id })
        record('J. Archived collection still contains the original pre-existing document', !!archivedDoc)
      }
      const newReal = await destDb.collection('career_profiles').findOne({ _id: preExisting._id })
      record('J. The pre-existing document is gone from the real (now-promoted) collection', !newReal)
    }

    // =====================================================================
    // N. Verify-only mode — read-only, zero writes.
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'verifyonly')
      const manifestPath = manifestPathFor('verifyonly')
      const fixtures = buildFixtureSet()
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      const staged = await Migrate.migrateOneCollection(sourceDb, destDb, 'resumes', manifest, manifestPath, { runId, promote: false })
      record('N. verify-only (promote:false) leaves collection VERIFIED, not PROMOTED', staged.status === 'VERIFIED')
      const collectionsBefore = (await destDb.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name).sort()
      const verifyAgain = await Migrate.verifyStagedCollection(sourceDb, destDb, 'resumes', Manifest.getCollectionState(manifest, 'resumes').stagingCollectionName)
      const collectionsAfter = (await destDb.listCollections({}, { nameOnly: true }).toArray()).map(c => c.name).sort()
      record('N. Re-running verify makes zero additional writes (collection list unchanged)', JSON.stringify(collectionsBefore) === JSON.stringify(collectionsAfter))
      record('N. Verify-only reports pass on a clean staged collection', verifyAgain.pass, JSON.stringify(verifyAgain.issues))
    }

    // =====================================================================
    // O. Dry-run mode name-pattern gate (CLI-level, via subprocess)
    // =====================================================================
    {
      const goodDestUri = destServer.getUri()
      const badDestDbName = `not_disposable_${Date.now()}`
      const envBase = {
        ...process.env,
        SOURCE_MONGO_URL: sourceServer.getUri(), SOURCE_DB_NAME: `src_gate_${Date.now()}`,
        DEST_MONGO_URL: goodDestUri, DEST_DB_NAME: badDestDbName,
        RUN_ID: `gate-${Date.now()}`, MANIFEST_PATH: manifestPathFor('gate-bad-name'),
      }
      const rejectedBadName = await runCliExpectFailure(['dry-run'], envBase, /disposable-name pattern/)
      record('O. dry-run refuses a DEST_DB_NAME that does not match the disposable pattern', rejectedBadName)

      const envGood = { ...envBase, DEST_DB_NAME: `dryrun_gate_${Date.now()}` }
      const acceptedGoodName = await runCliExpectSuccessOrCleanFailure(['dry-run', '--i-understand-this-reads-production-data', '--i-approve-writing-to-destination'], envGood)
      record('O. dry-run accepts a properly-named disposable DEST_DB_NAME and runs', acceptedGoodName)
    }

    // =====================================================================
    // Q, R. Malformed document / unexpected-schema handling
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'malformed')
      const manifestPath = manifestPathFor('malformed')
      const fixtures = withMissingUserId(buildFixtureSet(), 'resumes')
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      const result = await Migrate.migrateOneCollection(sourceDb, destDb, 'resumes', manifest, manifestPath, { runId })
      record('Q. Document missing required userId halts the collection (fail closed)', result.status === 'FAILED' && /SCHEMA_VIOLATION/.test(result.reason || ''), result.reason)
      const partialStaging = Manifest.getCollectionState(manifest, 'resumes').stagingCollectionName
      const stagingDocCount = partialStaging ? await destDb.collection(partialStaging).countDocuments() : -1
      record('Q. Partial staging data (docs before the bad one) is left in place for inspection', stagingDocCount >= 0 && stagingDocCount < fixtures.resumes.length, `staged ${stagingDocCount} of ${fixtures.resumes.length}`)
    }
    {
      // R. Unexpected but harmless extra field must NOT block migration —
      // this is a schemaless database; only missing *required identity*
      // fields fail closed, per validateDocument()'s narrow scope.
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'extrafield')
      const manifestPath = manifestPathFor('extrafield')
      const fixtures = buildFixtureSet()
      fixtures.notifications[0].some_future_field_not_yet_known = { nested: true, value: 42 }
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      const result = await Migrate.migrateOneCollection(sourceDb, destDb, 'notifications', manifest, manifestPath, { runId })
      record('R. Unexpected extra field on a document does NOT block migration', result.status === 'PROMOTED')
      const promotedDoc = await destDb.collection('notifications').findOne({ _id: fixtures.notifications[0]._id })
      record('R. The extra field itself is preserved byte-for-byte (schemaless passthrough)', JSON.stringify(promotedDoc?.some_future_field_not_yet_known) === JSON.stringify({ nested: true, value: 42 }))
    }

    // =====================================================================
    // S. OPTIONAL telemetry collections with legitimate anonymous/no-owner
    // documents — 2026-09 follow-up fix to validateDocument()'s ownership
    // carve-outs (visits: userId-OR-anonId via ALTERNATE_OWNERSHIP_FIELDS;
    // nova_analytics_events: userId genuinely optional via the new
    // OPTIONAL_OWNERSHIP set; perf_samples: never user-owned at all, added
    // to NEVER_USER_OWNED). None of these three is reached by test A above
    // — they are OPTIONAL-bucket and are NOT part of FULL_MIGRATION_ORDER
    // (a separate, pre-existing gap noted in this file's own header on
    // that constant — runFullMigration() silently never attempts any
    // OPTIONAL-bucket collection, regardless of this fix), so each needs
    // its own direct migrateOneCollection() call to be exercised at all.
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'optional-ownership')
      const manifestPath = manifestPathFor('optional-ownership')
      const fixtures = buildFixtureSet()
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})

      // fixtures.visits has anonId but no userId (buildFixtureSet's own
      // "OPTIONAL bucket (no userId requirement)" fixture) — the exact
      // shape a real anonymous visitor's document takes.
      const visitsResult = await Migrate.migrateOneCollection(sourceDb, destDb, 'visits', manifest, manifestPath, { runId })
      record('S. visits: a document with anonId but no userId is accepted (anonymous visitor)', visitsResult.status === 'PROMOTED', JSON.stringify(visitsResult).slice(0, 200))

      const novaResult = await Migrate.migrateOneCollection(sourceDb, destDb, 'nova_analytics_events', manifest, manifestPath, { runId })
      record('S. nova_analytics_events: a document with neither userId nor anonId is accepted (anonymous beacon)', novaResult.status === 'PROMOTED', JSON.stringify(novaResult).slice(0, 200))

      const perfResult = await Migrate.migrateOneCollection(sourceDb, destDb, 'perf_samples', manifest, manifestPath, { runId })
      record('S. perf_samples: a document with no userId field at all is accepted (schema has none)', perfResult.status === 'PROMOTED', JSON.stringify(perfResult).slice(0, 200))
    }
    {
      // S (negative control). A visits document with NEITHER userId NOR
      // anonId must still fail closed — proving the fix narrowly accepts
      // "has at least one of userId/anonId", never "accepts anything".
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'optional-ownership-neg')
      const manifestPath = manifestPathFor('optional-ownership-neg')
      await sourceDb.collection('visits').insertOne({ _id: new ObjectId(), id: 'bad-visit-no-identity', path: '/synthetic-bad', createdAt: new Date().toISOString() })
      const manifest = Manifest.newManifest(runId, {})
      const result = await Migrate.migrateOneCollection(sourceDb, destDb, 'visits', manifest, manifestPath, { runId })
      record('S (negative). visits document with NEITHER userId nor anonId still fails closed', result.status === 'FAILED' && /alternate ownership fields/.test(result.reason || ''), result.reason)
    }
    {
      // S (control, cross-check). An ordinary user-owned collection with a
      // missing userId must still fail exactly as before — this fix must
      // not have loosened validation for anything beyond the three named
      // collections above. (Test Q elsewhere in this file already covers
      // 'resumes' the same way; this repeats the assertion on a different
      // collection for visibility right next to the new carve-outs.)
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'optional-ownership-control')
      const manifestPath = manifestPathFor('optional-ownership-control')
      const fixtures = withMissingUserId(buildFixtureSet(), 'notifications')
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      const result = await Migrate.migrateOneCollection(sourceDb, destDb, 'notifications', manifest, manifestPath, { runId })
      record('S (control). An ordinary user-owned collection (notifications) missing userId still fails closed', result.status === 'FAILED' && /SCHEMA_VIOLATION/.test(result.reason || ''), result.reason)
    }

    // =====================================================================
    // Failure injection: conflicting index (never silently dropped)
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'idxconflict')
      const manifestPath = manifestPathFor('idxconflict')
      const fixtures = buildFixtureSet()
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      const staged = await Migrate.migrateOneCollection(sourceDb, destDb, 'payment_events', manifest, manifestPath, { runId, promote: false })
      const stagingName = Manifest.getCollectionState(manifest, 'payment_events').stagingCollectionName
      // Promote manually (bypassing the index step) by renaming, then create
      // a CONFLICTING (non-unique) index under the same key before applying
      // the real index plan, simulating "someone already created the wrong
      // index on this collection."
      await destDb.collection(stagingName).rename('payment_events')
      await destDb.collection('payment_events').createIndex({ eventId: 1 }, { name: 'uniq_eventId', unique: false })
      const { applyIndexPlan, diffIndexes: diffFn } = await import('./lib/index-plan.mjs')
      const before = await destDb.collection('payment_events').indexes()
      const applied = await applyIndexPlan(destDb, 'payment_events')
      const after = await destDb.collection('payment_events').indexes()
      record('Failure injection: conflicting index is detected, not silently created/dropped', applied.conflicts.length > 0, JSON.stringify(applied.conflicts))
      record('Failure injection: the pre-existing (wrong) index definition is left untouched', JSON.stringify(before.find(i => i.name === 'uniq_eventId')) === JSON.stringify(after.find(i => i.name === 'uniq_eventId')))
    }

    // =====================================================================
    // Failure injection: interrupted staging promotion (staging vanishes
    // between verify and promote — e.g. an operator error or a crash that
    // left things inconsistent). Must fail loudly, never corrupt.
    // =====================================================================
    {
      const { sourceDb, destDb, runId } = await freshDbPair(sourceClient, destClient, 'vanishstage')
      const manifestPath = manifestPathFor('vanishstage')
      const fixtures = buildFixtureSet()
      await seedFixtures(sourceDb, fixtures)
      const manifest = Manifest.newManifest(runId, {})
      await Migrate.migrateOneCollection(sourceDb, destDb, 'audit_logs', manifest, manifestPath, { runId, promote: false })
      const stagingName = Manifest.getCollectionState(manifest, 'audit_logs').stagingCollectionName
      await destDb.collection(stagingName).drop() // simulate the staging data vanishing
      let threw = false
      try { await Migrate.promoteCollection(destDb, 'audit_logs', stagingName) } catch { threw = true }
      record('Failure injection: promotion of a vanished staging collection fails loudly, not silently', threw)
      const realExists = (await destDb.listCollections({ name: 'audit_logs' }, { nameOnly: true }).toArray()).length > 0
      record('Failure injection: no real "audit_logs" collection was created from the failed promotion', !realExists)
    }

    // =====================================================================
    // Failure injection: unavailable destination / unavailable source
    // =====================================================================
    {
      const unreachableUri = 'mongodb://127.0.0.1:1/' // nothing listens on port 1
      const env = {
        ...process.env,
        SOURCE_MONGO_URL: sourceServer.getUri(), SOURCE_DB_NAME: `src_unreach_${Date.now()}`,
        DEST_MONGO_URL: unreachableUri, DEST_DB_NAME: `dryrun_unreach_${Date.now()}`,
        RUN_ID: `unreach-dest-${Date.now()}`, MANIFEST_PATH: manifestPathFor('unreach-dest'),
      }
      const failedCleanly = await runCliExpectFailure(['dry-run', '--i-understand-this-reads-production-data', '--i-approve-writing-to-destination'], env, null, 20000)
      record('Failure injection: unavailable destination fails cleanly (no hang, non-zero exit)', failedCleanly)
    }
    {
      const unreachableUri = 'mongodb://127.0.0.1:1/'
      const env = {
        ...process.env,
        SOURCE_MONGO_URL: unreachableUri, SOURCE_DB_NAME: `src_unreach2_${Date.now()}`,
        DEST_MONGO_URL: destServer.getUri(), DEST_DB_NAME: `dryrun_unreach2_${Date.now()}`,
        RUN_ID: `unreach-src-${Date.now()}`, MANIFEST_PATH: manifestPathFor('unreach-src'),
      }
      const failedCleanly = await runCliExpectFailure(['dry-run', '--i-understand-this-reads-production-data', '--i-approve-writing-to-destination'], env, null, 20000)
      record('Failure injection: unavailable source fails cleanly (no hang, non-zero exit)', failedCleanly)
    }

    // =====================================================================
    // Production safety gates (structural, CLI-level)
    // =====================================================================
    {
      const env = {
        ...process.env,
        SOURCE_MONGO_URL: sourceServer.getUri(), SOURCE_DB_NAME: `src_prodgate_${Date.now()}`,
        DEST_MONGO_URL: destServer.getUri(), DEST_DB_NAME: 'jobhunter_ai_prod', // the REAL prod name, but pointed at our disposable local mongod — harmless even if the gate somehow failed
        RUN_ID: `prodgate-${Date.now()}`, MANIFEST_PATH: manifestPathFor('prodgate-name'),
      }
      const refused = await runCliExpectFailure(['stage', '--collection=resumes', '--i-understand-this-reads-production-data', '--i-approve-writing-to-destination'], env, /refuses any production-shaped destination unconditionally/)
      record('Production gate: DEST_DB_NAME="jobhunter_ai_prod" is refused unconditionally', refused)
    }
    {
      const env = {
        ...process.env,
        SOURCE_MONGO_URL: sourceServer.getUri(), SOURCE_DB_NAME: `src_prodgate2_${Date.now()}`,
        DEST_MONGO_URL: 'mongodb+srv://fake:fake@fake-cluster.mongodb.net/', DEST_DB_NAME: `dryrun_prodgate2_${Date.now()}`,
        RUN_ID: `prodgate2-${Date.now()}`, MANIFEST_PATH: manifestPathFor('prodgate-host'),
      }
      const refused = await runCliExpectFailure(['stage', '--collection=resumes', '--i-understand-this-reads-production-data', '--i-approve-writing-to-destination'], env, /refuses any production-shaped destination unconditionally/)
      record('Production gate: an Atlas-shaped (*.mongodb.net) DEST_MONGO_URL is refused unconditionally (never even dialed)', refused)
    }
    {
      const missingFlags = await runCliExpectFailure(['stage', '--collection=resumes'], {
        ...process.env, SOURCE_MONGO_URL: sourceServer.getUri(), SOURCE_DB_NAME: `src_flags_${Date.now()}`,
        DEST_MONGO_URL: destServer.getUri(), DEST_DB_NAME: `dryrun_flags_${Date.now()}`, RUN_ID: `flags-${Date.now()}`, MANIFEST_PATH: manifestPathFor('flags'),
      }, /require both/)
      record('Write commands are refused without both required confirmation flags', missingFlags)
    }
    {
      const identical = sourceServer.getUri()
      const sameUri = await runCliExpectFailure(['stage', '--collection=resumes', '--i-understand-this-reads-production-data', '--i-approve-writing-to-destination'], {
        ...process.env, SOURCE_MONGO_URL: identical, SOURCE_DB_NAME: 'same_db', DEST_MONGO_URL: identical, DEST_DB_NAME: 'same_db',
        RUN_ID: `sameuri-${Date.now()}`, MANIFEST_PATH: manifestPathFor('sameuri'),
      }, /byte-identical/)
      record('Anti-footgun: byte-identical SOURCE/DEST_MONGO_URL is refused', sameUri)
    }
    {
      const refused = await runCliExpectFailure(['stage', '--collection=activity', '--i-understand-this-reads-production-data', '--i-approve-writing-to-destination'], {
        ...process.env, SOURCE_MONGO_URL: sourceServer.getUri(), SOURCE_DB_NAME: `src_skip_${Date.now()}`,
        DEST_MONGO_URL: destServer.getUri(), DEST_DB_NAME: `dryrun_skip_${Date.now()}`,
        RUN_ID: `skip-${Date.now()}`, MANIFEST_PATH: manifestPathFor('skip'),
      }, /SKIP/)
      record('Classification guard: a SKIP-classified collection (activity) is refused, even with all flags', refused)
    }

    // =====================================================================
    // Security / PII / credential log scan (item P + Phase 6B section 10)
    // =====================================================================
    {
      const manifestFiles = [
        manifestPathFor('complete'), manifestPathFor('interrupt'), manifestPathFor('malformed'),
      ]
      let combined = outputBuffer.join('\n')
      for (const f of manifestFiles) {
        try { combined += '\n' + (await import('node:fs')).readFileSync(f, 'utf8') } catch { /* not all runs write every manifest */ }
      }
      const findings = scanForSecrets(combined)
      record('P. Security scan: no credentials/API keys/URIs-with-auth found in logs+manifests', findings.filter(f => f.name !== 'phone_number_like').length === 0, JSON.stringify(findings.filter(f => f.name !== 'phone_number_like')))
      const emailFindings = scanForSecrets(combined).filter(f => f.name === 'email_address')
      record('P. Security scan: any email addresses present are on reserved test domains only', emailFindings.length === 0)
    }

    // =====================================================================
    // Fingerprint module sanity (used throughout the checks above; a few
    // direct unit-level assertions for the module itself)
    // =====================================================================
    {
      const a = { userId: 'x', createdAt: new Date(), nested: { foo: 1, bar: 'y' } }
      const b = { userId: 'z', createdAt: new Date(), nested: { foo: 99, bar: 'q' } }
      record('Fingerprint: two structurally-identical documents with different values hash the same', fingerprintSample([a]).hash === fingerprintSample([b]).hash)
      const c = { userId: 'x', createdAt: new Date(), nested: { foo: 1, bar: 'y', extra: true } }
      record('Fingerprint: an added nested field changes the hash', fingerprintSample([a]).hash !== fingerprintSample([c]).hash)
      record('Fingerprint: fieldShape never includes a value, only name:type', !fieldShape({ secretValue: 'do-not-leak-this' }).some(l => l.includes('do-not-leak-this')))
    }

  } finally {
    await sourceClient.close().catch(() => {})
    await destClient.close().catch(() => {})
    await sourceServer.stop().catch(() => {})
    await destServer.stop().catch(() => {})
    rmSync(TMP_DIR, { recursive: true, force: true })
  }

  console.log = origLog
  console.error = origErr

  const passed = results.filter(r => r.pass).length
  const failed = results.filter(r => !r.pass)
  console.table(results.map(r => ({ check: r.name, result: r.pass ? 'PASS' : 'FAIL' })))
  console.log(`\n${passed}/${results.length} checks passed.`)
  if (failed.length) {
    console.error(`\n❌ FAILED CHECKS:`)
    for (const f of failed) console.error(`  - ${f.name}${f.detail ? ': ' + f.detail : ''}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All migration tool dry-run checks passed.')
  }
}

// Runs migrate.mjs as a real subprocess (so CLI parsing + process-level exit
// codes are genuinely exercised, not just the imported functions), expecting
// a non-zero exit. `expectedMessagePattern` (optional) is matched against
// combined stdout+stderr. Never throws — returns true/false.
async function runCliExpectFailure(cliArgs, env, expectedMessagePattern, timeout = 15000) {
  try {
    await execFileAsync(process.execPath, [MIGRATE_CLI, ...cliArgs], { env, timeout })
    return false // should have failed (non-zero exit) but didn't
  } catch (e) {
    const output = `${e.stdout || ''}${e.stderr || ''}`
    outputBuffer.push(output)
    if (e.signal) return false // killed by timeout — that's a hang, not a clean failure
    if (expectedMessagePattern && !expectedMessagePattern.test(output)) return false
    return typeof e.code === 'number' && e.code !== 0
  }
}

async function runCliExpectSuccessOrCleanFailure(cliArgs, env, timeout = 30000) {
  try {
    const { stdout } = await execFileAsync(process.execPath, [MIGRATE_CLI, ...cliArgs], { env, timeout })
    outputBuffer.push(String(stdout))
    return true
  } catch (e) {
    outputBuffer.push(`${e.stdout || ''}${e.stderr || ''}`)
    return false
  }
}

main().catch(e => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exit(2)
})
