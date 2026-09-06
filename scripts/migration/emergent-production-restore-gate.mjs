#!/usr/bin/env node
// Phase 6C/6D — the production migration enablement gate (Task 4; gate
// #1 enabled per explicit, dedicated operator authorization, Sept 2026).
//
// THIS FILE ENABLING GATE #1 DOES NOT, BY ITSELF, MAKE A REAL RESTORE
// POSSIBLE. Read this whole header before reading the code — the state
// below is more layered than "flip two flags", and the layering is load-
// bearing, not decorative.
//
// A real restore requires ALL THREE of the following to independently be
// true, and this file only ever controls the first one:
//
//   1. EMERGENT_PRODUCTION_RESTORE_ENABLED (below, in THIS file) — TRUE,
//      as of the dedicated, isolated commit that made this change (see
//      git log for that commit's message and date). Enabled on explicit,
//      specific operator authorization, separate from every other change
//      in this codebase.
//   2. Migrate.PRODUCTION_MIGRATION_ENABLED (in migrate.mjs) — also TRUE
//      as of that same commit, per the same explicit authorization.
//      HOWEVER: migrate.mjs's assertNotProduction() — the actual function
//      every write-capable path in that file calls before touching a
//      destination — refuses ANY destination matching a known production
//      db name or an Atlas (`mongodb.net`) hostname UNCONDITIONALLY, in
//      its very first check, with no dependency on this flag's value at
//      all. This was confirmed empirically (a scratch copy of migrate.mjs
//      with the flag forced to `true` still threw MigrationSafetyError
//      for a jobhunter_ai_prod-shaped destination). In other words: gate
//      #2, as the code is written today, is not actually "a flag" — it is
//      a hard, unconditional stop, independent of its own documented
//      on/off flag. Making PRODUCTION_MIGRATION_ENABLED's value
//      functionally meaningful would require a further, SEPARATE,
//      deliberate change to assertNotProduction()'s own logic — a change
//      to the actual write-guard, not to a documented flag — which this
//      commit deliberately does not make. Do not assume flipping the
//      flag above changed real behavior; it did not, and this comment
//      exists so nobody has to rediscover that the hard way.
//   3. A confirmation token that can only be produced by first running
//      this file's own `plan` step for THIS specific run (see below) —
//      never a static flag that could be copy-pasted from an old runbook.
//
// So: with gate #1 now true, confirmAndExecuteRestore() proceeds past its
// first check into token validation and source/destination re-validation
// — but any destination that looks like production still hits gate #2's
// unconditional refusal in Migrate.assertNotProduction(), by design,
// regardless of any flag. That is intentional layered defense, not an
// oversight — see the smoke test file for this file, which proves this
// exact refusal-at-gate-2 behavior against a real production-shaped URI.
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

import { MongoMemoryServer } from 'mongodb-memory-server'
import { MongoClient } from 'mongodb'
import { randomBytes, createHash } from 'node:crypto'
import { writeFileSync, mkdirSync, existsSync } from 'node:fs'
import path from 'node:path'

import { loadEmergentExportDir, planImport, importIntoDatabase } from './lib/emergent-export-adapter.mjs'
import { checkDestinationIdentityStatic, EXPECTED_DESTINATION_DB_NAME } from './lib/destination-identity.mjs'
import { pingAndCountDestination } from './check-destination-connectivity.mjs'
import * as Migrate from './migrate.mjs'
import * as Manifest from './lib/manifest.mjs'
import { FULL_MIGRATION_ORDER, CONFIG_RECONCILE_ONLY } from './lib/classification.mjs'
import { applyIndexPlan } from './lib/index-plan.mjs'
import { sanitizeMongoErrorMessage, scanForSecrets } from './lib/redact.mjs'

// ---------------------------------------------------------------------------
// GATE #1 OF 3. See file header. Never read from an env var or CLI flag —
// exactly the same discipline migrate.mjs's own PRODUCTION_MIGRATION_ENABLED
// comment insists on, for the same reason: it must not be settable from
// outside this file's own source code.
//
// Set to `true` by a dedicated, isolated commit per explicit operator
// authorization (Sept 2026) — see this file's header for what this does
// and does not unlock by itself (gate #2's assertNotProduction() remains
// an unconditional, independent stop regardless of this value).
// ---------------------------------------------------------------------------
export const EMERGENT_PRODUCTION_RESTORE_ENABLED = true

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

export function generateRunId() {
  return `emergent-restore-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`
}

// Deterministic FROM the runId, but not guessable without having seen the
// `plan` step's own output — this is what makes the confirmation
// meaningful (proof a human read THIS run's plan) rather than a static
// flag that could be copy-pasted from an old runbook forever.
export function deriveConfirmationToken(runId) {
  return createHash('sha256').update(`emergent-prod-restore:${runId}`).digest('hex').slice(0, 20)
}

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

  const plan = {
    generatedAt: new Date().toISOString(),
    runId,
    confirmationToken,
    sourceValid: validation.ok,
    validationReasons: validation.reasons,
    destinationReachable: !!destinationSnapshot?.reachable,
    destinationError,
    destinationCounts: destinationSnapshot?.perCollection ?? null,
    gatesStatus: {
      EMERGENT_PRODUCTION_RESTORE_ENABLED,
      PRODUCTION_MIGRATION_ENABLED_note: "migrate.mjs's own separate gate is not exported/introspectable from outside that file, by the same design discipline as this file's own gate — as of the Sept 2026 gate-enablement commit its value is also true, per the same explicit operator authorization. That said, migrate.mjs's assertNotProduction() — the function every write path actually calls — refuses any production-shaped destination unconditionally, independent of this flag's value; see this file's own header comment for the empirical confirmation. A destination matching jobhunter_ai_prod or an Atlas hostname will still be refused at that check even with both flags true.",
    },
    nextStep: validation.ok
      ? `Review this file, then run: node scripts/migration/emergent-production-restore-gate.mjs confirm --run-id=${runId} --confirmation-token=${confirmationToken} --i-approve-writing-to-production — note this will still be refused by Migrate.assertNotProduction() for any production-shaped destination regardless of the gates above, unless that function is separately, deliberately changed.`
      : 'Fix the validation problems above before anything else. Do not proceed to confirm.',
  }

  mkdirSync(outDir, { recursive: true })
  const planPath = path.join(outDir, `plan-${runId}.json`)
  const planText = JSON.stringify(plan, null, 2)
  const findings = scanForSecrets(planText).filter((f) => f.name !== 'phone_number_like')
  if (findings.length > 0) throw new Error(`Plan failed its own secret scan before being written: ${JSON.stringify(findings)}`)
  writeFileSync(planPath, planText, 'utf8')

  return { plan, planPath }
}

// ---------------------------------------------------------------------------
// `confirm` — GATED. Every check in this function runs and is reported
// even though, today, the very first one always refuses — so a future
// reviewer can see exactly what this function would have done, without it
// ever having a path to actually do it while EMERGENT_PRODUCTION_RESTORE_
// ENABLED is false.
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
  // Defense in depth: this independently, separately refuses any
  // production-shaped destination regardless of everything above. Never
  // bypassed, never will be by this file.
  Migrate.assertNotProduction(destUri, destDbName, 'EMERGENT PRODUCTION RESTORE DESTINATION')

  const destClient = new MongoClient(destUri)
  let rawServer
  try {
    await destClient.connect()
    const destDb = destClient.db(destDbName)

    const plan = planImport(validation.exportData)

    const snapshotDir = path.join(outDir, `pre-migration-snapshot-${runId}`)
    const snapshotSummary = await snapshotDestinationCollections({ destDb, collections: plan.toImport.map((c) => c.name), outDir: snapshotDir })

    rawServer = await MongoMemoryServer.create({ instance: { dbName: `emergent_restore_raw_${runId}` } })
    const rawClient = new MongoClient(rawServer.getUri())
    await rawClient.connect()
    const rawDb = rawClient.db(`emergent_restore_raw_${runId}`)

    await importIntoDatabase(rawDb, validation.exportData, plan)

    const manifestPath = path.join(outDir, `.migration-manifest.${runId}.json`)
    const manifest = Manifest.loadOrCreateManifest(manifestPath, runId, { sourceDbName: `emergent_restore_raw_${runId}`, destDbName })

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
  console.log(`\nCurrent gate status: EMERGENT_PRODUCTION_RESTORE_ENABLED=${EMERGENT_PRODUCTION_RESTORE_ENABLED} (this file). migrate.mjs's separate PRODUCTION_MIGRATION_ENABLED gate is also true as of the same Sept 2026 authorization. Even so, migrate.mjs's assertNotProduction() unconditionally refuses any production-shaped destination regardless of either flag — see this file's header comment. 'confirm' against a real production destination will still be refused there unless that function is separately, deliberately changed.`)
  process.exitCode = 2
}

const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])
if (isDirectRun) {
  runCli().catch((e) => {
    console.error('\n❌ Unexpected error:', sanitizeMongoErrorMessage(e?.message))
    process.exitCode = 2
  })
}
