#!/usr/bin/env node
// Test suite for the "verify mode writes under /app" fix (Sept 2026): a
// real production migration completed successfully (runId
// emergent-restore-2026-09-11T21-50-36-066Z-eaed0632), and the very next
// post-migration verification command -- run directly in a Render Shell,
// with no dedicated Render orchestrator wrapping it the way `plan` has
// (run-render-production-restore.mjs) -- failed immediately with:
//
//   EACCES: permission denied, mkdir '/app/.emergent-restore-runs'
//
// ROOT CAUSE: run-local-production-restore.mjs's runVerifyMode() resolved
// its --out-dir default as `path.resolve('.emergent-restore-runs')` --
// relative to process.cwd(). On a Mac (this script's original target
// environment -- see that file's own header) cwd is a writable checkout,
// so this was always fine there. On Render, cwd is the deployed app root,
// which is (a) read-only for the non-root `nextjs` runtime user, so the
// mkdir itself fails closed exactly as reported, and (b), independent of
// the permission failure, the WRONG directory even if it were writable:
// the real plan/migration-manifest data for a genuine Render run lives on
// the persistent Render Disk (lib/render-persistent-state.mjs's
// resolveRestoreStateDir(), already used correctly by the `plan` side),
// not under the app root -- so verify mode could never have found
// anything meaningful there either way.
//
// THE FIX: runVerifyMode()'s outDir line now prefers
// tryResolveRestoreStateDir() (lib/render-persistent-state.mjs) --
// resolves to the same persistent disk directory as `plan`/`confirm` when
// it is actually mounted (a real Render container), or returns null
// (falling through to the exact old cwd-relative default) when it is not
// (a Mac, or any environment with no such disk attached). An explicit
// --out-dir still always wins. runPlanMode() is completely untouched: it
// already receives an explicit --out-dir from
// run-render-production-restore.mjs on Render, so its own default was
// never reached there in the first place (see that file's own header).
//
// This suite proves three things Section 1B of
// smoke-test-render-persistent-state.mjs (unit tests on
// tryResolveRestoreStateDir() itself, in isolation) does not:
//   1. The ORIGINAL bug is real: the OLD unconditional cwd-relative
//      construction genuinely throws EACCES against a real, root-owned,
//      non-writable directory standing in for /app, run as a real
//      non-root OS user (the same technique
//      smoke-test-disposable-mongo-cache-dir.mjs's Section 3 already
//      established for an analogous EACCES bug) -- needs root, SKIPPED
//      with a clear reason otherwise.
//   2. The REAL, unmodified run-local-production-restore.mjs --mode=verify
//      CLI, run as that same non-root user with that same non-writable
//      fake-/app cwd, now succeeds (no EACCES, no crash) and actually
//      creates/uses the persistent-disk directory instead -- never
//      touching the fake /app at all -- when a persistent disk is
//      present, exactly like the real Render container that reported
//      this bug. Also needs root; SKIPPED with a clear reason otherwise.
//   3. Mac behavior is completely unchanged: the same REAL CLI, with no
//      persistent disk configured and an ordinary writable cwd, still
//      falls back to the exact old `.emergent-restore-runs` relative
//      default. No special privilege needed for this one.
//   4. Static guards: runVerifyMode() was actually switched to the new
//      helper, and runPlanMode()'s own out-dir line -- deliberately out
//      of scope for this fix (see file header above) -- is untouched.
//
// Every destination URI used below is an RFC 2606 .invalid hostname,
// exactly like the sibling render-persistent-state and
// emergent-production-restore-gate suites -- structurally never
// resolvable, so no real network beyond DNS-failure ever happens.
//
// Exit code 0 = every check passed (or was cleanly SKIPPED with a stated
// reason). Exit code 1 = at least one failed. Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

import { RUNS_SUBDIR } from './lib/render-persistent-state.mjs'

const execFileAsync = promisify(execFile)
const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const VERIFY_CLI = path.join(THIS_DIR, 'run-local-production-restore.mjs')

const FAKE_PROD_URI = 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid'

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-restore-verify-statedir-test-'))
// mkdtempSync defaults to mode 0700 (owner-only, including the traverse/
// execute bit) -- fine for a directory only this (root) process ever
// touches, but Sections 1-2 below need the throwaway non-root user to be
// able to `cd` THROUGH this directory to reach a child fixture directory
// several levels down, even though that child is deliberately left
// non-writable to them. 0755 opens traversal to everyone without
// granting write access to anything -- the "fake /app" reproduction
// fixtures still get their own, individually-controlled permissions
// below.
chmodSync(TMP_DIR, 0o755)

function shQuote(s) {
  return `'${s.replace(/'/g, "'\\''")}'`
}

async function main() {
  const canDoPrivilegedTest = typeof process.getuid === 'function' && process.getuid() === 0

  // =========================================================================
  // 1. Reproduce the ORIGINAL bug directly: the exact old, unconditional
  //    construction (`path.resolve(args['out-dir'] || '.emergent-restore-
  //    runs')` then mkdirSync), run as a real non-root user against a
  //    real, root-owned, non-writable directory standing in for /app.
  //    Tests the OLD expression's own logic in isolation (the way
  //    smoke-test-disposable-db-name.mjs's own Section 0.1 reproduces an
  //    old unsafe construction directly), since the live file no longer
  //    contains it unconditionally -- Section 2 below proves the ACTUAL,
  //    current file behaves correctly in the same scenario.
  // =========================================================================
  console.log('\n=== Section 1: reproduce the ORIGINAL bug (old unconditional cwd-relative default) ===')
  let testUser = null
  const tempReproPath = path.join(THIS_DIR, `.tmp-verify-statedir-repro-${process.pid}.mjs`)
  if (!canDoPrivilegedTest) {
    record('1. real non-root reproduction', true, 'SKIPPED — this process is not root, cannot create a throwaway OS user or a real root-owned unwritable directory. Sections 3-4 still ran.')
  } else {
    testUser = `ncjvfy${process.pid}`.slice(0, 30)
    const fakeAppDir = mkdtempSync(path.join(TMP_DIR, 'fake-app-1-'))
    // Root-owned, explicitly 0755 (readable/traversable by everyone, like
    // the real Render app root -- `cd` into it must succeed) but NOT
    // world-writable (only `mkdirSync` inside it must fail) -- so this
    // fixture reproduces exactly "mkdir denied", the exact failure
    // reported, rather than mkdtempSync's own default 0700 (which would
    // deny even `cd`, a different and less faithful failure shape).
    chmodSync(fakeAppDir, 0o755)
    try {
      await execFileAsync('useradd', ['--system', '--no-create-home', '--shell', '/usr/sbin/nologin', testUser])
      writeFileSync(tempReproPath, [
        "import path from 'node:path'",
        "import { mkdirSync } from 'node:fs'",
        // The exact old expression this fix replaced, reproduced verbatim.
        "const outDir = path.resolve(process.argv[2] || '.emergent-restore-runs')",
        'try {',
        '  mkdirSync(outDir, { recursive: true })',
        "  console.log('UNEXPECTED_SUCCESS:' + outDir)",
        '} catch (e) {',
        "  console.log('FAILED_AS_EXPECTED code=' + (e.code || 'none') + ' path=' + (e.path || 'none') + ' msg=' + e.message.split('\\n')[0])",
        '}',
      ].join('\n'), 'utf8')
      const cmd = `cd ${shQuote(fakeAppDir)} && node ${shQuote(tempReproPath)}`
      const { stdout, stderr } = await execFileAsync('su', ['-', testUser, '-s', '/bin/bash', '-c', cmd], { timeout: 30000 })
        .catch((e) => ({ stdout: e.stdout || '', stderr: e.stderr || e.message || String(e) }))
      const reproduced = new RegExp(`FAILED_AS_EXPECTED code=EACCES.*path=${fakeAppDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(stdout)
      record('1. the OLD, unconditional cwd-relative default genuinely reproduces the exact reported EACCES-on-mkdir, for a real non-root user against a real unwritable directory standing in for /app', reproduced, stdout.trim() || stderr.split('\n')[0])
    } catch (e) {
      record('1. real non-root reproduction', true, `SKIPPED — could not create a throwaway OS user (${e.message.split('\n')[0]}). Sections 3-4 still ran.`)
      testUser = null
    }
  }

  // =========================================================================
  // 2. The REAL, unmodified run-local-production-restore.mjs --mode=verify
  //    CLI, same non-root user, same non-writable fake-/app cwd -- but
  //    with a real (fake) persistent disk configured via
  //    RENDER_MIGRATION_DISK_PATH, exactly like the genuine Render
  //    container that reported this bug. Proves: no crash, the persistent
  //    disk's directory is what actually gets used, and the fake /app is
  //    never touched at all.
  // =========================================================================
  console.log('\n=== Section 2: the REAL, fixed CLI on a Render-shaped environment (persistent disk + unwritable cwd) ===')
  if (!testUser) {
    record('2. real non-root fixed-CLI check', true, 'SKIPPED — no throwaway OS user available (see Section 1).')
  } else {
    const fakeAppDir = mkdtempSync(path.join(TMP_DIR, 'fake-app-2-'))
    chmodSync(fakeAppDir, 0o755) // readable/traversable by everyone, writable by no one but root -- see Section 1's comment for why
    const fakeDisk = mkdtempSync(path.join(TMP_DIR, 'fake-disk-2-'))
    chmodSync(fakeDisk, 0o777) // world-writable, like /tmp -- the throwaway user's own uid needs to write into it, same rationale as lib/disposable-mongo.mjs's own cache dir
    const expectedDir = path.join(fakeDisk, RUNS_SUBDIR)
    const cmd = `cd ${shQuote(fakeAppDir)} && MONGO_URL=${shQuote(FAKE_PROD_URI)} RENDER_MIGRATION_DISK_PATH=${shQuote(fakeDisk)} node ${shQuote(VERIFY_CLI)} --mode=verify`
    const { stdout, stderr } = await execFileAsync('su', ['-', testUser, '-s', '/bin/bash', '-c', cmd], { timeout: 45000 })
      .catch((e) => ({ stdout: e.stdout || '', stderr: e.stderr || e.message || String(e) }))
    const output = stdout + '\n' + stderr

    record('2. no EACCES / permission-denied anywhere in the output (the exact reported failure no longer happens)', !/EACCES|permission denied/i.test(output), output.slice(0, 600))
    record('2. no uncaught exception / raw stack trace reached the top level', !/UnhandledPromiseRejection|at main \(file:/.test(output))
    record('2. the persistent-disk run-state directory was actually created and used', existsSync(expectedDir), expectedDir)
    record('2. the fake /app directory was NEVER written to (still completely empty) -- proves the cwd-relative path was never even attempted, not merely that it silently failed', readdirSync(fakeAppDir).length === 0, `contents: ${readdirSync(fakeAppDir).join(', ') || '(empty)'}`)
    record('2. still reaches the real (fake, .invalid) destination-connectivity check -- this fix changes only WHERE state is written, not what verify mode actually does', /destination connectivity/.test(output) && /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv/i.test(output), output.slice(-800))
  }

  // =========================================================================
  // 3. Mac-style regression: no privilege needed. Same REAL CLI, an
  //    ordinary writable cwd, and NO persistent disk configured -> must
  //    still behave exactly as it did before this fix.
  // =========================================================================
  console.log('\n=== Section 3: Mac-style regression (no persistent disk, ordinary writable cwd) ===')
  {
    const macLikeCwd = mkdtempSync(path.join(TMP_DIR, 'mac-like-cwd-'))
    const expectedDir = path.join(macLikeCwd, '.emergent-restore-runs')
    const childEnv = { ...process.env, MONGO_URL: FAKE_PROD_URI }
    delete childEnv.RENDER_MIGRATION_DISK_PATH
    let output = ''
    try {
      const r = await execFileAsync(process.execPath, [VERIFY_CLI, '--mode=verify'], { cwd: macLikeCwd, env: childEnv, timeout: 45000 })
      output = r.stdout + r.stderr
    } catch (e) {
      output = (e.stdout || '') + (e.stderr || '')
    }
    const diskReallyExistsHere = existsSync(process.env.RENDER_MIGRATION_DISK_PATH || '/mnt/migration')
    if (diskReallyExistsHere) {
      record('3. (skipped -- this host genuinely has a persistent disk mount; not a meaningful Mac-style negative test here)', true)
    } else {
      record('3. with no persistent disk present, verify mode still falls back to the exact old `.emergent-restore-runs` relative-to-cwd default (Mac behavior unchanged)', existsSync(expectedDir), expectedDir)
      record('3. still reaches the real (fake, .invalid) destination-connectivity check, same as before this fix', /destination connectivity/.test(output) && /ENOTFOUND|EAI_AGAIN|getaddrinfo|querySrv/i.test(output), output.slice(-800))
    }
  }

  // =========================================================================
  // 4. Static guards.
  // =========================================================================
  console.log('\n=== Section 4: static guards ===')
  {
    const src = readFileSync(VERIFY_CLI, 'utf8')
    record('4. run-local-production-restore.mjs imports tryResolveRestoreStateDir from lib/render-persistent-state.mjs', /import\s*\{\s*tryResolveRestoreStateDir\s*\}\s*from\s*'\.\/lib\/render-persistent-state\.mjs'/.test(src))

    const fnBodies = src.split(/^export async function /m).slice(1) // [0] is everything before the first export; [1]=runPlanMode body, [2]=runVerifyMode body, in source order
    const planBody = fnBodies.find((b) => b.startsWith('runPlanMode'))
    const verifyBody = fnBodies.find((b) => b.startsWith('runVerifyMode'))
    record('4. (sanity) both runPlanMode and runVerifyMode were actually found in the source, so the checks below are testing real function bodies, not an empty match', !!planBody && !!verifyBody)
    record('4. runVerifyMode() calls tryResolveRestoreStateDir() in its outDir resolution', /const outDir = path\.resolve\(args\['out-dir'\] \|\| tryResolveRestoreStateDir\(\) \|\| '\.emergent-restore-runs'\)/.test(verifyBody || ''))
    record('4. runPlanMode() is untouched by this fix -- still the exact old unconditional cwd-relative default, no call to tryResolveRestoreStateDir() (deliberately out of scope; see file header)', /const outDir = path\.resolve\(args\['out-dir'\] \|\| '\.emergent-restore-runs'\)/.test(planBody || '') && !/tryResolveRestoreStateDir/.test(planBody || ''))
  }

  // Cleanup
  rmSync(tempReproPath, { force: true })
  if (testUser) await execFileAsync('userdel', [testUser]).catch(() => {})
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
    console.log('\n✅ All restore-verify-statedir checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
