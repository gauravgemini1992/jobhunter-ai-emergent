#!/usr/bin/env node
// Test suite for the Render plan<->confirm persistence fix (Sept 2026): a
// real production Render run reached `confirm` and was refused with "no
// plan file found for runId '...' at the expected location", because
// run-render-production-restore.mjs's old default resolved a FRESH random
// OS temp directory on every single invocation, so a later, separate
// `confirm` invocation could never find what an earlier `plan` invocation
// wrote. The fix: scripts/migration/lib/render-persistent-state.mjs
// resolves BOTH the plan-side (run-render-production-restore.mjs) and the
// new confirm-side (run-render-production-confirm.mjs) --out-dir default
// to the SAME durable directory -- notcookedjobs-production's existing
// 1GB persistent Render Disk, mounted at /mnt/migration -- and throws
// rather than silently falling back to ephemeral storage if that disk
// isn't present.
//
// This suite proves TWO things the existing
// smoke-test-emergent-production-restore-gate.mjs suite does not (that
// suite thoroughly covers the actual gate LOGIC -- token/TTL/single-use/
// destination-binding checks -- entirely via direct, in-process function
// calls that share one Node process's memory and an outDir the test
// itself already knows):
//   1. resolveRestoreStateDir()'s own resolution/fail-safe logic, in
//      isolation (Section 1).
//   2. That a REAL `plan` invocation in one OS process and a REAL
//      `confirm` invocation in a completely SEPARATE, later OS process --
//      communicating with each other through nothing but a shared
//      directory on disk, exactly like two separate Render Shell sessions
//      -- correctly hand off authorization (Section 2), and that a
//      missing, or a tampered/stale, plan is still correctly refused even
//      through this same real cross-process path (Section 3).
//
// A NOTE ON WHICH SCRIPT PLAYS "PROCESS A" IN SECTIONS 2B/3:
// run-render-production-restore.mjs's own plan flow goes through
// run-local-production-restore.mjs's shared runPlanMode(), which performs
// a REAL, live destination-connectivity ping (check-destination-
// connectivity.mjs) as a hard gate BEFORE it ever calls planRestore() --
// deliberately: "no production confirmation token is created for a run
// that never reached a reachable destination" (that function's own
// comment). That gate is correct, pre-existing, and explicitly out of
// scope for this fix to touch or weaken, but it also means no
// RFC 2606 .invalid host (or any host this sandbox can safely fabricate)
// can ever get a run through it to a written plan file. Section 2A below
// runs the REAL, modified run-render-production-restore.mjs anyway, as a
// real subprocess, and proves its own new Step 0 resolves/prints the
// correct durable directory and the run gets cleanly through download/
// extract/static-validation before stopping -- safely and expectedly --
// at that unmodified connectivity gate. Section 2B and Section 3 then use
// emergent-production-restore-gate.mjs's own `plan` CLI directly (the
// exact function runPlanMode() itself calls once its connectivity gate
// passes -- planRestore() never throws on an unreachable destination, it
// only records destinationError, and authorizeProductionMigrationWrite()
// only requires sourceValid:true, never destinationReachable) to produce a
// real plan file, so the actual cross-process AUTHORIZATION mechanism this
// fix repairs can be proven end-to-end without needing live Atlas-like
// network infrastructure this sandbox cannot safely provide. Process B in
// every case is the REAL, unmodified run-render-production-confirm.mjs,
// always resolving its own --out-dir default for real.
//
// Every destination URI used below is either an RFC 2606 .invalid
// hostname (structurally never resolvable -- same pattern
// smoke-test-emergent-production-restore-gate.mjs already establishes) or
// a local, disposable file server on 127.0.0.1. No real network beyond
// localhost, no real database, no real credential, anywhere in this file.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

import { resolveRestoreStateDir, tryResolveRestoreStateDir, DEFAULT_DISK_MOUNT, RUNS_SUBDIR } from './lib/render-persistent-state.mjs'
import { planFilePath, consumedMarkerPath, deriveConfirmationToken } from './lib/restore-token.mjs'
// Sept 2026: run-render-production-confirm.mjs now runs a plan-integrity
// check (Step 0a, lib/plan-integrity.mjs) before anything else -- refusing
// outright if no integrity record exists for the runId being confirmed.
// GATE_CLI's own bare `plan` CLI (this file's "Process A", see the header
// note on why) never runs Step G (which only run-render-production-
// restore.mjs's real plan flow does), so every real-plan fixture below
// now needs this simulated explicitly, exactly like Step F already is
// (persistExportForFreshPlan/persistValidatedExport) -- otherwise Section
// 2B's happy path would refuse at Step 0a instead of reaching a real
// network attempt, and Sections 3b/3c would "pass" for the wrong reason
// (missing integrity record) rather than the scenario each actually
// claims to test (tampering / staleness). See
// smoke-test-render-confirm-no-manual-token.mjs for the dedicated,
// exhaustive suite covering Step 0a itself.
import { writePlanIntegrityRecord } from './lib/plan-integrity.mjs'

const execFileAsync = promisify(execFile)
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLAN_CLI = path.join(THIS_DIR, 'run-render-production-restore.mjs')
const CONFIRM_CLI = path.join(THIS_DIR, 'run-render-production-confirm.mjs')
// The shared, Mac-and-Render-common gate CLI underneath both of the above
// -- used directly in Sections 2B/3 as "process A" (see the file header's
// note on why). Its own `plan` subcommand calls planRestore() with no
// connectivity pre-flight gate of its own, unlike run-render-production-
// restore.mjs's full flow.
const GATE_CLI = path.join(THIS_DIR, 'emergent-production-restore-gate.mjs')

const FAKE_PROD_URI = 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid'
const FAKE_PROD_DB = 'jobhunter_ai_prod'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-render-persistent-state-test-'))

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

// Serves exactly one file at 127.0.0.1:<ephemeral port>/export.tar.gz for
// the lifetime of the returned server -- standing in for the direct-
// download HTTPS URL run-render-production-restore.mjs expects, without
// any real external network access. Returns { url, close }.
function serveFile(filePath) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/gzip' })
      createReadStream(filePath).pipe(res)
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ url: `http://127.0.0.1:${port}/export.tar.gz`, close: () => new Promise((r) => server.close(r)) })
    })
  })
}

// Reads whichever plan-*.json (never *.consumed.json) file exists in
// dir -- there is only ever one in these tests, since each gets its own
// fresh TMP subdirectory.
function readTheOnlyPlanFile(dir) {
  const name = readdirSync(dir).find((f) => f.startsWith('plan-') && f.endsWith('.json') && !f.endsWith('.consumed.json'))
  if (!name) return null
  return JSON.parse(readFileSync(path.join(dir, name), 'utf8'))
}

async function main() {
  // =========================================================================
  // 1. resolveRestoreStateDir() — pure(ish) resolution/fail-safe logic, in
  //    isolation. RENDER_MIGRATION_DISK_PATH stands in for the real
  //    /mnt/migration mount for every case except the very last one, which
  //    deliberately leaves it unset to prove the REAL default behaves
  //    safely in an environment (like this sandbox, or a Render service
  //    with no disk attached) where /mnt/migration genuinely does not
  //    exist.
  // =========================================================================
  {
    const explicitDir = path.join(TMP_DIR, 'explicit-out-dir')
    const resolved = resolveRestoreStateDir(explicitDir)
    record('1. An explicit out-dir is returned resolved, unchanged, regardless of any disk setting', resolved === path.resolve(explicitDir))
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-'))
    const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
    process.env.RENDER_MIGRATION_DISK_PATH = fakeDisk
    try {
      const resolved = resolveRestoreStateDir(undefined)
      record('1. No explicit out-dir + a real, writable RENDER_MIGRATION_DISK_PATH -> resolves to <mount>/emergent-restore-runs', resolved === path.join(fakeDisk, RUNS_SUBDIR))
      record('1. That directory was actually created on disk', existsSync(resolved) && statSync(resolved).isDirectory())
      const resolvedAgain = resolveRestoreStateDir(undefined)
      record('1. Calling it again (simulating a second, later process) is idempotent and resolves identically', resolvedAgain === resolved)
    } finally {
      if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
      else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
    }
  }
  {
    const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
    process.env.RENDER_MIGRATION_DISK_PATH = path.join(TMP_DIR, 'this-path-does-not-exist')
    try {
      let threw = null
      try { resolveRestoreStateDir(undefined) } catch (e) { threw = e }
      record('1. A configured mount path that does not exist -> throws (never silently falls back to ephemeral storage)', threw !== null && /expected a persistent disk/i.test(threw.message))
      record('1. The error names notcookedjobs-production, so an operator on the wrong service knows what to do', threw !== null && /notcookedjobs-production/.test(threw.message))
    } finally {
      if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
      else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
    }
  }
  {
    const aFile = path.join(TMP_DIR, 'a-plain-file-not-a-directory')
    writeFileSync(aFile, 'not a directory')
    const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
    process.env.RENDER_MIGRATION_DISK_PATH = aFile
    try {
      let threw = null
      try { resolveRestoreStateDir(undefined) } catch (e) { threw = e }
      record('1. A configured mount path that exists but is a FILE, not a directory -> throws', threw !== null && /expected a persistent disk/i.test(threw.message))
    } finally {
      if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
      else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
    }
  }
  {
    // Deliberately unset -- exercises the REAL default (DEFAULT_DISK_MOUNT,
    // '/mnt/migration'), which does not exist in this sandbox/CI
    // environment, exactly like it would not exist on a Render service
    // with no disk attached (e.g. notcookedjobs-prod-validation). This is
    // the single most important case in this section: it proves the
    // actual shipped default fails CLOSED, not open, when the disk isn't
    // there.
    const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
    delete process.env.RENDER_MIGRATION_DISK_PATH
    try {
      const diskReallyExistsHere = existsSync(DEFAULT_DISK_MOUNT)
      if (diskReallyExistsHere) {
        record('1. (skipped -- this host genuinely has /mnt/migration; not a meaningful negative test here)', true)
      } else {
        let threw = null
        try { resolveRestoreStateDir(undefined) } catch (e) { threw = e }
        record(`1. The REAL default (${DEFAULT_DISK_MOUNT}) throws in an environment without that disk, rather than silently using ephemeral storage`, threw !== null && /expected a persistent disk/i.test(threw.message))
      }
    } finally {
      if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
      else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
    }
  }

  // =========================================================================
  // 1B. tryResolveRestoreStateDir() -- the non-throwing companion added
  //     Sept 2026 for run-local-production-restore.mjs's `verify` mode
  //     (see that file and lib/render-persistent-state.mjs's own header
  //     for the "EACCES ... mkdir '/app/.emergent-restore-runs'" bug this
  //     exists to fix). This section covers the helper itself, in
  //     isolation; Section 2C below covers verify mode's real, end-to-end
  //     use of it.
  // =========================================================================
  {
    const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
    delete process.env.RENDER_MIGRATION_DISK_PATH
    try {
      if (existsSync(DEFAULT_DISK_MOUNT)) {
        record('1B. (skipped -- this host genuinely has /mnt/migration; not a meaningful negative test here)', true)
      } else {
        const result = tryResolveRestoreStateDir()
        record('1B. No RENDER_MIGRATION_DISK_PATH and no real /mnt/migration -> returns null, does NOT throw (unlike resolveRestoreStateDir())', result === null)
      }
    } finally {
      if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
      else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
    }
  }
  {
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-1b-'))
    const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
    process.env.RENDER_MIGRATION_DISK_PATH = fakeDisk
    try {
      const result = tryResolveRestoreStateDir()
      record('1B. A real, writable RENDER_MIGRATION_DISK_PATH -> returns the same <mount>/emergent-restore-runs resolveRestoreStateDir() would', result === path.join(fakeDisk, RUNS_SUBDIR))
      record('1B. That directory was actually created on disk (delegates the real creation to resolveRestoreStateDir(), not a parallel implementation)', existsSync(result) && statSync(result).isDirectory())
    } finally {
      if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
      else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
    }
  }
  {
    // Mount path exists but is a plain file, not a directory -- treated
    // the same as "not really there" (null, not a throw): matches
    // resolveRestoreStateDir()'s own error text, which does not
    // distinguish "does not exist" from "exists but is not a directory"
    // either, so there is no information this helper would be discarding
    // by returning null for both.
    const aFile = path.join(TMP_DIR, 'a-plain-file-not-a-directory-1b')
    writeFileSync(aFile, 'not a directory')
    const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
    process.env.RENDER_MIGRATION_DISK_PATH = aFile
    try {
      const result = tryResolveRestoreStateDir()
      record('1B. A configured mount path that exists but is a FILE, not a directory -> returns null (never throws)', result === null)
    } finally {
      if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
      else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
    }
  }
  {
    // A mount that IS a real, present directory but cannot actually be
    // written into must still surface loudly -- this is unambiguously a
    // broken real-disk environment at that point, not "must be a Mac".
    // Reproduced the same way Section 3 of
    // smoke-test-disposable-mongo-cache-dir.mjs proves an analogous
    // permission failure: a real unwritable directory, exercised as-is
    // (root can bypass permission bits, so this assertion is skipped,
    // not faked, when running as root -- exactly like that suite's own
    // guard).
    const canCheckUnwritable = typeof process.getuid !== 'function' || process.getuid() !== 0
    if (!canCheckUnwritable) {
      record('1B. (skipped -- running as root, which bypasses directory permission bits; cannot meaningfully test an unwritable-but-present mount here)', true)
    } else {
      const unwritableMount = mkdtempSync(path.join(TMP_DIR, 'fake-disk-unwritable-'))
      const { chmodSync } = await import('node:fs')
      chmodSync(unwritableMount, 0o555)
      const prevEnv = process.env.RENDER_MIGRATION_DISK_PATH
      process.env.RENDER_MIGRATION_DISK_PATH = unwritableMount
      try {
        let threw = null
        try { tryResolveRestoreStateDir() } catch (e) { threw = e }
        record('1B. A present-but-unwritable mount throws (delegates to resolveRestoreStateDir(), does not silently return null)', threw !== null)
      } finally {
        chmodSync(unwritableMount, 0o755)
        if (prevEnv === undefined) delete process.env.RENDER_MIGRATION_DISK_PATH
        else process.env.RENDER_MIGRATION_DISK_PATH = prevEnv
      }
    }
  }

  // =========================================================================
  // 2A. The REAL, modified run-render-production-restore.mjs, as a real
  //     subprocess: proves its new Step 0 resolves and prints the correct
  //     durable directory, and the run gets cleanly through download/
  //     SHA-256/extract/static-export-validation, before stopping safely
  //     at the pre-existing, unmodified, real destination-connectivity
  //     gate (see the file header for why that gate can't be satisfied
  //     here, and why that's fine -- this section is not about that gate).
  // =========================================================================
  {
    const exportDir = buildSyntheticExportDir()
    const archivePath = path.join(TMP_DIR, 'export-2a.tar.gz')
    await execFileAsync('tar', ['-czf', archivePath, '-C', path.dirname(exportDir), path.basename(exportDir)])
    const sha256 = await sha256OfFile(archivePath)
    const { url, close } = await serveFile(archivePath)
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-2a-'))
    const expectedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }
    try {
      let exit = null, output = ''
      try {
        const r = await execFileAsync(process.execPath, [PLAN_CLI, `--source-url=${url}`, `--sha256=${sha256}`, `--dest-db=${FAKE_PROD_DB}`], { env: childEnv, timeout: 45000 })
        exit = 0; output = r.stdout + r.stderr
      } catch (e) {
        exit = typeof e.code === 'number' ? e.code : -1
        output = (e.stdout || '') + (e.stderr || '')
      }
      record('2A. run-render-production-restore.mjs Step 0 prints the correct resolved run-state directory', output.includes(expectedDir))
      record('2A. gets cleanly through download / SHA-256 match / extract / static export validation (Steps A-D)', /\bMATCH\b/.test(output) && /export validation \(verify-emergent-export-static\.mjs/.test(output) && /All static checks passed/.test(output), output.slice(0, 1500))
      record('2A. then stops cleanly (not a crash) at the pre-existing, unmodified, real destination-connectivity check', exit !== 0 && /\[STOPPED\]/.test(output) && /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv/i.test(output), output.slice(-1000))
      record('2A. no uncaught exception / raw stack trace reached the top level (the try/catch this fix restructured Step 0 into still works)', !/UnhandledPromiseRejection|at main \(file:/.test(output))
    } finally {
      await close()
    }
  }

  // =========================================================================
  // 2B. The actual cross-process authorization hand-off this fix repairs:
  //     a REAL `plan` invocation in one OS process (Process A) and a REAL,
  //     SEPARATE, LATER `confirm` invocation in another (Process B) --
  //     communicating only through RENDER_MIGRATION_DISK_PATH (standing in
  //     for the real /mnt/migration mount) -- exactly the "process A
  //     plans, process B confirms" scenario that failed for real on Render
  //     before this fix. Process A = emergent-production-restore-gate.mjs's
  //     own `plan` CLI (see file header for why); Process B = the REAL,
  //     unmodified run-render-production-confirm.mjs, resolving its own
  //     --out-dir default for real (no --out-dir passed to it here).
  // =========================================================================
  {
    const exportDir = buildSyntheticExportDir()
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-2b-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }

    // ---- Process A: plan (emergent-production-restore-gate.mjs's own CLI, directly) ----
    let planExit = null, planOutput = ''
    try {
      const r = await execFileAsync(process.execPath, [
        GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
      ], { env: childEnv, timeout: 30000 })
      planExit = 0; planOutput = r.stdout + r.stderr
    } catch (e) {
      planExit = typeof e.code === 'number' ? e.code : -1
      planOutput = (e.stdout || '') + (e.stderr || '')
    }
    record('2B. Process A (plan) exits 0 -- a plan was generated against the synthetic export', planExit === 0, planExit !== 0 ? planOutput.slice(-1500) : '')

    const plan = readTheOnlyPlanFile(resolvedDir)
    record('2B. Process A actually wrote a plan file into the shared persistent-disk directory (not some other, ephemeral location)', plan !== null)
    record('2B. That plan reports sourceValid:true', plan?.sourceValid === true, JSON.stringify(plan?.validationReasons))

    if (!plan) throw new Error('cannot continue Section 2B -- Process A did not produce a plan file')

    // Step G simulation (see the top-of-file import comment): GATE_CLI's
    // bare `plan` never does this itself.
    writePlanIntegrityRecord({
      stateDir: resolvedDir, runId: plan.runId, planFilePath: planFilePath(resolvedDir, plan.runId), keyMaterial: FAKE_PROD_URI,
    })

    // ---- Process B: confirm, in a SEPARATE, LATER node invocation ----
    let confirmExit = null, confirmOutput = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI,
        `--run-id=${plan.runId}`,
        `--confirmation-token=${plan.confirmationToken}`,
        `--export=${exportDir}`,
        `--dest-db=${FAKE_PROD_DB}`,
        '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 45000 })
      confirmExit = 0; confirmOutput = r.stdout + r.stderr
    } catch (e) {
      confirmExit = typeof e.code === 'number' ? e.code : -1
      confirmOutput = (e.stdout || '') + (e.stderr || '')
    }

    record('2B. Process B (run-render-production-confirm.mjs, CONFIRM) does NOT hit "no plan file found" -- the exact bug this fix closes', !/no plan file found/i.test(confirmOutput))
    record('2B. Process B never reports a MigrationSafetyError-shaped refusal at all (authorization genuinely succeeded)', !/REFUSED: cannot authorize/i.test(confirmOutput))
    record('2B. Process B got all the way to a real network attempt against the fake destination (the ONLY expected way this stops, once authorized)', /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv|server selection timed out|timed? ?out/i.test(confirmOutput), confirmOutput.slice(-1500))
    record('2B. Process B is not exit code 0 (it correctly could not complete a real write against an unreachable fake host)', confirmExit !== 0)
    record('2B. The single-use consumed marker now exists in the shared directory -- proof authorization was actually MINTED, not merely attempted', existsSync(consumedMarkerPath(resolvedDir, plan.runId)))
  }

  // =========================================================================
  // 3. Negative tests, still through the real cross-process CLI path (plan
  //    via emergent-production-restore-gate.mjs's own CLI, confirm via the
  //    real run-render-production-confirm.mjs, exactly as Section 2B): a
  //    missing, tampered, or expired plan is still correctly refused. This
  //    does not re-test the underlying gate LOGIC (already thoroughly
  //    covered, in-process, by smoke-test-emergent-production-restore-gate.mjs)
  //    -- it proves that logic is still correctly reached and still
  //    correctly refuses through THIS fix's new default-resolution path,
  //    not bypassed or weakened by it.
  // =========================================================================
  {
    // 3a. Missing: confirm run for a runId that was never planned at all.
    const exportDir = buildSyntheticExportDir()
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-missing-'))
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }
    const neverPlannedRunId = 'emergent-restore-never-actually-planned-0000'
    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${neverPlannedRunId}`, `--confirmation-token=${deriveConfirmationToken(neverPlannedRunId)}`,
        `--export=${exportDir}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 30000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }
    record('3a. Missing plan: confirm for a runId that was never planned is refused, even via the new durable-disk path', exit !== 0 && /no plan file found/i.test(output))
  }
  {
    // 3b. Tampered: a real plan, then the destDbName on disk is altered
    // before confirm reads it.
    const exportDir = buildSyntheticExportDir()
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-tamper-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }
    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    const pPath = planFilePath(resolvedDir, plan.runId)
    // Step G simulation over the ORIGINAL bytes -- simulates a genuinely
    // real, properly-recorded plan, THEN tampered with, as distinct from a
    // plan that was simply never recorded at all (Section 3e in
    // smoke-test-render-confirm-no-manual-token.mjs covers that case).
    writePlanIntegrityRecord({ stateDir: resolvedDir, runId: plan.runId, planFilePath: pPath, keyMaterial: FAKE_PROD_URI })
    const tampered = { ...plan, destDbName: 'a_totally_different_db' }
    writeFileSync(pPath, JSON.stringify(tampered, null, 2), 'utf8')

    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${plan.runId}`, `--confirmation-token=${plan.confirmationToken}`,
        `--export=${exportDir}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 30000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }
    // Now caught at Step 0a (plan-integrity, Sept 2026) rather than
    // migrate.mjs's own deep destDbName-binding check -- any post-hoc edit
    // to the plan file, regardless of which field, breaks the whole-file
    // HMAC before that deeper, field-specific check is ever reached. That
    // deeper check remains fully intact and independently proven by
    // smoke-test-emergent-production-restore-gate.mjs, which calls
    // authorizeProductionMigrationWrite() directly, bypassing Step 0a
    // entirely. Still "REFUSED" either way -- the assertion below doesn't
    // need to change, only this comment explaining which layer it is now.
    record('3b. Tampered plan (destDbName altered on disk after planning): confirm refuses, even via the new durable-disk path', exit !== 0 && /different destination|REFUSED/i.test(output))
  }
  {
    // 3c. Expired: a real plan, then generatedAt on disk is backdated
    // past CONFIRMATION_TTL_MS.
    const exportDir = buildSyntheticExportDir()
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-stale-'))
    const resolvedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const childEnv = { ...process.env, RENDER_MIGRATION_DISK_PATH: fakeDisk, MONGO_URL: FAKE_PROD_URI }
    await execFileAsync(process.execPath, [
      GATE_CLI, 'plan', `--export=${exportDir}`, `--dest-uri=${FAKE_PROD_URI}`, `--dest-db=${FAKE_PROD_DB}`, `--out-dir=${resolvedDir}`,
    ], { env: childEnv, timeout: 30000 })
    const plan = readTheOnlyPlanFile(resolvedDir)
    const pPath = planFilePath(resolvedDir, plan.runId)
    const stale = { ...plan, generatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() } // 2 hours ago
    writeFileSync(pPath, JSON.stringify(stale, null, 2), 'utf8')
    // Step G simulation computed over the FINAL (already-backdated) bytes
    // -- self-consistent, so Step 0a passes cleanly and this test
    // genuinely isolates and exercises the deep TTL check, rather than
    // Step 0a's tamper detection (which a record written over the
    // ORIGINAL, not-yet-backdated bytes would trigger instead -- a
    // different scenario, covered by 3b above).
    writePlanIntegrityRecord({ stateDir: resolvedDir, runId: plan.runId, planFilePath: pPath, keyMaterial: FAKE_PROD_URI })

    let exit = null, output = ''
    try {
      const r = await execFileAsync(process.execPath, [
        CONFIRM_CLI, `--run-id=${plan.runId}`, `--confirmation-token=${plan.confirmationToken}`,
        `--export=${exportDir}`, `--dest-db=${FAKE_PROD_DB}`, '--i-approve-writing-to-production',
      ], { env: childEnv, timeout: 30000 })
      exit = 0; output = r.stdout + r.stderr
    } catch (e) {
      exit = typeof e.code === 'number' ? e.code : -1
      output = (e.stdout || '') + (e.stderr || '')
    }
    record('3c. Expired plan (generatedAt backdated past CONFIRMATION_TTL_MS): confirm refuses, even via the new durable-disk path', exit !== 0 && /stale|invalid timestamp/i.test(output))
    record('3c. ...Step 0a itself passed cleanly (proves this is genuinely the TTL check, not a tamper false-positive)', /OK -- plan file matches its recorded integrity hash/.test(output))
  }

  // =========================================================================
  // 4. Permanent static guards.
  // =========================================================================
  {
    const filesToCheck = [
      path.join(THIS_DIR, 'lib/render-persistent-state.mjs'),
      PLAN_CLI,
    ]
    for (const file of filesToCheck) {
      const src = readFileSync(file, 'utf8')
      const importLines = src.split('\n').filter((l) => /^\s*import\b/.test(l) || /\brequire\(/.test(l))
      const bad = importLines.filter((l) => /['"]mongodb['"]|mongodb-memory-server/.test(l))
      record(`4. ${path.basename(file)} never imports mongodb or mongodb-memory-server directly (unaffected by this fix)`, bad.length === 0, bad.join(' | '))
    }
    // run-render-production-confirm.mjs is deliberately NOT in the list
    // above: it calls confirmAndExecuteRestore(), which legitimately uses
    // mongodb-memory-server internally for the real staging pipeline, by
    // design -- unlike the static validator, confirm genuinely performs
    // the real migration. See that script's own header.
    record('4. run-render-production-confirm.mjs imports confirmAndExecuteRestore unchanged from emergent-production-restore-gate.mjs (never a local reimplementation)', /import\s*\{\s*confirmAndExecuteRestore\s*\}\s*from\s*'\.\/emergent-production-restore-gate\.mjs'/.test(readFileSync(CONFIRM_CLI, 'utf8')))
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
    console.log('\n✅ All render-persistent-state checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
