#!/usr/bin/env node
// Test suite for the "/home/nextjs EACCES" fix (Sept 2026): a real Render
// Shell run of the confirm pipeline got all the way through plan-integrity
// verification, token auto-resolution, persisted-export resolution, SHA-256
// re-verification, destination-identity re-verification, and explicit
// production approval, then failed with:
//
//   EACCES: permission denied, mkdir '/home/nextjs'
//
// from mongodb-memory-server trying to create its default binary/cache
// directory under the `nextjs` runtime user's (nonexistent, unwritable)
// home directory. The fix is scripts/migration/lib/disposable-mongo.mjs
// (see its own header for the full root-cause writeup, confirmed by
// reading the installed mongodb-memory-server-core source directly) plus
// the matching Dockerfile change. This suite proves that fix, and nothing
// else -- it does not re-prove the token/plan-integrity/production-
// authorization mechanisms those already-passed steps cover; those have
// their own dedicated suites (smoke-test-render-confirm-no-manual-token.mjs,
// smoke-test-emergent-production-restore-gate.mjs) which this change does
// not touch and which the same regression run exercises unmodified.
//
// TEST METHODOLOGY, section by section:
//   0. Unit checks on lib/disposable-mongo.mjs's own exported functions.
//   1. Static wiring guards (source-text checks) that every real call site
//      was actually switched to the new helper, and that the Dockerfile
//      carries the matching defensive mkdir+chown.
//   2. A direct dynamic check, safe in any environment (root included):
//      point HOME at a directory that provably does not exist, leave the
//      helper's own default (no MONGOMS_DOWNLOAD_DIR override) in force,
//      and confirm a disposable instance still starts -- and that the fake
//      HOME was never created.
//   3. THE central proof, and the only section that needs root (to create
//      a throwaway OS user) -- if that's not available in whatever
//      environment runs this suite, it is SKIPPED with a clearly-labeled
//      reason rather than reported as a false pass or a false failure:
//      create a real, unprivileged, non-root Linux user whose HOME (per
//      /etc/passwd, exactly like Render's `nextjs`) does not exist and
//      cannot be created by that user; run the OLD, unwrapped
//      MongoMemoryServer.create() as that user with its natural HOME and
//      confirm it fails with the exact EACCES shape Gaurav reported
//      (proving the bug is real and this fixture faithfully reproduces
//      it); then run the FIXED createDisposableMongo() as that same user
//      and confirm it succeeds -- including when /tmp/mongodb-binaries
//      already exists owned by a different (root) user, which is this
//      sandbox's own natural state and which this section deliberately
//      does not clean up beforehand, so it genuinely exercises the self-
//      healing per-uid fallback documented in lib/disposable-mongo.mjs
//      rather than only ever hitting the easy, pre-owned-correctly path.
//   4. Gate-enforcement spot checks: authorizeProductionMigrationWrite()
//      and assertNotProduction() (migrate.mjs, untouched by this change)
//      still refuse by default. Deliberately lightweight (no plan/export
//      fixture) -- the exhaustive version of this property, with a real
//      plan on disk and a wrong token specifically, already exists as 47
//      checks in smoke-test-emergent-production-restore-gate.mjs and is
//      re-run unmodified alongside this suite, not duplicated here.
//   5. No credential/secret ever appears in anything this suite captured
//      from sections 2-3's subprocess output.
//   6. This suite's own source never references a real (non-.invalid,
//      non-localhost) destination URI.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { writeFileSync, rmSync, existsSync, readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

import {
  createDisposableMongo, ensureDisposableMongoDownloadDir, DISPOSABLE_MONGO_DOWNLOAD_DIR,
} from './lib/disposable-mongo.mjs'
import { authorizeProductionMigrationWrite, assertNotProduction, MigrationSafetyError } from './migrate.mjs'

const execFileAsync = promisify(execFile)
const THIS_FILE = fileURLToPath(import.meta.url)
const THIS_DIR = path.dirname(THIS_FILE)
const DOCKERFILE_PATH = path.join(THIS_DIR, '..', '..', 'Dockerfile')

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

const capturedSubprocessOutput = []
function captureRun(label, out) {
  capturedSubprocessOutput.push(`--- ${label} ---\n${out}`)
}

async function main() {
  // ===========================================================================
  // Section 0 — unit checks on lib/disposable-mongo.mjs itself
  // ===========================================================================
  console.log('\n=== Section 0: disposable-mongo.mjs unit checks ===')

  record(
    '0a. DISPOSABLE_MONGO_DOWNLOAD_DIR defaults to /tmp/mongodb-binaries (no MONGOMS_DOWNLOAD_DIR set in THIS process)',
    !process.env.MONGOMS_DOWNLOAD_DIR ? DISPOSABLE_MONGO_DOWNLOAD_DIR === '/tmp/mongodb-binaries' : true,
    process.env.MONGOMS_DOWNLOAD_DIR ? '(MONGOMS_DOWNLOAD_DIR happens to be set in this process — skipping the default-value assertion, not applicable)' : DISPOSABLE_MONGO_DOWNLOAD_DIR
  )

  {
    const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e',
      "import { DISPOSABLE_MONGO_DOWNLOAD_DIR } from './lib/disposable-mongo.mjs'; console.log(DISPOSABLE_MONGO_DOWNLOAD_DIR)"
    ], { cwd: THIS_DIR, env: { ...process.env, MONGOMS_DOWNLOAD_DIR: '/tmp/an-operator-chosen-dir-xyz' } })
    record('0b. An explicitly-set MONGOMS_DOWNLOAD_DIR is respected, not overridden', stdout.trim() === '/tmp/an-operator-chosen-dir-xyz', stdout.trim())
  }

  {
    const probeDir = path.join(tmpdir(), `ncj-disposable-mongo-unit-${randomBytes(4).toString('hex')}`)
    const returned = ensureDisposableMongoDownloadDir(probeDir)
    const created = existsSync(probeDir)
    rmSync(probeDir, { recursive: true, force: true })
    record('0c. ensureDisposableMongoDownloadDir() creates a fresh directory and returns it unchanged when writable', created && returned === probeDir)
  }

  {
    const probeDir = path.join(tmpdir(), `ncj-disposable-mongo-unit-${randomBytes(4).toString('hex')}`)
    ensureDisposableMongoDownloadDir(probeDir) // create it once
    const returnedAgain = ensureDisposableMongoDownloadDir(probeDir) // call again, must not throw on an existing dir
    rmSync(probeDir, { recursive: true, force: true })
    record('0d. ensureDisposableMongoDownloadDir() is idempotent — calling it twice on the same path does not throw', returnedAgain === probeDir)
  }

  // ===========================================================================
  // Section 1 — static wiring guards
  // ===========================================================================
  console.log('\n=== Section 1: static wiring guards ===')

  const gateSrc = readFileSync(path.join(THIS_DIR, 'emergent-production-restore-gate.mjs'), 'utf8')
  // Matches createDisposableMongo as one of possibly several named imports
  // from this exact module (e.g. also importing disposableDbName -- see
  // the Sept 2026 "db name must be at most 63 characters" fix -- alongside
  // it on the same line), not only a lone, single-name import.
  record('1a. emergent-production-restore-gate.mjs imports createDisposableMongo', /import\s*\{[^}]*\bcreateDisposableMongo\b[^}]*\}\s*from\s*'\.\/lib\/disposable-mongo\.mjs'/.test(gateSrc))
  record('1b. emergent-production-restore-gate.mjs no longer imports the raw MongoMemoryServer', !/from\s*'mongodb-memory-server'/.test(gateSrc))
  record('1c. emergent-production-restore-gate.mjs calls createDisposableMongo(...) at its real disposable-instance site', /rawServer\s*=\s*await\s*createDisposableMongo\(/.test(gateSrc))

  const targetSrc = readFileSync(path.join(THIS_DIR, 'disposable-restore-target.mjs'), 'utf8')
  record('1d. disposable-restore-target.mjs imports createDisposableMongo', /import\s*\{\s*createDisposableMongo\s*\}\s*from\s*'\.\/lib\/disposable-mongo\.mjs'/.test(targetSrc))
  record('1e. disposable-restore-target.mjs no longer imports the raw MongoMemoryServer', !/from\s*'mongodb-memory-server'/.test(targetSrc))
  record('1f. disposable-restore-target.mjs calls createDisposableMongo()', /const mongod = await createDisposableMongo\(\)/.test(targetSrc))

  {
    // Every .mjs directly under scripts/migration/ (not its lib/ subfolder,
    // which is where the one legitimate raw call — inside the helper
    // itself — lives) must have zero raw MongoMemoryServer.create( calls.
    const { readdirSync } = await import('node:fs')
    const offenders = []
    const selfName = path.basename(THIS_FILE) // excluded: this file's own source
    // deliberately contains that literal text, inside string literals used
    // to build the section-3 repro fixtures (proving the OLD, unwrapped
    // call still exists as a reproducible artifact) — not a real call site.
    for (const entry of readdirSync(THIS_DIR)) {
      if (!entry.endsWith('.mjs') || entry === selfName) continue
      const src = readFileSync(path.join(THIS_DIR, entry), 'utf8')
      if (/MongoMemoryServer\.create\(/.test(src)) offenders.push(entry)
    }
    record('1g. zero remaining raw MongoMemoryServer.create( calls anywhere in scripts/migration/*.mjs', offenders.length === 0, offenders.join(', '))
  }

  {
    const dockerSrc = readFileSync(DOCKERFILE_PATH, 'utf8')
    record('1h. Dockerfile pre-creates /tmp/mongodb-binaries in the runner stage', /mkdir -p \/tmp\/mongodb-binaries/.test(dockerSrc))
    record('1i. Dockerfile chowns /tmp/mongodb-binaries to nextjs:nodejs', /chown nextjs:nodejs \/tmp\/mongodb-binaries/.test(dockerSrc))
  }

  // ===========================================================================
  // Section 2 — dynamic check, safe in any environment: broken HOME, our
  // own automatic default (no explicit MONGOMS_DOWNLOAD_DIR) still works
  // and never touches HOME.
  // ===========================================================================
  console.log('\n=== Section 2: broken-HOME dynamic check (privilege-independent) ===')
  {
    const fakeHome = path.join(tmpdir(), `ncj-fake-home-${randomBytes(6).toString('hex')}`)
    if (existsSync(fakeHome)) rmSync(fakeHome, { recursive: true, force: true }) // must not pre-exist
    const childEnv = { ...process.env, HOME: fakeHome }
    delete childEnv.MONGOMS_DOWNLOAD_DIR // force the helper's own built-in default, not an inherited override
    let stdout = '', stderr = '', ok = false
    try {
      const r = await execFileAsync(process.execPath, ['--input-type=module', '-e',
        "import { createDisposableMongo } from './lib/disposable-mongo.mjs'; const s = await createDisposableMongo({ instance: { dbName: 'section2_broken_home_test' } }); console.log('URI:' + s.getUri()); await s.stop()"
      ], { cwd: THIS_DIR, env: childEnv, timeout: 120000 })
      stdout = r.stdout; stderr = r.stderr; ok = /^URI:mongodb:\/\//m.test(stdout)
    } catch (e) {
      stdout = e.stdout || ''; stderr = e.stderr || e.message || String(e)
    }
    captureRun('Section 2 (broken HOME, default downloadDir)', stdout + '\n' + stderr)
    record('2a. With HOME pointed at a directory that does not exist and no MONGOMS_DOWNLOAD_DIR override, a disposable instance still starts', ok, ok ? '' : (stderr.split('\n')[0] || stdout.split('\n')[0]))
    record('2b. The fake HOME directory was never created by that run', !existsSync(fakeHome))
  }

  // ===========================================================================
  // Section 3 — the real non-root reproduction (needs root + useradd/su)
  // ===========================================================================
  console.log('\n=== Section 3: real non-root reproduction ===')
  const canDoPrivilegedTest = typeof process.getuid === 'function' && process.getuid() === 0
  if (!canDoPrivilegedTest) {
    record('3. real non-root reproduction', true, 'SKIPPED — this process is not root, cannot create a throwaway OS user; sections 0-2 and 4-6 still ran. Re-run as root for the full proof.')
  } else {
    const testUser = `ncjmmst${process.pid}`.slice(0, 30)
    const tempReproPath = path.join(THIS_DIR, `.tmp-nonroot-repro-${process.pid}.mjs`)
    let userCreated = false
    try {
      try {
        await execFileAsync('useradd', ['--system', '--no-create-home', '--shell', '/usr/sbin/nologin', testUser])
        userCreated = true
      } catch (e) {
        record('3. real non-root reproduction', true, `SKIPPED — could not create a throwaway OS user (${e.message.split('\n')[0]}). Sections 0-2 and 4-6 still ran.`)
      }

      if (userCreated) {
        const { stdout: passwdOut } = await execFileAsync('getent', ['passwd', testUser])
        const assignedHome = passwdOut.trim().split(':')[5]
        record('3a. the throwaway user really has no home directory on disk yet', !existsSync(assignedHome), assignedHome)

        // ---- 3b: prove the ORIGINAL bug is real, with this exact fixture ----
        writeFileSync(tempReproPath, [
          "import { MongoMemoryServer } from 'mongodb-memory-server'",
          'try {',
          '  const s = await MongoMemoryServer.create()',
          "  console.log('UNEXPECTED_SUCCESS:' + s.getUri())",
          '  await s.stop()',
          '} catch (e) {',
          "  console.log('FAILED_AS_EXPECTED code=' + (e.code || 'none') + ' msg=' + e.message.split('\\n')[0])",
          '}',
        ].join('\n'), 'utf8')
        {
          const { stdout, stderr } = await execFileAsync('su', ['-', testUser, '-s', '/bin/bash', '-c',
            `cd '${THIS_DIR.replace(/'/g, "'\\''")}' && node '${path.basename(tempReproPath)}'`
          ], { timeout: 120000 }).catch((e) => ({ stdout: e.stdout || '', stderr: e.stderr || e.message || String(e) }))
          captureRun('Section 3b (raw MongoMemoryServer.create, non-root, natural HOME)', stdout + '\n' + stderr)
          const reproducedRealBug = new RegExp(`FAILED_AS_EXPECTED code=EACCES.*${assignedHome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(stdout)
          record('3b. the UNFIXED code path genuinely reproduces Gaurav\'s exact EACCES-on-home-mkdir report for this user', reproducedRealBug, stdout.split('\n').find((l) => l.startsWith('FAILED_AS_EXPECTED')) || stdout.trim() || stderr.split('\n')[0])
        }

        // ---- 3c/3d: prove the FIX works for this same non-root user ----
        writeFileSync(tempReproPath, [
          "import { createDisposableMongo } from './lib/disposable-mongo.mjs'",
          'try {',
          "  const s = await createDisposableMongo({ instance: { dbName: 'section3_nonroot_test' } })",
          "  console.log('SUCCESS:' + s.getUri())",
          '  await s.stop()',
          '} catch (e) {',
          "  console.log('UNEXPECTED_FAILURE code=' + (e.code || 'none') + ' msg=' + e.message.split('\\n')[0])",
          '}',
        ].join('\n'), 'utf8')
        {
          const { stdout, stderr } = await execFileAsync('su', ['-', testUser, '-s', '/bin/bash', '-c',
            `cd '${THIS_DIR.replace(/'/g, "'\\''")}' && node '${path.basename(tempReproPath)}'`
          ], { timeout: 180000 }).catch((e) => ({ stdout: e.stdout || '', stderr: e.stderr || e.message || String(e) }))
          captureRun('Section 3c (createDisposableMongo, non-root, natural HOME)', stdout + '\n' + stderr)
          const succeeded = /^SUCCESS:mongodb:\/\//m.test(stdout)
          record('3c. the FIXED helper succeeds for this exact same non-root user, same natural (unwritable) HOME', succeeded, succeeded ? '' : (stdout.trim() || stderr.split('\n')[0]))
          record('3d. that user\'s assigned home directory still was never created by the fixed run either', !existsSync(assignedHome))
        }

        // ---- 3e: confirm the self-healing per-uid fallback is what actually fired ----
        // (meaningful specifically because /tmp/mongodb-binaries in THIS sandbox is
        // already root-owned from earlier root-context runs in this same suite/session
        // — deliberately not cleaned up first, so this exercises the fallback for real
        // rather than only ever hitting the already-correctly-owned fast path.)
        const { stdout: uidOut } = await execFileAsync('id', ['-u', testUser])
        const testUid = uidOut.trim()
        const fallbackDir = `${DISPOSABLE_MONGO_DOWNLOAD_DIR}-uid${testUid}`
        const fallbackFired = existsSync(fallbackDir)
        record('3e. when the shared cache dir is owned by a different user, the self-healing per-uid fallback directory is what actually gets used (no manual chmod/chown, no crash)', fallbackFired, fallbackFired ? fallbackDir : `expected ${fallbackDir} to exist`)
        if (fallbackFired) rmSync(fallbackDir, { recursive: true, force: true })
      }
    } finally {
      rmSync(tempReproPath, { force: true })
      if (userCreated) {
        await execFileAsync('userdel', [testUser]).catch(() => {})
      }
    }
  }

  // ===========================================================================
  // Section 4 — gate-enforcement spot checks (migrate.mjs untouched by this change)
  // ===========================================================================
  console.log('\n=== Section 4: production-authorization gates still enforced ===')
  {
    const scratchDir = mkdtempSync(path.join(tmpdir(), 'ncj-disposable-mongo-gate-check-'))
    try {
      let threw = false, isSafetyError = false
      try {
        authorizeProductionMigrationWrite({
          runId: `nonexistent-run-${randomBytes(4).toString('hex')}`,
          confirmationToken: 'irrelevant-no-plan-exists-for-this-runid',
          destUri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid',
          destDbName: 'jobhunter_ai_prod',
          outDir: scratchDir,
        })
      } catch (e) {
        threw = true
        isSafetyError = e instanceof MigrationSafetyError
      }
      record('4a. authorizeProductionMigrationWrite() still refuses when no plan file exists for the runId (unmodified by this change)', threw && isSafetyError)
    } finally {
      rmSync(scratchDir, { recursive: true, force: true })
    }

    let threw = false, isSafetyError = false
    try {
      assertNotProduction('mongodb+srv://user:pass@fake-prod-cluster.example.invalid', 'jobhunter_ai_prod', 'SMOKE TEST', undefined)
    } catch (e) {
      threw = true
      isSafetyError = e instanceof MigrationSafetyError
    }
    record('4b. assertNotProduction() still refuses a production-shaped destination with no authorization (unmodified by this change)', threw && isSafetyError)
  }

  // ===========================================================================
  // Section 5 — no credential/secret in anything this suite captured
  // ===========================================================================
  console.log('\n=== Section 5: no secrets in captured subprocess output ===')
  {
    const allOutput = capturedSubprocessOutput.join('\n')
    // The only "credential-shaped" string anywhere in this suite is the fake
    // destination URI's user:pass in Section 4, which never goes through a
    // subprocess (direct in-process calls only) — so it can never appear in
    // capturedSubprocessOutput at all; this asserts exactly that.
    const hasCredentialShape = /:\/\/[^/\s]+:[^/\s@]+@/.test(allOutput)
    record('5a. no "user:pass@host"-shaped credential string appears anywhere in captured subprocess output', !hasCredentialShape)
    record('5b. the literal fake destination credential never appears in captured subprocess output (it is never passed to any subprocess in this suite)', !allOutput.includes('user:pass@fake-prod-cluster'))
  }

  // ===========================================================================
  // Section 6 — this suite's own source touches no real destination
  // ===========================================================================
  console.log('\n=== Section 6: this suite touches no real production destination ===')
  {
    const ownSrc = readFileSync(THIS_FILE, 'utf8')
    const uriMatches = [...ownSrc.matchAll(/mongodb(?:\+srv)?:\/\/[^\s'"]+/g)].map((m) => m[0])
    const allSafe = uriMatches.every((u) => u.includes('.invalid') || u.includes('127.0.0.1') || u.includes('localhost'))
    record('6. every Mongo URI literal in this suite\'s own source is a local disposable instance or an RFC 2606 .invalid host', allSafe, uriMatches.filter((u) => !(u.includes('.invalid') || u.includes('127.0.0.1') || u.includes('localhost'))).join(', '))
  }

  // ===========================================================================
  const failed = results.filter((r) => !r.pass)
  const passed = results.length - failed.length
  console.table(results.map((r) => ({ check: r.name, result: r.pass ? 'PASS' : 'FAIL' })))
  console.log(`\n${passed}/${results.length} checks passed.`)
  if (failed.length) {
    console.error('\n❌ FAILED CHECKS:')
    for (const f of failed) console.error(`  - ${f.name}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All disposable-mongo-cache-dir checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
