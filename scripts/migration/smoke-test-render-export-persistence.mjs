#!/usr/bin/env node
// Test suite for the Render export-persistence fix (Sept 2026): a real
// production `plan` run on Render passed for real, and the operator asked
// that a later, SEPARATE `confirm` Render Shell session be able to
// automatically use the exact validated export that `plan` run produced --
// no manual --export directory handling, no manual file copying -- without
// weakening any of the three existing production-write gates.
//
// UPDATE (also Sept 2026, same month, a later change): --confirmation-token
// itself is now ALSO auto-resolved by default (see run-render-production-
// confirm.mjs's own header, "TOKEN AUTO-RESOLUTION", and the dedicated
// smoke-test-render-confirm-no-manual-token.mjs suite) -- this file's
// fixtures below still pass --confirmation-token explicitly throughout
// (proving that override path keeps working unchanged), and were updated
// to also simulate Step G (writePlanIntegrityRecord) after every real
// Process-A plan, since confirm now verifies plan integrity (Step 0a)
// before anything else, including before export auto-resolution.
//
// The fix lives in scripts/migration/lib/render-export-persistence.mjs:
//   - persistValidatedExport()        (plan side) copies the exact,
//     hash-verified archive into a runId-scoped subdirectory of the same
//     durable disk the plan file itself lives on, alongside a manifest
//     binding it to {runId, sha256, destinationHost, destDbName}.
//   - persistExportForFreshPlan()     (plan side) is the "did THIS
//     invocation produce a fresh, source-valid plan, and if so persist an
//     export for it" orchestration run-render-production-restore.mjs's own
//     Step F now delegates to.
//   - loadAndVerifyPersistedExport()  (confirm side) is what
//     run-render-production-confirm.mjs now calls automatically whenever
//     --export is omitted. It NEVER trusts the manifest at face value: it
//     re-hashes the archive fresh off disk and re-derives the CURRENT
//     destination identity every time, refusing outright on any mismatch
//     (wrong runId, wrong destination db or host, or a SHA-256 that no
//     longer matches what `plan` verified).
//   - deletePersistedExport()         (confirm side) removes a runId's
//     persisted export, called ONLY after a genuinely successful,
//     auto-resolved confirm -- never on refusal or failure, and never for
//     an explicitly-passed --export.
//
// This suite is organized in four sections:
//   1. persistValidatedExport / loadAndVerifyPersistedExport /
//      deletePersistedExport, exercised directly, in-process -- every
//      individual mismatch/refusal branch, one at a time.
//   2. listPlanFileNames / persistExportForFreshPlan, exercised directly,
//      in-process -- the plan-side "was a fresh, source-valid plan
//      actually written this invocation" orchestration.
//   3. The real, cross-process pipeline: a genuine `plan` run (Process A)
//      followed by a genuine, SEPARATE `confirm` run (Process B, the real
//      run-render-production-confirm.mjs subprocess) that must auto-
//      resolve the export with NO --export flag -- happy path, three
//      distinct realistic mismatch/tamper scenarios, and proof an
//      explicit --export still bypasses auto-resolution entirely.
//   4. Static guards for the two things Section 3 structurally cannot
//      prove behaviorally in this sandbox (see that section's own header
//      for why), plus a plain regression guard on this phase's refactor.
//
// A NOTE ON WHY SECTION 3 CALLS persistValidatedExport() DIRECTLY, RATHER
// THAN LETTING A REAL run-render-production-restore.mjs INVOCATION REACH
// ITS OWN STEP F: that script's `plan` flow goes through
// run-local-production-restore.mjs's shared runPlanMode(), which performs
// a REAL, live destination-connectivity ping BEFORE it ever calls
// planRestore() -- a real, correct, pre-existing gate, but one no RFC 2606
// .invalid host (or any host this sandbox can safely fabricate) can ever
// get a run through to a written plan file. smoke-test-render-persistent-
// state.mjs's own header documents this same constraint in more detail and
// established the pattern this suite reuses: "Process A" in Section 3
// below is emergent-production-restore-gate.mjs's own `plan` CLI directly
// (no connectivity pre-flight of its own), and the plan-side Step F action
// is simulated with a direct, in-process persistValidatedExport() call
// using the exact same archive+hash Process A's export came from -- which
// is precisely what persistExportForFreshPlan() does internally (already
// proven correct against synthetic plan files in Section 2), so Sections 2
// and 3 together cover the real pipeline end to end.
//
// Every destination URI used below is an RFC 2606 .invalid hostname,
// structurally never resolvable. No real network beyond this suite's own
// child processes, no real database, no real credential, anywhere in this
// file.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, createReadStream,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

import { RUNS_SUBDIR } from './lib/render-persistent-state.mjs'
import { planFilePath, consumedMarkerPath } from './lib/restore-token.mjs'
import { checkDestinationIdentityStatic } from './lib/destination-identity.mjs'
import {
  persistedExportDir,
  exportManifestPath,
  persistValidatedExport,
  loadAndVerifyPersistedExport,
  deletePersistedExport,
  listPlanFileNames,
  persistExportForFreshPlan,
} from './lib/render-export-persistence.mjs'
// Step G simulation for Section 3's real-plan fixtures -- see the header
// update above.
import { writePlanIntegrityRecord } from './lib/plan-integrity.mjs'

const execFileAsync = promisify(execFile)
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLAN_CLI = path.join(THIS_DIR, 'run-render-production-restore.mjs')
const CONFIRM_CLI = path.join(THIS_DIR, 'run-render-production-confirm.mjs')
// The shared, Mac-and-Render-common gate CLI underneath both of the above
// -- used directly in Section 3 as "Process A" (see the file header's
// note on why).
const GATE_CLI = path.join(THIS_DIR, 'emergent-production-restore-gate.mjs')

const FAKE_PROD_URI = 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid'
const FAKE_PROD_DB = 'jobhunter_ai_prod'
// Computed via the exact same function (and therefore the exact same
// string format) run-render-production-confirm.mjs itself calls at Step
// 0b, rather than hand-typed -- so this suite can never silently drift
// from what the real code actually compares against.
const FAKE_PROD_HOST = checkDestinationIdentityStatic({ uri: FAKE_PROD_URI, dbName: FAKE_PROD_DB }).details.host

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-render-export-persistence-test-'))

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

// Reads whichever plan-*.json (never *.consumed.json) file exists in dir
// -- there is only ever one in these tests, since each Section-3 test
// case gets its own fresh fakeDisk.
function readTheOnlyPlanFile(dir) {
  const name = readdirSync(dir).find((f) => f.startsWith('plan-') && f.endsWith('.json') && !f.endsWith('.consumed.json'))
  if (!name) return null
  return JSON.parse(readFileSync(path.join(dir, name), 'utf8'))
}

async function main() {
  // One synthetic export + its archive, built once and reused everywhere
  // below -- every section here needs the same "a validated export was
  // hash-verified from this exact archive" starting point; only the
  // runId/stateDir/manifest each test binds it to ever varies.
  const exportDir = buildSyntheticExportDir()
  const archivePath = path.join(TMP_DIR, 'export-shared.tar.gz')
  await execFileAsync('tar', ['-czf', archivePath, '-C', path.dirname(exportDir), path.basename(exportDir)])
  const archiveSha256 = await sha256OfFile(archivePath)

  // =========================================================================
  // 1. persistValidatedExport / loadAndVerifyPersistedExport /
  //    deletePersistedExport, in isolation, in-process.
  // =========================================================================
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-happy-'))
    const runId = 'emergent-restore-test-happy-0001'
    const persisted = persistValidatedExport({
      stateDir, runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    record('1.1 persistValidatedExport writes the archive into a runId-scoped directory', existsSync(persisted.archivePath))
    record('1.1 persistValidatedExport writes a manifest sidecar', existsSync(exportManifestPath(stateDir, runId)))

    const loaded = await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: FAKE_PROD_DB, destinationHost: FAKE_PROD_HOST })
    record('1.1 loadAndVerifyPersistedExport (happy path) returns the same archive path persistValidatedExport wrote', loaded.archivePath === persisted.archivePath)
    record('1.1 loadAndVerifyPersistedExport (happy path) returns the correct archiveFormat', loaded.archiveFormat === 'tar.gz')
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-missing-'))
    let threw = null
    try { await loadAndVerifyPersistedExport({ stateDir, runId: 'never-persisted', destDbName: FAKE_PROD_DB, destinationHost: FAKE_PROD_HOST }) } catch (e) { threw = e }
    record('1.2 loadAndVerifyPersistedExport refuses when no persisted export exists for this runId', threw !== null && /REFUSED: no persisted export found/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-tamper-sha-'))
    const runId = 'emergent-restore-test-tamper-sha-0001'
    const persisted = persistValidatedExport({
      stateDir, runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    writeFileSync(persisted.archivePath, Buffer.concat([readFileSync(persisted.archivePath), Buffer.from('tampered-bytes')]))
    let threw = null
    try { await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: FAKE_PROD_DB, destinationHost: FAKE_PROD_HOST }) } catch (e) { threw = e }
    record('1.3 loadAndVerifyPersistedExport refuses when the archive bytes no longer match the recorded SHA-256', threw !== null && /does not match the SHA-256/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-wrongdb-'))
    const runId = 'emergent-restore-test-wrongdb-0001'
    persistValidatedExport({
      stateDir, runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    let threw = null
    try { await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: 'some_other_db', destinationHost: FAKE_PROD_HOST }) } catch (e) { threw = e }
    record('1.4 loadAndVerifyPersistedExport refuses when destDbName does not match what was persisted', threw !== null && /different destination/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-wronghost-'))
    const runId = 'emergent-restore-test-wronghost-0001'
    persistValidatedExport({
      stateDir, runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    let threw = null
    try { await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: FAKE_PROD_DB, destinationHost: 'srv:some-other-cluster.example.invalid' }) } catch (e) { threw = e }
    record('1.5 loadAndVerifyPersistedExport refuses when destinationHost does not match what was persisted', threw !== null && /different destination/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-wrongrunid-'))
    const runId = 'emergent-restore-test-runidmismatch-0001'
    persistValidatedExport({
      stateDir, runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    const manifestPath = exportManifestPath(stateDir, runId)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, runId: 'a-totally-different-run-id' }, null, 2), 'utf8')
    let threw = null
    try { await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: FAKE_PROD_DB, destinationHost: FAKE_PROD_HOST }) } catch (e) { threw = e }
    record('1.6 loadAndVerifyPersistedExport refuses when the manifest is bound to a different runId than requested', threw !== null && /different runId/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-missingarchive-'))
    const runId = 'emergent-restore-test-missingarchive-0001'
    const persisted = persistValidatedExport({
      stateDir, runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    rmSync(persisted.archivePath)
    let threw = null
    try { await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: FAKE_PROD_DB, destinationHost: FAKE_PROD_HOST }) } catch (e) { threw = e }
    record('1.7 loadAndVerifyPersistedExport refuses when the manifest exists but the archive file it points to does not', threw !== null && /no longer exists on disk/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-delete-'))
    const runId = 'emergent-restore-test-delete-0001'
    persistValidatedExport({
      stateDir, runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB,
    })
    const cleanup = deletePersistedExport({ stateDir, runId })
    record('1.8 deletePersistedExport reports ok and removes the runId-scoped directory', cleanup.ok === true && !existsSync(persistedExportDir(stateDir, runId)))
    let threw = null
    try { await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: FAKE_PROD_DB, destinationHost: FAKE_PROD_HOST }) } catch (e) { threw = e }
    record('1.8 loadAndVerifyPersistedExport refuses after deletePersistedExport removed the export', threw !== null && /REFUSED: no persisted export found/.test(threw.message), threw?.message)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-delete-noop-'))
    const cleanup = deletePersistedExport({ stateDir, runId: 'never-persisted-anything' })
    record('1.9 deletePersistedExport is a safe no-op (never throws) when nothing was ever persisted for this runId', cleanup.ok === true)
  }

  // =========================================================================
  // 2. listPlanFileNames / persistExportForFreshPlan, in isolation,
  //    in-process, against hand-built synthetic plan files -- proves the
  //    "did THIS invocation produce a fresh, source-valid plan" logic on
  //    its own, without needing a real plan run for every case.
  // =========================================================================
  {
    const dir = mkdtempSync(path.join(TMP_DIR, 'unit-listplans-'))
    const runIdA = 'emergent-restore-listtest-aaa'
    const runIdB = 'emergent-restore-listtest-bbb'
    writeFileSync(planFilePath(dir, runIdA), '{}')
    writeFileSync(planFilePath(dir, runIdB), '{}')
    writeFileSync(consumedMarkerPath(dir, runIdA), '{}')
    writeFileSync(path.join(dir, 'export-manifest-not-a-plan.json'), '{}')
    writeFileSync(path.join(dir, 'plan-notes.txt'), 'not json')
    const names = listPlanFileNames(dir)
    record('2.1 listPlanFileNames lists real plan files and nothing else', names.length === 2 && names.includes(path.basename(planFilePath(dir, runIdA))) && names.includes(path.basename(planFilePath(dir, runIdB))), JSON.stringify(names))
    record('2.1 listPlanFileNames excludes single-use consumed markers even though they also end in .json', !names.some((n) => n.endsWith('.consumed.json')))
  }
  {
    const missingDir = path.join(TMP_DIR, 'unit-listplans-does-not-exist')
    const names = listPlanFileNames(missingDir)
    record('2.1 listPlanFileNames returns an empty array (never throws) for a directory that does not exist', Array.isArray(names) && names.length === 0)
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-stepf-nonew-'))
    const plansBefore = listPlanFileNames(stateDir)
    const result = persistExportForFreshPlan({ stateDir, plansBefore, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256 })
    record('2.2 persistExportForFreshPlan reports no-new-plan when the plan-file list did not change', result.status === 'no-new-plan')
    record('2.2 persistExportForFreshPlan creates no export-<runId> directory when there is nothing to persist for', readdirSync(stateDir).every((n) => !n.startsWith('export-')))
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-stepf-ambiguous-'))
    const plansBefore = listPlanFileNames(stateDir)
    const runIdA = 'emergent-restore-ambiguous-aaa'
    const runIdB = 'emergent-restore-ambiguous-bbb'
    writeFileSync(planFilePath(stateDir, runIdA), JSON.stringify({ runId: runIdA, sourceValid: true, destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB }))
    writeFileSync(planFilePath(stateDir, runIdB), JSON.stringify({ runId: runIdB, sourceValid: true, destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB }))
    const result = persistExportForFreshPlan({ stateDir, plansBefore, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256 })
    record('2.3 persistExportForFreshPlan reports ambiguous and persists nothing when more than one new plan file appears at once', result.status === 'ambiguous' && result.newPlanFiles.length === 2)
    record('2.3 persistExportForFreshPlan creates no export-<runId> directory in the ambiguous case', readdirSync(stateDir).every((n) => !n.startsWith('export-')))
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-stepf-invalidsrc-'))
    const plansBefore = listPlanFileNames(stateDir)
    const runId = 'emergent-restore-invalidsrc-0001'
    writeFileSync(planFilePath(stateDir, runId), JSON.stringify({ runId, sourceValid: false, destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB }))
    const result = persistExportForFreshPlan({ stateDir, plansBefore, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256 })
    record('2.4 persistExportForFreshPlan reports invalid-source and persists nothing when the fresh plan is sourceValid:false', result.status === 'invalid-source' && result.plan.runId === runId)
    record('2.4 persistExportForFreshPlan creates no export directory for an invalid-source plan', !existsSync(persistedExportDir(stateDir, runId)))
  }
  {
    const stateDir = mkdtempSync(path.join(TMP_DIR, 'unit-stepf-persisted-'))
    const plansBefore = listPlanFileNames(stateDir)
    const runId = 'emergent-restore-stepfhappy-0001'
    writeFileSync(planFilePath(stateDir, runId), JSON.stringify({ runId, sourceValid: true, destinationHost: FAKE_PROD_HOST, destDbName: FAKE_PROD_DB }))
    const result = persistExportForFreshPlan({ stateDir, plansBefore, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256 })
    record('2.5 persistExportForFreshPlan reports persisted and returns the persisted archive location for a fresh, sourceValid plan', result.status === 'persisted' && existsSync(result.persisted.archivePath))
    const loaded = await loadAndVerifyPersistedExport({ stateDir, runId, destDbName: FAKE_PROD_DB, destinationHost: FAKE_PROD_HOST })
    record('2.5 the export persistExportForFreshPlan wrote can be loaded back through loadAndVerifyPersistedExport exactly as the plan-side Step F always intended', loaded.archivePath === result.persisted.archivePath)
  }

  // =========================================================================
  // 3. Cross-process: the real pipeline. See file header for why Process A
  //    is emergent-production-restore-gate.mjs's own `plan` CLI and why
  //    the plan-side Step F action is simulated with a direct
  //    persistValidatedExport() call. Process B is always the REAL,
  //    unmodified run-render-production-confirm.mjs.
  // =========================================================================

  // 3A. Happy path: a real plan + a real persisted export -> confirm
  // auto-resolves it with NO --export flag and gets exactly as far as a
  // real network attempt against the unreachable fake host -- proving the
  // auto-resolved export was fully ACCEPTED by confirmAndExecuteRestore(),
  // not merely "found".
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-autoresolve-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }

    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    if (!plan) throw new Error('cannot continue Section 3A -- Process A did not produce a plan file')

    // Step G simulation (Sept 2026 addition -- see file header update):
    // confirm now verifies plan integrity (Step 0a) before Step 0b's
    // export auto-resolution even runs; GATE_CLI's bare `plan` never
    // records this itself.
    writePlanIntegrityRecord({
      stateDir: resolvedDir, runId: plan.runId, planFilePath: planFilePath(resolvedDir, plan.runId), keyMaterial: FAKE_PROD_URI,
    })

    const persisted = persistValidatedExport({
      stateDir: resolvedDir, runId: plan.runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: plan.destinationHost, destDbName: plan.destDbName,
    })

    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${plan.runId}`, `--confirmation-token=${plan.confirmationToken}`,
        `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 45000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }

    record('3A. confirm (no --export) reaches Step 0b, the new auto-resolution step', /Step 0b: auto-resolve/.test(output))
    record('3A. confirm auto-resolves and reports the exact persisted archive it found', output.includes(persisted.archivePath))
    record('3A. confirm never reports "no persisted export found" for a run whose export genuinely was persisted', !/no persisted export found/i.test(output))
    record('3A. confirm does not fall back to a "no plan file found" refusal (this is a real, matching plan)', !/no plan file found/i.test(output))
    record('3A. confirm never reports a MigrationSafetyError-shaped refusal at all (authorization genuinely succeeded from the auto-resolved export)', !/REFUSED: cannot authorize/i.test(output))
    record('3A. confirm gets all the way to a real network attempt against the fake destination (the ONLY expected way this stops, once authorized)', /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv|server selection timed out|timed? ?out/i.test(output), output.slice(-1500))
    record('3A. confirm is not exit code 0 (it correctly could not complete a real write against an unreachable fake host)', exit !== 0)
    record('3A. the single-use consumed marker exists -- proof authorization was actually MINTED from the auto-resolved export, not merely attempted', existsSync(consumedMarkerPath(resolvedDir, plan.runId)))
    record('3A. the persisted export is left in place after a FAILED confirm (cleanup is success-only, by design)', existsSync(persisted.archivePath) && existsSync(exportManifestPath(resolvedDir, plan.runId)))
  }

  // 3B. Negative -- missing: a real plan exists (authorization COULD
  // succeed), but no export was ever persisted for its runId. confirm must
  // refuse at export-resolution, before ever reaching
  // confirmAndExecuteRestore() at all.
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-noexport-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }

    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    if (!plan) throw new Error('cannot continue Section 3B -- Process A did not produce a plan file')
    // Step G simulation (see file header update) -- this section is
    // specifically about Step 0b's own "nothing was ever persisted"
    // refusal, so Step 0a must be made to pass first, or this would
    // (correctly, but for the wrong, earlier reason) refuse at Step 0a
    // instead.
    writePlanIntegrityRecord({
      stateDir: resolvedDir, runId: plan.runId, planFilePath: planFilePath(resolvedDir, plan.runId), keyMaterial: FAKE_PROD_URI,
    })
    // Deliberately: no persistValidatedExport() call here.

    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${plan.runId}`, `--confirmation-token=${plan.confirmationToken}`,
        `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 30000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }

    record('3B. confirm (no --export, nothing ever persisted) refuses with a clear, specific error rather than crashing or guessing', exit === 2 && /REFUSED: no persisted export found/.test(output), output.slice(-800))
    record('3B. confirm never reaches the CONFIRM banner / confirmAndExecuteRestore() at all for a run with no persisted export', !/CONFIRM -- this performs a real, gated write/.test(output))
    record('3B. no single-use consumed marker was minted -- authorization was never even attempted', !existsSync(consumedMarkerPath(resolvedDir, plan.runId)))
  }

  // 3C. Negative -- corrupted/tampered at rest: a real plan AND a real
  // persisted export, but the archive's bytes on disk no longer match the
  // SHA-256 recorded when it was persisted. confirm must re-hash fresh and
  // refuse, never trusting the manifest's recorded hash at face value.
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-tamperedsha-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }

    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    if (!plan) throw new Error('cannot continue Section 3C -- Process A did not produce a plan file')

    // Step G simulation (see file header update) -- isolates this section
    // to specifically the export-archive SHA-256 check (Step 0b), rather
    // than an incidental Step 0a "no integrity record" refusal.
    writePlanIntegrityRecord({
      stateDir: resolvedDir, runId: plan.runId, planFilePath: planFilePath(resolvedDir, plan.runId), keyMaterial: FAKE_PROD_URI,
    })

    const persisted = persistValidatedExport({
      stateDir: resolvedDir, runId: plan.runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: plan.destinationHost, destDbName: plan.destDbName,
    })
    writeFileSync(persisted.archivePath, Buffer.concat([readFileSync(persisted.archivePath), Buffer.from('\n-- tampered --\n')]))

    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${plan.runId}`, `--confirmation-token=${plan.confirmationToken}`,
        `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 30000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }

    record('3C. confirm re-hashes the persisted archive fresh and refuses when its bytes no longer match the recorded SHA-256', exit === 2 && /does not match the SHA-256/.test(output), output.slice(-800))
    record('3C. confirm never reaches the CONFIRM banner / confirmAndExecuteRestore() at all for a tampered archive', !/CONFIRM -- this performs a real, gated write/.test(output))
    record('3C. no single-use consumed marker was minted for a tampered/rejected export', !existsSync(consumedMarkerPath(resolvedDir, plan.runId)))
  }

  // 3D. Negative -- tampered identity field: a real plan AND a real
  // persisted export, but the manifest's own destDbName field on disk has
  // been altered after the fact (same threat model as 3C, a different
  // field). confirm must refuse rather than import an export that was
  // actually validated for a different destination than it now claims.
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-tamperedfield-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }

    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    if (!plan) throw new Error('cannot continue Section 3D -- Process A did not produce a plan file')

    // Step G simulation (see file header update) -- isolates this section
    // to specifically the export manifest's destDbName check (Step 0b),
    // rather than an incidental Step 0a "no integrity record" refusal.
    writePlanIntegrityRecord({
      stateDir: resolvedDir, runId: plan.runId, planFilePath: planFilePath(resolvedDir, plan.runId), keyMaterial: FAKE_PROD_URI,
    })

    persistValidatedExport({
      stateDir: resolvedDir, runId: plan.runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: plan.destinationHost, destDbName: plan.destDbName,
    })
    const manifestPath = exportManifestPath(resolvedDir, plan.runId)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, destDbName: 'a_totally_different_db' }, null, 2), 'utf8')

    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${plan.runId}`, `--confirmation-token=${plan.confirmationToken}`,
        `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 30000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }

    record('3D. confirm refuses an export whose manifest destDbName no longer matches the destination being confirmed against', exit === 2 && /different destination/i.test(output), output.slice(-800))
    record('3D. confirm never reaches the CONFIRM banner / confirmAndExecuteRestore() at all for this mismatch', !/CONFIRM -- this performs a real, gated write/.test(output))
    record('3D. no single-use consumed marker was minted for a rejected, identity-mismatched export', !existsSync(consumedMarkerPath(resolvedDir, plan.runId)))
  }

  // 3E. An explicit --export still completely bypasses auto-resolution
  // (Step 0b never even runs) -- proving the new default doesn't change
  // anything about the pre-existing explicit-override path.
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-explicitexport-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }

    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    if (!plan) throw new Error('cannot continue Section 3E -- Process A did not produce a plan file')
    // Step G simulation (see file header update) -- Step 0a still runs
    // even though --export is explicit and Step 0b never will.
    writePlanIntegrityRecord({
      stateDir: resolvedDir, runId: plan.runId, planFilePath: planFilePath(resolvedDir, plan.runId), keyMaterial: FAKE_PROD_URI,
    })
    // Deliberately: no persistValidatedExport() call here either -- if
    // confirm tried to auto-resolve, it would fail with "no persisted
    // export found"; passing --export explicitly must skip that path
    // entirely and succeed regardless.

    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${plan.runId}`, `--confirmation-token=${plan.confirmationToken}`,
        `--export=${exportDir}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 45000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }

    record('3E. an explicit --export skips Step 0b / auto-resolution entirely (never printed)', !/Step 0b/.test(output))
    record('3E. an explicit --export never triggers "no persisted export found", even though nothing was persisted for this runId', !/no persisted export found/i.test(output))
    record("3E. an explicit --export still reaches the real network attempt exactly as before this phase's changes", /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv|server selection timed out|timed? ?out/i.test(output), output.slice(-1500))
  }

  // =========================================================================
  // 4. Static guards. A genuinely SUCCESSFUL confirmAndExecuteRestore()
  //    call can't be produced in this sandbox at all -- it requires a
  //    real, reachable, production-shaped destination, and
  //    checkDestinationIdentityStatic() refuses localhost/
  //    mongodb-memory-server outright, precisely to stop that ever being
  //    simulated as a stand-in for a real Atlas cluster (see
  //    lib/destination-identity.mjs). So the "a persisted export is
  //    deleted ONLY after a genuinely successful, auto-resolved confirm"
  //    behavior is proven here at the source level instead.
  // =========================================================================
  {
    const confirmSrc = readFileSync(CONFIRM_CLI, 'utf8')
    record('4. run-render-production-confirm.mjs calls deletePersistedExport() only inside the "success AND auto-resolved" branch (never unconditionally, never on failure, never for an explicit --export)',
      /if\s*\(\s*!anyFailed\s*&&\s*autoResolvedExport\s*\)\s*\{[\s\S]*?deletePersistedExport\(/.test(confirmSrc)
      && (confirmSrc.match(/deletePersistedExport\(/g) || []).length === 1)
    // Superseded (Sept 2026, later the same month): --confirmation-token is
    // now ALSO auto-resolved by default -- see run-render-production-
    // confirm.mjs's own header ("TOKEN AUTO-RESOLUTION") and the dedicated
    // smoke-test-render-confirm-no-manual-token.mjs suite, which
    // exhaustively covers that behavior. This guard now asserts the
    // opposite of what it originally did: that the auto-resolution really
    // exists (not that it's absent), so this file stays accurate about
    // current behavior without duplicating the dedicated suite's coverage.
    record('4. run-render-production-confirm.mjs CAN auto-resolve --confirmation-token (--run-id alone is sufficient; see smoke-test-render-confirm-no-manual-token.mjs for exhaustive coverage)', /deriveConfirmationToken/.test(confirmSrc) && !/if \(!args\['run-id'\][^)]*confirmation-token/.test(confirmSrc))
  }
  {
    const restoreSrc = readFileSync(PLAN_CLI, 'utf8')
    record("4. run-render-production-restore.mjs no longer defines its own local listPlanFileNames() (imports it from the lib instead, per this phase's refactor)", !/^function listPlanFileNames/m.test(restoreSrc))
    record('4. run-render-production-restore.mjs imports listPlanFileNames and persistExportForFreshPlan from lib/render-export-persistence.mjs', /import\s*\{\s*listPlanFileNames,\s*persistExportForFreshPlan\s*\}\s*from\s*'\.\/lib\/render-export-persistence\.mjs'/.test(restoreSrc))
  }
  {
    const libSrc = readFileSync(path.join(THIS_DIR, 'lib/render-export-persistence.mjs'), 'utf8')
    const importLines = libSrc.split('\n').filter((l) => /^\s*import\b/.test(l) || /\brequire\(/.test(l))
    const bad = importLines.filter((l) => /['"]mongodb['"]|mongodb-memory-server/.test(l))
    record('4. lib/render-export-persistence.mjs never imports mongodb or mongodb-memory-server directly (it only hashes/copies files on disk)', bad.length === 0, bad.join(' | '))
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
    console.log('\n✅ All render-export-persistence checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
