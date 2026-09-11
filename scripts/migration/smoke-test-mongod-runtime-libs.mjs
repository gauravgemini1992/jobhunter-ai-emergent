#!/usr/bin/env node
// Test suite for the "libcurl.so.4 missing" fix (Sept 2026): a real Render
// Shell run of the confirm pipeline got PAST the /home/nextjs EACCES fix
// (mongodb-memory-server-core successfully downloaded and extracted its
// disposable mongod binary), then failed to actually START it:
//
//   StdoutInstanceError: Instance failed to start because a library is
//   missing or cannot be opened: "libcurl.so.4"
//
// ROOT CAUSE (confirmed by disassembling the real binary, not guessed): the
// actual MongoDB 8.x Linux server binary dynamically links against
// libcurl.so.4, libssl.so.3, and libcrypto.so.3, none of which
// node:22-bookworm-slim installs by default. Confirmed three ways: (1)
// `readelf -d` against the real debian12 build of the exact pinned version
// (mongodb-linux-x86_64-debian12-8.2.6.tgz, downloaded directly from
// MongoDB's own distribution server and inspected byte-for-byte); (2) the
// same NEEDED set on the ubuntu2404 build of the same version; (3) the same
// NEEDED set again on an unrelated MongoDB 7.0.14 debian12 binary found
// pre-staged in this sandbox — three independent binaries, one consistent
// answer. On Debian 12, libcurl.so.4 is provided by the `libcurl4` package
// and libssl.so.3 + libcrypto.so.3 are both provided by the single
// `libssl3` package (confirmed via `dpkg -L` after a real install). See the
// Dockerfile's runner stage for the fix and the full writeup.
//
// This suite does not re-prove the earlier /home/nextjs EACCES fix (that
// is smoke-test-disposable-mongo-cache-dir.mjs's job, run unmodified
// alongside this one) or any production gate, token, or plan-integrity
// mechanism (those are untouched by this change and have their own
// dedicated suites). It proves exactly one thing: the real mongod binary
// this repo resolves to has every shared library it needs available, and
// actually starts, as the non-root `nextjs` runtime user, in a container
// built from the real Dockerfile's real runner-stage package list.
//
// TEST METHODOLOGY, section by section:
//   0. Static check: the Dockerfile's runner stage installs libcurl4 and
//      libssl3.
//   1. Resolve the real mongod binary this repo would actually run (same
//      MongoBinary.getPath() resolution mongodb-memory-server-core itself
//      uses), reusing any already-cached copy exactly like production does
//      rather than forcing a fresh download. If resolution needs a live
//      download and the current network can't complete it, sections 2-4
//      are SKIPPED with a clear reason rather than reported as false
//      failures — that is an environment limitation, not a regression in
//      this fix.
//   2. Disassemble the resolved binary (readelf -d, falling back to
//      objdump -p) and assert its NEEDED shared libraries are exactly the
//      known set this fix accounts for — no more, no less. If MongoDB ever
//      adds a new runtime dependency in a future version bump, THIS check
//      fails deliberately, so it gets investigated and the Dockerfile
//      updated on purpose rather than shipping another sequential
//      "library X is missing" bug report one at a time.
//   3. A real functional check, safe in any environment: actually start
//      and stop a genuine disposable mongod instance via the repo's own
//      createDisposableMongo() helper.
//   4. THE central, environment-matching proof, gated on a live Docker
//      daemon being reachable (SKIPPED with a clear reason otherwise, same
//      as section 3 of the companion suite is gated on root): extract the
//      real runner stage's own apt-get/useradd RUN block VERBATIM out of
//      the actual Dockerfile (not retyped — so this can never silently
//      drift out of sync with it), build a throwaway image from
//      node:22-bookworm-slim with that exact block plus the real resolved
//      mongod binary, and — running as that image's own non-root `nextjs`
//      user, exactly like Render does — actually start mongod against a
//      real data directory, confirm it logs "Waiting for connections", and
//      shut it down cleanly.
//   5. No credential/secret ever appears in anything this suite captured
//      from subprocess output (Docker build/run output, mongod's own log).
//
// Exit code 0 = every check passed (or was honestly skipped). Exit code 1 =
// at least one failed. Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { writeFileSync, mkdtempSync, rmSync, existsSync, readFileSync, copyFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'

import { MongoBinary } from 'mongodb-memory-server-core/lib/util/MongoBinary.js'
import { createDisposableMongo, DISPOSABLE_MONGO_DOWNLOAD_DIR } from './lib/disposable-mongo.mjs'

const execFileAsync = promisify(execFile)
const THIS_FILE = fileURLToPath(import.meta.url)
const THIS_DIR = path.dirname(THIS_FILE)
const DOCKERFILE_PATH = path.join(THIS_DIR, '..', '..', 'Dockerfile')

// The complete, known-accounted-for NEEDED set for the real MongoDB 8.x
// Linux server binary, confirmed via readelf against three real binaries
// (see header). Anything outside this set is either always-present glibc
// machinery or a package this fix installs.
const KNOWN_NEEDED = new Set([
  'libcurl.so.4', 'libssl.so.3', 'libcrypto.so.3', // installed by this fix (libcurl4, libssl3)
  'libresolv.so.2', 'libm.so.6', 'libgcc_s.so.1', 'libc.so.6', 'ld-linux-x86-64.so.2', 'linux-vdso.so.1', // glibc/kernel, always present
])
const MUST_HAVE = ['libcurl.so.4', 'libssl.so.3', 'libcrypto.so.3']

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}
function skip(name, reason) {
  results.push({ name, pass: true, skipped: true })
  console.log(`[SKIP] ${name} — ${reason}`)
}

const capturedSubprocessOutput = []
function captureRun(label, out) {
  capturedSubprocessOutput.push(`--- ${label} ---\n${String(out).slice(0, 4000)}`)
}

/** Extract the runner stage's real apt-get/useradd RUN block verbatim from the Dockerfile source. */
function extractRunnerAptBlock(dockerfileSrc) {
  const runnerIdx = dockerfileSrc.indexOf('AS runner')
  if (runnerIdx === -1) return null
  const fromRunner = dockerfileSrc.slice(runnerIdx)
  const lines = fromRunner.split('\n')
  const startIdx = lines.findIndex((l) => /^RUN apt-get update/.test(l.trim()))
  if (startIdx === -1) return null
  const blockLines = []
  for (let i = startIdx; i < lines.length; i++) {
    blockLines.push(lines[i])
    if (!lines[i].trim().endsWith('\\')) break // last line of this multi-line RUN command
  }
  return blockLines.join('\n')
}

async function dockerAvailable() {
  try {
    await execFileAsync('docker', ['info'], { timeout: 15000 })
    return true
  } catch {
    return false
  }
}

async function main() {
  // mongodb-memory-server-core's own binary-resolution cache check
  // ("modulesCache") is computed relative to `process.cwd()`, not to this
  // file's own directory -- and it is checked, and used if found, BEFORE
  // any explicit downloadDir override. Pin cwd to scripts/migration/ (this
  // suite's own package, with its own independently-resolved
  // mongodb-memory-server-core) so resolution is deterministic and always
  // reflects the exact dependency tree the real production code
  // (lib/disposable-mongo.mjs, also inside scripts/migration/) uses,
  // regardless of which directory this suite happens to be invoked from
  // (`yarn test:mongod-runtime-libs` runs it from the repo root).
  process.chdir(THIS_DIR)
  const dockerfileSrc = readFileSync(DOCKERFILE_PATH, 'utf8')

  // ===========================================================================
  console.log('\n=== Section 0: static check — Dockerfile installs libcurl4 + libssl3 ===')
  const runnerAptBlock = extractRunnerAptBlock(dockerfileSrc)
  record('0a. runner stage apt-get block found in Dockerfile', !!runnerAptBlock)
  record('0b. runner stage installs libcurl4', !!runnerAptBlock && /\blibcurl4\b/.test(runnerAptBlock))
  record('0c. runner stage installs libssl3', !!runnerAptBlock && /\blibssl3\b/.test(runnerAptBlock))
  record('0d. runner stage does NOT install the -dev/header variants (runtime-only, smaller image)', !runnerAptBlock || !/libcurl4-openssl-dev|libssl-dev/.test(runnerAptBlock))

  // ===========================================================================
  console.log('\n=== Section 1: resolve the real mongod binary this repo would run ===')
  // Pass the same explicit downloadDir createDisposableMongo() itself uses
  // (rather than leaving it unset) so this resolves the exact binary
  // production actually runs, deterministically — an unset downloadDir
  // lets mongodb-memory-server-core's own "modulesCache" candidate check
  // (which is resolved relative to `process.cwd()`, not this file's own
  // directory) win first, which would silently test whatever happens to
  // be cached at "<cwd>/node_modules/.cache" instead of the binary this
  // fix's own downloadDir points at -- not representative when this suite
  // is invoked from the repo root (`yarn test:mongod-runtime-libs`, cwd
  // != scripts/migration) rather than from inside scripts/migration/.
  let binaryPath = null
  let resolveError = null
  try {
    binaryPath = await MongoBinary.getPath({ downloadDir: DISPOSABLE_MONGO_DOWNLOAD_DIR })
    record('1a. MongoBinary.getPath() resolved a real binary path', !!binaryPath && existsSync(binaryPath), binaryPath)
  } catch (e) {
    resolveError = e
    record('1a. MongoBinary.getPath() resolved a real binary path', false, `could not resolve/download in this environment: ${e?.message || e} (sections 2-4 will be skipped — this is an environment/network limitation, not a fix regression)`)
  }

  // ===========================================================================
  console.log('\n=== Section 2: disassemble the real binary, assert the complete known NEEDED set ===')
  if (!binaryPath) {
    skip('2a. NEEDED set matches the known-accounted-for set exactly', 'binary not resolved (see section 1)')
  } else {
    let needed = []
    try {
      const { stdout } = await execFileAsync('readelf', ['-d', binaryPath], { maxBuffer: 10 * 1024 * 1024 })
      captureRun('readelf -d', stdout)
      needed = [...stdout.matchAll(/Shared library: \[([^\]]+)\]/g)].map((m) => m[1])
    } catch {
      try {
        const { stdout } = await execFileAsync('objdump', ['-p', binaryPath], { maxBuffer: 10 * 1024 * 1024 })
        captureRun('objdump -p', stdout)
        needed = [...stdout.matchAll(/NEEDED\s+(\S+)/g)].map((m) => m[1])
      } catch (e2) {
        record('2a. NEEDED set matches the known-accounted-for set exactly', false, `neither readelf nor objdump available: ${e2?.message || e2}`)
      }
    }
    if (needed.length) {
      const missing = MUST_HAVE.filter((l) => !needed.includes(l))
      const unexpected = needed.filter((l) => !KNOWN_NEEDED.has(l))
      record('2a. all three known-required libs (libcurl.so.4, libssl.so.3, libcrypto.so.3) are NEEDED by this binary', missing.length === 0, missing.length ? `missing from NEEDED: ${missing.join(', ')}` : needed.join(', '))
      record('2b. no NEW/unaccounted-for NEEDED library beyond the known set (would mean a future MongoDB version needs updating this fix)', unexpected.length === 0, unexpected.length ? `UNEXPECTED: ${unexpected.join(', ')} — investigate and update KNOWN_NEEDED + the Dockerfile deliberately` : 'none')
    }
  }

  // ===========================================================================
  console.log('\n=== Section 3: real functional check — a disposable instance actually starts ===')
  try {
    const server = await createDisposableMongo({ instance: { dbName: 'runtime_libs_probe' } })
    const running = !!server.instanceInfo
    await server.stop()
    record('3a. createDisposableMongo() starts and stops a real instance in the current environment', running)
  } catch (e) {
    record('3a. createDisposableMongo() starts and stops a real instance in the current environment', false, e?.message || String(e))
  }

  // ===========================================================================
  console.log('\n=== Section 4: real Docker reproduction — starts as non-root nextjs in the real runner-stage image ===')
  const hasDocker = await dockerAvailable()
  if (!hasDocker) {
    skip('4a. mongod starts as nextjs in a fresh container built from the real Dockerfile runner-stage package block', 'no live Docker daemon reachable in this environment')
  } else if (!binaryPath) {
    skip('4a. mongod starts as nextjs in a fresh container built from the real Dockerfile runner-stage package block', 'binary not resolved (see section 1)')
  } else if (!runnerAptBlock) {
    skip('4a. mongod starts as nextjs in a fresh container built from the real Dockerfile runner-stage package block', 'could not extract the runner apt-get block from the Dockerfile (see section 0)')
  } else {
    const workDir = mkdtempSync(path.join(tmpdir(), 'ncj-mongod-runtime-libs-'))
    const imageTag = `ncj-mongod-runtime-libs-test:${randomBytes(6).toString('hex')}`
    try {
      copyFileSync(binaryPath, path.join(workDir, 'mongod'))
      chmodSync(path.join(workDir, 'mongod'), 0o755)
      const dockerfileTest = [
        'FROM node:22-bookworm-slim AS runtimelibstest',
        'WORKDIR /app',
        runnerAptBlock.replace(/^RUN /, 'RUN ') + ' \\',
        '    && mkdir -p /data/db && chown nextjs:nodejs /data/db',
        'COPY mongod /app/mongod',
        'RUN chown nextjs:nodejs /app/mongod',
        'USER nextjs',
        '',
      ].join('\n')
      writeFileSync(path.join(workDir, 'Dockerfile'), dockerfileTest)

      const buildResult = await execFileAsync('docker', ['build', '-f', 'Dockerfile', '-t', imageTag, '.'], { cwd: workDir, maxBuffer: 20 * 1024 * 1024, timeout: 120000 })
      captureRun('docker build', buildResult.stdout + buildResult.stderr)
      record('4a. throwaway image (real runner-stage package block + real mongod binary) builds successfully', true)

      const versionResult = await execFileAsync('docker', ['run', '--rm', imageTag, '/app/mongod', '--version'], { maxBuffer: 5 * 1024 * 1024, timeout: 30000 })
      captureRun('mongod --version as nextjs', versionResult.stdout + versionResult.stderr)
      record('4b. mongod --version succeeds as the non-root nextjs user (dynamic linking fully resolves)', /db version v/.test(versionResult.stdout))

      const startScript = [
        '/app/mongod --dbpath /data/db --port 27201 --bind_ip 127.0.0.1 --logpath /tmp/m.log --fork',
        'sleep 2',
        'grep -q "Waiting for connections" /tmp/m.log && echo MONGOD_LISTENING=yes || echo MONGOD_LISTENING=no',
        '/app/mongod --shutdown --dbpath /data/db',
      ].join(' && ')
      const startResult = await execFileAsync('docker', ['run', '--rm', imageTag, 'bash', '-c', startScript], { maxBuffer: 5 * 1024 * 1024, timeout: 30000 })
      captureRun('mongod real start/listen/shutdown as nextjs', startResult.stdout + startResult.stderr)
      record('4c. mongod actually starts, listens for connections, and shuts down cleanly as nextjs', /MONGOD_LISTENING=yes/.test(startResult.stdout))
    } catch (e) {
      record('4a. throwaway image (real runner-stage package block + real mongod binary) builds and runs successfully', false, (e?.stdout || '') + (e?.stderr || '') + (e?.message || String(e)))
    } finally {
      await execFileAsync('docker', ['rmi', '-f', imageTag]).catch(() => {})
      rmSync(workDir, { recursive: true, force: true })
    }
  }

  // ===========================================================================
  console.log('\n=== Section 5: no secrets in captured output ===')
  {
    const allOutput = capturedSubprocessOutput.join('\n')
    const hasCredentialShape = /:\/\/[^/\s]+:[^/\s@]+@/.test(allOutput)
    record('5a. no "user:pass@host"-shaped credential string appears anywhere in captured subprocess output', !hasCredentialShape)
  }

  // ===========================================================================
  const failed = results.filter((r) => !r.pass)
  const passed = results.length - failed.length
  console.table(results.map((r) => ({ check: r.name, result: r.skipped ? 'SKIP' : r.pass ? 'PASS' : 'FAIL' })))
  console.log(`\n${passed}/${results.length} checks passed${results.some((r) => r.skipped) ? ` (${results.filter((r) => r.skipped).length} skipped)` : ''}.`)
  if (failed.length) {
    console.error('\n❌ FAILED CHECKS:')
    for (const f of failed) console.error(`  - ${f.name}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All mongod-runtime-libs checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
