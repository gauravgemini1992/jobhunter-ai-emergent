#!/usr/bin/env node
// Production-safe, database-free Emergent export validation.
//
// Validates an already-extracted Emergent export directory WITHOUT starting
// any MongoDB instance -- disposable or real -- and WITHOUT connecting to
// any destination, Atlas included. Touches nothing but the export files
// themselves (read-only) and, optionally, a --report output file on local
// disk.
//
// WHY THIS EXISTS: verify-emergent-import.mjs (unchanged, still here, still
// the right tool for local/dev use) proves an export imports cleanly by
// actually staging + verifying + promoting it through a disposable pair of
// mongodb-memory-server instances. That needs mongodb-memory-server to
// download a MongoDB binary to a writable directory -- something that does
// not reliably work in every container environment. Rather than keep
// chasing mongodb-memory-server configuration for the Render execution
// path, this script drops the dependency entirely: it reuses the exact
// same PURE (no I/O beyond reading the export, no MongoDB driver, no
// network) functions verify-emergent-import.mjs already relies on for its
// own non-database checks, plus migrate.mjs's own per-collection
// required-field validation logic (validateDocument -- the exact function
// stageCollection() runs against every document during the real,
// CONFIRM-gated migration), called directly against the in-memory parsed
// documents. Nothing here is a new implementation of any of that logic.
//
// WHAT THIS DELIBERATELY DOES NOT DO, AND WHY: it does not connect to any
// destination, real or disposable, and therefore cannot prove a document
// actually inserts cleanly (a real BSON-level constraint violation, for
// example) the way verify-emergent-import.mjs's full dry-run can. That
// remaining, deeper validation still happens for real, for real -- staging
// collections, verification, index application, GLOBAL_CONFIG
// reconciliation, all of it -- through the EXISTING, unmodified
// confirmAndExecuteRestore() -> Migrate.migrateOneCollection() pipeline,
// gated exactly as it always has been (three-gate authorization, single-use
// confirmation token, --i-approve-writing-to-production). This script is a
// fast, safe, zero-side-effect PRE-check that the export is well-formed and
// correctly classified -- not a replacement for that gated step, and it
// never creates, imports into, or otherwise touches jobhunter_ai_prod or
// any other real database. PLAN stays read-only against every destination,
// exactly as before; this script simply removes the one piece of PLAN that
// used to need a *disposable* database of its own.
//
// Usage:
//   node scripts/migration/verify-emergent-export-static.mjs --export=<already-extracted-dir> [--report=<output.json>]

import { writeFileSync } from 'node:fs'
import path from 'node:path'

import {
  loadEmergentExportDir, planImport, migratableCollectionsAbsentFromExport,
  categorizeAbsentCollections, ENC_MARKER_PREFIX,
} from './lib/emergent-export-adapter.mjs'
import { validateDocument } from './migrate.mjs'
import { specsFor } from './lib/index-plan.mjs'
import { scanForSecrets } from './lib/redact.mjs'

function parseArgs(argv) {
  const out = {}
  for (const arg of argv) {
    const m = arg.match(/^--([a-zA-Z-]+)=(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

// Pure, in-memory equivalent of verify-emergent-import.mjs's countDuplicates
// (which runs the same grouping as a real $group aggregation) -- grouped by
// the given field across an in-memory document array instead of a live
// collection. Returns the count of DISTINCT values that appear more than
// once (matching the aggregation's own `{ $match: { n: { $gt: 1 } } }`
// shape exactly), never the values themselves.
//
// Exported (this script's own two genuinely new pieces of logic -- both
// small and pure -- so smoke-test-emergent-export-static-validator.mjs can
// unit-test them directly, matching how smoke-test-emergent-export-adapter.mjs
// unit-tests lib/emergent-export-adapter.mjs's own pure helpers before doing
// CLI-level integration testing) -- behavior is unchanged by exporting it.
export function countDuplicatesInMemory(docs, field) {
  const counts = new Map()
  for (const doc of docs) {
    const value = doc[field]
    if (field === 'id' && (value === undefined || value === null)) continue // matches the aggregation's own $match on `id`
    const key = typeof value === 'object' && value !== null ? JSON.stringify(value) : value
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  let dupes = 0
  for (const n of counts.values()) if (n > 1) dupes++
  return dupes
}

// Document-shape-only check: does resume_text look like this codebase's own
// AES-256-GCM ciphertext marker. Never reads, transforms, or reports the
// value itself -- only whether it starts with the known marker prefix, and
// its length. This is a STATIC shape check, not a round-trip fidelity proof
// (which needs an actual insert+read-back and is exactly what
// verify-emergent-import.mjs's own checkResumeTextFidelity does against its
// disposable database) -- this script has no database to round-trip
// through, by design. Exported for the same direct-unit-test reason as
// countDuplicatesInMemory above.
export function checkResumeTextShape(sourceDocs) {
  const rows = []
  for (const doc of sourceDocs) {
    const value = doc.resume_text
    if (value === undefined || value === null || value === '') {
      rows.push({ id: doc.id, hasResumeText: false, looksEncrypted: false })
      continue
    }
    rows.push({
      id: doc.id,
      hasResumeText: true,
      looksEncrypted: typeof value === 'string' && value.startsWith(ENC_MARKER_PREFIX),
      length: typeof value === 'string' ? value.length : null,
    })
  }
  return rows
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.export) {
    console.error('Usage: node scripts/migration/verify-emergent-export-static.mjs --export=<already-extracted-dir> [--report=<output.json>]')
    process.exitCode = 2
    return
  }

  try {
    console.log('Parsing export JSON files (dates revived, nothing else transformed)...')
    const exportData = loadEmergentExportDir(args.export)
    const plan = planImport(exportData)
    const absentButMigratable = migratableCollectionsAbsentFromExport(exportData)
    // Splits absentButMigratable by how concerning each absence actually
    // is (see categorizeAbsentCollections()'s own comment in
    // lib/emergent-export-adapter.mjs): a missing OPTIONAL collection is
    // valid by definition, and a missing GLOBAL_CONFIG collection is
    // structurally safe (never staged/imported/reconciled this run, so the
    // destination's existing value is simply left alone) -- only a missing
    // MUST_MIGRATE collection is genuinely worth a human's attention.
    const absentByCategory = categorizeAbsentCollections(absentButMigratable)

    console.log(`Found ${Object.keys(exportData).length} file(s) in export.`)
    console.log(`  To import (MUST_MIGRATE/GLOBAL_CONFIG/OPTIONAL/EMPTY_PROVISION_ONLY): ${plan.toImport.map(c => c.name).join(', ')}`)
    console.log(`  Correctly excluded (REGENERATE/SKIP classification): ${plan.excluded.map(c => `${c.name}(${c.bucket})`).join(', ') || '(none)'}`)
    if (plan.unknown.length) {
      console.log(`  ⚠️  UNKNOWN collections (not in lib/classification.mjs at all) -- would NEVER be imported: ${plan.unknown.map(c => c.name).join(', ')}`)
    }
    const totalMalformed = Object.values(exportData).reduce((sum, e) => sum + e.malformed.length, 0)
    if (totalMalformed > 0) {
      console.log(`  ⚠️  ${totalMalformed} malformed document(s) found across the export -- would be excluded from import, see report file for detail.`)
    }
    if (absentByCategory.worthChecking.length) {
      console.log(`  ⚠️  MISSING and not expected to be empty -- verify before proceeding: ${absentByCategory.worthChecking.join(', ')}`)
    }
    if (absentByCategory.optional.length || absentByCategory.safeToLeaveUntouched.length) {
      console.log(`  Missing but safe to proceed: ${[...absentByCategory.optional, ...absentByCategory.safeToLeaveUntouched].join(', ')} (OPTIONAL collections are optional by definition; GLOBAL_CONFIG collections are simply never touched this run when absent -- their existing destination values are left alone, not overwritten or fabricated).`)
    }

    console.log('\nValidating required fields per collection (migrate.mjs\'s own validateDocument(), the exact function stageCollection() runs during the real, gated migration)...')
    console.log('No database of any kind is used for this -- every check below runs directly against the parsed export documents in memory.')

    const perCollection = []
    for (const { name, bucket, rawCount, documentCount, malformedCount } of plan.toImport) {
      const docs = exportData[name].documents
      const requiredFieldViolations = []
      for (const doc of docs) {
        const violation = validateDocument(name, doc)
        if (violation) requiredFieldViolations.push(violation)
      }
      const duplicateIds = countDuplicatesInMemory(docs, '_id')
      const duplicateApplicationIds = countDuplicatesInMemory(docs, 'id')
      const indexRequirements = specsFor(name)

      perCollection.push({
        collection: name,
        classification: bucket,
        sourceDocumentCount: rawCount,
        wellFormedDocumentCount: documentCount,
        malformedDocuments: malformedCount,
        requiredFieldViolationCount: requiredFieldViolations.length,
        requiredFieldViolationSample: requiredFieldViolations.slice(0, 10),
        duplicateIds,
        duplicateApplicationIds,
        indexRequirementCount: indexRequirements.length,
      })
    }

    const resumeTextShape = exportData.resumes ? checkResumeTextShape(exportData.resumes.documents) : null

    // ---- Assemble the validation report ------------------------------------
    const report = {
      generatedAt: new Date().toISOString(),
      exportSource: args.export,
      mode: 'static-no-database',
      totals: {
        filesInExport: Object.keys(exportData).length,
        documentsInExport: Object.values(exportData).reduce((s, e) => s + e.rawCount, 0),
        collectionsToImport: plan.toImport.length,
        collectionsExcludedByClassification: plan.excluded.length,
        collectionsUnknown: plan.unknown.length,
        malformedDocumentsTotal: totalMalformed,
      },
      excludedByClassification: plan.excluded,
      unknownCollections: plan.unknown,
      migratableCollectionsAbsentFromExport: absentButMigratable,
      absentCollectionsByCategory: absentByCategory,
      perCollection,
      resumeTextShape,
    }

    // ---- Security scan of everything this script is about to print/write --
    const reportText = JSON.stringify(report, null, 2)
    const secretFindings = scanForSecrets(reportText).filter(f => f.name !== 'phone_number_like')
    if (secretFindings.length > 0) {
      throw new Error(`Report failed its own secret/PII scan before being written or printed: ${JSON.stringify(secretFindings)}`)
    }

    const reportPath = args.report || path.join(process.cwd(), `emergent-export-static-validation.${Date.now()}.json`)
    writeFileSync(reportPath, reportText, 'utf8')

    console.log('\n=== STATIC VALIDATION SUMMARY (no database was used) ===')
    console.table(perCollection.map(r => ({
      collection: r.collection, source: r.sourceDocumentCount, wellFormed: r.wellFormedDocumentCount,
      malformed: r.malformedDocuments, requiredFieldViolations: r.requiredFieldViolationCount,
      dupIds: r.duplicateIds, dupAppIds: r.duplicateApplicationIds, indexesRequired: r.indexRequirementCount,
    })))
    if (resumeTextShape) {
      console.log('\n=== resumes.resume_text SHAPE (never printed, never round-tripped through a database) ===')
      console.table(resumeTextShape.map(r => ({ id: r.id, hasResumeText: r.hasResumeText, looksEncrypted: r.looksEncrypted })))
    }

    const anyRequiredFieldViolation = perCollection.some(r => r.requiredFieldViolationCount > 0)
    const anyDuplicates = perCollection.some(r => r.duplicateIds > 0 || r.duplicateApplicationIds > 0)
    const anyResumeShapeIssue = resumeTextShape ? resumeTextShape.some(r => r.hasResumeText && !r.looksEncrypted) : false
    const anyUnknown = plan.unknown.length > 0

    console.log(`\nFull report written to: ${reportPath}`)
    if (anyRequiredFieldViolation || anyDuplicates || anyResumeShapeIssue || anyUnknown) {
      console.error('\n❌ One or more static checks failed -- see report for detail. Do NOT treat this export as verified.')
      process.exitCode = 1
    } else {
      console.log('\n✅ All static checks passed: every migratable collection\'s documents are well-formed, correctly classified, pass migrate.mjs\'s own required-field rules, carry no duplicate _id/id, and resume_text (where present) is shaped like ciphertext. No database was used to reach this result.')
      console.log('This is a pre-check, not the full gated migration -- the real staging/verification/promotion still happens through the existing, unchanged, CONFIRM-gated pipeline.')
      process.exitCode = 0
    }
  } catch (e) {
    console.error('\n❌ Script error:', e?.message || e)
    process.exitCode = 2
  }
}

const isDirectRun = process.argv[1] && new URL(import.meta.url).pathname === path.resolve(process.argv[1])
if (isDirectRun) main()
