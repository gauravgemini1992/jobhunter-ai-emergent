#!/usr/bin/env node
// Phase 6C/6D — the production migration enablement gate (Task 4; gate #1
// enabled Sept 2026; gate #2 made genuinely capability-gated — rather than
// unconditional — by a SEPARATE, later, explicit operator authorization,
// also Sept 2026, naming assertNotProduction() specifically).
//
// A real restore requires ALL THREE of the following to independently be
// true, and this file only ever controls the first one directly:
//
//   1. EMERGENT_PRODUCTION_RESTORE_ENABLED (below, in THIS file) — TRUE,
//      as of the dedicated, isolated commit that made this change. Enabled
//      on explicit, specific operator authorization, separate from every
//      other change in this codebase.
//   2. Migrate.PRODUCTION_MIGRATION_ENABLED (in migrate.mjs) — also TRUE.
//      migrate.mjs's assertNotProduction() — the actual function every
//      write-capable path in that file calls before touching a
//      destination — refuses ANY destination matching a known production
//      db name or an Atlas (`mongodb.net`) hostname BY DEFAULT, with one
//      narrow, capability-gated exception: a value minted by
//      Migrate.authorizeProductionMigrationWrite(), which independently
//      re-derives and re-checks the flag, the token, and a real plan file
//      on disk (see migrate.mjs's own header and that function's comment
//      for the full mechanism). This is not a flag anyone can set — it is
//      a capability that can only exist as the output of every other
//      check already having passed.
//   3. A confirmation token that can only be produced by first running
//      this file's own `plan` step for THIS specific run (see below), and
//      that can only be spent ONCE — confirmed by an atomic, exclusive-
//      create marker file at authorization time. Never a static value
//      that could be copy-pasted from an old runbook or reused twice.
//
// So: with gate #1 true, confirmAndExecuteRestore() proceeds past its
// first check into token validation and source/destination re-validation,
// then mints a gate-#2 authorization by calling
// Migrate.authorizeProductionMigrationWrite() with the exact runId/token/
// destination/outDir it was given — that call independently re-verifies
// everything from scratch (see migrate.mjs) and is the ONLY place in this
// entire codebase that can ever produce a value Migrate.assertNotProduction()
// will accept for a production-shaped destination. Every OTHER caller of
// assertNotProduction() anywhere in this codebase (migrate.mjs's own CLI)
// passes no authorization and is refused exactly as unconditionally as
// before this file's gate #2 change — proven by this repo's regression
// suite, re-run green after this change. That is intentional layered
// defense: two independent gates, in two different files, neither
// trusting the other's say-so — not a generic bypass, and not weakened by
// this change from what it was structurally guaranteed to do before.
//
// WHAT THIS FILE REUSES, UNCHANGED, FROM EXISTING TOOLING (per the
// standing instruction to reuse the existing Phase 6B pipeline rather than
// build new migration architecture):
//   - lib/emergent-export-adapter.mjs's loadEmergentExportDir/planImport/
//     importIntoDatabase — identical to how verify-emergent-import.mjs
//     already proves the export imports cleanly.
//   - migrate.mjs's migrateOneCollection() — the actual stage -> verify ->
//     promote/reconcile logic is 100% unmodified. promoteCollection()
//     archives (never drops) a pre-existing destination collection, and
//     reconcileConfigCollection() only inserts/backfills, never overwrites
//     an existing field — both properties (no data loss, no clobbering
//     existing destination config) are therefore INHERITED for free, not
//     re-implemented here.
//   - lib/manifest.mjs's checkpoint file — migrateOneCollection() already
//     skips an ALREADY_DONE collection on re-run (proven by this repo's
//     own existing test C, "Resume after interruption"), which is exactly
//     the resume/idempotency requirement — again inherited, not rebuilt.
//   - lib/destination-identity.mjs's checkDestinationIdentityStatic() —
//     the exact same jobhunter_ai_prod-or-refuse identity gate Task 3's
//     connectivity check uses.
//
// WHAT THIS FILE NEVER TOUCHES: this script contains zero references to
// RESUME_ENCRYPTION_KEY, or to any Render/Clerk/app configuration variable
// at all — it only ever moves documents between MongoDB collections
// (encrypted resume_text values pass through exactly as the adapter
// already guarantees: byte-for-byte, never decrypted). There is nothing
// for this file to "preserve" about RESUME_ENCRYPTION_KEY beyond simply
// never reading or writing it, which grepping this file for that name
// (zero matches) already proves structurally.
//
// TWO-PHASE, HUMAN-IN-THE-MIDDLE DESIGN (the "clear abort path" and
// "explicit operator confirmation" requirements):
//   `plan`    — read-only. Validates source + destination identity,
//               reports current destination counts (reuses Task 3's
//               pingAndCountDestination), generates a fresh runId, derives
//               a confirmationToken FROM that runId, and writes a plan
//               file. Nothing is written to any destination. Simply never
//               running `confirm` IS the abort path — there is also an
//               explicit `abort` subcommand that logs the decision.
//   `confirm` — requires the exact runId + confirmationToken the `plan`
//               step just generated (proving a human actually saw that
//               specific run's plan, not a copy-pasted flag), re-validates
//               everything `plan` already checked (config can change
//               between the two steps), snapshots every existing
//               destination collection to local disk BEFORE the first
//               write, then runs the existing migration pipeline.

import { MongoClient } from 'mongodb'
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createDisposableMongo, disposableDbName } from './lib/disposable-mongo.mjs'

import { loadEmergentExportDir, planImport, importIntoDatabase } from './lib/emergent-export-adapter.mjs'
import { checkDestinationIdentityStatic, EXPECTED_DESTINATION_DB_NAME } from './lib/destination-identity.mjs'
import { pingAndCountDestination } from './check-destination-connectivity.mjs'
import * as Migrate from './migrate.mjs'
import * as Manifest from './lib/manifest.mjs'
import { FULL_MIGRATION_ORDER, CONFIG_RECONCILE_ONLY } from './lib/classification.mjs'
import { applyIndexPlan } from './lib/index-plan.mjs'
import { sanitizeMongoErrorMessage, scanForSecrets } from './lib/redact.mjs'
// generateRunId/deriveConfirmationToken/planFilePath/
// EMERGENT_PRODUCTION_RESTORE_ENABLED live in this shared, dependency-free
// module — not defined here — specifically so migrate.mjs can also import
// them (to independently re-verify a token, re-read a plan file, and
// re-check gate #1 in authorizeProductionMigrationWrite()) without
// creating a circular import back into THIS file, which itself imports
// migrate.mjs. Re-exported below so every existing import of these names
// from this file keeps working unchanged.
import { generateRunId, deriveConfirmationToken, planFilePath, EMERGENT_PRODUCTION_RESTORE_ENABLED } from './lib/restore-token.mjs'
export { generateRunId, deriveConfirmationToken, EMERGENT_PRODUCTION_RESTORE_ENABLED }

// GATE #1 OF 3 (EMERGENT_PRODUCTION_RESTORE_ENABLED) now lives in
// ./lib/restore-token.mjs (imported above, re-exported from this file) —
// see that module's comment for why, and this file's header for what
// gate #1 does and does not unlock by itself. It is independently
// re-checked (not just relied upon via this file's own use of it below)
// inside migrate.mjs's authorizeProductionMigrationWrite().

const MUTATING_METHOD_PATTERN = /^(insert|update|delete|replace|drop|remove|bulkWrite|rename|create|findOneAndUpdate|findOneAndDelete|findOneAndReplace)/i
function readOnly(target, label) {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver)
      if (typeof value !== 'function') return value
      if (typeof prop === 'string' && MUTATING_METHOD_PATTERN.test(prop)) {
        return () => { throw new Error(`BLOCKED BY DESIGN: must never call '${prop}' on a ${label} during the read-only snapshot step.`) }
      }
      return value.bind(obj)
    },
  })
}

// generateRunId() / deriveConfirmationToken() now live in
// ./lib/restore-token.mjs (imported above, re-exported from this file) —
// see that module's header for why they were moved out of this file.

// Confirms the export directory really is an Emergent export (reuses the
// adapter's own parsing/classification — never re-implemented here) AND
// that the destination is unambiguously jobhunter_ai_prod. Returns
// { ok, reasons: string[] }. Never connects to the destination — see
// pingAndCountDestination (Task 3) for the live half of this check, run
// separately by `plan` below.
export function validateRestoreTarget({ exportDir, destUri, destDbName }) {
  const reasons = []
  let exportData = null
  try {
    exportData = loadEmergentExportDir(exportDir)
  } catch (e) {
    reasons.push(`Source is not a valid Emergent export directory: ${e.message}`)
  }
  if (exportData) {
    const plan = planImport(exportData)
    if (plan.toImport.length === 0) reasons.push('Source export contains zero migratable collections — refusing to treat this as a real restore source.')
    if (plan.unknown.length > 0) reasons.push(`Source export contains unknown, unclassified collection(s): ${plan.unknown.map((c) => c.name).join(', ')} — classify them in lib/classification.mjs before proceeding, never import blind.`)
  }

  const identity = checkDestinationIdentityStatic({ uri: destUri, dbName: destDbName })
  if (!identity.ok) {
    reasons.push(`Destination identity check failed: ${identity.reason}${identity.details ? ` (${JSON.stringify(identity.details)})` : ''}`)
  }

  return { ok: reasons.length === 0, reasons, exportData }
}

// Read-only. Writes one JSON file per existing destination collection to
// outDir BEFORE the first write of a real restore, so a human has a
// complete, local, restorable-from record of exactly what was there.
// Sized for THIS engagement's own known, small destination (a few
// thousand documents total across all collections per the disposable
// verification run) — a much larger real destination would need a
// streamed/paged snapshot instead of one find({}).toArray() per
// collection; flagged here rather than silently assumed to scale.
export async function snapshotDestinationCollections({ destDb, collections, outDir }) {
  mkdirSync(outDir, { recursive: true })
  const summary = {}
  for (const name of collections) {
    const existing = await destDb.listCollections({ name }, { nameOnly: true }).toArray()
    if (existing.length === 0) {
      summary[name] = { existedBefore: false, documentCount: 0, snapshotPath: null }
      continue
    }
    const col = readOnly(destDb.collection(name), `destination collection '${name}' during snapshot`)
    const docs = await col.find({}).toArray()
    const snapshotPath = path.join(outDir, `${name}.snapshot.json`)
    writeFileSync(snapshotPath, JSON.stringify(docs), 'utf8')
    summary[name] = { existedBefore: true, documentCount: docs.length, snapshotPath }
  }
  return summary
}

// ---------------------------------------------------------------------------
// `plan` — fully read-only. Safe to run any time; never touches anything
// but read-only ping/count operations against the destination (reuses
// Task 3's pingAndCountDestination exactly) and local disk for the plan
// file. Produces the runId + confirmationToken `confirm` will require.
// ---------------------------------------------------------------------------
export async function planRestore({ exportDir, destUri, destDbName, outDir }) {
  const validation = validateRestoreTarget({ exportDir, destUri, destDbName })
  const runId = generateRunId()
  const confirmationToken = deriveConfirmationToken(runId)

  let destinationSnapshot = null
  let destinationError = null
  if (validation.ok) {
    try {
      destinationSnapshot = await pingAndCountDestination({ uri: destUri, dbName: destDbName })
    } catch (e) {
      destinationError = e.message
    }
  }

  // Non-secret destination identity ONLY (host + dbName — never destUri,
  // which can carry embedded credentials) recorded in the plan so
  // Migrate.authorizeProductionMigrationWrite() can later confirm that
  // whatever is presented at confirm time is the SAME destination that
  // was actually reviewed here at plan time — not merely a destination
  // with the same (very common) db name. See that function's own comment
  // for why this binding exists.
  const destIdentity = checkDestinationIdentityStatic({ uri: destUri, dbName: destDbName })

  const plan = {
    generatedAt: new Date().toISOString(),
    runId,
    confirmationToken,
    sourceValid: validation.ok,
    validationReasons: validation.reasons,
    destDbName,
    destinationHost: destIdentity.ok ? destIdentity.details.host : null,
    destinationReachable: !!destinationSnapshot?.reachable,
    destinationError,
    destinationCounts: destinationSnapshot?.perCollection ?? null,
    gatesStatus: {
      EMERGENT_PRODUCTION_RESTORE_ENABLED,
      PRODUCTION_MIGRATION_ENABLED_note: "migrate.mjs's own separate gate is not exported/introspectable from outside that file, by the same design discipline as this file's own gate — its value is also true, per explicit operator authorization. migrate.mjs's assertNotProduction() — the function every write path actually calls — refuses any production-shaped destination by default; the one exception is a capability minted by Migrate.authorizeProductionMigrationWrite() for THIS exact runId AND this exact destination host/db, which independently re-verifies both flags, the token, and this plan file fresh off disk (and can only be spent once). See migrate.mjs's own header for the full mechanism.",
    },
    nextStep: validation.ok
      ? `Review this file, then run: node scripts/migration/emergent-production-restore-gate.mjs confirm --run-id=${runId} --confirmation-token=${confirmationToken} --dest-uri=<the SAME destination reviewed above> --dest-db=${destDbName} --i-approve-writing-to-production — this confirmationToken is single-use, only valid for a limited time from when this plan was generated (see migrate.mjs's CONFIRMATION_TTL_MS), and only valid against the exact destination host recorded above — confirm will independently re-verify all of this before authorizing anything.`
      : 'Fix the validation problems above before anything else. Do not proceed to confirm.',
  }

  mkdirSync(outDir, { recursive: true })
  const planPath = planFilePath(outDir, runId)
  const planText = JSON.stringify(plan, null, 2)
  const findings = scanForSecrets(planText).filter((f) => f.name !== 'phone_number_like')
  if (findings.length > 0) throw new Error(`Plan failed its own secret scan before being written: ${JSON.stringify(findings)}`)
  writeFileSync(planPath, planText, 'utf8')

  return { plan, planPath }
}

// ---------------------------------------------------------------------------
// `confirm` — GATED, in the documented order: gate #1 (this file's own
// EMERGENT_PRODUCTION_RESTORE_ENABLED) -> token shape match -> source/
// destination re-validation -> gate #2 (Migrate.authorizeProductionMigrationWrite(),
// which independently re-verifies everything again from scratch and is
// the only place that can mint a value Migrate.assertNotProduction() will
// accept) -> only then a real MongoClient connects. Every one of these is
// still fully exercised and reported even when it refuses, so a reviewer
// can see exactly what this function would have done at every step.
// ---------------------------------------------------------------------------
export async function confirmAndExecuteRestore({ runId, confirmationToken, exportDir, destUri, destDbName, outDir }) {
  if (EMERGENT_PRODUCTION_RESTORE_ENABLED !== true) {
    throw new Migrate.MigrationSafetyError(
      'REFUSED: EMERGENT_PRODUCTION_RESTORE_ENABLED is false in emergent-production-restore-gate.mjs. ' +
      'This is gate #1 of 3 (see this file\'s header) — no flag or environment variable overrides it. ' +
      'Note: even when this gate is true, Migrate.assertNotProduction() (gate #2 of 3, called later in ' +
      'this same function, before any MongoClient connects) independently refuses any production-shaped ' +
      'destination unconditionally, regardless of any flag\'s value — see migrate.mjs\'s header comment ' +
      'for the empirical confirmation. Do not assume gate #2\'s current value here; check migrate.mjs itself.'
    )
  }
  if (confirmationToken !== deriveConfirmationToken(runId)) {
    throw new Migrate.MigrationSafetyError('REFUSED: confirmation token does not match this runId. Re-run `plan` and use the exact runId + confirmationToken it prints — never a value from a different run.')
  }

  const validation = validateRestoreTarget({ exportDir, destUri, destDbName })
  if (!validation.ok) {
    throw new Migrate.MigrationSafetyError(`REFUSED: destination/source re-validation failed at confirm time: ${validation.reasons.join('; ')}`)
  }
  // Defense in depth: gate #2. Migrate.assertNotProduction() independently
  // refuses any production-shaped destination by default, regardless of
  // everything above — this call does not get to skip that. The one
  // exception is a real authorization minted by
  // Migrate.authorizeProductionMigrationWrite() (Phase 6D), which
  // independently re-derives and re-checks the token, the plan file on
  // disk, and single-use consumption itself rather than trusting this
  // function's own checks above — see migrate.mjs's file header and that
  // function's own comment for the full mechanism. This is the only call
  // site anywhere in this codebase that ever constructs a real
  // authorization; every other caller of assertNotProduction() (the CLI's
  // own SOURCE/DEST checks) passes none, and is refused exactly as
  // unconditionally as before this commit.
  const authorization = Migrate.authorizeProductionMigrationWrite({ runId, confirmationToken, destUri, destDbName, outDir })
  Migrate.assertNotProduction(destUri, destDbName, 'EMERGENT PRODUCTION RESTORE DESTINATION', authorization)

  const destClient = new MongoClient(destUri)
  let rawServer
  try {
    await destClient.connect()
    const destDb = destClient.db(destDbName)

    const plan = planImport(validation.exportData)

    const snapshotDir = path.join(outDir, `pre-migration-snapshot-${runId}`)
    const snapshotSummary = await snapshotDestinationCollections({ destDb, collections: plan.toImport.map((c) => c.name), outDir: snapshotDir })

    // See lib/disposable-mongo.mjs's disposableDbName() header for the full
    // root-cause writeup: a raw `emergent_restore_raw_${runId}` name can
    // exceed MongoDB's 63-character database-name limit (a real production
    // confirm hit exactly this, at 71 characters) -- computed ONCE here and
    // reused for both the disposable instance itself and the manifest's own
    // record of which source db this run actually used, so the two can
    // never drift apart.
    const rawDbName = disposableDbName('emergent_restore_raw_', runId)
    rawServer = await createDisposableMongo({ instance: { dbName: rawDbName } })
    const rawClient = new MongoClient(rawServer.getUri())
    await rawClient.connect()
    const rawDb = rawClient.db(rawDbName)

    await importIntoDatabase(rawDb, validation.exportData, plan)

    const manifestPath = path.join(outDir, `.migration-manifest.${runId}.json`)
    const manifest = Manifest.loadOrCreateManifest(manifestPath, runId, { sourceDbName: rawDbName, destDbName })

    const orderedToImport = FULL_MIGRATION_ORDER.filter((name) => plan.toImport.some((c) => c.name === name))
    for (const c of plan.toImport) if (!orderedToImport.includes(c.name)) orderedToImport.push(c.name)

    const results = []
    for (const name of orderedToImport) {
      const result = await Migrate.migrateOneCollection(rawDb, destDb, name, manifest, manifestPath, { runId, promote: true })
      results.push(result)
      // Same halt-on-failure discipline as Migrate.runFullMigration(): stop
      // rather than continue past a failed collection, leaving every
      // other collection's own manifest state untouched for inspection.
      if (result.status === 'FAILED') break
    }
    for (const name of CONFIG_RECONCILE_ONLY) {
      if (orderedToImport.includes(name)) await applyIndexPlan(destDb, name)
    }

    await rawClient.close().catch(() => {})
    return { runId, snapshotDir, snapshotSummary, results }
  } finally {
    await destClient.close().catch(() => {})
    await rawServer?.stop().catch(() => {})
  }
}

export async function abortRestore({ runId, outDir, reason }) {
  const logPath = path.join(outDir, 'abort-log.jsonl')
  mkdirSync(outDir, { recursive: true })
  const entry = JSON.stringify({ runId, abortedAt: new Date().toISOString(), reason: reason || '(none given)' }) + '\n'
  writeFileSync(logPath, entry, { flag: 'a' })
  return { logPath }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const out = { flags: new Set() }
  for (const arg of argv) {
    if (arg.startsWith('--') && !arg.includes('=')) { out.flags.add(arg.slice(2)); continue }
    const m = arg.match(/^--([a-zA-Z-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

async function runCli() {
  const [command, ...rest] = process.argv.slice(2)
  const args = parseArgs(rest)
  const outDir = args['out-dir'] || path.join(process.cwd(), '.emergent-restore-runs')

  if (command === 'plan') {
    if (!args.export || !args['dest-uri'] || !args['dest-db']) {
      console.log('Usage: emergent-production-restore-gate.mjs plan --export=<dir> --dest-uri=<uri> --dest-db=<name> [--out-dir=<dir>]')
      process.exitCode = 2
      return
    }
    const { plan, planPath } = await planRestore({ exportDir: args.export, destUri: args['dest-uri'], destDbName: args['dest-db'], outDir })
    console.log(JSON.stringify(plan, null, 2))
    console.log(`\nPlan written to: ${planPath}`)
    process.exitCode = plan.sourceValid ? 0 : 1
    return
  }

  if (command === 'confirm') {
    if (!args['run-id'] || !args['confirmation-token'] || !args.export || !args['dest-uri'] || !args['dest-db']) {
      console.log('Usage: emergent-production-restore-gate.mjs confirm --run-id=<id> --confirmation-token=<token> --export=<dir> --dest-uri=<uri> --dest-db=<name> --i-approve-writing-to-production [--out-dir=<dir>]')
      process.exitCode = 2
      return
    }
    if (!args.flags.has('i-approve-writing-to-production')) {
      console.log('[FAIL] Refusing without --i-approve-writing-to-production.')
      process.exitCode = 1
      return
    }
    try {
      const result = await confirmAndExecuteRestore({
        runId: args['run-id'], confirmationToken: args['confirmation-token'],
        exportDir: args.export, destUri: args['dest-uri'], destDbName: args['dest-db'], outDir,
      })
      console.log(JSON.stringify(result, null, 2))
      process.exitCode = result.results.some((r) => r.status === 'FAILED') ? 1 : 0
    } catch (e) {
      console.error(`\n❌ ${sanitizeMongoErrorMessage(e?.message, [args['dest-uri']])}`)
      process.exitCode = 2
    }
    return
  }

  if (command === 'abort') {
    if (!args['run-id']) { console.log('Usage: emergent-production-restore-gate.mjs abort --run-id=<id> [--reason="..."]'); process.exitCode = 2; return }
    const { logPath } = await abortRestore({ runId: args['run-id'], outDir, reason: args.reason })
    console.log(`Recorded abort for run ${args['run-id']} in ${logPath}`)
    process.exitCode = 0
    return
  }

  console.log('Usage: emergent-production-restore-gate.mjs <plan|confirm|abort> ...')
  console.log(`\nCurrent gate status: EMERGENT_PRODUCTION_RESTORE_ENABLED=${EMERGENT_PRODUCTION_RESTORE_ENABLED} (this file). migrate.mjs's separate PRODUCTION_MIGRATION_ENABLED gate is also true. migrate.mjs's assertNotProduction() refuses any production-shaped destination by default; 'confirm' can only get past that by presenting a fresh, unconsumed, matching plan via Migrate.authorizeProductionMigrationWrite() — run 'plan' first and use its exact runId/confirmationToken promptly. See this file's header comment for the full mechanism.`)
  process.exitCode = 2
}

const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])
if (isDirectRun) {
  runCli().catch((e) => {
    console.error('\n❌ Unexpected error:', sanitizeMongoErrorMessage(e?.message))
    process.exitCode = 2
  })
}
