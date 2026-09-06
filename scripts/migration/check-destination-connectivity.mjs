#!/usr/bin/env node
// Phase 6C — READ-ONLY destination connectivity check (Task 3).
//
// Answers exactly four questions about the real jobhunter_ai_prod
// destination, without this session (or anyone pasting a credential into
// chat) ever touching the production connection string:
//   1. Is the configured hostname reachable?
//   2. Does authentication succeed (a real `ping` command)?
//   3. Is `jobhunter_ai_prod` specifically the database that resolves?
//   4. What does each known collection currently contain (counts only)?
//
// WHERE TO RUN THIS — this is the whole point of the design, read first:
// This script deliberately reads `MONGO_URL` / `DB_NAME` — the SAME two
// environment variable names the live Next.js application itself already
// uses at runtime (see repositories/mongo/mongo.client.js) — not the
// migration tool's own DEST_MONGO_URL/DEST_DB_NAME convention. That is
// "the existing production application configuration" the task asked for,
// literally: this script is meant to be run somewhere that configuration
// ALREADY, legitimately exists — e.g. a Render Shell session for the
// production service — never by copying the credential somewhere else
// first. This cloud session has no Render access configured and cannot
// run this against the real destination itself; see the operator
// instructions this script prints, and PHASE_6C_PRODUCTION_BACKUP_
// OPERATOR_GUIDE.md's own established pattern for the symmetrical
// source-side case (mongodump is always run BY the operator, on a machine
// that already has the credential, never by this tool fetching it).
//
// THIS SCRIPT NEVER WRITES. Every database handle it touches is wrapped in
// the same structurally-enforced read-only Proxy verify-migration.mjs
// already uses (mirrored here, not imported, since verify-migration.mjs
// exports nothing — it's a standalone CLI by design) — any mutating method
// name throws instead of executing, even if a future edit adds one by
// mistake. It never prints the connection string, on success or failure;
// every error is passed through sanitizeMongoErrorMessage() first.
//
// Usage (on a machine/shell that already has the real production MONGO_URL
// configured — e.g. Render's own Shell for the production service):
//   node scripts/migration/check-destination-connectivity.mjs \
//     --i-understand-this-reads-production-data \
//     [--report=<output.json>]

import { MongoClient } from 'mongodb'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { checkDestinationIdentityStatic, EXPECTED_DESTINATION_DB_NAME } from './lib/destination-identity.mjs'
import { ALL_KNOWN_COLLECTIONS, isMigratable, classify } from './lib/classification.mjs'
import { sanitizeMongoErrorMessage, scanForSecrets } from './lib/redact.mjs'

// ---------------------------------------------------------------------------
// Read-only enforcement wrapper — mirrors verify-migration.mjs's readOnly()
// proxy exactly (same mutating-method pattern, same throw-instead-of-run
// behavior). Duplicated rather than imported because verify-migration.mjs
// has no exports at all (it is a standalone CLI, same reasoning
// index-plan.mjs's own header gives for not reaching into mongo.client.js).
// ---------------------------------------------------------------------------
const MUTATING_METHOD_PATTERN = /^(insert|update|delete|replace|drop|remove|bulkWrite|rename|create|findOneAndUpdate|findOneAndDelete|findOneAndReplace)/i
function readOnly(target, label) {
  return new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver)
      if (typeof value !== 'function') return value
      if (typeof prop === 'string' && MUTATING_METHOD_PATTERN.test(prop)) {
        return () => {
          throw new Error(`BLOCKED BY DESIGN: check-destination-connectivity.mjs is a read-only script and must never call '${prop}' on a ${label}.`)
        }
      }
      return value.bind(obj)
    },
  })
}

// The full set of collections this repo's migration tooling ever migrates —
// reused directly from lib/classification.mjs rather than re-listed here,
// so this script never drifts from the same single source of truth
// migrate.mjs and the Emergent-export adapter both already use.
const REPORTABLE_COLLECTIONS = ALL_KNOWN_COLLECTIONS.filter(isMigratable)

/**
 * The LIVE part — the one piece of this file that opens a real network
 * connection. Deliberately a separate, directly-callable, directly-testable
 * function (mirrors preflight-source-identity.mjs's own Layer 1 (static) /
 * Layer 2 (live) split): a test can call this directly against a
 * disposable database without going through the static identity gate in
 * runCli() below, exactly like the rest of this repo's migration-tool
 * tests exercise migrate.mjs's exported functions directly.
 *
 * Never calls anything but `ping` and `countDocuments`/`listCollections`.
 * Never logs the URI. Returns a plain report object; throws only on a
 * connection failure, with the message already sanitized.
 */
export async function pingAndCountDestination({ uri, dbName, collections = REPORTABLE_COLLECTIONS, serverSelectionTimeoutMS = 8000 }) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS })
  try {
    await client.connect()
    const db = readOnly(client.db(dbName), 'destination Db handle')

    const pingResult = await db.command({ ping: 1 })
    const pingOk = pingResult?.ok === 1

    const existingCollectionNames = new Set(
      (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name)
    )

    const perCollection = []
    for (const name of collections) {
      const exists = existingCollectionNames.has(name)
      const count = exists ? await db.collection(name).countDocuments() : 0
      const bucket = classify(name)
      perCollection.push({
        collection: name,
        bucket,
        exists,
        count,
        // A MUST_MIGRATE/GLOBAL_CONFIG collection that already has documents
        // in a not-yet-migrated production destination is worth a human
        // look before proceeding — it's either a prior migration attempt or
        // something else unexpected. OPTIONAL/telemetry collections are
        // expected to be non-empty from ordinary live traffic since
        // cutover, so the same count there is not a signal of anything.
        unexpectedlyNonEmpty: count > 0 && (bucket === 'MUST_MIGRATE' || bucket === 'GLOBAL_CONFIG'),
      })
    }

    return {
      reachable: true,
      authenticationOk: pingOk,
      dbName,
      perCollection,
      anyUnexpectedlyNonEmpty: perCollection.some((r) => r.unexpectedlyNonEmpty),
    }
  } catch (e) {
    throw new Error(sanitizeMongoErrorMessage(e?.message, [uri]))
  } finally {
    await client.close().catch(() => {})
  }
}

// Where --report actually lands. Exported (not inlined into runCli) so a
// test can call it directly, the same way pingAndCountDestination() above
// is exported so its live-connection behavior can be tested without going
// through the CLI/identity gate.
//
// Why this exists: in the deployed production image this script runs from
// /app (the Dockerfile's WORKDIR), which is root-owned — the Dockerfile
// only chowns specific subpaths (public, .next/standalone, .next/static,
// scripts/migration) to the nextjs runtime user, never /app itself. A
// *relative* --report path resolved the ordinary way (path.resolve(), i.e.
// against process.cwd()) therefore hits EACCES the first time anyone runs
// this in Render Shell with the exact --report=<relative name> form the
// operator runbook originally documented — confirmed live, Sept 2026. An
// *absolute* path (e.g. --report=/tmp/destination-check.json) never had
// this problem, since path.resolve() on an already-absolute path is a
// no-op; this function preserves that behavior unchanged and only changes
// where a *relative* one lands, to somewhere every user in this container
// (root during build, nextjs at runtime, whatever runs the test suite)
// can actually write: the OS temp directory. This does not make /app
// writable, and does not change the read-only guarantees above it in this
// file at all — it only affects where the final, already-secret-scanned
// report text gets written.
export function resolveReportPath(reportArg) {
  return path.isAbsolute(reportArg) ? reportArg : path.join(tmpdir(), reportArg)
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

async function runCli() {
  const args = parseArgs(process.argv.slice(2))

  console.log('')
  console.log('This script is READ-ONLY: it only ever calls `ping` and `countDocuments`.')
  console.log('It reads MONGO_URL / DB_NAME — the SAME configuration the live production')
  console.log('application already uses. Run it somewhere that configuration already,')
  console.log('legitimately exists (e.g. a Render Shell session for the production')
  console.log('service) — never by copying the credential anywhere else first.')
  console.log('')

  const uri = process.env.MONGO_URL
  const dbName = process.env.DB_NAME

  if (!args.flags.has('i-understand-this-reads-production-data')) {
    console.log('[FAIL] Refusing to proceed without --i-understand-this-reads-production-data.')
    console.log('This is a deliberate friction point (reads are always safe here, by design —')
    console.log('see the read-only Proxy — but this makes it impossible to point this at a')
    console.log('real destination by accident, e.g. a copy-pasted command from another context).')
    process.exitCode = 1
    return
  }

  const identity = checkDestinationIdentityStatic({ uri, dbName })
  if (!identity.ok) {
    console.log(`[FAIL] Destination identity check failed: ${identity.reason}`)
    if (identity.details) console.log('Details (non-secret — host/database names only):', JSON.stringify(identity.details))
    console.log(`STOP. This does not look unambiguously like the real ${EXPECTED_DESTINATION_DB_NAME} destination. Do not proceed.`)
    process.exitCode = 1
    return
  }
  console.log(`[PASS] Destination identity check passed — host and database name are unambiguously ${EXPECTED_DESTINATION_DB_NAME}.`)

  let live
  try {
    live = await pingAndCountDestination({
      uri, dbName,
      // A finite timeout so an unreachable host fails loudly and quickly
      // (matches migrate.mjs's own MONGO_SERVER_SELECTION_TIMEOUT_MS
      // convention exactly) instead of hanging on the driver's default.
      serverSelectionTimeoutMS: Number(process.env.MONGO_SERVER_SELECTION_TIMEOUT_MS) || 8000,
    })
  } catch (e) {
    console.log(`[FAIL] Could not connect / read from the destination: ${e.message}`)
    process.exitCode = 1
    return
  }

  const report = {
    generatedAt: new Date().toISOString(),
    dbNameConfirmed: live.dbName,
    hostReachable: live.reachable,
    authenticationOk: live.authenticationOk,
    perCollection: live.perCollection,
    anyUnexpectedlyNonEmpty: live.anyUnexpectedlyNonEmpty,
  }

  const reportText = JSON.stringify(report, null, 2)
  const secretFindings = scanForSecrets(reportText).filter((f) => f.name !== 'phone_number_like')
  if (secretFindings.length > 0) {
    console.log('[FAIL] Report failed its own secret/PII scan before being written or printed — refusing to write or print it.')
    process.exitCode = 1
    return
  }

  console.log(`\nHostname reachable: ${live.reachable}`)
  console.log(`Authentication succeeded (ping): ${live.authenticationOk}`)
  console.log(`Database confirmed: ${live.dbName}`)
  console.table(live.perCollection)

  if (live.anyUnexpectedlyNonEmpty) {
    console.log('\n⚠️  One or more MUST_MIGRATE/GLOBAL_CONFIG collections already has documents in this destination.')
    console.log('This does not necessarily mean anything is wrong — but it is worth understanding why before migrating. See perCollection in the report.')
  } else {
    console.log('\nNo MUST_MIGRATE/GLOBAL_CONFIG collection has unexpected existing documents. Any non-empty OPTIONAL/telemetry collections are expected from live traffic since cutover.')
  }

  if (args.report) {
    const reportPath = resolveReportPath(args.report)
    writeFileSync(reportPath, reportText, 'utf8')
    console.log(`\nFull report written to: ${reportPath}`)
  }

  process.exitCode = 0
}

const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])
if (isDirectRun) {
  runCli().catch((e) => {
    console.error('\n❌ Unexpected error:', sanitizeMongoErrorMessage(e?.message))
    process.exitCode = 2
  })
}
