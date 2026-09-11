#!/usr/bin/env node
// Smoke test for scripts/migration/lib/destination-identity.mjs and
// scripts/migration/check-destination-connectivity.mjs — Phase 6C Task 3.
//
// Two layers, tested separately, on purpose (mirrors
// smoke-test-preflight-identity.mjs's own split, and preflight-source-
// identity.mjs's documented Layer 1/Layer 2 design):
//   1. checkDestinationIdentityStatic() — pure, no network, every case
//      including the ones a real jobhunter_ai_prod URI must satisfy.
//   2. pingAndCountDestination() — a REAL connection, but only ever to a
//      disposable local mongodb-memory-server instance, called directly
//      (bypassing the identity gate — a real jobhunter_ai_prod URI is
//      never localhost, so no local test instance could ever satisfy
//      BOTH the static gate AND be a reachable disposable double at the
//      same time; this is the same structural boundary that keeps
//      checkSourceIdentityLive() untested-by-design on the source side).
//   3. The CLI's REJECTION paths, exercised as a real subprocess — these
//      don't require a successful production-shaped connection, so they
//      run end-to-end for real: missing confirmation flag, and a
//      passes-the-identity-gate-but-unreachable host (proves the two-layer
//      design end-to-end without ever touching a real database).
//
// No production credential, URL, or document is read anywhere in this
// file. All data is synthetic.

import { execFile } from 'node:child_process'
import { createDisposableMongo } from './lib/disposable-mongo.mjs'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, unlinkSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { MongoClient } from 'mongodb'

import {
  checkDestinationIdentityStatic, IDENTITY_FAILURE, EXPECTED_DESTINATION_DB_NAME,
} from './lib/destination-identity.mjs'
import { pingAndCountDestination, resolveReportPath } from './check-destination-connectivity.mjs'
import { scanForSecrets } from './lib/redact.mjs'

const execFileAsync = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CLI = path.join(__dirname, 'check-destination-connectivity.mjs')
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-dest-connectivity-test-'))

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

async function runCliExpectExit(argv, env, expectedCode) {
  try {
    const { stdout } = await execFileAsync('node', [CLI, ...argv], { env })
    return { code: 0, stdout }
  } catch (e) {
    return { code: e.code ?? 1, stdout: (e.stdout || '') + (e.stderr || '') }
  }
}

async function main() {
  // =========================================================================
  // Layer 1 — checkDestinationIdentityStatic(), pure, no network.
  // =========================================================================
  {
    const r = checkDestinationIdentityStatic({ uri: '', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('Missing URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.MISSING_URI)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'not a valid uri at all', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('Malformed URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.MALFORMED_URI)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb://localhost:27017', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('localhost URI fails closed (a real jobhunter_ai_prod is never localhost)', !r.ok && r.reason === IDENTITY_FAILURE.LOCALHOST_URI)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb://127.0.0.1:27017', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('127.0.0.1 URI fails closed', !r.ok && r.reason === IDENTITY_FAILURE.LOCALHOST_URI)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: '' })
    record('Missing dbName fails closed', !r.ok && r.reason === IDENTITY_FAILURE.MISSING_DB_NAME)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: 'monorepo-init-1-jobhunter_ai' })
    record('Emergent SOURCE db name refused even as a claimed "destination"', !r.ok && r.reason === IDENTITY_FAILURE.KNOWN_NON_DESTINATION_DB_NAME)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: 'jobhunter_ai_preview' })
    record('Preview db name refused', !r.ok && r.reason === IDENTITY_FAILURE.KNOWN_NON_DESTINATION_DB_NAME)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: 'jobhunter_ai_prod_validation' })
    record('Validation db name refused', !r.ok && r.reason === IDENTITY_FAILURE.KNOWN_NON_DESTINATION_DB_NAME)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid/some_other_db', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('Ambiguous db name (URI path vs. declared name disagree) fails closed', !r.ok && r.reason === IDENTITY_FAILURE.AMBIGUOUS_DB_NAME)
  }
  {
    const r = checkDestinationIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-cluster.example.invalid', dbName: 'jobhunter_ai_prod_typo' })
    record("Wrong/typo'd db name fails closed", !r.ok && r.reason === IDENTITY_FAILURE.WRONG_DB_NAME)
  }
  {
    // The one shape that should pass: non-localhost host, matching db
    // name, no ambiguous path-db conflict. A completely fake, .invalid
    // host — this test never resolves or connects to it.
    const r = checkDestinationIdentityStatic({ uri: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('Correct, unambiguous jobhunter_ai_prod identity passes', r.ok === true)
  }

  // ---- Sept 2026 second-round adversarial review: proved with a REAL
  // socket connection that a hand-rolled `new URL(uri).hostname` parse
  // (this function's original implementation) can name a DIFFERENT host
  // than the one the real MongoDB driver actually connects to, whenever a
  // URI's authority section contains more than one unescaped '@' — a
  // real, documented MongoDB connection-string footgun (e.g. an
  // unescaped '@' in a password), not just a contrived attack string.
  // This function now parses with the real driver itself instead (see
  // this file's own header) specifically so it can never again disagree
  // with the driver about which host a URI actually points at. ----------
  {
    const doubleAtUri = 'mongodb://attacker-looks-like-user@reviewed-host.example.invalid@evil-actual-host.example.invalid/jobhunter_ai_prod'
    const naiveUrlHost = new URL(doubleAtUri).hostname
    record('(setup) this exact URI really does make a naive new URL().hostname parse disagree with the real MongoDB driver, so the test below exercises a genuine discrepancy, not a hypothetical one', naiveUrlHost === 'evil-actual-host.example.invalid')
    const r = checkDestinationIdentityStatic({ uri: doubleAtUri, dbName: EXPECTED_DESTINATION_DB_NAME })
    record("Double-'@' authority (mongodb://): reported host identity matches the REAL driver's own parse (reviewed-host), never a naive new URL() parse (which would wrongly report evil-actual-host)", r.ok === true && r.details.host.includes('reviewed-host.example.invalid') && !r.details.host.includes('evil-actual-host.example.invalid'))
  }
  {
    // Same exploit shape for mongodb+srv:// — a fully separate code path
    // in lib/destination-identity.mjs from the direct-host-list case
    // above, and real production connection strings (Atlas) use this SRV
    // form, so this is the more realistic of the two variants.
    const doubleAtSrvUri = 'mongodb+srv://attacker-looks-like-user@reviewed-srv-host.example.invalid@evil-actual-srv-host.example.invalid/jobhunter_ai_prod'
    const r = checkDestinationIdentityStatic({ uri: doubleAtSrvUri, dbName: EXPECTED_DESTINATION_DB_NAME })
    record("Double-'@' authority (mongodb+srv://): reported host identity matches the real driver's srvHost (reviewed-srv-host), never the naive-parse host (evil-actual-srv-host)", r.ok === true && r.details.host.includes('reviewed-srv-host.example.invalid') && !r.details.host.includes('evil-actual-srv-host.example.invalid'))
  }
  {
    // A related, lower-severity finding from the same review: the
    // original host comparison ignored port entirely, so a plan approved
    // for one port could authorize a write against a different service on
    // the very same hostname. Port is now part of the reported identity.
    const portA = checkDestinationIdentityStatic({ uri: 'mongodb://same-host.example.invalid:27017', dbName: EXPECTED_DESTINATION_DB_NAME })
    const portB = checkDestinationIdentityStatic({ uri: 'mongodb://same-host.example.invalid:27018', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('Same hostname, different port: reported host identity differs (port is part of destination identity, not ignored)', portA.ok === true && portB.ok === true && portA.details.host !== portB.details.host)
  }
  {
    // A multi-host seed list's identity must reflect EVERY host, not just
    // the first one — silently reducing a seed list to "its first host"
    // would under-report what a real write could actually reach.
    const seedList = checkDestinationIdentityStatic({ uri: 'mongodb://host-a.example.invalid:27017,host-b.example.invalid:27018', dbName: EXPECTED_DESTINATION_DB_NAME })
    record('Multi-host seed list: reported identity mentions every host, not just the first', seedList.ok === true && seedList.details.host.includes('host-a.example.invalid') && seedList.details.host.includes('host-b.example.invalid'))
  }

  // =========================================================================
  // Layer 2 — pingAndCountDestination(), a real connection to a disposable
  // local mongodb-memory-server instance, called directly.
  // =========================================================================
  console.log('\nStarting one disposable, ephemeral local MongoDB instance (mongodb-memory-server)...')
  const server = await createDisposableMongo({ instance: { dbName: 'dest_connectivity_test_dryrun' } })
  const seedClient = new MongoClient(server.getUri())
  try {
    await seedClient.connect()
    const db = seedClient.db('dest_connectivity_test_dryrun')
    await db.collection('resumes').insertMany([{ userId: 'u1', resume_text: 'x' }, { userId: 'u2', resume_text: 'y' }])
    await db.collection('visits').insertMany([{ anonId: 'a1' }, { anonId: 'a2' }, { anonId: 'a3' }])
    // pricing_plans deliberately left EMPTY — a not-yet-migrated real
    // destination should have zero documents in it.

    const live = await pingAndCountDestination({ uri: server.getUri(), dbName: 'dest_connectivity_test_dryrun', collections: ['resumes', 'visits', 'pricing_plans'] })

    record('Live check: reports reachable', live.reachable === true)
    record('Live check: authentication (ping) succeeds', live.authenticationOk === true)
    record('Live check: dbName echoed back correctly', live.dbName === 'dest_connectivity_test_dryrun')
    const resumesRow = live.perCollection.find((r) => r.collection === 'resumes')
    const visitsRow = live.perCollection.find((r) => r.collection === 'visits')
    const pricingRow = live.perCollection.find((r) => r.collection === 'pricing_plans')
    record('Live check: resumes count is exact (2)', resumesRow?.count === 2)
    record('Live check: visits count is exact (3)', visitsRow?.count === 3)
    record('Live check: pricing_plans (not yet created) reports count 0, exists=false', pricingRow?.count === 0 && pricingRow?.exists === false)
    record('Live check: a non-empty MUST_MIGRATE collection (resumes) is flagged unexpectedlyNonEmpty', resumesRow?.unexpectedlyNonEmpty === true)
    record('Live check: a non-empty OPTIONAL collection (visits) is NOT flagged unexpectedlyNonEmpty (live traffic is expected)', visitsRow?.unexpectedlyNonEmpty === false)
    record('Live check: anyUnexpectedlyNonEmpty reflects the flagged collection', live.anyUnexpectedlyNonEmpty === true)

    const asText = JSON.stringify(live)
    record('Live check: report contains no secret-shaped content', scanForSecrets(asText).filter((f) => f.name !== 'phone_number_like').length === 0)
    record('Live check: report never contains the connection URI', !asText.includes(server.getUri()))
  } finally {
    await seedClient.close().catch(() => {})
  }

  // =========================================================================
  // Layer 3 — CLI rejection paths, real subprocess, no successful
  // production-shaped connection required.
  // =========================================================================
  {
    const env = { ...process.env, MONGO_URL: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', DB_NAME: EXPECTED_DESTINATION_DB_NAME }
    const { code, stdout } = await runCliExpectExit([], env, 1)
    record('CLI: refuses to run at all without --i-understand-this-reads-production-data', code !== 0 && /Refusing to proceed/.test(stdout))
  }
  {
    const env = { ...process.env, MONGO_URL: 'mongodb://127.0.0.1:27017', DB_NAME: EXPECTED_DESTINATION_DB_NAME }
    const { code, stdout } = await runCliExpectExit(['--i-understand-this-reads-production-data'], env, 1)
    record('CLI: localhost MONGO_URL is refused by the identity gate before any connection is attempted', code !== 0 && /LOCALHOST_URI/.test(stdout))
  }
  {
    const env = { ...process.env, MONGO_URL: 'mongodb+srv://user:pass@fake-prod-cluster.example.invalid', DB_NAME: 'jobhunter_ai_preview' }
    const { code, stdout } = await runCliExpectExit(['--i-understand-this-reads-production-data'], env, 1)
    record('CLI: a known non-destination db name (preview) is refused by the identity gate', code !== 0 && /KNOWN_NON_DESTINATION_DB_NAME/.test(stdout))
  }
  {
    // Passes the identity gate (Atlas-shaped host, correct db name) but the
    // host doesn't actually exist — proves the two-layer design end to end:
    // static PASS, then a clean, fast, non-hanging live-connection failure.
    const env = {
      ...process.env,
      MONGO_URL: 'mongodb://this-host-does-not-exist.example.invalid:27017',
      DB_NAME: EXPECTED_DESTINATION_DB_NAME,
      MONGO_SERVER_SELECTION_TIMEOUT_MS: '2000',
    }
    const start = Date.now()
    const { code, stdout } = await runCliExpectExit(['--i-understand-this-reads-production-data'], env, 1)
    const elapsedMs = Date.now() - start
    record('CLI: passes the identity gate for a correctly-shaped (fake) prod-like host', /identity check passed/.test(stdout))
    record('CLI: an unreachable host fails cleanly and quickly (no hang)', code !== 0 && elapsedMs < 15000, `${elapsedMs}ms`)
    record('CLI: unreachable-host failure output contains no credential-shaped text', scanForSecrets(stdout).filter((f) => f.name !== 'phone_number_like').length === 0)
  }

  // =========================================================================
  // Layer 4 — the EACCES regression (found live in Render Shell, Sept
  // 2026): production runs this script from /app, which is root-owned —
  // the Dockerfile only chowns specific subpaths (public, .next/standalone,
  // .next/static, scripts/migration) to the nextjs runtime user, never
  // /app itself. A *relative* --report path resolved the ordinary way
  // (path.resolve(), i.e. against process.cwd()) hits EACCES the moment
  // anyone runs this with the --report=<relative-name> form the operator
  // runbook originally documented.
  //
  // This suite runs as root in every environment it's known to run in, and
  // root bypasses directory-permission checks entirely — so a write
  // attempt made directly from this (root) test process could never
  // actually observe the EACCES a non-root production user hits, fix or
  // no fix. To reproduce it for real rather than merely asserting a path
  // string, the write attempt itself runs in a child process dropped to
  // the 'nobody' system account (uid/gid 65534, present on every Debian
  // base image this repo's Dockerfile and CI both use — confirmed present
  // in this sandbox), with its cwd pointed at a fresh, root-owned,
  // default-permission directory standing in for /app.
  // =========================================================================
  {
    // mkdtempSync (TMP_DIR's own creation, above) defaults to mode 0700 —
    // fine for every other use of TMP_DIR in this file, but it would block
    // the 'nobody' user below from even traversing down to fakeAppDir
    // regardless of fakeAppDir's own mode, since directory traversal needs
    // execute permission on every ancestor, not just the final directory.
    // Widened here, deliberately, only because this file's own cleanup
    // (rmSync at the very end) is the only thing that still needs write
    // access to TMP_DIR, and that cleanup runs as root, which is
    // unaffected by this widening either way.
    chmodSync(TMP_DIR, 0o755)
    const fakeAppDir = path.join(TMP_DIR, 'fake-app-root-owned')
    mkdirSync(fakeAppDir)
    chmodSync(fakeAppDir, 0o755) // root-owned, world-readable/traversable, NOT world-writable — same shape as /app in the deployed image

    // A tiny worker, written to disk so it can be run as a different uid.
    // It imports the REAL resolveReportPath from the real file (via an
    // absolute file:// URL) rather than reimplementing its logic, so this
    // test tracks the actual behavior of the function that ships, not a
    // hand-copied duplicate that could silently drift out of sync with it.
    const workerPath = path.join(fakeAppDir, 'report-write-worker.mjs')
    const targetModuleUrl = new URL('./check-destination-connectivity.mjs', import.meta.url).href
    writeFileSync(workerPath, [
      `import { writeFileSync } from 'node:fs'`,
      `import path from 'node:path'`,
      `import { resolveReportPath } from ${JSON.stringify(targetModuleUrl)}`,
      `const [, , mode, relArg] = process.argv`,
      `try {`,
      `  const target = mode === 'new' ? resolveReportPath(relArg) : path.resolve(relArg)`,
      `  writeFileSync(target, 'regression-test-report-content', 'utf8')`,
      `  console.log('WROTE:' + target)`,
      `} catch (e) {`,
      `  console.log('ERROR:' + (e.code || '') + ':' + e.message)`,
      `}`,
    ].join('\n'), 'utf8')

    const relativeReportName = `ncj-dest-check-regression-${process.pid}.json`
    const runWorker = async (mode) => {
      try {
        const { stdout } = await execFileAsync('node', [workerPath, mode, relativeReportName], {
          cwd: fakeAppDir, uid: 65534, gid: 65534,
        })
        return stdout.trim()
      } catch (e) {
        return ((e.stdout || '') + (e.stderr || '')).trim() || `SPAWN_ERROR:${e.message}`
      }
    }

    const oldBehavior = await runWorker('old')
    record(
      "Regression control: the OLD cwd-relative resolution genuinely fails EACCES under a non-writable cwd as a non-root user (proves this test would have caught the real bug)",
      /^ERROR:EACCES/.test(oldBehavior), oldBehavior
    )

    const newBehavior = await runWorker('new')
    const expectedPath = path.join(tmpdir(), relativeReportName)
    record(
      'Fix: resolveReportPath() succeeds writing a RELATIVE --report path from that same non-writable cwd, as that same non-root user',
      newBehavior === `WROTE:${expectedPath}`, newBehavior
    )
    record(
      'Fix: the report file actually landed at the resolved tmpdir() path, with the real content',
      existsSync(expectedPath) && readFileSync(expectedPath, 'utf8') === 'regression-test-report-content'
    )
    if (existsSync(expectedPath)) unlinkSync(expectedPath)

    // The operator runbook's --report=/tmp/destination-check.json form
    // already worked before this fix (path.resolve() on an absolute path
    // is a no-op) and must keep working identically after it.
    record(
      'resolveReportPath() leaves an already-absolute path completely unchanged',
      resolveReportPath('/tmp/some-explicit-name.json') === '/tmp/some-explicit-name.json'
    )
  }

  await server.stop()
  rmSync(TMP_DIR, { recursive: true, force: true })

  const failed = results.filter((r) => !r.pass)
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`)
  if (failed.length > 0) {
    console.log('\n❌ FAILED:')
    for (const f of failed) console.log(`  - ${f.name}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All destination-connectivity checks passed.')
    process.exitCode = 0
  }
}

main().catch((e) => {
  console.error('\n❌ Unhandled error:', e?.message || e)
  process.exitCode = 2
})
