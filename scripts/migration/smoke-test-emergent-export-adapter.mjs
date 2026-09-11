#!/usr/bin/env node
// Phase 6C test suite for scripts/migration/lib/emergent-export-adapter.mjs
// and scripts/migration/verify-emergent-import.mjs.
//
// Runs entirely against disposable, ephemeral, local MongoDB instances
// (mongodb-memory-server) and synthetic fixture data written to a temp
// directory. No production credential, URL, or document is read anywhere
// in this file. Every synthetic id uses a `SYNTH` marker so it can never be
// mistaken for real data, matching scripts/migration/fixtures/build-fixtures.mjs's
// own convention.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { MongoClient } from 'mongodb'
import { createDisposableMongo } from './lib/disposable-mongo.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  reviveDates, looksLikeIsoDate, isPlainObject, checkDocumentShape,
  loadEmergentExportDir, planImport, importIntoDatabase, migratableCollectionsAbsentFromExport,
  migratableCollectionsAbsentFromNames, categorizeAbsentCollections,
} from './lib/emergent-export-adapter.mjs'
import { scanForSecrets } from './lib/redact.mjs'

const execFileAsync = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const VERIFY_CLI = path.join(__dirname, 'verify-emergent-import.mjs')
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-emergent-adapter-test-'))

const results = []
function record(name, pass, detail) {
  results.push({ name, pass, detail: detail || '' })
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`)
}

function writeExportDir(dirName, files) {
  const dir = path.join(TMP_DIR, dirName)
  mkdirSync(dir, { recursive: true })
  for (const [name, docs] of Object.entries(files)) {
    writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(docs, null, 2), 'utf8')
  }
  return dir
}

const ENC = (n) => `ncj:aes-256-gcm:v1:${'A'.repeat(16)}:${'B'.repeat(24)}:${'C'.repeat(n)}`

async function main() {
  // =========================================================================
  // 1. reviveDates / looksLikeIsoDate — pure function unit tests
  // =========================================================================
  record('1. looksLikeIsoDate accepts a real ISO-8601 UTC timestamp', looksLikeIsoDate('2026-08-10T22:47:46.238Z'))
  record('1. looksLikeIsoDate accepts one without milliseconds', looksLikeIsoDate('2026-08-10T22:47:46Z'))
  record('1. looksLikeIsoDate rejects a bare date (no time)', !looksLikeIsoDate('2026-08-10'))
  record('1. looksLikeIsoDate rejects a UUID', !looksLikeIsoDate('535e81fb-1a67-430b-85e8-c4c4a5e44b01'))
  record('1. looksLikeIsoDate rejects an encrypted-marker string', !looksLikeIsoDate(ENC(20)))
  record('1. looksLikeIsoDate rejects a non-string', !looksLikeIsoDate(1786440000000) && !looksLikeIsoDate(null) && !looksLikeIsoDate(undefined))

  {
    const input = {
      createdAt: '2026-08-10T22:47:46.238Z',
      resume_text: ENC(50),
      id: '535e81fb-1a67-430b-85e8-c4c4a5e44b01',
      nested: { updatedAt: '2026-08-14T16:02:55.850Z', tags: ['2026-08-14T16:02:55.850Z', 'not-a-date'] },
      count: 42,
      flag: false,
      nothing: null,
    }
    const out = reviveDates(input)
    record('2. reviveDates converts a top-level ISO date string to a real Date', out.createdAt instanceof Date && out.createdAt.toISOString() === '2026-08-10T22:47:46.238Z')
    record('2. reviveDates does NOT touch an encrypted-marker string', out.resume_text === ENC(50))
    record('2. reviveDates does NOT touch a UUID-shaped id field', out.id === input.id)
    record('2. reviveDates recurses into nested objects', out.nested.updatedAt instanceof Date)
    record('2. reviveDates recurses into arrays', out.nested.tags[0] instanceof Date && out.nested.tags[1] === 'not-a-date')
    record('2. reviveDates leaves numbers/booleans/null untouched', out.count === 42 && out.flag === false && out.nothing === null)
    record('2. reviveDates does not mutate its input', input.createdAt === '2026-08-10T22:47:46.238Z')
  }

  // =========================================================================
  // 3. isPlainObject / checkDocumentShape
  // =========================================================================
  record('3. isPlainObject: true for a plain object', isPlainObject({ a: 1 }))
  record('3. isPlainObject: false for an array', !isPlainObject([1, 2]))
  record('3. isPlainObject: false for null', !isPlainObject(null))
  record('3. checkDocumentShape: ok for a doc with a non-empty _id', checkDocumentShape({ _id: 'abc', x: 1 }).ok)
  record('3. checkDocumentShape: rejects a doc missing _id', !checkDocumentShape({ x: 1 }).ok)
  record('3. checkDocumentShape: rejects an array entry', !checkDocumentShape([1, 2]).ok)
  record('3. checkDocumentShape: rejects a null entry', !checkDocumentShape(null).ok)
  record('3. checkDocumentShape: rejects _id === ""', !checkDocumentShape({ _id: '' }).ok)

  // =========================================================================
  // 4. loadEmergentExportDir — real files on disk, malformed detection, and
  //    the explicit "refuse to guess" throw on a non-array top-level shape.
  // =========================================================================
  {
    const dir = writeExportDir('load-basic', {
      admin_users: [{ _id: 'a1', id: 'SYNTH1', email: 'x@y.invalid' }],
      resumes: [
        { _id: 'r1', id: 'SYNTH2', resume_text: ENC(30) },
        { missing_id: true }, // malformed: no _id
        'not-an-object', // malformed: not an object at all
      ],
      pricing_plans: [],
    })
    const loaded = loadEmergentExportDir(dir)
    record('4. loadEmergentExportDir finds every .json file as a collection', Object.keys(loaded).sort().join(',') === 'admin_users,pricing_plans,resumes')
    record('4. loadEmergentExportDir preserves well-formed document count', loaded.admin_users.documents.length === 1 && loaded.admin_users.rawCount === 1)
    record('4. loadEmergentExportDir detects both malformed entries in resumes', loaded.resumes.malformed.length === 2 && loaded.resumes.documents.length === 1)
    record('4. loadEmergentExportDir rawCount includes malformed entries', loaded.resumes.rawCount === 3)
    record('4. loadEmergentExportDir handles a genuinely empty collection array', loaded.pricing_plans.documents.length === 0 && loaded.pricing_plans.rawCount === 0)
    record('4. loadEmergentExportDir leaves encrypted resume_text untouched', loaded.resumes.documents[0].resume_text === ENC(30))
  }
  {
    const dir = writeExportDir('load-bad-shape', { not_an_array_collection: { oops: 'this is an object, not an array' } })
    let threw = false
    try { loadEmergentExportDir(dir) } catch { threw = true }
    record('4. loadEmergentExportDir throws (never guesses) on a non-array top-level JSON shape', threw)
  }

  // =========================================================================
  // 5. planImport — routes through the REAL lib/classification.mjs, never a
  //    private copy of the buckets.
  // =========================================================================
  {
    const dir = writeExportDir('plan-basic', {
      resumes: [{ _id: 'r1', id: 'SYNTH3' }],           // MUST_MIGRATE
      pricing_plans: [{ _id: 'p1', code: 'free' }],      // GLOBAL_CONFIG
      visits: [{ _id: 'v1' }],                           // OPTIONAL
      ats_report_cache: [{ _id: 'c1' }],                 // REGENERATE -> excluded
      resume_analyses: [{ _id: 'ra1' }],                 // SKIP -> excluded
      some_collection_nobody_has_heard_of: [{ _id: 'z1' }], // unknown
    })
    const loaded = loadEmergentExportDir(dir)
    const plan = planImport(loaded)
    const importedNames = plan.toImport.map(c => c.name).sort()
    record('5. planImport routes MUST_MIGRATE/GLOBAL_CONFIG/OPTIONAL to toImport', JSON.stringify(importedNames) === JSON.stringify(['pricing_plans', 'resumes', 'visits']))
    record('5. planImport routes REGENERATE and SKIP collections to excluded, not toImport', plan.excluded.some(c => c.name === 'ats_report_cache' && c.bucket === 'REGENERATE') && plan.excluded.some(c => c.name === 'resume_analyses' && c.bucket === 'SKIP'))
    record('5. planImport never puts an excluded collection in toImport', !plan.toImport.some(c => c.name === 'ats_report_cache' || c.name === 'resume_analyses'))
    record('5. planImport routes an unrecognized collection name to unknown, never toImport', plan.unknown.some(c => c.name === 'some_collection_nobody_has_heard_of') && !plan.toImport.some(c => c.name === 'some_collection_nobody_has_heard_of'))

    const absent = migratableCollectionsAbsentFromExport(loaded)
    record('6. migratableCollectionsAbsentFromExport reports a known migratable collection missing from the export', absent.includes('admin_users'))
    record('6. migratableCollectionsAbsentFromExport never reports a collection that IS present', !absent.includes('resumes'))
    record('6. migratableCollectionsAbsentFromNames(Object.keys(exportData)) agrees exactly with migratableCollectionsAbsentFromExport(exportData)', JSON.stringify(migratableCollectionsAbsentFromNames(Object.keys(loaded)).sort()) === JSON.stringify(absent.slice().sort()))

    // =======================================================================
    // 6b. categorizeAbsentCollections — the fixture above is missing every
    //     migratable collection except resumes (MUST_MIGRATE)/pricing_plans
    //     (GLOBAL_CONFIG)/visits (OPTIONAL), so its absent list spans all
    //     four categories.
    // =======================================================================
    const categorized = categorizeAbsentCollections(absent)
    record('6b. A missing MUST_MIGRATE collection (admin_users) lands in worthChecking', categorized.worthChecking.includes('admin_users'))
    record('6b. A missing MUST_MIGRATE collection is never in optional/safeToLeaveUntouched/expectedEmpty', !categorized.optional.includes('admin_users') && !categorized.safeToLeaveUntouched.includes('admin_users') && !categorized.expectedEmpty.includes('admin_users'))
    record('6b. A missing OPTIONAL collection (client_perf) lands in optional, valid by definition', categorized.optional.includes('client_perf'))
    record('6b. A missing OPTIONAL collection is never in worthChecking', !categorized.worthChecking.includes('client_perf'))
    record('6b. A missing GLOBAL_CONFIG collection (coupons) lands in safeToLeaveUntouched, not worthChecking', categorized.safeToLeaveUntouched.includes('coupons') && !categorized.worthChecking.includes('coupons'))
    record('6b. A missing EMPTY_PROVISION_ONLY collection (ai_feedback) lands in expectedEmpty, as before', categorized.expectedEmpty.includes('ai_feedback'))
    const allCategorized = [...categorized.expectedEmpty, ...categorized.optional, ...categorized.safeToLeaveUntouched, ...categorized.worthChecking]
    record('6b. The four categories exactly partition the absent list (no name dropped, none duplicated)', JSON.stringify(allCategorized.slice().sort()) === JSON.stringify(absent.slice().sort()))
  }

  // =========================================================================
  // 7. importIntoDatabase — against a REAL disposable mongodb-memory-server
  //    instance. Confirms _id is preserved EXACTLY as the export's string
  //    (never cast to ObjectId, never regenerated), dates are revived, and
  //    a zero-document collection still gets created.
  // =========================================================================
  let server, client
  try {
    server = await createDisposableMongo({ instance: { dbName: 'adapter_test_dryrun' } })
    client = new MongoClient(server.getUri())
    await client.connect()
    const db = client.db('adapter_test_dryrun')

    const dir = writeExportDir('import-basic', {
      admin_users: [{ _id: '6a7f3c3063d4a345ab79f10b', id: 'SYNTH4', email: 'x@y.invalid', createdAt: '2026-08-14T16:02:56.352Z' }],
      pricing_plans: [],
    })
    const loaded = loadEmergentExportDir(dir)
    const plan = planImport(loaded)
    const inserted = await importIntoDatabase(db, loaded, plan)
    record('7. importIntoDatabase reports the correct inserted count', inserted.admin_users === 1)

    const doc = await db.collection('admin_users').findOne({ id: 'SYNTH4' })
    record('7. importIntoDatabase preserves _id EXACTLY as the export string (not cast to ObjectId)', doc && doc._id === '6a7f3c3063d4a345ab79f10b' && typeof doc._id === 'string')
    record('7. importIntoDatabase revives createdAt to a real Date on insert', doc && doc.createdAt instanceof Date)
    const pricingCollExists = (await db.listCollections({ name: 'pricing_plans' }, { nameOnly: true }).toArray()).length > 0
    record('7. importIntoDatabase creates an empty collection for a zero-document source (so downstream tooling can find it)', pricingCollExists)

    // Re-running import must not duplicate (drop-and-reinsert semantics).
    await importIntoDatabase(db, loaded, plan)
    const countAfterRerun = await db.collection('admin_users').countDocuments()
    record('7. Re-running importIntoDatabase is idempotent (drop-and-reinsert, no duplication)', countAfterRerun === 1)
  } finally {
    await client?.close().catch(() => {})
    await server?.stop().catch(() => {})
  }

  // =========================================================================
  // 8. End-to-end integration: run verify-emergent-import.mjs as a real
  //    subprocess against a tiny synthetic export, confirm it produces a
  //    clean PASS and a report file with the expected shape.
  // =========================================================================
  {
    const dir = writeExportDir('e2e-export', {
      admin_users: [{ _id: '6a7f3c3063d4a345ab79f101', id: 'SYNTH5', email: 'x@y.invalid', userId: 'user_SYNTH00000000000005', createdAt: '2026-08-14T16:02:56.352Z' }],
      pricing_plans: [{ _id: '6a7a551287ff5309a5a0c001', code: 'free_synth', name: 'Free (synthetic)', createdAt: '2026-08-10T22:47:46.238Z' }],
      resumes: [{ _id: '6a7b2162ae7e17171b16e001', id: 'SYNTH6', userId: 'user_SYNTH00000000000005', resume_text: ENC(40), createdAt: '2026-08-10T22:47:46.238Z' }],
      ats_report_cache: [{ _id: '6a7b2162ae7e17171b16e002', report: {} }],
      resume_analyses: [{ _id: '6a7b2162ae7e17171b16e003' }],
    })
    const reportPath = path.join(TMP_DIR, 'e2e-report.json')
    let exitCode = null
    let stdoutErr = ''
    try {
      const { stdout } = await execFileAsync(process.execPath, [VERIFY_CLI, `--export=${dir}`, `--report=${reportPath}`], { timeout: 60000 })
      exitCode = 0
      stdoutErr = stdout
    } catch (e) {
      exitCode = typeof e.code === 'number' ? e.code : -1
      stdoutErr = `${e.stdout || ''}${e.stderr || ''}`
    }
    record('8. verify-emergent-import.mjs CLI exits 0 on a clean synthetic export', exitCode === 0, exitCode !== 0 ? stdoutErr.slice(-2000) : '')

    let reportJson = null
    try { reportJson = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { /* checked below */ }
    record('8. Report file was written and is valid JSON', !!reportJson)
    if (reportJson) {
      record('8. Report totals: 5 files in export (matches the synthetic fixture)', reportJson.totals.filesInExport === 5)
      record('8. Report correctly excludes ats_report_cache (REGENERATE) and resume_analyses (SKIP) from import', reportJson.excludedByClassification.some(c => c.name === 'ats_report_cache') && reportJson.excludedByClassification.some(c => c.name === 'resume_analyses'))
      record('8. Report shows admin_users/pricing_plans/resumes reached PROMOTED or RECONCILED', reportJson.perCollection.every(r => ['PROMOTED', 'RECONCILED'].includes(r.migrationStatus)))
      record('8. Report shows zero duplicate ids and zero id mismatches on the clean synthetic set', reportJson.perCollection.every(r => r.duplicateIds === 0 && r.duplicateApplicationIds === 0 && r.idMismatchesInSample === 0))
      record('8. Report includes resumeTextFidelity with a MATCH for the synthetic encrypted resume', reportJson.resumeTextFidelity?.[0]?.match === true && reportJson.resumeTextFidelity[0].looksEncrypted === true)
      const combinedText = stdoutErr + JSON.stringify(reportJson)
      record('8. Neither stdout nor the report file contain the actual resume_text/ciphertext value', !combinedText.includes(ENC(40)))
    }
  }

  // =========================================================================
  // 9. Security scan — same paranoid scan the existing migration-tool suite
  //    runs, applied to everything this test itself produced.
  // =========================================================================
  {
    const combined = results.map(r => `${r.name} ${r.detail}`).join('\n')
    const findings = scanForSecrets(combined).filter(f => f.name !== 'phone_number_like' && !(f.name === 'email_address'))
    record('9. Security scan: no credentials/API keys/URIs-with-auth found in this test\'s own output', findings.length === 0, JSON.stringify(findings))
  }

  rmSync(TMP_DIR, { recursive: true, force: true })

  const passed = results.filter(r => r.pass).length
  const failed = results.filter(r => !r.pass)
  console.table(results.map(r => ({ check: r.name, result: r.pass ? 'PASS' : 'FAIL' })))
  console.log(`\n${passed}/${results.length} checks passed.`)
  if (failed.length) {
    console.error('\n❌ FAILED CHECKS:')
    for (const f of failed) console.error(`  - ${f.name}${f.detail ? ': ' + f.detail : ''}`)
    process.exitCode = 1
  } else {
    console.log('\n✅ All Emergent export adapter checks passed.')
  }
}

main().catch(e => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
