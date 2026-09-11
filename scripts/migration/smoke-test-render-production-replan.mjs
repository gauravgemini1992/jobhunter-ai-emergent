#!/usr/bin/env node
// Test suite for run-render-production-replan.mjs (Sept 2026): a real
// production restore reached a specific blocker -- an already
// hash-verified, already-persisted Emergent export archive (runId
// 'ef066d92') had its plan's single-use confirmation already spent, and the
// OLDER unconsumed run ('f87ffdaf') predates the plan-integrity mechanism
// and so cannot be confirmed either. The original --source-url is, by
// deliberate design (see run-render-production-restore.mjs's own header),
// never persisted anywhere, so neither run could be replanned by
// re-downloading. run-render-production-replan.mjs is the narrow, additive
// fix: given an EXISTING persisted export (identified only by the runId of
// the earlier `plan` run that validated and persisted it), independently
// re-verify it from scratch and feed it into the exact same, completely
// unmodified plan-minting pipeline every other path already uses -- never
// reusing the source run's own runId, plan file, consumed-marker, or
// integrity record for anything.
//
// This suite is organized in five sections:
//   1. loadVerifyAndExtractSourceExport() (the script's own new, exported
//      logic), exercised directly, in-process -- happy path and every
//      individual refusal branch (malformed --source-run-id shape, never
//      persisted, SHA-256 tamper, destDbName mismatch, destinationHost
//      mismatch, the CURRENT destination's own identity check failing
//      outright, a malformed/non-archive file, a manifest pointing at a
//      deleted archive).
//   2. Proof that a source run's own plan/consumed-marker/integrity state
//      is completely irrelevant to (and untouched by) replanning -- the
//      exact scenario ('ef066d92') this script exists for.
//   3. The full, real "persisted export -> fresh plan" flow, end to end,
//      in-process -- fresh runId generation, fresh persisted export under
//      that runId, and a fresh, independently-verifiable plan-integrity
//      record. See that section's own header for why planRestore() is
//      called directly here (the "Process A" pattern this codebase's own
//      smoke-test-render-export-persistence.mjs already established) rather
//      than through this script's own CLI.
//   4. Real, cross-process CLI coverage of run-render-production-replan.mjs
//      itself -- usage/argument errors, every refusal that happens before
//      Step E (so a subprocess CAN observe a definitive pass/fail for
//      these), and the documented "reaches Step E, then Step F correctly
//      persists nothing" shape for a case that passes Step S cleanly.
//   5. Static guards for properties Sections 1-4 cannot fully exercise
//      behaviorally in this sandbox, plus plain regression guards on how
//      this script wires already-tested library functions together and on
//      its own package.json registration.
//
// SANDBOX LIMITATION (already documented and already accepted for
// run-render-production-restore.mjs's own Step E, and identical here):
// this script's Step E hands off to run-local-production-restore.mjs's
// runPlanMode(), whose own Step 2 is a REAL, LIVE, unconditionally FATAL
// destination-connectivity check -- no bypass exists anywhere for it. No
// RFC 2606 .invalid hostname (or any host this suite can safely fabricate)
// can ever get a runPlanMode()-based flow through to a written plan file.
// So Section 3's positive "a fresh plan really does get minted, with a
// fresh runId and a fresh integrity record" proof calls
// emergent-production-restore-gate.mjs's planRestore() DIRECTLY -- the only
// thing runPlanMode()'s own Step 3 ever calls -- against the exact export
// directory this script's own Step S produces, then drives Step F/G with
// the exact same functions and argument shapes run-render-production-
// replan.mjs's own main() uses (confirmed by Section 5's static guards).
// Section 4's subprocess tests cover every refusal that happens BEFORE
// Step E (these reach a real, observable pass/fail), plus a "reaches
// Step E, Step F correctly no-ops" case for the ones that don't.
//
// Every destination URI used below is an RFC 2606 .invalid hostname,
// structurally never resolvable. No real network beyond this suite's own
// child processes and in-process connection-free/failed-connection-attempt
// calls, no real database, no real credential, anywhere in this file.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, createReadStream,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

import { RUNS_SUBDIR } from './lib/render-persistent-state.mjs'
import { planFilePath, consumedMarkerPath } from './lib/restore-token.mjs'
import { checkDestinationIdentityStatic } from './lib/destination-identity.mjs'
import {
  persistValidatedExport,
  loadAndVerifyPersistedExport,
  exportManifestPath,
  listPlanFileNames,
  persistExportForFreshPlan,
} from './lib/render-export-persistence.mjs'
import { writePlanIntegrityRecord, verifyPlanIntegrity, planIntegrityPath } from './lib/plan-integrity.mjs'
import { planRestore } from './emergent-production-restore-gate.mjs'
import { loadVerifyAndExtractSourceExport } from './run-render-production-replan.mjs'

const execFileAsync = promisify(execFile)
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPLAN_CLI = path.join(THIS_DIR, 'run-render-production-replan.mjs')

const FAKE_PROD_URI = 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid'
const FAKE_OTHER_URI = 'mongodb+srv://user:pass@fake-other-cluster.example.invalid'
const FAKE_PROD_DB = 'jobhunter_ai_prod'
// Computed via the exact same function (and therefore the exact same
// string format) the script under test itself calls, rather than
// hand-typed -- so this suite can never silently drift from what the real
// code actually compares against.
const FAKE_PROD_HOST = checkDestinationIdentityStatic({ uri: FAKE_PROD_URI, dbName: FAKE_PROD_DB }).details.host

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-render-production-replan-test-'))

function buildSyntheticExportDir() {
  const dir = path.join(TMP_DIR, 'synthetic-export')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'resumes.json'), JSON.stringify([
    { _id: '507f1f77bcf86cd799439011', id: 'synth-resume-1', userId: 'user_SYNTH1', resume_text: 'synthetic', createdAt: '2026-09-06T08:00:00.000Z' },
  ]))
  return dir
}

function sha256OfFile(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (c) => hash.update(c))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

function runReplanCli(args, env, timeout = 20000) {
  return execFileAsync(process.execPath, [REPLAN_CLI, ...args], { env: { ...process.env, ...env }, timeout })
    .then((r) => ({ exit: 0, output: r.stdout + r.stderr }))
    .catch((e) => ({ exit: typeof e.code === 'number' ? e.code : -1, output: (e.stdout || '') + (e.stderr || '') }))
}

async function main() {
  // One synthetic export + its archive, built once and reused everywhere
  // below -- every section needs the same "a validated export was
  // hash-verified from this exact archive" starting point; only the
  // runId/stateDir/manifest each test binds it to ever varies.
  const exportDir = buildSyntheticExportDir()
  const archivePath = path.join(TMP_DIR, 'export-shared.tar.gz')
  await execFileAsync('tar', ['-czf', archivePath, '-C', path.dirname(exportDir), path.basename(exportDir)])
  const archiveSha256 = await sha256OfFile(archivePath)

  // =========================================================================
  // 1. loadVerifyAndExtractSourceExport(), in isolation, in-process -- happy
  //    path plus every individual refusal branch.
  // =========================================================================
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-happy-'))
    const sourceRunId = 'emergent-restore-replan-unit-happy-0001'
    const persisted = persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    const located = await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    record('1.1 happy path returns an extracted export directory containing the synthetic collection file', existsSync(path.join(located.exportDir, 'resumes.json')))
    record('1.1 happy path correctly detects the archive format', located.archiveFormat === 'tar.gz')
    record('1.1 happy path returns the SOURCE archive path that was actually persisted', located.sourceArchivePath === persisted.archivePath)
    record('1.1 happy path returns the source manifest, including its recorded sha256', located.sourceManifest.sha256 === archiveSha256)
    record('1.1 happy path returns a successful current-destination identity result', located.currentIdentity.ok === true)
  }
  {
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir: mkdtempSync(path.join(TMP_DIR, 'unit-badshape-')), sourceRunId: '../escape-attempt', destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    } catch (e) { threw = e }
    record('1.2 a --source-run-id containing path-traversal-shaped characters is refused, before touching any path', threw !== null && /unexpected shape/.test(threw.message), threw?.message)
  }
  {
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir: mkdtempSync(path.join(TMP_DIR, 'unit-missing-')), sourceRunId: 'emergent-restore-never-persisted-0001', destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    } catch (e) { threw = e }
    record('1.3 a --source-run-id that was never persisted is refused with a clear, specific error', threw !== null && /REFUSED: no persisted export found/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-tamper-'))
    const sourceRunId = 'emergent-restore-replan-unit-tamper-0001'
    const persisted = persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    writeFileSync(persisted.archivePath, Buffer.concat([readFileSync(persisted.archivePath), Buffer.from('tampered-bytes')]))
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    } catch (e) { threw = e }
    record('1.4 a persisted archive whose bytes no longer match its recorded SHA-256 is refused (re-hashed fresh off disk, never trusted at face value)', threw !== null && /does not match the SHA-256/.test(threw.message), threw?.message)
  }
  {
    // The CURRENT identity check (the very first thing this function does)
    // only ever succeeds for dbName === 'jobhunter_ai_prod' -- so a real
    // destDbName-mismatch test can only be built by persisting the SOURCE
    // manifest against a DIFFERENT db while the CURRENT check still resolves
    // to 'jobhunter_ai_prod', exercising loadAndVerifyPersistedExport()'s
    // OWN internal check rather than the earlier identity gate.
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-wrongdb-'))
    const sourceRunId = 'emergent-restore-replan-unit-wrongdb-0001'
    persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: 'a_totally_different_db',
    })
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    } catch (e) { threw = e }
    record('1.5 an export persisted against a different destination DATABASE than the one currently being replanned for is refused', threw !== null && /different destination/.test(threw.message), threw?.message)
  }
  {
    // Same idea, the destination HOST instead of the db name: persist bound
    // to FAKE_PROD_HOST, then replan using a different destUri (still
    // db=jobhunter_ai_prod, so the CURRENT identity check itself still
    // passes -- only the host differs).
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-wronghost-'))
    const sourceRunId = 'emergent-restore-replan-unit-wronghost-0001'
    persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_OTHER_URI })
    } catch (e) { threw = e }
    record('1.6 an export persisted against a different destination HOST than the one currently being replanned for is refused', threw !== null && /different destination/.test(threw.message), threw?.message)
  }
  {
    // Deliberately: nothing persisted for this runId at all -- proves the
    // CURRENT destination's own identity check runs, and refuses, BEFORE
    // this function ever even looks for a persisted export.
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir: mkdtempSync(path.join(TMP_DIR, 'unit-badidentity-')), sourceRunId: 'emergent-restore-replan-unit-badidentity-0001', destDb: 'jobhunter_ai_preview', destUri: FAKE_PROD_URI })
    } catch (e) { threw = e }
    record("1.7 replanning against a known non-destination db name (e.g. the preview cluster) is refused at the CURRENT destination's own identity check, before ever looking for a persisted export", threw !== null && /this destination's own identity check failed: KNOWN_NON_DESTINATION_DB_NAME/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-malformed-'))
    const sourceRunId = 'emergent-restore-replan-unit-malformed-0001'
    const junkPath = path.join(TMP_DIR, 'unit-malformed-junk.bin')
    writeFileSync(junkPath, 'this is plain text, not a zip or a gzip/tar.gz archive')
    const junkSha256 = await sha256OfFile(junkPath)
    persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath: junkPath, archiveFormat: 'tar.gz', sha256: junkSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    } catch (e) { threw = e }
    record('1.8 a persisted "archive" whose bytes hash-match but are neither a zip nor a gzip/tar.gz by magic bytes is refused at extraction, never guessed at', threw !== null && /neither a zip.*nor a gzip\/tar\.gz/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-missingarchive-'))
    const sourceRunId = 'emergent-restore-replan-unit-missingarchive-0001'
    const persisted = persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    rmSync(persisted.archivePath)
    let threw = null
    try {
      await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    } catch (e) { threw = e }
    record('1.9 a manifest whose archive file no longer exists on disk is refused', threw !== null && /no longer exists on disk/.test(threw.message), threw?.message)
  }

  // =========================================================================
  // 2. The exact scenario this script exists for: the SOURCE run's own
  //    plan/consumed-marker/integrity state is completely irrelevant to (and
  //    left completely untouched by) replanning from its persisted export.
  // =========================================================================
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'consumed-source-'))
    const sourceRunId = 'emergent-restore-replan-consumed-source-0001'
    persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    // Simulate the SOURCE run's own original plan having already been
    // confirmed and spent -- the real 'ef066d92' situation this script
    // exists for. Deliberately: no plan-integrity record is written for the
    // source run at all, simulating a run from before that mechanism
    // existed -- the real 'f87ffdaf' situation.
    const sourcePlanContent = JSON.stringify({ runId: sourceRunId, sourceValid: true, note: 'a real, already-spent original plan' }, null, 2)
    writeFileSync(planFilePath(stateDir, sourceRunId), sourcePlanContent)
    const consumedContent = JSON.stringify({ runId: sourceRunId, consumedAt: '2026-09-01T00:00:00.000Z' }, null, 2)
    writeFileSync(consumedMarkerPath(stateDir, sourceRunId), consumedContent)

    const located = await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    record('2.1 loadVerifyAndExtractSourceExport succeeds for a source run whose own plan is already CONSUMED and has no integrity record at all', existsSync(located.exportDir))
    record("2.1 the source run's consumed-marker file is left byte-for-byte untouched", readFileSync(consumedMarkerPath(stateDir, sourceRunId), 'utf8') === consumedContent)
    record("2.1 the source run's own (already-spent) plan file is left byte-for-byte untouched", readFileSync(planFilePath(stateDir, sourceRunId), 'utf8') === sourcePlanContent)
    record('2.1 no plan-integrity record was ever created for the source run (this function never writes one for it, and never needs one)', !existsSync(planIntegrityPath(stateDir, sourceRunId)))
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'noplan-source-'))
    const sourceRunId = 'emergent-restore-replan-noplan-source-0001'
    persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    record('2.2 sanity check on the test setup itself: no plan file exists yet for the source run', !existsSync(planFilePath(stateDir, sourceRunId)))
    const located = await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    record('2.2 loadVerifyAndExtractSourceExport succeeds even when the source run has NO plan file on disk at all -- only its export manifest is ever consulted', existsSync(located.exportDir))
    record('2.2 no plan file was spontaneously created for the source run as a side effect', !existsSync(planFilePath(stateDir, sourceRunId)))
  }

  // =========================================================================
  // 3. The full, real "persisted export -> fresh plan" flow, end to end, in
  //    process. See file header ("SANDBOX LIMITATION") for why planRestore()
  //    is called directly here -- the exact same "Process A" pattern
  //    smoke-test-render-export-persistence.mjs's own Section 3 already
  //    established -- rather than through this script's own CLI, and why
  //    that is a faithful proof of the same underlying logic regardless.
  //    Step F/G below use the EXACT SAME functions, with the EXACT SAME
  //    argument shapes, run-render-production-replan.mjs's own main() uses
  //    for its Step F/G (confirmed independently by Section 5's static
  //    guards, so this section and Section 5 together cover both "does the
  //    underlying logic work" and "does the script actually call it this
  //    way").
  // =========================================================================
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'e2e-freshplan-'))
    const sourceRunId = 'emergent-restore-replan-e2e-source-0001'
    const sourcePersisted = persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })

    // Step S (this script's own new logic).
    const located = await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
    record('3.1 Step S succeeds and returns an extracted export directory containing the synthetic collection file', existsSync(path.join(located.exportDir, 'resumes.json')))

    // Step E's only real effect this sandbox can prove: planRestore() is the
    // one thing runPlanMode()'s own Step 3 ever calls.
    const plansBefore = listPlanFileNames(stateDir)
    record('3.1 no plan file exists yet in this stateDir before the fresh plan is minted', plansBefore.length === 0)
    const { plan: freshPlan, planPath: freshPlanPath } = await planRestore({
      exportDir: located.exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: stateDir,
    })
    record('3.1 the fresh plan is sourceValid (the replanned export passes validation exactly like a fresh download would)', freshPlan.sourceValid === true)
    record('3.1 the fresh plan got a BRAND NEW runId, different from --source-run-id', freshPlan.runId !== sourceRunId)

    // Step F (this script's own logic, called with the exact same argument
    // shape main() uses).
    const stepF = persistExportForFreshPlan({
      stateDir, plansBefore, archivePath: located.sourceArchivePath, archiveFormat: located.archiveFormat, sha256: located.sourceManifest.sha256,
    })
    record('3.1 Step F recognizes the fresh plan file and persists the export under its NEW runId', stepF.status === 'persisted' && stepF.plan.runId === freshPlan.runId)
    record("3.1 Step F's persisted archive is a genuinely separate copy from the SOURCE run's persisted archive", stepF.persisted.archivePath !== sourcePersisted.archivePath && existsSync(stepF.persisted.archivePath))

    // Step G (this script's own logic, called with the exact same argument
    // shape main() uses).
    const stepG = writePlanIntegrityRecord({ stateDir, runId: freshPlan.runId, planFilePath: freshPlanPath, keyMaterial: FAKE_PROD_URI })
    record('3.1 Step G writes a plan-integrity record for the fresh runId', existsSync(stepG.path))
    const integrityCheck = verifyPlanIntegrity({ stateDir, runId: freshPlan.runId, planFilePath: freshPlanPath, keyMaterial: FAKE_PROD_URI })
    record('3.1 the fresh plan\'s integrity record verifies successfully -- a later real `confirm` for this runId would pass Step 0a', integrityCheck.ok === true)

    // A later real `confirm` for this fresh runId would also pass Step 0b
    // (export auto-resolution), completely unmodified.
    const freshIdentity = checkDestinationIdentityStatic({ uri: FAKE_PROD_URI, dbName: FAKE_PROD_DB })
    const reloaded = await loadAndVerifyPersistedExport({ stateDir, runId: freshPlan.runId, destDbName: FAKE_PROD_DB, destinationHost: freshIdentity.details.host })
    record("3.1 the fresh plan's persisted export can be auto-resolved back through the unmodified confirm-side loadAndVerifyPersistedExport(), exactly like any other plan", reloaded.archivePath === stepF.persisted.archivePath)

    // The SOURCE run's own persisted export is never touched by any of the
    // above -- it is only ever read from (see file header, "WHAT THIS
    // SCRIPT NEVER DOES").
    const sourceManifestAfter = JSON.parse(readFileSync(exportManifestPath(stateDir, sourceRunId), 'utf8'))
    record("3.1 the SOURCE run's persisted export is completely untouched (still present, still bound to the ORIGINAL runId, never deleted, moved, or overwritten)", existsSync(sourcePersisted.archivePath) && sourceManifestAfter.runId === sourceRunId)
  }
  {
    // "A second replan from the same source runId later ... works exactly
    // the same way" (file header) -- proven for real, twice, from the same
    // untouched source.
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'e2e-tworeplans-'))
    const sourceRunId = 'emergent-restore-replan-e2e-tworeplans-source-0001'
    persistValidatedExport({
      stateDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })

    async function oneReplanRound() {
      const located = await loadVerifyAndExtractSourceExport({ stateDir, sourceRunId, destDb: FAKE_PROD_DB, destUri: FAKE_PROD_URI })
      const plansBefore = listPlanFileNames(stateDir)
      const { plan } = await planRestore({ exportDir: located.exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, outDir: stateDir })
      const stepF = persistExportForFreshPlan({ stateDir, plansBefore, archivePath: located.sourceArchivePath, archiveFormat: located.archiveFormat, sha256: located.sourceManifest.sha256 })
      return { runId: plan.runId, persisted: stepF.status === 'persisted' }
    }

    const round1 = await oneReplanRound()
    const round2 = await oneReplanRound()
    record('3.2 replanning TWICE from the same, still-untouched source runId succeeds both times', round1.persisted && round2.persisted)
    record('3.2 each replan round mints its own distinct fresh runId (never reused, never colliding with the source or with each other)', new Set([sourceRunId, round1.runId, round2.runId]).size === 3)
  }

  // =========================================================================
  // 4. Real, cross-process CLI coverage of run-render-production-replan.mjs
  //    itself.
  // =========================================================================
  {
    const { exit, output } = await runReplanCli([], { MONGO_URL: FAKE_PROD_URI })
    record('4.1 no --source-run-id at all -> usage message, exit 2', exit === 2 && /Usage: node scripts\/migration\/run-render-production-replan\.mjs/.test(output), output.slice(-500))
  }
  {
    const envWithoutMongo = { ...process.env }
    delete envWithoutMongo.MONGO_URL
    const { exit, output } = await execFileAsync(process.execPath, [REPLAN_CLI, '--source-run-id=whatever-0001'], { env: envWithoutMongo, timeout: 15000 })
      .then((r) => ({ exit: 0, output: r.stdout + r.stderr }))
      .catch((e) => ({ exit: typeof e.code === 'number' ? e.code : -1, output: (e.stdout || '') + (e.stderr || '') }))
    record('4.2 MONGO_URL not set in the environment -> REFUSED, exit 2, never fabricates a value', exit === 2 && /REFUSED: MONGO_URL is not set/.test(output), output.slice(-500))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-badshape-'))
    const { exit, output } = await runReplanCli(['--source-run-id=../escape-attempt'], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk })
    record('4.3 a --source-run-id containing path-traversal-shaped characters is refused before touching any path, exit 1', exit === 1 && /unexpected shape/.test(output), output.slice(-500))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-missing-'))
    const { exit, output } = await runReplanCli(['--source-run-id=emergent-restore-never-existed-0001'], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk })
    record('4.4 a --source-run-id that was never persisted is refused with a clear, specific error, exit 1', exit === 1 && /REFUSED: no persisted export found/.test(output), output.slice(-500))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-tampered-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const sourceRunId = 'emergent-restore-replan-cli-tampered-0001'
    const persisted = persistValidatedExport({
      stateDir: resolvedDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    writeFileSync(persisted.archivePath, Buffer.concat([readFileSync(persisted.archivePath), Buffer.from('tampered')]))
    const { exit, output } = await runReplanCli([`--source-run-id=${sourceRunId}`], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk })
    record('4.5 a persisted archive whose bytes no longer match its recorded SHA-256 is refused via the real CLI, exit 1', exit === 1 && /does not match the SHA-256/.test(output), output.slice(-500))
    record('4.5 the tampered-archive refusal happens before Step E is ever reached', !/Step E:/.test(output))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-wrongdb-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const sourceRunId = 'emergent-restore-replan-cli-wrongdb-0001'
    persistValidatedExport({
      stateDir: resolvedDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: 'a_totally_different_db',
    })
    const { exit, output } = await runReplanCli([`--source-run-id=${sourceRunId}`], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk })
    record('4.6 an export persisted against a different destination database is refused via the real CLI, exit 1', exit === 1 && /different destination/.test(output), output.slice(-500))
    record('4.6 the destination-mismatch refusal happens before Step E is ever reached', !/Step E:/.test(output))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-badidentity-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const sourceRunId = 'emergent-restore-replan-cli-badidentity-0001'
    persistValidatedExport({
      stateDir: resolvedDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    const { exit, output } = await runReplanCli([`--source-run-id=${sourceRunId}`, '--dest-db=jobhunter_ai_preview'], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk })
    record("4.7 replanning against a known non-destination db name (e.g. the preview cluster) is refused via the real CLI, exit 1", exit === 1 && /this destination's own identity check failed/.test(output), output.slice(-500))
    record('4.7 the identity-check refusal happens before Step E is ever reached', !/Step E:/.test(output))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-malformed-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const sourceRunId = 'emergent-restore-replan-cli-malformed-0001'
    const junkPath = path.join(TMP_DIR, 'cli-malformed-junk.bin')
    writeFileSync(junkPath, 'this is definitely not a zip or a tar.gz archive')
    const junkSha256 = await sha256OfFile(junkPath)
    persistValidatedExport({
      stateDir: resolvedDir, runId: sourceRunId, archivePath: junkPath, archiveFormat: 'tar.gz', sha256: junkSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    const { exit, output } = await runReplanCli([`--source-run-id=${sourceRunId}`], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk })
    record('4.8 a persisted "archive" that is not actually a zip or tar.gz by magic bytes is refused via the real CLI, exit 1', exit === 1 && /neither a zip.*nor a gzip\/tar\.gz/.test(output), output.slice(-500))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-happy-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const sourceRunId = 'emergent-restore-replan-cli-happy-0001'
    persistValidatedExport({
      stateDir: resolvedDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    const { exit, output } = await runReplanCli([`--source-run-id=${sourceRunId}`], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk }, 90000)
    record('4.9 a valid, untampered source export reaches Step S success and hands off to Step E (the shared, unmodified plan pipeline)', /source export re-verified/.test(output) && /Step E:/.test(output), output.slice(-2000))
    record('4.9 Step F correctly recognizes no fresh plan file was written this run (runPlanMode() cannot reach a live destination in this sandbox -- see file header) and persists nothing new', /Step F:/.test(output) && /no new plan file was written this run/.test(output))
    record('4.9 Step G and Step A never run when Step F had nothing to persist for', !/Step G:/.test(output) && !/Step A:/.test(output))
    record('4.9 the process still exits non-zero overall (this run did not actually complete a fresh plan, and never claims otherwise)', exit !== 0)
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'cli-disk-consumed-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const sourceRunId = 'emergent-restore-replan-cli-consumed-0001'
    persistValidatedExport({
      stateDir: resolvedDir, runId: sourceRunId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    writeFileSync(planFilePath(resolvedDir, sourceRunId), JSON.stringify({ runId: sourceRunId, sourceValid: true, note: 'a real, already-spent original plan' }, null, 2))
    const consumedContent = JSON.stringify({ runId: sourceRunId, consumedAt: '2026-09-01T00:00:00.000Z' }, null, 2)
    writeFileSync(consumedMarkerPath(resolvedDir, sourceRunId), consumedContent)

    const { output } = await runReplanCli([`--source-run-id=${sourceRunId}`], { MONGO_URL: FAKE_PROD_URI, RENDER_MIGRATION_DISK_PATH: fakeDisk }, 90000)
    record("4.10 replanning from a source run whose own plan is already CONSUMED still reaches Step E via the real CLI (the source run's own authorization state is irrelevant to replanning)", /Step E:/.test(output), output.slice(-2000))
    record("4.10 the source run's consumed-marker file is left byte-for-byte untouched by the real CLI", readFileSync(consumedMarkerPath(resolvedDir, sourceRunId), 'utf8') === consumedContent)
  }

  // =========================================================================
  // 5. Static guards -- source-level properties Sections 1-4 cannot fully
  //    exercise behaviorally in this sandbox, plus plain regression guards.
  // =========================================================================
  {
    const src = readFileSync(REPLAN_CLI, 'utf8')
    record('5.1 run-render-production-replan.mjs never imports anything from emergent-production-restore-gate.mjs at all (so it cannot call confirmAndExecuteRestore or any other real-write function from that file, structurally, not just by convention)', !/from\s+['"]\.\/emergent-production-restore-gate\.mjs['"]/.test(src))
    record('5.2 run-render-production-replan.mjs never reads a --source-url flag anywhere in its code (only ever mentioned in comments explaining why not)', !/args\[['"]source-url['"]\]/.test(src))
    record('5.2 run-render-production-replan.mjs performs no HTTP(S) download of any kind (no fetch(, no node:http(s) import)', !/\bfetch\(/.test(src) && !/from\s+['"]node:https?['"]/.test(src) && !/require\(['"]node:https?['"]\)/.test(src))
    record("5.3 run-render-production-replan.mjs imports runPlanMode unchanged from run-local-production-restore.mjs (the exact same function run-render-production-restore.mjs's own Step E already calls)", /import\s*\{\s*runPlanMode\s*\}\s*from\s*'\.\/run-local-production-restore\.mjs'/.test(src))
    record('5.4 the fresh runId is explicitly asserted to differ from --source-run-id (an internal regression trap, not just structural reasoning)', /newRunId === sourceRunId/.test(src) && /INTERNAL SAFETY CHECK FAILED/.test(src))
    record("5.5 Step F is called with the freshly-DETECTED archiveFormat (from extractArchive() at Step S), never the persisted manifest's own recorded archiveFormat field", /persistExportForFreshPlan\(\{[\s\S]{0,200}?\barchiveFormat,/.test(src) && !/persistExportForFreshPlan\(\{[\s\S]{0,300}?archiveFormat:\s*sourceManifest\.archiveFormat/.test(src))
    record("5.6 Step G's writePlanIntegrityRecord is called with the real destUri as keyMaterial (never a hardcoded or fabricated value)", /writePlanIntegrityRecord\(\{[\s\S]{0,200}?keyMaterial:\s*destUri/.test(src))
    record("5.7 this script never imports verifyPlanIntegrity or consumedMarkerPath from anywhere -- it never reads or reasons about the SOURCE run's own authorization/consumed state, only its export manifest", !/verifyPlanIntegrity/.test(src) && !/consumedMarkerPath/.test(src))
    record('5.8 this script never imports the mongodb driver directly (all destination-identity reasoning goes through the shared, connection-free checkDestinationIdentityStatic())', !/from ['"]mongodb['"]/.test(src))
  }
  {
    const pkg = JSON.parse(readFileSync(path.join(THIS_DIR, '..', '..', 'package.json'), 'utf8'))
    record('5.9 package.json registers a migration:render-production:replan runner script pointing at this file', pkg.scripts['migration:render-production:replan'] === 'node scripts/migration/run-render-production-replan.mjs')
    record('5.9 package.json registers this test suite as test:render-production-replan', pkg.scripts['test:render-production-replan'] === 'node scripts/migration/smoke-test-render-production-replan.mjs')
  }

  rmSync(TMP_DIR, { recursive: true, force: true })

  const passed = results.filter((r) => r.pass).length
  const failed = results.filter((r) => !r.pass)
  console.table(results.map((r) => ({ check: r.name, result: r.pass ? 'PASS' : 'FAIL' })))
  console.log(`\n${passed}/${results.length} checks passed.`)
  if (failed.length) {
    console.error('\n❌ FAILED CHECKS:')
    for (const f of failed) console.error(`  - ${f.name}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All render-production-replan checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
