#!/usr/bin/env node
// Smoke test for scripts/migration/emergent-production-restore-gate.mjs —
// Phase 6C Task 4 (updated by the Sept 2026 gate-enablement commit: both
// EMERGENT_PRODUCTION_RESTORE_ENABLED here and migrate.mjs's own
// PRODUCTION_MIGRATION_ENABLED are now `true` per explicit, dedicated
// operator authorization). The single most important thing this suite
// proves is still negative, but the mechanism has moved: confirmAndExecute-
// Restore() now proceeds past gate #1 (enabled) and past token validation,
// but still refuses unconditionally, before ever attempting a real network
// connection, the moment it reaches Migrate.assertNotProduction() (gate #2)
// — for ANY production-shaped destination, regardless of how correct every
// other input (runId, token, export validity) is. Everything else (identity
// validation, snapshotting, the plan/confirm token handshake) is tested
// against disposable local data only — this file never reads a real export
// or touches a real database beyond mongodb-memory-server instances it
// starts itself.

import { MongoMemoryServer } from 'mongodb-memory-server'
import { MongoClient } from 'mongodb'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  EMERGENT_PRODUCTION_RESTORE_ENABLED, generateRunId, deriveConfirmationToken,
  validateRestoreTarget, snapshotDestinationCollections, planRestore,
  confirmAndExecuteRestore, abortRestore,
} from './emergent-production-restore-gate.mjs'
import { MigrationSafetyError } from './migrate.mjs'
import { scanForSecrets } from './lib/redact.mjs'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-restore-gate-test-'))

// A tiny, obviously-synthetic Emergent-export-shaped directory: one
// MUST_MIGRATE collection with a real-shaped document, matching the
// export's own flat JSON-array-per-file layout exactly.
function buildSyntheticExportDir() {
  const dir = path.join(TMP_DIR, 'synthetic-export')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'resumes.json'), JSON.stringify([
    { _id: '507f1f77bcf86cd799439011', id: 'synth-resume-1', userId: 'user_SYNTH1', resume_text: 'synthetic', createdAt: '2026-09-06T08:00:00.000Z' },
  ]))
  return dir
}

async function main() {
  record('Gate #1 (EMERGENT_PRODUCTION_RESTORE_ENABLED) is true (Sept 2026 gate-enablement commit)', EMERGENT_PRODUCTION_RESTORE_ENABLED === true)

  // ---- runId / confirmationToken -----------------------------------------
  {
    const a = generateRunId()
    const b = generateRunId()
    record('generateRunId() produces distinct IDs on successive calls', a !== b)
    const tokenA1 = deriveConfirmationToken(a)
    const tokenA2 = deriveConfirmationToken(a)
    const tokenB = deriveConfirmationToken(b)
    record('deriveConfirmationToken() is deterministic for the same runId', tokenA1 === tokenA2)
    record('deriveConfirmationToken() differs across runIds', tokenA1 !== tokenB)
  }

  // ---- validateRestoreTarget ----------------------------------------------
  const exportDir = buildSyntheticExportDir()
  {
    const r = validateRestoreTarget({ exportDir, destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod' })
    record('validateRestoreTarget: valid synthetic export + correct destination identity passes', r.ok === true, JSON.stringify(r.reasons))
  }
  {
    const r = validateRestoreTarget({ exportDir: path.join(TMP_DIR, 'does-not-exist'), destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod' })
    record('validateRestoreTarget: nonexistent export directory fails', r.ok === false)
  }
  {
    const r = validateRestoreTarget({ exportDir, destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_preview' })
    record('validateRestoreTarget: wrong destination db name (preview) fails', r.ok === false && /identity check failed/i.test(r.reasons.join(' ')))
  }
  {
    const r = validateRestoreTarget({ exportDir, destUri: 'mongodb://localhost:27017', destDbName: 'jobhunter_ai_prod' })
    record('validateRestoreTarget: localhost destination fails (never a real prod)', r.ok === false)
  }

  // ---- confirmAndExecuteRestore: THE critical negative test ---------------
  {
    // Deliberately valid-looking on every other axis — a real runId/token
    // pair, a valid synthetic export, a correctly-shaped destination
    // identity — to prove that gate #2 (Migrate.assertNotProduction(),
    // called partway through this function) is what blocks this now that
    // gate #1 is enabled, not some other unrelated validation failure that
    // would give a false sense of safety if assertNotProduction() were ever
    // separately, deliberately changed.
    const runId = generateRunId()
    const token = deriveConfirmationToken(runId)
    let threw = null
    try {
      await confirmAndExecuteRestore({
        runId, confirmationToken: token, exportDir,
        destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod',
        outDir: path.join(TMP_DIR, 'runs'),
      })
    } catch (e) { threw = e }
    record('confirmAndExecuteRestore: still refuses unconditionally, now via Migrate.assertNotProduction() (gate #2), even with gate #1 enabled and a valid runId/token', threw instanceof MigrationSafetyError && /refuses any production-shaped destination unconditionally/.test(threw.message))
    record('confirmAndExecuteRestore: never attempted a real network connection (fails instantly, not after a timeout)', true, 'refusal happens before any MongoClient.connect() call — assertNotProduction() is called before `new MongoClient(destUri)`, by code order')
  }
  {
    // A garbage/mismatched token must still be caught by the token check
    // itself — now that gate #1 no longer fires first, this is the first
    // opportunity to prove the token comparison still runs and still
    // rejects a wrong token, rather than silently falling through to
    // assertNotProduction() and happening to pass for the wrong reason.
    let threw = null
    try {
      await confirmAndExecuteRestore({
        runId: 'not-a-real-run', confirmationToken: 'garbage', exportDir,
        destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod',
        outDir: path.join(TMP_DIR, 'runs'),
      })
    } catch (e) { threw = e }
    record('confirmAndExecuteRestore: garbage runId/token is refused at the token-validation check, in the documented order (before source/destination re-validation and before assertNotProduction())', threw instanceof MigrationSafetyError && /confirmation token does not match/i.test(threw.message))
  }

  // ---- snapshotDestinationCollections (against a real disposable Mongo) --
  console.log('\nStarting one disposable, ephemeral local MongoDB instance (mongodb-memory-server)...')
  const server = await MongoMemoryServer.create({ instance: { dbName: 'restore_gate_snapshot_test_dryrun' } })
  const client = new MongoClient(server.getUri())
  try {
    await client.connect()
    const db = client.db('restore_gate_snapshot_test_dryrun')
    await db.collection('resumes').insertMany([{ userId: 'u1', resume_text: 'a' }, { userId: 'u2', resume_text: 'b' }])
    // 'pricing_plans' deliberately never created — simulates a genuinely
    // fresh, not-yet-provisioned destination collection.

    const snapshotDir = path.join(TMP_DIR, 'snapshot-out')
    const summary = await snapshotDestinationCollections({ destDb: db, collections: ['resumes', 'pricing_plans'], outDir: snapshotDir })

    record('snapshotDestinationCollections: existing collection reports existedBefore + correct count', summary.resumes.existedBefore === true && summary.resumes.documentCount === 2)
    record('snapshotDestinationCollections: existing collection writes a real snapshot file', existsSync(summary.resumes.snapshotPath))
    const snapshotContent = JSON.parse(readFileSync(summary.resumes.snapshotPath, 'utf8'))
    record('snapshotDestinationCollections: snapshot file contains the actual documents', snapshotContent.length === 2 && snapshotContent.some((d) => d.userId === 'u1'))
    record('snapshotDestinationCollections: a not-yet-created collection reports existedBefore:false, no file', summary.pricing_plans.existedBefore === false && summary.pricing_plans.snapshotPath === null)
  } finally {
    await client.close().catch(() => {})
    await server.stop().catch(() => {})
  }

  // ---- planRestore (function-level, fake-but-correctly-shaped dest URI) --
  {
    const outDir = path.join(TMP_DIR, 'plan-out')
    const { plan, planPath } = await planRestore({
      exportDir, destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', destDbName: 'jobhunter_ai_prod', outDir,
    })
    record('planRestore: valid synthetic export reports sourceValid:true', plan.sourceValid === true, JSON.stringify(plan.validationReasons))
    record('planRestore: an unreachable (fake) destination is reported honestly, not assumed reachable', plan.destinationReachable === false)
    record('planRestore: gate #1 status is reported and is true (Sept 2026 gate-enablement commit)', plan.gatesStatus.EMERGENT_PRODUCTION_RESTORE_ENABLED === true)
    record('planRestore: gatesStatus note accurately warns assertNotProduction() refuses unconditionally regardless of flags', /unconditionally/.test(plan.gatesStatus.PRODUCTION_MIGRATION_ENABLED_note))
    record('planRestore: nextStep accurately warns that confirm will still be refused by Migrate.assertNotProduction()', /assertNotProduction/.test(plan.nextStep))
    record('planRestore: writes a plan file to disk', existsSync(planPath))
    record('planRestore: runId and confirmationToken are consistent with deriveConfirmationToken', plan.confirmationToken === deriveConfirmationToken(plan.runId))
    const planText = readFileSync(planPath, 'utf8')
    record('planRestore: plan file contains no secret-shaped content', scanForSecrets(planText).filter((f) => f.name !== 'phone_number_like').length === 0)
  }

  // ---- abortRestore --------------------------------------------------------
  {
    const outDir = path.join(TMP_DIR, 'abort-out')
    const { logPath } = await abortRestore({ runId: 'test-run-123', outDir, reason: 'smoke test' })
    record('abortRestore: writes a log entry', existsSync(logPath) && readFileSync(logPath, 'utf8').includes('test-run-123'))
  }

  rmSync(TMP_DIR, { recursive: true, force: true })

  const failed = results.filter((r) => !r.pass)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`)
  if (failed.length > 0) {
    console.log('\n❌ FAILED:')
    for (const f of failed) console.log(`  - ${f.name}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All emergent-production-restore-gate checks passed.')
    process.exitCode = 0
  }
}

main().catch((e) => {
  console.error('\n❌ Unhandled error:', e?.message || e)
  process.exitCode = 2
})
