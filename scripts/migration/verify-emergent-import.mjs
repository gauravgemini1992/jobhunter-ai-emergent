#!/usr/bin/env node
// Phase 6C operator tool — takes a real Emergent "Database Manager" export
// (a .zip of `<collection>.json` files, or an already-extracted directory)
// and proves it can be safely imported through the EXISTING Phase 6B
// migration tooling, entirely inside a disposable, local, throwaway pair of
// MongoDB instances. Never touches Emergent, Atlas, jobhunter_ai_prod,
// jobhunter_ai_preview, or jobhunter_ai_prod_validation — both instances
// this script starts are `mongodb-memory-server` processes (the same
// mechanism disposable-restore-target.mjs and smoke-test-migration-tool.mjs
// already use) that live only in a temp directory on this machine and are
// destroyed completely when this script exits.
//
// This script performs NO final restore into any real destination — that
// remains a deliberately separate, later, explicitly-approved step. See
// the "NEXT COMMAND" section this script prints at the end.
//
// Usage:
//   node scripts/migration/verify-emergent-import.mjs --export=<path-to-.zip-or-directory> [--report=<output.json>]
//
// Requires `unzip` on PATH if --export points at a .zip (already confirmed
// present in this environment); pass an already-extracted directory to
// skip that dependency entirely.

import { MongoClient } from 'mongodb'
import { createDisposableMongo } from './lib/disposable-mongo.mjs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  loadEmergentExportDir, planImport, importIntoDatabase, migratableCollectionsAbsentFromExport,
} from './lib/emergent-export-adapter.mjs'
import * as Migrate from './migrate.mjs'
import * as Manifest from './lib/manifest.mjs'
import { specsFor, diffIndexes, applyIndexPlan } from './lib/index-plan.mjs'
import { CONFIG_RECONCILE_ONLY, FULL_MIGRATION_ORDER } from './lib/classification.mjs'
import { scanForSecrets } from './lib/redact.mjs'

const execFileAsync = promisify(execFile)

function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex')
}

// Duplicate _id / duplicate application-level `id` count within a live
// collection — same aggregation shape migrate.mjs's own
// verifyStagedCollection() uses internally, run here directly so this
// report always carries an explicit count (0 or otherwise) regardless of
// whether the overall migrateOneCollection() call passed or failed for an
// unrelated reason.
async function countDuplicates(db, collectionName, field) {
  const agg = await db.collection(collectionName).aggregate([
    { $match: field === 'id' ? { id: { $exists: true, $ne: null } } : {} },
    { $group: { _id: `$${field}`, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $count: 'dupes' },
  ]).toArray()
  return agg[0]?.dupes || 0
}

function parseArgs(argv) {
  const out = {}
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

// Previously-established production inventory (recorded from the
// authenticated MongoDB Viewer during this engagement's own investigation,
// before any export existed). Used only as a comparison baseline in this
// report — NOT re-derived from, or trusted more than, the export itself.
// `visits` and other live-traffic collections are expected to have grown
// since that snapshot; every non-traffic collection is expected to match
// exactly.
const PREVIOUSLY_OBSERVED_PRODUCTION_COUNTS = {
  activity_log: 8, admin_audit_log: 1, admin_users: 1, ai_usage: 181,
  ats_report_cache: 2, ats_reports: 3, audit_logs: 11, career_profiles: 1,
  client_errors: 9, feature_registry: 14, feature_usage: 2, interview_sessions: 11,
  notifications: 24, nova_analytics_events: 262, nova_briefings: 3,
  nova_recommendation_state: 1, perf_samples: 66, pricing_plans: 11,
  resume_analyses: 2, resumes: 4, seo_pages: 1369, studio_sessions: 2,
  system_config: 13, usage_history: 3, user_preferences: 1, visits: 648,
}
const LIVE_TRAFFIC_COLLECTIONS = new Set(['visits', 'nova_analytics_events', 'perf_samples', 'client_errors'])

// Exported (Round: local-export-migration wrapper) so
// run-local-export-migration.mjs can reuse the exact same zip-or-directory
// handling instead of re-implementing it — the two callers now share one
// definition of "how an Emergent export gets from a .zip to a directory
// loadEmergentExportDir() can read."
export async function extractIfZip(exportPath, tmpDir) {
  const st = statSync(exportPath)
  if (st.isDirectory()) return exportPath
  if (!exportPath.endsWith('.zip')) {
    throw new Error(`--export must be a directory or a .zip file, got: ${exportPath}`)
  }
  const destDir = path.join(tmpDir, 'extracted')
  await execFileAsync('unzip', ['-q', '-o', exportPath, '-d', destDir])
  return destDir
}

// Resume-specific fidelity proof: for every source document that has a
// non-empty `resume_text`, confirm the SAME string (by SHA-256, never the
// value itself) is present on the corresponding promoted document, matched
// by the application-level `id` field (never `_id`, so this also
// double-checks the id-preservation path independently of
// verifyStagedCollection's own check). Returns one row per source document;
// never returns or logs the field's actual value.
const ENC_MARKER_PREFIX = 'ncj:aes-256-gcm:v1:'
async function checkResumeTextFidelity(sourceDocs, destDb, destCollectionName) {
  const rows = []
  for (const doc of sourceDocs) {
    const value = doc.resume_text
    if (value === undefined || value === null || value === '') {
      rows.push({ id: doc.id, hasResumeText: false, looksEncrypted: false, sourceSha256: null, destSha256: null, match: null })
      continue
    }
    const sourceSha256 = sha256(value)
    const looksEncrypted = typeof value === 'string' && value.startsWith(ENC_MARKER_PREFIX)
    const destDoc = await destDb.collection(destCollectionName).findOne({ id: doc.id })
    const destValue = destDoc ? destDoc.resume_text : undefined
    const destSha256 = (typeof destValue === 'string' && destValue.length > 0) ? sha256(destValue) : null
    rows.push({ id: doc.id, hasResumeText: true, looksEncrypted, sourceSha256, destSha256, match: destSha256 !== null && destSha256 === sourceSha256 })
  }
  return rows
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.export) {
    console.error('Usage: node scripts/migration/verify-emergent-import.mjs --export=<path-to-.zip-or-directory> [--report=<output.json>]')
    process.exitCode = 2
    return
  }

  const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-emergent-import-verify-'))
  const runId = `emergent-import-${Date.now()}`
  const manifestPath = path.join(TMP_DIR, `.migration-manifest.${runId}.json`)

  let rawServer, destServer, rawClient, destClient
  try {
    console.log('Extracting/locating export...')
    const dir = await extractIfZip(args.export, TMP_DIR)

    console.log('Parsing export JSON files (dates revived, nothing else transformed)...')
    const exportData = loadEmergentExportDir(dir)
    const plan = planImport(exportData)
    const absentButMigratable = migratableCollectionsAbsentFromExport(exportData)

    console.log(`Found ${Object.keys(exportData).length} file(s) in export.`)
    console.log(`  To import (MUST_MIGRATE/GLOBAL_CONFIG/OPTIONAL/EMPTY_PROVISION_ONLY): ${plan.toImport.map(c => c.name).join(', ')}`)
    console.log(`  Correctly excluded (REGENERATE/SKIP classification): ${plan.excluded.map(c => `${c.name}(${c.bucket})`).join(', ') || '(none)'}`)
    if (plan.unknown.length) {
      console.log(`  ⚠️  UNKNOWN collections (not in lib/classification.mjs at all) — NEVER imported: ${plan.unknown.map(c => c.name).join(', ')}`)
    }
    const totalMalformed = Object.values(exportData).reduce((sum, e) => sum + e.malformed.length, 0)
    if (totalMalformed > 0) {
      console.log(`  ⚠️  ${totalMalformed} malformed document(s) found across the export — excluded from import, see report file for detail.`)
    }

    console.log('\nStarting two disposable, ephemeral, local MongoDB instances (mongodb-memory-server)...')
    console.log('This is NOT Emergent. This is NOT Atlas. This is NOT jobhunter_ai_prod. Nothing here is reachable from outside this machine, and nothing persists past this process exiting.')
    rawServer = await createDisposableMongo({ instance: { dbName: 'emergent_export_raw_dryrun' } })
    destServer = await createDisposableMongo({ instance: { dbName: 'emergent_export_verify_dryrun' } })
    rawClient = new MongoClient(rawServer.getUri())
    destClient = new MongoClient(destServer.getUri())
    await rawClient.connect()
    await destClient.connect()
    const rawDb = rawClient.db('emergent_export_raw_dryrun')
    const destDb = destClient.db('emergent_export_verify_dryrun')

    // Defense in depth: these are freshly-created local instances so this
    // can never actually trip, but every write path in this codebase's
    // migration tooling asserts this explicitly and this script is no
    // exception.
    Migrate.assertNotProduction(rawServer.getUri(), 'emergent_export_raw_dryrun', 'RAW SOURCE (disposable)')
    Migrate.assertNotProduction(destServer.getUri(), 'emergent_export_verify_dryrun', 'VERIFY DEST (disposable)')
    if (!Migrate.isDisposableName('emergent_export_verify_dryrun')) throw new Error('internal error: destination name does not match the disposable-name pattern')

    console.log('\nImporting export documents into the raw disposable instance (byte-for-byte, no validation)...')
    const insertedCounts = await importIntoDatabase(rawDb, exportData, plan)

    console.log('Running the EXISTING migrate.mjs stage -> verify -> promote/reconcile pipeline, unmodified, against the second disposable instance...')
    const manifest = Manifest.newManifest(runId, { sourceDbName: 'emergent_export_raw_dryrun', destDbName: 'emergent_export_verify_dryrun' })
    const orderedToImport = FULL_MIGRATION_ORDER.filter(name => plan.toImport.some(c => c.name === name))
    // Any collection classified as migratable but not part of the explicit
    // migration order (shouldn't happen — FULL_MIGRATION_ORDER is asserted
    // exhaustive by the existing test suite — but fail loud, not silent, if
    // it ever does) is appended at the end rather than silently dropped.
    for (const c of plan.toImport) if (!orderedToImport.includes(c.name)) orderedToImport.push(c.name)

    const perCollectionResults = []
    for (const name of orderedToImport) {
      const migrateResult = await Migrate.migrateOneCollection(rawDb, destDb, name, manifest, manifestPath, { runId, promote: true })
      perCollectionResults.push({ name, migrateResult })
    }

    // Config collections use reconcileConfigCollection(), which deliberately
    // never calls applyIndexPlan() (see migrate.mjs) because in a real
    // deployment the running application's own ensureIndexes() creates
    // them at boot. There is no "boot" here, so apply them explicitly for
    // this disposable database only — this does not touch migrate.mjs.
    const explicitIndexResults = {}
    for (const name of CONFIG_RECONCILE_ONLY) {
      if (orderedToImport.includes(name)) {
        explicitIndexResults[name] = await applyIndexPlan(destDb, name)
      }
    }

    console.log('Running resume_text fidelity check (hash comparison only — value never printed)...')
    let resumeFidelity = null
    if (exportData.resumes) {
      resumeFidelity = await checkResumeTextFidelity(exportData.resumes.documents, destDb, 'resumes')
    }

    // ---- Assemble the verification report ---------------------------------
    const report = {
      generatedAt: new Date().toISOString(),
      exportSource: args.export,
      totals: {
        filesInExport: Object.keys(exportData).length,
        documentsInExport: Object.values(exportData).reduce((s, e) => s + e.rawCount, 0),
        collectionsImported: plan.toImport.length,
        collectionsExcludedByClassification: plan.excluded.length,
        collectionsUnknown: plan.unknown.length,
        malformedDocumentsTotal: totalMalformed,
      },
      excludedByClassification: plan.excluded,
      unknownCollections: plan.unknown,
      migratableCollectionsAbsentFromExport: absentButMigratable,
      perCollection: [],
      resumeTextFidelity: resumeFidelity,
      productionInventoryComparison: [],
    }

    for (const { name, migrateResult } of perCollectionResults) {
      const sourceCount = exportData[name].rawCount;
      const malformedCount = exportData[name].malformed.length
      const status = migrateResult.status
      const destCountNow = await destDb.collection(name).countDocuments().catch(() => null)
      const indexSpecs = specsFor(name)
      const liveIndexes = await destDb.collection(name).indexes().catch(() => [])
      const indexDiff = diffIndexes(name, liveIndexes)
      const duplicateIds = await countDuplicates(destDb, name, '_id')
      const duplicateApplicationIds = await countDuplicates(destDb, name, 'id')

      // Explicit _id fidelity spot-check (distinct from verifyStagedCollection's
      // application-level `id` check): sample up to 50 documents and confirm
      // a document with that EXACT _id (byte-identical string) exists in the
      // final destination collection.
      const sample = exportData[name].documents.slice(0, 50)
      let idMismatches = 0
      for (const srcDoc of sample) {
        const destDoc = await destDb.collection(name).findOne({ _id: srcDoc._id })
        if (!destDoc) idMismatches++
      }

      report.perCollection.push({
        collection: name,
        classification: plan.toImport.find(c => c.name === name)?.bucket ?? null,
        sourceDocumentCount: sourceCount,
        importedDocumentCount: insertedCounts[name] ?? 0,
        malformedDocuments: malformedCount,
        finalDestinationCount: destCountNow,
        missingDocuments: destCountNow === null ? null : Math.max(0, sourceCount - malformedCount - destCountNow),
        duplicateIds,
        duplicateApplicationIds,
        migrationStatus: status,
        requiredFieldFailure: status === 'FAILED' ? migrateResult.reason : null,
        idFidelitySampleSize: sample.length,
        idMismatchesInSample: idMismatches,
        indexRequirements: indexSpecs,
        indexesUpToDate: indexDiff.upToDate,
        indexesMissing: indexDiff.missing,
        indexesConflicting: indexDiff.conflicting,
      })

      if (name in PREVIOUSLY_OBSERVED_PRODUCTION_COUNTS) {
        report.productionInventoryComparison.push({
          collection: name,
          previouslyObservedCount: PREVIOUSLY_OBSERVED_PRODUCTION_COUNTS[name],
          exportCount: sourceCount,
          delta: sourceCount - PREVIOUSLY_OBSERVED_PRODUCTION_COUNTS[name],
          isLiveTrafficCollection: LIVE_TRAFFIC_COLLECTIONS.has(name),
        })
      }
    }

    // Excluded (REGENERATE/SKIP) collections still get a production-inventory
    // comparison row (count-only — they were never imported anywhere).
    for (const { name } of plan.excluded) {
      if (name in PREVIOUSLY_OBSERVED_PRODUCTION_COUNTS) {
        report.productionInventoryComparison.push({
          collection: name,
          previouslyObservedCount: PREVIOUSLY_OBSERVED_PRODUCTION_COUNTS[name],
          exportCount: exportData[name]?.rawCount ?? null,
          delta: (exportData[name]?.rawCount ?? null) === null ? null : exportData[name].rawCount - PREVIOUSLY_OBSERVED_PRODUCTION_COUNTS[name],
          isLiveTrafficCollection: LIVE_TRAFFIC_COLLECTIONS.has(name),
          note: 'excluded from import by classification — count shown for comparison only',
        })
      }
    }

    // ---- Security scan of everything this script is about to print/write --
    const reportText = JSON.stringify(report, null, 2)
    const secretFindings = scanForSecrets(reportText).filter(f => f.name !== 'phone_number_like')
    if (secretFindings.length > 0) {
      throw new Error(`Report failed its own secret/PII scan before being written or printed: ${JSON.stringify(secretFindings)}`)
    }

    const reportPath = args.report || path.join(process.cwd(), `emergent-import-verification-report.${runId}.json`)
    writeFileSync(reportPath, reportText, 'utf8')

    console.log('\n=== VERIFICATION REPORT SUMMARY ===')
    console.table(report.perCollection.map(r => ({
      collection: r.collection, source: r.sourceDocumentCount, imported: r.importedDocumentCount,
      dest: r.finalDestinationCount, missing: r.missingDocuments, malformed: r.malformedDocuments,
      dupIds: r.duplicateIds, dupAppIds: r.duplicateApplicationIds,
      status: r.migrationStatus, idMismatches: r.idMismatchesInSample, indexesOk: r.indexesUpToDate,
    })))
    console.log('\n=== PRODUCTION INVENTORY COMPARISON (previously-observed vs. this export) ===')
    console.table(report.productionInventoryComparison)
    if (resumeFidelity) {
      console.log('\n=== resumes.resume_text FIDELITY (hash-only, values never printed) ===')
      console.table(resumeFidelity.map(r => ({ id: r.id, hasResumeText: r.hasResumeText, looksEncrypted: r.looksEncrypted, match: r.match })))
    }

    const anyFailed = report.perCollection.some(r => r.migrationStatus === 'FAILED')
    const anyIdMismatch = report.perCollection.some(r => r.idMismatchesInSample > 0)
    const anyDuplicates = report.perCollection.some(r => r.duplicateIds > 0 || r.duplicateApplicationIds > 0)
    const anyResumeMismatch = resumeFidelity ? resumeFidelity.some(r => r.hasResumeText && r.match === false) : false
    const anyUnknown = plan.unknown.length > 0

    console.log(`\nFull report written to: ${reportPath}`)
    if (anyFailed || anyIdMismatch || anyDuplicates || anyResumeMismatch || anyUnknown) {
      console.error('\n❌ One or more checks failed — see report for detail. Do NOT treat this export as verified.')
      process.exitCode = 1
    } else {
      console.log('\n✅ All checks passed: every migratable collection staged, verified, and promoted cleanly in the disposable database; _id and resume_text fidelity confirmed on sampled documents; no unknown collections found.')
      process.exitCode = 0
    }
  } finally {
    await rawClient?.close().catch(() => {})
    await destClient?.close().catch(() => {})
    await rawServer?.stop().catch(() => {})
    await destServer?.stop().catch(() => {})
    rmSync(TMP_DIR, { recursive: true, force: true })
  }
}

// Guard added (Round: local-export-migration wrapper) so this file can be
// safely `import`-ed for extractIfZip() without also firing its own
// main()/CLI parsing against the importing script's argv — this file
// previously called main() unconditionally, which is fine for a
// direct-run-only script but breaks the moment anything else imports it.
// Same guard pattern already used by emergent-production-restore-gate.mjs.
const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])
if (isDirectRun) {
  main().catch(e => {
    console.error('\n❌ Script error:', e?.message || e)
    process.exitCode = 2
  })
}
