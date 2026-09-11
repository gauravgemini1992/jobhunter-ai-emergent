#!/usr/bin/env node
// Local Mac -> Atlas production restore runner. Gaurav's own machine talks
// directly to jobhunter_ai_prod; no Docker, no Render Shell, no Emergent
// involved in running this file.
//
// This is an ORCHESTRATOR, not a new migration mechanism -- same discipline
// as run-local-export-migration.mjs, which this file is a sibling of (that
// one intentionally stops after `plan`; this one adds a `verify` mode for
// checking a run's outcome afterward, but is EQUALLY incapable of writing to
// production itself). Every real step below is a direct call into, or a
// subprocess invocation of, code that already exists in this repo and is
// already covered by its own test suite:
//   1. export validation + full local dry-run -> verify-emergent-import.mjs
//      (runs the REAL pipeline end to end against disposable, local
//      mongodb-memory-server instances -- never Atlas, never Emergent)
//   2. destination connectivity (real, read-only)  -> check-destination-connectivity.mjs
//   3. migration plan (read-only)                  -> emergent-production-restore-gate.mjs's planRestore()
//   4. post-restore verification (read-only)        -> check-destination-connectivity.mjs
//                                                       + the existing per-run migration manifest
//
// WHAT THIS SCRIPT NEVER DOES, IN EITHER MODE:
//   - Never calls confirmAndExecuteRestore(), or any other function that
//     performs a real write to any destination. There is no flag, mode, or
//     environment variable anywhere in this file that changes that.
//   - Never prints MONGO_URL, any other credential, resume_text, or any
//     other document field/value. Only collection names, counts, statuses,
//     file paths, byte sizes, hashes, and pass/fail reach the console.
//   - Never modifies lib/classification.mjs, migrate.mjs, or any other
//     existing migration-tool file's logic.
//
// WHY THE REAL WRITE STAYS A SEPARATE, MANUALLY-TYPED COMMAND:
// The task this script was built for asked for an eventual "require an
// explicit production-write approval flag, then perform the restore" step.
// That approval flag already exists and is already enforced, independently,
// three times over -- it is `--i-approve-writing-to-production` on
// emergent-production-restore-gate.mjs's own `confirm` subcommand (see that
// file's header for gates #1-#3). Wiring a NEW flag on THIS script that
// silently chains into that command would collapse the two-phase,
// human-in-the-middle design (a human reviews a plan file, then separately,
// deliberately, types a second command) into a single switch -- exactly the
// shortcut this codebase's own restore gate was built to prevent. So this
// script's `plan` mode does everything up through printing that exact
// command for you to run yourself, and stops there on purpose, every time.
//
// USAGE:
//   MONGO_URL="<your existing Atlas connection string>" \
//   yarn migration:local-production
//     (equivalent to: yarn migration:local-production:plan)
//
//   MONGO_URL="<...>" yarn migration:local-production:verify [-- --run-id=<id>]
//
//   Flags (either mode):
//     --export=<dir>          an already-extracted Emergent export directory.
//                             OPTIONAL -- when omitted, this script looks
//                             for it itself (see "DEFAULT EXPORT DISCOVERY"
//                             below) and never requires you to pass this by
//                             hand. Only set it to override that discovery.
//                             (a .zip is not accepted here -- extract it
//                             yourself first, e.g. with
//                             verify-emergent-import.mjs or `unzip`, then
//                             point --export at the resulting directory)
//     --dest-db=<name>        default: jobhunter_ai_prod (or $DEST_DB_NAME)
//     --out-dir=<dir>         default: .emergent-restore-runs (relative to cwd)
//   Flags (verify mode only):
//     --run-id=<id>           a runId printed by a previous plan/confirm, to
//                             also read back that run's migration manifest
//                             (collection-by-collection PROMOTED/FAILED/etc.)
//                             Omit to just see fresh destination counts.
//
// DEFAULT EXPORT DISCOVERY: when --export is not given, this script checks,
// in this order, the first of these that both exists and directly contains
// at least one *.json file:
//   1. ~/ncj-migration/export
//   2. ~/ncj-migration/export/export
// This matches both shapes an extraction has actually produced in practice
// (a flat directory of <collection>.json files, or the same one level
// deeper) without guessing at or rewriting either one.
//
// BEFORE THIS SCRIPT EVER TOUCHES ATLAS, in either mode, it prints: the
// resolved export directory, its .json file count, a structure summary
// (which known collections are present/missing, reusing lib/classification.mjs
// unmodified -- nothing here re-derives or duplicates that logic), and the
// destination database name it is about to check.
//
// MAC -> ATLAS TLS FAILURES: this script recognizes the known TLS-handshake
// failure some Mac networks hit when reaching Atlas directly (see
// destinationError text in past plans under .emergent-restore-runs/) and,
// when it occurs, prints a distinct MAC_ATLAS_TLS_BLOCKED status and stops
// -- before Step 3 (the only step that calls planRestore() and mints a new
// runId/confirmationToken) ever runs. No plan file or confirmation token is
// created for a run that never reached a reachable destination.
//
// REQUIRED ENVIRONMENT VARIABLE: MONGO_URL -- the Atlas connection string
// for jobhunter_ai_prod, read from YOUR shell environment only. Never a
// default or fallback, never written to any file in this repo, never
// echoed -- every error is passed through this repo's own
// sanitizeMongoErrorMessage() first.

import { execFile } from 'node:child_process'
import { mkdirSync, existsSync, statSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { planRestore } from './emergent-production-restore-gate.mjs'
import { sanitizeMongoErrorMessage } from './lib/redact.mjs'
import { loadManifest, STATUS } from './lib/manifest.mjs'
import { classify } from './lib/classification.mjs'
import { migratableCollectionsAbsentFromNames, categorizeAbsentCollections } from './lib/emergent-export-adapter.mjs'
import { tryResolveRestoreStateDir } from './lib/render-persistent-state.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Checked in this order when --export is not given; the first one that
// exists and directly contains a *.json file wins. See "DEFAULT EXPORT
// DISCOVERY" above.
const DEFAULT_EXPORT_CANDIDATES = [
  path.join(os.homedir(), 'ncj-migration', 'export'),
  path.join(os.homedir(), 'ncj-migration', 'export', 'export'),
]

// Known, previously-seen Mac -> Atlas TLS-handshake failure signatures
// (see destinationError text recorded in past plans under
// .emergent-restore-runs/). Matched against sanitized text only -- this
// never needs to see, and never is given, the raw connection string.
const TLS_FAILURE_PATTERNS = [
  /tlsv1 alert/i,
  /SSL routines/i,
  /SSL_ERROR/i,
  /ssl3_/i,
  /unable to get local issuer certificate/i,
  /certificate has expired/i,
  /self[- ]signed certificate/i,
  /CERT_HAS_EXPIRED/i,
  /ERR_SSL_/i,
  /wrong version number/i,
  /handshake failure/i,
  /EPROTO/i,
]

function looksLikeTlsFailure(text) {
  return typeof text === 'string' && TLS_FAILURE_PATTERNS.some((re) => re.test(text))
}

function parseArgs(argv) {
  const out = { flags: new Set() }
  for (const arg of argv) {
    if (arg.startsWith('--') && !arg.includes('=')) { out.flags.add(arg.slice(2)); continue }
    const m = arg.match(/^--([a-zA-Z-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

function banner(text) {
  const line = '='.repeat(Math.min(78, text.length + 4))
  console.log(`\n${line}\n  ${text}\n${line}`)
}

// Runs an existing migration-tool script as a real subprocess, streaming its
// own already-reviewed console output straight through, and rejecting on a
// non-zero exit code. Never re-implements what the subprocess already does.
//
// Also captures a copy of everything the subprocess printed (combined
// stdout+stderr) and resolves with { code, output }, or attaches it as
// `.output` on the rejected Error -- callers that need to recognize a
// specific known failure (e.g. a TLS handshake failure) can inspect it;
// callers that don't care can ignore it exactly as before.
function runSubcommand(label, scriptFile, args, extraEnv = {}) {
  banner(`STEP: ${label}`)
  console.log(`$ node scripts/migration/${scriptFile} ${args.join(' ')}`)
  return new Promise((resolve, reject) => {
    let captured = ''
    const child = execFile(
      process.execPath,
      [path.join(__dirname, scriptFile), ...args],
      { env: { ...process.env, ...extraEnv }, maxBuffer: 1024 * 1024 * 64 }
    )
    child.stdout.on('data', (chunk) => { captured += chunk })
    child.stderr.on('data', (chunk) => { captured += chunk })
    child.stdout.pipe(process.stdout)
    child.stderr.pipe(process.stderr)
    child.on('exit', (code) => {
      if (code === 0) { console.log(`[OK] ${label}`); resolve({ code, output: captured }) }
      else {
        const err = new Error(`${label} exited with code ${code}`)
        err.output = captured
        err.exitCode = code
        reject(err)
      }
    })
    child.on('error', reject)
  })
}

function countJsonFiles(dir) {
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.json')).length
  } catch {
    return -1 // does not exist, or exists but is not a readable directory
  }
}

// Only consulted when --export is not given. Tries each known default
// location in order and returns the first one that both exists and
// directly contains at least one .json file -- never requires the caller
// to already know which shape their extraction produced. If neither
// candidate qualifies, returns the first candidate anyway so the resulting
// "does not exist" error below names a real, predictable, first path
// instead of an empty string.
function discoverDefaultExportDir() {
  for (const candidate of DEFAULT_EXPORT_CANDIDATES) {
    if (countJsonFiles(candidate) > 0) return candidate
  }
  return DEFAULT_EXPORT_CANDIDATES[0]
}

// The export is always an already-extracted directory of per-collection
// .json files (never a .zip) -- this deliberately does no extraction of its
// own. loadEmergentExportDir() (used by planRestore(), via
// validateRestoreTarget()) only ever reads a directory, so there is nothing
// for this script to convert; a .zip here is a usage error, not something to
// silently handle, since guessing at extraction would mean carrying the same
// zip-vs-directory logic verify-emergent-import.mjs already owns, just to
// duplicate it.
//
// Returns { dir, jsonFileNames } -- the resolved absolute path plus the raw
// list of *.json file names found directly inside it (no recursion, no
// parsing of file contents; reportExportStructure() below turns this into a
// human summary using nothing but lib/classification.mjs's own classify()).
function resolveExportDir(exportArg) {
  const resolved = path.resolve(exportArg)
  if (!existsSync(resolved)) {
    throw new Error(`--export path does not exist: ${resolved}`)
  }
  const st = statSync(resolved)
  if (!st.isDirectory()) {
    throw new Error(`--export must be an already-extracted directory, not a file: ${resolved}. Extract it first (e.g. with verify-emergent-import.mjs's own zip handling, or plain \`unzip\`), then point --export at the resulting directory.`)
  }
  const jsonFileNames = readdirSync(resolved).filter((name) => name.endsWith('.json'))
  console.log(`  export directory: ${resolved}`)
  console.log(`  .json files found: ${jsonFileNames.length}`)
  return { dir: resolved, jsonFileNames }
}

// Prints a structure summary before anything in this run touches Atlas.
// Reuses lib/classification.mjs's classify() and
// lib/emergent-export-adapter.mjs's migratableCollectionsAbsentFromNames()/
// categorizeAbsentCollections() exactly as-is -- nothing about
// classification, or about how concerning a given absence is, is
// re-derived or duplicated here, only formatted. Cheap and metadata-only:
// reads file NAMES already collected by resolveExportDir(), never file
// contents (the real, thorough, already-tested content-level pass is
// Step 1, moments later).
function reportExportStructure(jsonFileNames) {
  const present = jsonFileNames.map((name) => name.slice(0, -'.json'.length))
  const byBucket = { MUST_MIGRATE: [], GLOBAL_CONFIG: [], OPTIONAL: [], REGENERATE: [], SKIP: [], EMPTY_PROVISION_ONLY: [] }
  const unknown = []
  for (const name of present) {
    const bucket = classify(name)
    if (bucket && byBucket[bucket]) byBucket[bucket].push(name)
    else unknown.push(name)
  }

  console.log('  expected export structure (reusing lib/classification.mjs as-is):')
  const willImportCount = byBucket.MUST_MIGRATE.length + byBucket.GLOBAL_CONFIG.length + byBucket.OPTIONAL.length + byBucket.EMPTY_PROVISION_ONLY.length
  console.log(`    will be imported (MUST_MIGRATE/GLOBAL_CONFIG/OPTIONAL/EMPTY_PROVISION_ONLY): ${willImportCount} files`)
  console.log(`    excluded by design, REGENERATE (rebuilt fresh, never imported): ${byBucket.REGENERATE.join(', ') || '(none present)'}`)
  console.log(`    excluded by design, SKIP (never imported): ${byBucket.SKIP.join(', ') || '(none present)'}`)
  if (unknown.length) {
    console.log(`    UNRECOGNIZED file names, not in any known bucket (verify these are expected -- the real import step will ignore them): ${unknown.join(', ')}`)
  }

  const missingMigratable = migratableCollectionsAbsentFromNames(present)
  const { expectedEmpty, optional, safeToLeaveUntouched, worthChecking } = categorizeAbsentCollections(missingMigratable)
  console.log(`    missing but EMPTY_PROVISION_ONLY (expected -- provisioned empty at runtime, never exported): ${expectedEmpty.length} collections`)
  if (optional.length) {
    console.log(`    missing but OPTIONAL (absence is valid by definition, not a sign of an incomplete export): ${optional.join(', ')}`)
  }
  if (safeToLeaveUntouched.length) {
    console.log(`    missing GLOBAL_CONFIG collection(s) -- safe to proceed: never staged/imported/reconciled when absent, so the destination's existing values are left completely untouched, not overwritten or fabricated: ${safeToLeaveUntouched.join(', ')}`)
  }
  if (worthChecking.length) {
    console.log(`    MISSING and not expected to be empty -- verify before proceeding: ${worthChecking.join(', ')}`)
  }
  if (!optional.length && !safeToLeaveUntouched.length && !worthChecking.length) {
    console.log('    no unexpected gaps: every MUST_MIGRATE/GLOBAL_CONFIG/OPTIONAL collection is present')
  }
}

export async function runPlanMode(args) {
  const exportArg = args.export || discoverDefaultExportDir()
  const destDb = args['dest-db'] || process.env.DEST_DB_NAME || 'jobhunter_ai_prod'
  const outDir = path.resolve(args['out-dir'] || '.emergent-restore-runs')
  const destUri = process.env.MONGO_URL
  const runTag = new Date().toISOString().replace(/[:.]/g, '-')

  if (!destUri) {
    console.error('REFUSED: MONGO_URL is not set in your environment. This script never fabricates or falls back to any other value for it -- export it yourself, in your own shell, then re-run.')
    process.exitCode = 2
    return
  }

  mkdirSync(outDir, { recursive: true })

  try {
    // ---- Step 0: confirm --export is really an already-extracted
    // directory, and print everything below BEFORE anything in this run
    // touches Atlas -- export directory, .json file count, a structure
    // summary, and the destination database name. ----
    banner('Export directory')
    const { dir: exportDir, jsonFileNames } = resolveExportDir(exportArg)
    reportExportStructure(jsonFileNames)
    console.log(`  destination database: ${destDb}`)

    // ---- Step 1: export validation. Two implementations reuse the exact
    // same underlying pure logic (lib/emergent-export-adapter.mjs,
    // migrate.mjs's validateDocument) and select between them with one
    // explicit, caller-supplied flag -- nothing here guesses which
    // environment it's running in:
    //   - default (Mac path, unchanged): verify-emergent-import.mjs -- the
    //     full dry-run, staging + verifying + promoting for real against a
    //     disposable pair of mongodb-memory-server instances it creates and
    //     destroys itself -- never Atlas, never Emergent.
    //   - args['static-export-validation'] (Render path): the same
    //     classification/required-field/duplicate/shape checks, run
    //     directly against the in-memory parsed export with NO database of
    //     any kind, for environments where mongodb-memory-server's binary
    //     download isn't reliable. See verify-emergent-export-static.mjs's
    //     own header for exactly what depth this trades away and why
    //     that's an acceptable, deliberate choice for a PRE-check -- the
    //     real, deeper, database-backed staging/verification still happens
    //     for real, only after explicit CONFIRM authorization, through the
    //     unchanged confirmAndExecuteRestore() -> migrateOneCollection()
    //     pipeline. This flag changes NOTHING about Step 2 or Step 3 below,
    //     or about what CONFIRM does -- PLAN stays exactly as read-only
    //     against every real destination as it always was. ----
    const useStaticValidation = !!args['static-export-validation']
    await runSubcommand(
      useStaticValidation
        ? 'export validation (verify-emergent-export-static.mjs -- no database)'
        : 'export validation + full local dry-run (verify-emergent-import.mjs)',
      useStaticValidation ? 'verify-emergent-export-static.mjs' : 'verify-emergent-import.mjs',
      [`--export=${exportDir}`, `--report=${path.join(outDir, `dry-run-report.${runTag}.json`)}`]
    )

    // ---- Step 2: destination connectivity -- the first point this script
    // touches the real Atlas destination, and it is read-only (ping +
    // counts only; see that script's own header). A known Mac -> Atlas TLS
    // handshake failure is recognized and reported distinctly, and stops
    // this run right here -- Step 3 below (the only step that mints a new
    // runId/confirmationToken via planRestore()) is never reached, so no
    // production confirmation token is created for a run that never
    // reached a reachable destination. ----
    try {
      await runSubcommand(
        'destination connectivity (real Atlas, read-only ping + counts)',
        'check-destination-connectivity.mjs',
        ['--i-understand-this-reads-production-data', `--report=${path.join(outDir, `destination-check.${runTag}.json`)}`],
        { DB_NAME: destDb }
      )
    } catch (e) {
      const sanitized = sanitizeMongoErrorMessage(e.message, [destUri])
      if (looksLikeTlsFailure(e.output) || looksLikeTlsFailure(sanitized)) {
        banner('RESULT: MAC_ATLAS_TLS_BLOCKED')
        console.log('This matches the known Mac -> Atlas TLS-handshake failure pattern, not a credential or plan problem.')
        console.log('Stopping here on purpose: Step 3 (the only step that creates a plan file and a production confirmation token) was never reached, so nothing was minted or spent on this run.')
        console.log('This is a network-level issue between this machine and Atlas -- retrying this command will not fix it, and neither would a change to migration logic.')
        process.exitCode = 3
        return
      }
      throw e // not a recognized TLS failure -- fall through to the generic [STOPPED] handling below
    }

    // ---- Step 3: the actual, existing, read-only plan step. Reuses
    // emergent-production-restore-gate.mjs's own planRestore() directly --
    // the exact function its own CLI `plan` subcommand calls. ----
    banner('Migration plan (read-only -- emergent-production-restore-gate.mjs planRestore())')
    const { plan, planPath } = await planRestore({ exportDir, destUri, destDbName: destDb, outDir })

    console.log(`  runId:                ${plan.runId}`)
    console.log(`  sourceValid:          ${plan.sourceValid}`)
    if (!plan.sourceValid) console.log(`  validationReasons:    ${JSON.stringify(plan.validationReasons)}`)
    console.log(`  destinationReachable: ${plan.destinationReachable}`)
    if (plan.destinationError) console.log(`  destinationError:     ${sanitizeMongoErrorMessage(plan.destinationError, [destUri])}`)
    console.log(`  destinationHost:      ${plan.destinationHost}`)
    console.log(`  destDbName:           ${plan.destDbName}`)
    console.log(`  destinationCounts:    ${JSON.stringify(plan.destinationCounts)}`)
    console.log(`  planPath:             ${planPath}`)

    const ready = plan.sourceValid && plan.destinationReachable
    banner(ready ? 'RESULT: PASS -- ready for you to review and confirm' : 'RESULT: FAIL -- do not proceed')

    if (!ready) {
      console.log('One or more checks above did not pass. Fix them and re-run this from the top -- do not hand-run confirm past a failed plan.')
      process.exitCode = 1
      return
    }

    console.log('Everything above is read-only. Nothing has been written to Atlas.')
    console.log('This script stops here by design. The actual production write requires YOU to read the plan file above and run this exact command yourself, in your own terminal:\n')
    console.log(plan.nextStep)
    console.log('\n(This command embeds this run\'s one-time runId and confirmationToken. It is only valid for this specific plan, only for a limited time, and can only be used once. This script will not run it for you.)')
    console.log(`\nAfterward, check the outcome with:\n  MONGO_URL="..." yarn migration:local-production:verify -- --run-id=${plan.runId}`)
  } catch (e) {
    console.error(`\n[STOPPED] ${sanitizeMongoErrorMessage(e?.message, [destUri])}`)
    process.exitCode = process.exitCode || 1
  }
}

export async function runVerifyMode(args) {
  const destDb = args['dest-db'] || process.env.DEST_DB_NAME || 'jobhunter_ai_prod'
  // Sept 2026 fix: a real Render Shell run of `verify` (this script has no
  // dedicated Render orchestrator the way `plan` does -- see
  // run-render-production-restore.mjs's own header) hit
  // "EACCES: permission denied, mkdir '/app/.emergent-restore-runs'"
  // because the old unconditional default below resolved relative to
  // process.cwd(), which on Render is the read-only deployed app root --
  // and would have been the wrong directory to read from even if it were
  // writable, since a real plan/manifest on Render lives on the
  // persistent Render Disk (lib/render-persistent-state.mjs), not under
  // the app root. tryResolveRestoreStateDir() resolves to that same
  // persistent directory when it's actually present (a real Render
  // container) and returns null otherwise (a Mac, or any environment
  // with no such disk attached) -- so an explicit --out-dir still always
  // wins, Render now transparently uses its durable disk, and Mac
  // behavior (falling back to this cwd-relative default) is completely
  // unchanged. runPlanMode() above is deliberately NOT touched by this
  // fix: it already receives an explicit --out-dir from
  // run-render-production-restore.mjs on Render (see that file's own
  // header), so its own default here was never reached on Render in the
  // first place.
  const outDir = path.resolve(args['out-dir'] || tryResolveRestoreStateDir() || '.emergent-restore-runs')
  const destUri = process.env.MONGO_URL
  const runId = args['run-id']
  const runTag = new Date().toISOString().replace(/[:.]/g, '-')

  if (!destUri) {
    console.error('REFUSED: MONGO_URL is not set in your environment. Export it yourself, in your own shell, then re-run.')
    process.exitCode = 2
    return
  }

  mkdirSync(outDir, { recursive: true })
  let connectivityOk = true

  try {
    // ---- Fresh, read-only counts -- same tool, same guarantees, as plan
    // mode's own destination check. Safe to run any time, before or after a
    // real confirm. ----
    await runSubcommand(
      'destination connectivity (real Atlas, read-only ping + counts)',
      'check-destination-connectivity.mjs',
      ['--i-understand-this-reads-production-data', `--report=${path.join(outDir, `destination-check.${runTag}.json`)}`],
      { DB_NAME: destDb }
    )
  } catch (e) {
    connectivityOk = false
    const sanitized = sanitizeMongoErrorMessage(e?.message, [destUri])
    if (looksLikeTlsFailure(e?.output) || looksLikeTlsFailure(sanitized)) {
      banner('MAC_ATLAS_TLS_BLOCKED')
      console.log('This matches the known Mac -> Atlas TLS-handshake failure pattern, not a credential problem. Retrying will not fix it.')
    } else {
      console.error(`\n[STOPPED] ${sanitized}`)
    }
  }

  let manifestOk = null // null = not checked (no --run-id given)
  if (runId) {
    banner(`Migration manifest for run ${runId} (read-only -- lib/manifest.mjs)`)
    const manifestPath = path.join(outDir, `.migration-manifest.${runId}.json`)
    const manifest = loadManifest(manifestPath)
    if (!manifest) {
      console.log(`  No manifest found at ${manifestPath}.`)
      console.log('  This means either confirm was never run for this runId against this --out-dir, or it failed before creating/updating any collection\'s checkpoint state.')
      manifestOk = false
    } else {
      const names = Object.keys(manifest.collections).sort()
      if (names.length === 0) {
        console.log('  Manifest exists but recorded no collection attempts yet.')
        manifestOk = false
      } else {
        console.table(names.map((name) => ({ collection: name, ...manifest.collections[name] })))
        const failed = names.filter((n) => manifest.collections[n].status === STATUS.FAILED)
        const unfinished = names.filter((n) => manifest.collections[n].status === STATUS.PENDING)
        if (failed.length) console.log(`  FAILED: ${failed.join(', ')}`)
        if (unfinished.length) console.log(`  Never attempted / still PENDING: ${unfinished.join(', ')}`)
        manifestOk = failed.length === 0 && unfinished.length === 0
      }
    }
  } else {
    console.log('\n(No --run-id given -- skipping the per-collection migration-manifest check. Pass --run-id=<id> from a previous plan/confirm to also see PROMOTED/FAILED/etc. per collection.)')
  }

  const overallPass = connectivityOk && manifestOk !== false
  banner(overallPass ? 'RESULT: PASS' : 'RESULT: FAIL')
  process.exitCode = overallPass ? 0 : 1
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const mode = args.mode || 'plan'
  if (mode === 'plan') return runPlanMode(args)
  if (mode === 'verify') return runVerifyMode(args)
  console.error(`Usage: node scripts/migration/run-local-production-restore.mjs [--mode=plan|verify] [--export=<already-extracted-dir>, optional -- auto-discovered if omitted] [--dest-db=<name>] [--out-dir=<dir>] [--run-id=<id>]`)
  process.exitCode = 2
}

// Only run the CLI when this file is executed directly (`node
// run-local-production-restore.mjs ...`), never when it's imported as a
// module -- e.g. by run-render-production-restore.mjs, which calls
// runPlanMode() directly so the two execution paths share the exact same
// Step 0-3 logic instead of two copies of it.
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isDirectRun) main()
