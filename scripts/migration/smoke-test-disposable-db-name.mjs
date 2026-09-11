#!/usr/bin/env node
// Test suite for the "db name must be at most 63 characters, found: 71" fix
// (Sept 2026): a real Render Shell confirm reached
// emergent-production-restore-gate.mjs's confirmAndExecuteRestore(),
// downloaded and started the real MongoDB 8.2.6 disposable binary
// successfully, then failed with that exact error before any collection in
// the disposable raw-import database was ever touched, and BEFORE any
// production Atlas write.
//
// ROOT CAUSE, CONFIRMED EMPIRICALLY (not guessed -- see this suite's own
// Section 2, which reproduces it against the real mongod binary): the raw
// database name was assembled as `emergent_restore_raw_${runId}`. A real
// generateRunId() (lib/restore-token.mjs) value is already ~50 characters
// (an ISO timestamp with a random hex suffix); combined with the
// 21-character prefix, the result was 71 characters. createDisposableMongo()
// itself does NOT validate instance.dbName and starts mongod successfully
// either way -- the actual throw is the MongoDB Node.js driver's own
// client-side check inside MongoClient#db(name), the moment that name is
// used to select a database.
//
// THE FIX: lib/disposable-mongo.mjs's new disposableDbName(prefix, runId)
// derives a short, deterministic fingerprint (a truncated SHA-256 hex
// digest of the FULL runId) instead of truncating the assembled name from
// the end -- truncation would have silently chopped off the runId's own
// random suffix, the only part of it that guarantees uniqueness.
// emergent-production-restore-gate.mjs now calls this once and reuses the
// result everywhere it previously re-interpolated the raw, unsafe string.
//
// This suite is organized in three sections:
//   0. disposableDbName() itself, in isolation, in-process -- reproduces
//      the exact 71-character case, determinism, uniqueness across
//      different runIds, and every guard/refusal branch.
//   1. Static guards confirming the real call site
//      (emergent-production-restore-gate.mjs) was actually switched to the
//      new helper, consistently, in all three places it previously
//      re-interpolated the raw string.
//   2. Real, dynamic reproduction against the actual mongod binary: the
//      OLD 71-character name fails with the exact reported error at the
//      exact confirmed call (MongoClient#db(name)); disposableDbName()'s
//      output for the SAME runId succeeds end-to-end (create, connect,
//      select the database, write, read back).
//
// Nothing in this file connects to Atlas, reads a real credential, or
// touches anything outside a throwaway, purely-local, disposable MongoDB
// instance this suite starts and stops itself.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MongoClient } from 'mongodb'

import { disposableDbName, createDisposableMongo } from './lib/disposable-mongo.mjs'

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url))
const GATE_FILE = path.join(THIS_DIR, 'emergent-production-restore-gate.mjs')

const results = []
function record(name, pass, detail) {
  results.push({ name, pass })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

// Exactly generateRunId()'s own shape (lib/restore-token.mjs), reproduced
// here rather than imported, so this suite reproduces the bug from a
// REALISTIC runId shape without taking a dependency on that module for a
// test that is really about database-name safety, not runId generation.
function realisticRunId() {
  return `emergent-restore-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(4).toString('hex')}`
}

async function main() {
  // =========================================================================
  // 0. disposableDbName(), in isolation, in-process.
  // =========================================================================
  {
    const runId = realisticRunId()
    const oldUnsafeName = `emergent_restore_raw_${runId}`
    record('0.1 sanity check: a realistic runId reproduces the EXACT reported 71-character length for the old, unsafe construction', oldUnsafeName.length === 71, `runId='${runId}' (${runId.length} chars), old name='${oldUnsafeName}' (${oldUnsafeName.length} chars)`)
    const fixed = disposableDbName('emergent_restore_raw_', runId)
    record('0.1 disposableDbName() produces a name at or under MongoDB\'s 63-character limit for this exact realistic runId', fixed.length <= 63, `'${fixed}' (${fixed.length} chars)`)
    record('0.1 disposableDbName() still starts with the given prefix (recognizable in logs/manifests)', fixed.startsWith('emergent_restore_raw_'))
    record('0.1 disposableDbName() only ever emits characters MongoDB allows in a database name (letters, digits, underscore)', /^[A-Za-z0-9_]+$/.test(fixed))
  }
  {
    const runId = realisticRunId()
    const a = disposableDbName('emergent_restore_raw_', runId)
    const b = disposableDbName('emergent_restore_raw_', runId)
    record('0.2 disposableDbName() is deterministic: the same prefix+runId always produces the same name', a === b)
  }
  {
    const runIdA = realisticRunId()
    // Force a different runId even if generated in the same millisecond.
    const runIdB = `${realisticRunId()}-${randomBytes(2).toString('hex')}`
    const nameA = disposableDbName('emergent_restore_raw_', runIdA)
    const nameB = disposableDbName('emergent_restore_raw_', runIdB)
    record('0.3 disposableDbName() gives different runIds different names', nameA !== nameB, `${nameA} vs ${nameB}`)
  }
  {
    let threw = null
    try { disposableDbName('', realisticRunId()) } catch (e) { threw = e }
    record('0.4 disposableDbName() refuses an empty prefix', threw !== null && /prefix is required/.test(threw.message), threw?.message)
  }
  {
    let threw = null
    try { disposableDbName('emergent_restore_raw_', '') } catch (e) { threw = e }
    record('0.4 disposableDbName() refuses an empty runId', threw !== null && /runId is required/.test(threw.message), threw?.message)
  }
  {
    let threw = null
    try { disposableDbName('emergent_restore_raw_', undefined) } catch (e) { threw = e }
    record('0.4 disposableDbName() refuses an undefined runId (never silently coerces it to the string "undefined")', threw !== null && /runId is required/.test(threw.message), threw?.message)
  }
  {
    // A deliberately oversized prefix must fail LOUDLY (a clear, specific
    // error naming the problem) rather than silently emitting a name that
    // is itself over the limit -- the exact class of bug this whole fix
    // exists to prevent, now guarded against for any FUTURE caller too.
    const hugePrefix = 'x'.repeat(60)
    let threw = null
    try { disposableDbName(hugePrefix, realisticRunId()) } catch (e) { threw = e }
    record('0.5 disposableDbName() refuses (rather than silently emits an over-limit name) when the prefix alone leaves no room for the fingerprint', threw !== null && /63-character database name limit/.test(threw.message), threw?.message)
  }

  // =========================================================================
  // 1. Static guards: confirm the real call site was actually fixed,
  //    consistently, everywhere it previously used the raw, unsafe string.
  // =========================================================================
  {
    const src = readFileSync(GATE_FILE, 'utf8')
    // Comment lines are excluded before this check: the fix's own
    // explanatory comment deliberately quotes the OLD, unsafe pattern
    // (in backticks, as prose) to document what was wrong -- this check is
    // about the pattern never appearing as a live VALUE in actual code
    // again, not about banning the words describing the bug.
    const codeOnly = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    record('1.1 emergent-production-restore-gate.mjs imports disposableDbName from lib/disposable-mongo.mjs', /import\s*\{\s*createDisposableMongo,\s*disposableDbName\s*\}\s*from\s*'\.\/lib\/disposable-mongo\.mjs'/.test(src))
    record('1.2 emergent-production-restore-gate.mjs no longer contains the old, unsafe raw string interpolation as a live value anywhere in its code', !/`emergent_restore_raw_\$\{runId\}`/.test(codeOnly), codeOnly.match(/.*emergent_restore_raw_\$\{runId\}.*/)?.[0])
    record('1.3 the disposable instance is created with the derived rawDbName, not a re-interpolated string', /createDisposableMongo\(\{\s*instance:\s*\{\s*dbName:\s*rawDbName\s*\}\s*\}\)/.test(src))
    record('1.3 the raw client selects the database via the SAME rawDbName variable (no second, independently-reconstructed string that could drift)', /rawClient\.db\(rawDbName\)/.test(src))
    record('1.4 the migration manifest records sourceDbName as the SAME rawDbName actually used, not the raw runId-based string', /sourceDbName:\s*rawDbName/.test(src))
    record('1.5 rawDbName is computed exactly once, via disposableDbName(), before any of its three uses', /const rawDbName = disposableDbName\('emergent_restore_raw_',\s*runId\)/.test(src))
  }

  // =========================================================================
  // 2. Real, dynamic reproduction against the actual mongod binary --
  //    confirms this isn't just string-length arithmetic: the OLD name
  //    really does fail this exact way against a real disposable instance,
  //    and the fixed name really does work end to end.
  // =========================================================================
  {
    const runId = realisticRunId()
    const oldUnsafeName = `emergent_restore_raw_${runId}`
    let server = null
    let createFailed = null
    let dbSelectFailed = null
    try {
      server = await createDisposableMongo({ instance: { dbName: oldUnsafeName } })
    } catch (e) {
      createFailed = e
    }
    record('2.1 (reproduction) createDisposableMongo() itself does NOT fail for the old 71-character name (confirms WHERE the real failure actually is, empirically, not assumed)', createFailed === null, createFailed?.message)
    if (server) {
      const client = new MongoClient(server.getUri())
      await client.connect()
      try {
        const db = client.db(oldUnsafeName)
        await db.collection('probe').insertOne({ x: 1 })
      } catch (e) {
        dbSelectFailed = e
      }
      await client.close().catch(() => {})
      await server.stop().catch(() => {})
    }
    record('2.1 (reproduction) selecting the OLD 71-character database name fails with the EXACT reported error', dbSelectFailed !== null && /db name must be at most 63 characters, found: 71/.test(dbSelectFailed.message), dbSelectFailed?.message)
  }
  {
    const runId = realisticRunId()
    const fixedName = disposableDbName('emergent_restore_raw_', runId)
    let server = null
    let failure = null
    let countAfterInsert = null
    try {
      server = await createDisposableMongo({ instance: { dbName: fixedName } })
      const client = new MongoClient(server.getUri())
      await client.connect()
      const db = client.db(fixedName)
      await db.collection('probe').insertOne({ x: 1 })
      countAfterInsert = await db.collection('probe').countDocuments()
      await client.close().catch(() => {})
    } catch (e) {
      failure = e
    } finally {
      await server?.stop().catch(() => {})
    }
    record('2.2 (fix proof) the SAME real disposable-mongo flow (create, connect, select db, insert, count) succeeds end-to-end using disposableDbName()\'s output for this runId', failure === null && countAfterInsert === 1, failure?.message)
  }

  const passed = results.filter((r) => r.pass).length
  const failed = results.filter((r) => !r.pass)
  console.table(results.map((r) => ({ check: r.name, result: r.pass ? 'PASS' : 'FAIL' })))
  console.log(`\n${passed}/${results.length} checks passed.`)
  if (failed.length) {
    console.error('\n❌ FAILED CHECKS:')
    for (const f of failed) console.error(`  - ${f.name}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All disposable-db-name checks passed.')
  }
}

main().catch((e) => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
