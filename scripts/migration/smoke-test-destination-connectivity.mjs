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

import { MongoMemoryServer } from 'mongodb-memory-server'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { MongoClient } from 'mongodb'

import {
  checkDestinationIdentityStatic, IDENTITY_FAILURE, EXPECTED_DESTINATION_DB_NAME,
} from './lib/destination-identity.mjs'
import { pingAndCountDestination } from './check-destination-connectivity.mjs'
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

  // =========================================================================
  // Layer 2 — pingAndCountDestination(), a real connection to a disposable
  // local mongodb-memory-server instance, called directly.
  // =========================================================================
  console.log('\nStarting one disposable, ephemeral local MongoDB instance (mongodb-memory-server)...')
  const server = await MongoMemoryServer.create({ instance: { dbName: 'dest_connectivity_test_dryrun' } })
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
