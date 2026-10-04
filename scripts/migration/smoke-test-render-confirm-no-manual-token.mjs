#!/usr/bin/env node
// Test suite for the "no manual --confirmation-token" fix (Sept 2026):
// run-render-production-confirm.mjs's canonical operator command is now
// exactly three flags --
//   node scripts/migration/run-render-production-confirm.mjs \
//     --run-id="<RUN_ID>" --dest-db="jobhunter_ai_prod" \
//     --i-approve-writing-to-production
// -- with no --confirmation-token copy/pasted from a separate `plan`
// invocation's output. This suite proves that removal did not weaken any
// existing protection, and that a NEW one (lib/plan-integrity.mjs's
// HMAC-SHA256 tamper-evidence record, Step G on the plan side / Step 0a on
// the confirm side) closes a gap manual entry never actually closed
// either. See both scripts' own header comments for the full narrative
// ("TOKEN AUTO-RESOLUTION").
//
// WHAT THIS SUITE DOES NOT RE-PROVE: the underlying three-gate
// authorization mechanism itself (token/TTL/single-use/destination
// binding in migrate.mjs's authorizeProductionMigrationWrite(), and
// EMERGENT_PRODUCTION_RESTORE_ENABLED/confirmAndExecuteRestore() in
// emergent-production-restore-gate.mjs) is exhaustively covered, via
// direct in-process function calls, by the existing
// smoke-test-emergent-production-restore-gate.mjs -- neither file was
// modified by this change (verify with `git diff --stat` at commit time;
// this suite deliberately does not attempt to re-prove "unmodified" via
// fragile source-text matching). What THIS suite proves is narrower and
// specific to the new wrapper-layer behavior: (1) the full canonical
// 3-flag command really works, end-to-end, as two REAL, SEPARATE OS
// processes (Requirement A); (2) --i-approve-writing-to-production is
// still mandatory (B); (3) every failure mode Requirement 16 calls out
// (C-J) is still safely, distinctly refused when reached via the new
// no-token path; (4) the confirmation token and MONGO_URL are never
// printed, in either a successful-authorization or a refused run (L, M);
// (5) single-use enforcement (K) and "no production DB modified during
// negative tests" (N) still hold.
//
// TEST METHODOLOGY (reusing patterns already established and reviewed in
// this directory -- see smoke-test-render-persistent-state.mjs's and
// smoke-test-render-export-persistence.mjs's own header comments for the
// original rationale):
//   - "Process A" (plan) is always emergent-production-restore-gate.mjs's
//     own bare `plan` CLI, invoked as a real, separate OS process -- it
//     has no live destination-connectivity pre-flight of its own, unlike
//     run-render-production-restore.mjs's full flow, which (correctly,
//     and out of scope for this fix) cannot be satisfied by any
//     RFC 2606 .invalid host this suite can safely use.
//   - Step F (export persistence) and Step G (integrity record) are
//     simulated with direct, in-process persistValidatedExport() /
//     writePlanIntegrityRecord() calls using the exact same archive/hash/
//     plan data Process A actually produced -- precisely what
//     run-render-production-restore.mjs's own Step F/Step G do internally
//     (each already proven correct in isolation by
//     smoke-test-render-export-persistence.mjs and Section 0 below).
//   - "Process B" (confirm) is always the REAL, unmodified-by-this-suite
//     run-render-production-confirm.mjs, invoked as a real, separate,
//     LATER OS process -- this is deliberate: it is the actual operator-
//     facing CLI, and running it for real is the only way to genuinely
//     prove "no --confirmation-token flag was needed."
//
// Every destination URI used below is an RFC 2606 .invalid hostname,
// structurally never resolvable -- no real network beyond this suite's
// own child processes and localhost, no real database, no real
// credential, anywhere in this file.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomBytes } from 'node:crypto'

import { RUNS_SUBDIR } from './lib/render-persistent-state.mjs'
import { planFilePath, consumedMarkerPath, deriveConfirmationToken } from './lib/restore-token.mjs'
import { checkDestinationIdentityStatic } from './lib/destination-identity.mjs'
import { persistValidatedExport, exportManifestPath } from './lib/render-export-persistence.mjs'
import { writePlanIntegrityRecord, verifyPlanIntegrity, planIntegrityPath } from './lib/plan-integrity.mjs'

const execFileAsync = promisify(execFile)
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONFIRM_CLI = path.join(THIS_DIR, 'run-render-production-confirm.mjs')
const RESTORE_CLI = path.join(THIS_DIR, 'run-render-production-restore.mjs')
// Process A throughout (see file header for why).
const GATE_CLI = path.join(THIS_DIR, 'emergent-production-restore-gate.mjs')

const FAKE_PROD_URI = 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid'
const FAKE_PROD_DB = 'jobhunter_ai_prod'
// A second, distinct .invalid host -- same non-secret shape a real
// production-looking URI would have, structurally never resolvable,
// deliberately DIFFERENT from FAKE_PROD_URI, standing in for "the
// operator is (perhaps accidentally) confirming against a different
// destination than the one `plan` reviewed."
const OTHER_FAKE_PROD_URI = 'mongodb+srv://user:pass@a-totally-different-fake-cluster.example.invalid'
const FAKE_PROD_HOST = checkDestinationIdentityStatic({ uri: FAKE_PROD_URI, dbName: FAKE_PROD_DB }).details.host

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-render-confirm-no-token-test-'))

function buildSyntheticExportDir(dirName = 'synthetic-export') {
  const dir = path.join(TMP_DIR, dirName)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'resumes.json'), JSON.stringify([
    { _id: '507f1f77bcf86cd799439011', id: 'synth-resume-1', userId: 'user_SYNTH1', resume_text: 'synthetic', createdAt: '2026-09-06T08:00:00.000Z' },
  ]))
  return dir
}

function sha256OfBuffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function readTheOnlyPlanFile(dir) {
  const name = readdirSync(dir).find((f) => f.startsWith('plan-') && f.endsWith('.json') && !f.endsWith('.consumed.json'))
  if (!name) return null
  return JSON.parse(readFileSync(path.join(dir, name), 'utf8'))
}

// Runs CONFIRM_CLI as a real, separate child process. Never throws --
// always resolves to { exit, output } (stdout+stderr concatenated,
// matching every sibling suite's convention), so callers can assert on
// output content regardless of success/failure shape.
async function runConfirm(args, childEnv, timeout = 30000) {
  try {
    const r = await execFileAsync(process.execPath, [CONFIRM_CLI, ...args], { env: childEnv, timeout })
    return { exit: 0, output: r.stdout + r.stderr }
  } catch (e) {
    return { exit: typeof e.code === 'number' ? e.code : -1, output: (e.stdout || '') + (e.stderr || '') }
  }
}

// Process A (plan) + Step F/G simulation, composed -- the shared fixture
// builder every full-flow section below uses. Returns { plan, resolvedDir,
// archiveBuf, archiveSha256 }. When backdateGeneratedAtMs is given, the
// plan file is rewritten with an altered generatedAt BEFORE the integrity
// record is computed -- so the record is fully self-consistent with the
// (backdated) bytes actually on disk, faithfully simulating "a plan that
// is genuinely old" rather than "a plan that was tampered with after
// Step G already ran" (a deliberately different, separately-tested,
// scenario -- see Section 3, tests 3d/3i).
async function planWithIntegrity({ exportDir, destUri, destDbName, diskLabel, persistExport = true, backdateGeneratedAtMs = null }) {
  const fakeDisk = mkdtempSync(path.join(TMP_DIR, `fake-disk-${diskLabel}-`))
  const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
  const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: destUri }

  await execFileAsync(process.execPath, [
    GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${destUri}`, `--dest-db=${destDbName}`, `--out-dir=${resolvedDir}`,
  ], { env: childEnv, timeout: 30000 })
  let plan = readTheOnlyPlanFile(resolvedDir)
  if (!plan) throw new Error(`planWithIntegrity(${diskLabel}): Process A did not produce a plan file`)

  if (backdateGeneratedAtMs !== null) {
    plan = { ...plan, generatedAt: new Date(backdateGeneratedAtMs).toISOString() }
    writeFileSync(planFilePath(resolvedDir, plan.runId), JSON.stringify(plan, null, 2), 'utf8')
  }

  // Step G simulation -- run-render-production-restore.mjs's real Step G
  // calls this with keyMaterial: process.env.MONGO_URL, i.e. the exact
  // same destUri used for planning; mirrored exactly here.
  writePlanIntegrityRecord({
    stateDir: resolvedDir, runId: plan.runId, planFilePath: planFilePath(resolvedDir, plan.runId), keyMaterial: destUri,
  })

  let archiveSha256 = null
  if (persistExport) {
    // A REAL tar.gz of exportDir -- unlike the export-content checks
    // (already covered elsewhere), the sections that persist an export
    // here go on to let the real Step 0b re-EXTRACT it (lib/archive-
    // extract.mjs's real magic-byte detection + `tar`), so it must
    // actually be a valid archive, not just bytes with an accurate hash.
    const archivePath = path.join(fakeDisk, 'synthetic-archive.tar.gz')
    await execFileAsync('tar', ['-czf', archivePath, '-C', path.dirname(exportDir), path.basename(exportDir)])
    archiveSha256 = sha256OfBuffer(readFileSync(archivePath))
    persistValidatedExport({
      stateDir: resolvedDir, runId: plan.runId, archivePath, archiveFormat: 'tar.gz', sha256: archiveSha256,
      destinationHost: plan.destinationHost, destDbName: plan.destDbName,
    })
  }

  return { plan, resolvedDir, childEnv, archiveSha256 }
}

async function main() {
  // =========================================================================
  // 0. lib/plan-integrity.mjs -- direct, in-process unit tests. Fast and
  //    precise; does not need a real plan/export/subprocess at all, since
  //    this module is entirely content-agnostic (it hashes whatever bytes
  //    are at planFilePath -- it has no idea, and does not care, that they
  //    happen to be JSON shaped like a restore plan).
  // =========================================================================
  {
    const dir = mkdtempSync(path.join(TMP_DIR, 'unit-plan-integrity-'))
    const runId = 'unit-test-run-1'
    const pPath = path.join(dir, `plan-${runId}.json`)
    writeFileSync(pPath, JSON.stringify({ runId, hello: 'world' }, null, 2), 'utf8')
    const key = 'unit-test-key-material-not-a-real-secret'

    const written = writePlanIntegrityRecord({ stateDir: dir, runId, planFilePath: pPath, keyMaterial: key })
    record('0.1 writePlanIntegrityRecord writes a record at planIntegrityPath()', written.path === planIntegrityPath(dir, runId) && existsSync(written.path))

    const ok = verifyPlanIntegrity({ stateDir: dir, runId, planFilePath: pPath, keyMaterial: key })
    record('0.2 verifyPlanIntegrity passes for an unmodified file + the same key', ok.ok === true)

    record('0.3 the integrity record never contains the raw keyMaterial anywhere in its bytes', !readFileSync(written.path, 'utf8').includes(key))

    // Tamper: change the plan file's bytes after the record was written.
    writeFileSync(pPath, JSON.stringify({ runId, hello: 'TAMPERED' }, null, 2), 'utf8')
    {
      let threw = null
      try { verifyPlanIntegrity({ stateDir: dir, runId, planFilePath: pPath, keyMaterial: key }) } catch (e) { threw = e }
      record('0.4 (F) verifyPlanIntegrity refuses when the plan file bytes changed after recording (tampered plan)', threw !== null && /does not match its recorded integrity hash/i.test(threw.message))
    }
    // Restore original bytes, now vary the key instead (simulates MONGO_URL drift).
    writeFileSync(pPath, JSON.stringify({ runId, hello: 'world' }, null, 2), 'utf8')
    {
      let threw = null
      try { verifyPlanIntegrity({ stateDir: dir, runId, planFilePath: pPath, keyMaterial: 'a-different-key' }) } catch (e) { threw = e }
      record('0.5 verifyPlanIntegrity refuses when keyMaterial differs from what wrote the record (MONGO_URL drift)', threw !== null && /does not match its recorded integrity hash/i.test(threw.message))
    }
    {
      const missingRecordDir = mkdtempSync(path.join(TMP_DIR, 'unit-plan-integrity-norecord-'))
      writeFileSync(path.join(missingRecordDir, `plan-${runId}.json`), JSON.stringify({ runId }), 'utf8')
      let threw = null
      try { verifyPlanIntegrity({ stateDir: missingRecordDir, runId, planFilePath: path.join(missingRecordDir, `plan-${runId}.json`), keyMaterial: key }) } catch (e) { threw = e }
      record('0.6 (D) verifyPlanIntegrity refuses when no integrity record exists at all (a plan predating this mechanism)', threw !== null && /no integrity record found/i.test(threw.message))
    }
    {
      let threw = null
      try { verifyPlanIntegrity({ stateDir: dir, runId: 'never-planned', planFilePath: path.join(dir, 'plan-never-planned.json'), keyMaterial: key }) } catch (e) { threw = e }
      record('0.7 (D) verifyPlanIntegrity refuses when the plan file itself does not exist', threw !== null && /no plan file found/i.test(threw.message))
    }
    {
      // A record that exists but is bound to a different runId (e.g. an
      // operator's copy/paste mistake between two run directories).
      const otherRunId = 'unit-test-run-OTHER'
      const otherPath = path.join(dir, `plan-${otherRunId}.json`)
      writeFileSync(otherPath, JSON.stringify({ runId: otherRunId }, null, 2), 'utf8')
      writePlanIntegrityRecord({ stateDir: dir, runId: otherRunId, planFilePath: otherPath, keyMaterial: key })
      // Now point verifyPlanIntegrity at runId's own plan file but make it
      // read otherRunId's record by constructing the call directly against
      // a copy of the record under runId's expected name.
      const swapDir = mkdtempSync(path.join(TMP_DIR, 'unit-plan-integrity-swap-'))
      writeFileSync(path.join(swapDir, `plan-${runId}.json`), readFileSync(pPath), 'utf8')
      writeFileSync(planIntegrityPath(swapDir, runId), readFileSync(planIntegrityPath(dir, otherRunId)), 'utf8')
      let threw = null
      try { verifyPlanIntegrity({ stateDir: swapDir, runId, planFilePath: path.join(swapDir, `plan-${runId}.json`), keyMaterial: key }) } catch (e) { threw = e }
      record('0.8 verifyPlanIntegrity refuses when the record on disk is bound to a different runId', threw !== null && /bound to a different runId/i.test(threw.message))
    }
    {
      let threw = null
      try { writePlanIntegrityRecord({ stateDir: dir, runId: 'x', planFilePath: path.join(dir, 'plan-x.json'), keyMaterial: null }) } catch (e) { threw = e }
      record('0.9 writePlanIntegrityRecord throws without keyMaterial (never silently skips recording)', threw !== null && /no key material available/i.test(threw.message))
    }
    {
      let threw = null
      try { writePlanIntegrityRecord({ stateDir: dir, runId: 'never-written', planFilePath: path.join(dir, 'plan-never-written.json'), keyMaterial: key }) } catch (e) { threw = e }
      record('0.10 writePlanIntegrityRecord throws when the plan file it should describe does not exist', threw !== null && /does not exist/i.test(threw.message))
    }
    record('0.11 verifyPlanIntegrity uses a constant-time comparison for the HMAC (timingSafeEqual), not a plain ===', /timingSafeEqual/.test(readFileSync(path.join(THIS_DIR, 'lib/plan-integrity.mjs'), 'utf8')))
  }

  // =========================================================================
  // 1. Static guards: the wrapper scripts actually wire Step G / Step 0a /
  //    the relaxed argument requirement in, and nothing reintroduces a
  //    hard --confirmation-token requirement.
  // =========================================================================
  {
    const restoreSrc = readFileSync(RESTORE_CLI, 'utf8')
    record('1.1 run-render-production-restore.mjs imports writePlanIntegrityRecord', /import\s*\{\s*writePlanIntegrityRecord\s*\}\s*from\s*'\.\/lib\/plan-integrity\.mjs'/.test(restoreSrc))
    record('1.2 run-render-production-restore.mjs actually calls writePlanIntegrityRecord(', /writePlanIntegrityRecord\(\{/.test(restoreSrc))

    const confirmSrc = readFileSync(CONFIRM_CLI, 'utf8')
    record('1.3 run-render-production-confirm.mjs imports verifyPlanIntegrity', /import\s*\{\s*verifyPlanIntegrity\s*\}\s*from\s*'\.\/lib\/plan-integrity\.mjs'/.test(confirmSrc))
    record('1.4 run-render-production-confirm.mjs calls verifyPlanIntegrity(', /verifyPlanIntegrity\(\{/.test(confirmSrc))
    const verifyIdx = confirmSrc.indexOf('verifyPlanIntegrity({')
    const confirmCallIdx = confirmSrc.indexOf('await confirmAndExecuteRestore({')
    record('1.5 verifyPlanIntegrity() runs BEFORE confirmAndExecuteRestore() is ever invoked (source order)', verifyIdx > -1 && confirmCallIdx > -1 && verifyIdx < confirmCallIdx)
    record('1.6 the required-flags check no longer includes confirmation-token', !/if \(!args\['run-id'\][^)]*confirmation-token/.test(confirmSrc))
    record('1.7 --run-id is still required', /if \(!args\['run-id'\]/.test(confirmSrc))
    record('1.8 --dest-db is still required', /args\['dest-db'\]/.test(confirmSrc) && /!args\['dest-db'\]/.test(confirmSrc))
    record('1.9 --i-approve-writing-to-production is still mandatory (unchanged check present)', /flags\.has\('i-approve-writing-to-production'\)/.test(confirmSrc))
    record('1.10 an explicit --confirmation-token is still honored when given (args[\'confirmation-token\'] ||)', /args\['confirmation-token'\]\s*\|\|\s*deriveConfirmationToken/.test(confirmSrc))
    record('1.11 confirmationToken passed to confirmAndExecuteRestore is the resolved variable, never re-reading args directly', /confirmAndExecuteRestore\(\{[\s\S]{0,80}confirmationToken,/.test(confirmSrc))
  }

  const exportDir = buildSyntheticExportDir()

  // =========================================================================
  // 2. THE canonical 3-flag command, as two REAL, SEPARATE OS processes.
  //    (A) plan -> confirm with no --confirmation-token AND no --export.
  // =========================================================================
  {
    const { plan, resolvedDir, childEnv } = await planWithIntegrity({
      exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, diskLabel: 'canonical',
    })
    const expectedToken = deriveConfirmationToken(plan.runId)

    const { exit, output } = await runConfirm([
      `--run-id=${plan.runId}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv, 45000)

    record('2.1 (A) the canonical 3-flag command does not hit the old "Usage" refusal (no longer requires --confirmation-token)', !/^Usage: node scripts\/migration\/run-render-production-confirm\.mjs/m.test(output))
    record('2.2 (A) Step 0a (plan integrity) runs and passes', /Step 0a: verify the plan file/.test(output) && /OK -- plan file matches its recorded integrity hash/.test(output))
    record('2.3 (A) the confirmation token is reported as auto-resolved, not explicitly supplied', /confirmation token: auto-resolved from --run-id/.test(output))
    record('2.4 (A) Step 0b (export auto-resolution) also runs -- the full 3-flag command needs no --export either', /Step 0b: auto-resolve the validated export/.test(output))
    record('2.5 confirm never reports "no plan file found" (a real, matching, integrity-verified plan)', !/no plan file found/i.test(output))
    record('2.6 confirm never reports a MigrationSafetyError-shaped refusal (authorization genuinely succeeded)', !/REFUSED: cannot authorize/i.test(output))
    record('2.7 confirm gets all the way to a real network attempt against the fake destination (nothing was skipped)', /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv|server selection timed out|timed? ?out/i.test(output), output.slice(-1200))
    record('2.8 confirm is not exit code 0 (cannot complete a real write against an unreachable fake host)', exit !== 0)
    record('2.9 (K) the single-use consumed marker now exists -- authorization was actually minted', existsSync(consumedMarkerPath(resolvedDir, plan.runId)))
    record('2.10 (L) the actual confirmation token value is never printed anywhere in normal output', !output.includes(expectedToken))
    record('2.11 (M) the destination credential (MONGO_URL) is never printed anywhere in normal output', !output.includes(FAKE_PROD_URI) && !output.includes('user:pass'))
    record('2.12 (N) no completed migration results were reported (this run never reached a real write)', !/"status":\s*"COMPLETED"/.test(output))

    // (K) re-run the EXACT SAME canonical command a second time -- single-use
    // must still refuse, even though no --confirmation-token was ever typed
    // either time.
    const second = await runConfirm([
      `--run-id=${plan.runId}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv, 30000)
    record('2.13 (K) re-running the same canonical command for the same runId is refused -- single-use still holds through the no-token path', second.exit !== 0 && /already been used to authorize a write once/i.test(second.output))
    record('2.14 (L, M again) the single-use refusal itself also never prints the token or the credential', !second.output.includes(expectedToken) && !second.output.includes(FAKE_PROD_URI))
  }

  // =========================================================================
  // 3. Negative tests (Requirement 16, B-J), all through the no-token path.
  // =========================================================================

  // 3a. (B) approval flag mandatory -- cheapest test, needs no plan/export
  // at all (this check runs before any file or network I/O).
  {
    const childEnv = { ...process.env, MONGO_URL: FAKE_PROD_URI }
    const { exit, output } = await runConfirm([`--run-id=some-run-id-shape-ok`, `--dest-db=${FAKE_PROD_DB}`], childEnv)
    record('3a. (B) --i-approve-writing-to-production remains mandatory -- refused without it, before touching any file', exit === 1 && /Refusing without --i-approve-writing-to-production/.test(output))
  }

  // 3b. Malformed --run-id (path-traversal defense-in-depth, Requirement
  // 21) is refused before any path is constructed from it at all -- output
  // must not even reach Step 0.
  {
    const childEnv = { ...process.env, MONGO_URL: FAKE_PROD_URI }
    const { exit, output } = await runConfirm([
      `--run-id=../../../../etc/passwd`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv)
    record('3b. a malformed --run-id (path-traversal shape) is refused on format alone', exit === 2 && /unexpected shape/i.test(output))
    record('3b. ...and refused BEFORE any directory is even resolved (never reaches "Step 0:")', !/Step 0:/.test(output))
  }

  // 3c. (C) wrong/unplanned runId -- well-formed, but no plan was ever
  // written for it. Caught at Step 0a now (no integrity record / no plan
  // file), not deep inside migrate.mjs -- still a clean, specific refusal.
  {
    // A real, writable state directory must resolve (Step 0) so execution
    // actually reaches Step 0a -- otherwise this would (correctly, but
    // for the wrong reason for this specific test) refuse at Step 0
    // instead, since no /mnt/migration disk exists in this sandbox.
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-neverplanned-'))
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }
    const neverPlannedRunId = `emergent-restore-never-planned-${randomBytes(4).toString('hex')}`
    const { exit, output } = await runConfirm([
      `--run-id=${neverPlannedRunId}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv)
    record('3c. (C) a well-formed but never-planned runId is refused (Step 0a: no plan file found)', exit === 2 && /Step 0a/.test(output) && /no plan file found/i.test(output))
  }

  // 3d. (F) tampered plan: bytes altered on disk AFTER Step G recorded
  // its integrity hash. Refused at Step 0a specifically, never reaching
  // export resolution or confirmAndExecuteRestore at all.
  {
    const { plan, resolvedDir, childEnv } = await planWithIntegrity({
      exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, diskLabel: 'tamper-after-integrity', persistExport: false,
    })
    const pPath = planFilePath(resolvedDir, plan.runId)
    // Alter a field the deep migrate.mjs checks do NOT look at, so this
    // failure can only be explained by the integrity check, not incidentally
    // by some other, unrelated, pre-existing check.
    const tampered = { ...plan, validationReasons: [...(plan.validationReasons || []), 'INJECTED'] }
    writeFileSync(pPath, JSON.stringify(tampered, null, 2), 'utf8')

    const { exit, output } = await runConfirm([
      `--run-id=${plan.runId}`, `--export=${exportDir}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv)
    record('3d. (F) a plan tampered with after Step G ran is refused at Step 0a specifically', exit === 2 && /Step 0a/.test(output) && /does not match its recorded integrity hash/i.test(output))
    record('3d. ...and never reaches export resolution or confirmAndExecuteRestore', !/Step 0b/.test(output) && !/REFUSED: cannot authorize/i.test(output))
  }

  // 3e. A plan with NO integrity record at all -- simulates a plan
  // generated before this mechanism existed (e.g. by an old build, or by
  // GATE_CLI's own bare `plan` CLI with no Step G ever run against it).
  // Must be safely refused, never silently accepted.
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-norecord-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }
    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    if (!plan) throw new Error('3e: Process A did not produce a plan file')
    // Deliberately: no writePlanIntegrityRecord() call here.

    const { exit, output } = await runConfirm([
      `--run-id=${plan.runId}`, `--export=${exportDir}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv)
    record('3e. a plan with no integrity record (predates this mechanism) is refused, not silently accepted', exit === 2 && /no integrity record found/i.test(output))
  }

  // 3f. (G) destination host mismatch: `plan` reviewed one host,
  // `confirm` is attempted against a different one. Because Step 0a's
  // HMAC is keyed by the live destination URI itself, this is now caught
  // EARLIER, at Step 0a (the recomputed HMAC structurally cannot match
  // once the key differs) -- strictly more defense-in-depth than before,
  // not less. migrate.mjs's own, deeper, independent host-binding check
  // (plan.destinationHost !== identity.details.host) remains fully intact
  // and unmodified as its own backstop -- proven directly, in-process, by
  // the existing smoke-test-emergent-production-restore-gate.mjs, which
  // this suite does not duplicate.
  {
    const { plan, resolvedDir } = await planWithIntegrity({
      exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, diskLabel: 'host-mismatch', persistExport: false,
    })
    const differentHostEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: path.dirname(resolvedDir), MONGO_URL: OTHER_FAKE_PROD_URI }
    const { exit, output } = await runConfirm([
      `--run-id=${plan.runId}`, `--export=${exportDir}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], differentHostEnv)
    record('3f. (G) confirming against a different destination host than `plan` reviewed is refused', exit === 2 && (/does not match its recorded integrity hash/i.test(output) || /different destination/i.test(output)))
    record('3f. ...and, specifically, it is Step 0a that catches it first (MONGO_URL is the HMAC key material)', /Step 0a/.test(output) && !/REFUSED: cannot authorize/i.test(output))
  }

  // 3g. (H) destination DB mismatch. NOTE on which layer actually catches
  // this, empirically confirmed rather than assumed: checkDestinationIdentityStatic()
  // (lib/destination-identity.mjs) only ever reports ok:true for EXACTLY
  // EXPECTED_DESTINATION_DB_NAME ('jobhunter_ai_prod') -- there is no
  // second "valid-looking but different" db name to test the deeper
  // migrate.mjs plan.destDbName-vs-current binding check in true
  // isolation from that static identity gate; any arbitrary wrong
  // --dest-db is already refused earlier, by validateRestoreTarget()'s own
  // identity check, before authorizeProductionMigrationWrite() (and its
  // specific plan-vs-current binding comparison) is ever reached. That
  // deeper check remains fully intact and unmodified regardless (see
  // smoke-test-emergent-production-restore-gate.mjs, which exercises it
  // directly by constructing a plan/confirm pair that BOTH pass identity
  // but at different hosts -- not possible here with dbName alone). What
  // this test proves is narrower and still real: a wrong --dest-db is
  // still safely refused end-to-end through the new no-token wrapper.
  {
    const { plan, childEnv } = await planWithIntegrity({
      exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, diskLabel: 'db-mismatch', persistExport: false,
    })
    const { exit, output } = await runConfirm([
      `--run-id=${plan.runId}`, `--export=${exportDir}`, `--dest-db=a_totally_different_db`, '--i-approve-writing-to-production',
    ], childEnv)
    record('3g. (H) a --dest-db that does not match what `plan` reviewed is refused', exit === 2 && /destination.{0,40}identity check failed|WRONG_DB_NAME/i.test(output))
    record('3g. ...Step 0a itself passed first (same MONGO_URL/host as planned -- this is genuinely a destDbName-shaped refusal)', /OK -- plan file matches its recorded integrity hash/.test(output))
  }

  // 3h. (E) expired plan: internally self-consistent (integrity record
  // matches the actual, backdated bytes on disk -- this is NOT the same
  // scenario as 3d/tampering), but generatedAt is outside CONFIRMATION_TTL_MS.
  {
    const { plan, childEnv } = await planWithIntegrity({
      exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, diskLabel: 'expired',
      backdateGeneratedAtMs: Date.now() - 2 * 60 * 60 * 1000, // 2 hours ago
    })
    const { exit, output } = await runConfirm([
      `--run-id=${plan.runId}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv)
    record('3h. (E) an internally-consistent but stale plan (generatedAt 2h ago) is refused', exit === 2 && /stale or has an invalid timestamp/i.test(output))
    record('3h. ...Step 0a passed cleanly first (proves this is genuinely the TTL check, not a tamper false-positive)', /OK -- plan file matches its recorded integrity hash/.test(output))
  }

  // 3i. (I, J) persisted export tampering / SHA mismatch -- the plan
  // itself and its integrity record are untouched (Step 0a passes); the
  // PERSISTED EXPORT ARCHIVE bytes are altered at rest after Step F
  // persisted it. Same underlying check either way this is described
  // (loadAndVerifyPersistedExport() re-hashes fresh and compares to the
  // manifest's recorded sha256) -- pre-existing, unmodified by this fix,
  // re-proven here specifically through the no-token path.
  {
    const { plan, resolvedDir, childEnv } = await planWithIntegrity({
      exportDir, destUri: FAKE_PROD_URI, destDbName: FAKE_PROD_DB, diskLabel: 'export-tamper',
    })
    const manifest = JSON.parse(readFileSync(exportManifestPath(resolvedDir, plan.runId), 'utf8'))
    const archivePath = path.join(resolvedDir, `export-${plan.runId}`, manifest.archiveFileName)
    writeFileSync(archivePath, Buffer.concat([readFileSync(archivePath), Buffer.from('tampered-bytes')]))

    const { exit, output } = await runConfirm([
      `--run-id=${plan.runId}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
    ], childEnv)
    record('3i. (I, J) a persisted export archive tampered with at rest is refused (SHA-256 no longer matches)', exit === 2 && /does not match the SHA-256 recorded when it was planned/i.test(output))
    record('3i. ...Step 0a (plan integrity) passed cleanly first -- this is specifically an export-layer refusal', /OK -- plan file matches its recorded integrity hash/.test(output))
  }

  // =========================================================================
  // 4. A light static guard: the wrapper still delegates to the real,
  //    unmodified confirmAndExecuteRestore() -- never a local reimplementation.
  // =========================================================================
  {
    const confirmSrc = readFileSync(CONFIRM_CLI, 'utf8')
    record('4.1 run-render-production-confirm.mjs still imports confirmAndExecuteRestore unmodified from emergent-production-restore-gate.mjs', /import\s*\{\s*confirmAndExecuteRestore\s*\}\s*from\s*'\.\/emergent-production-restore-gate\.mjs'/.test(confirmSrc))
    const integritySrc = readFileSync(path.join(THIS_DIR, 'lib/plan-integrity.mjs'), 'utf8')
    const importLines = integritySrc.split('\n').filter((l) => /^\s*import\b/.test(l))
    const nonCoreImports = importLines.filter((l) => !/node:fs|node:crypto|node:path/.test(l))
    record('4.2 lib/plan-integrity.mjs stays dependency-free (only node:fs/crypto/path), matching its own header', nonCoreImports.length === 0, nonCoreImports.join(' | '))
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
    console.log('\n✅ All render-confirm-no-manual-token checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
