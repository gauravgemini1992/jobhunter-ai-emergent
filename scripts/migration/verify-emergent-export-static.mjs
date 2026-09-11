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
// WHY resume_text SHAPE IS REPORTED BUT NEVER FAILS THIS CHECK (added
// after a real Render run exited 1 with every other metric clean): a
// resume document's resume_text can legitimately be plaintext, not just
// ciphertext-shaped. services/security/encryption.js's own decryptText()
// explicitly treats any non-ciphertext resume_text as an accepted
// "legacy support" passthrough (its exact comment: "plaintext / null /
// non-string — passthrough (legacy support)"), not corruption, and
// migrate.mjs's own validateDocument() -- the exact function the real,
// CONFIRM-gated migration runs against every document via
// stageCollection() -- never inspects resume_text shape at all. So a
// plaintext resume_text is not a condition the real migration pipeline
// would ever reject; treating it as a static-validation hard-failure here
// would block an otherwise-clean, already-approved export on something
// that was never actually going to fail downstream. It is still surfaced
// clearly, every run, as an explicit informational warning (see
// resumeShapeWarnings in main() and in the report) -- exactly like the
// pre-existing, also non-blocking `malformed` document count -- so a
// human can still choose to investigate before running the real
// migration. See resumeTextShape / resumeShapeWarnings in the report for
// the exact document ids.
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

// Same grouping/threshold as countDuplicatesInMemory above (kept
// completely separate and untouched, since it already has its own
// dedicated regression tests and is proven correct -- this is purely
// additive) but returns the actual duplicated value(s) and how many
// times each appears, instead of just a count. Used only for diagnostic
// printing/reporting once countDuplicatesInMemory has already told the
// caller a duplicate exists, so the failure message can name the exact
// _id/id responsible instead of just "N duplicates found somewhere in
// this collection".
export function findDuplicateValues(docs, field) {
  const counts = new Map()
  for (const doc of docs) {
    const value = doc[field]
    if (field === 'id' && (value === undefined || value === null)) continue
    const key = typeof value === 'object' && value !== null ? JSON.stringify(value) : value
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  const dupes = []
  for (const [value, count] of counts.entries()) if (count > 1) dupes.push({ value, count })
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

    // resume_text shape is informational ONLY -- see the block comment
    // near the top of this file ("WHY resume_text SHAPE IS REPORTED BUT
    // NEVER FAILS THIS CHECK") for the full justification. Never affects
    // failedChecks / the exit code.
    const resumeShapeWarnings = resumeTextShape
      ? resumeTextShape.filter(r => r.hasResumeText && !r.looksEncrypted).map(r => ({ id: r.id, length: r.length }))
      : []

    // ---- Build the exact, itemized list of failing checks (if any) ---------
    // This is the single source of truth for both "did this run fail"
    // (failedChecks.length > 0 is the ONLY thing that sets process.exitCode
    // below -- there is no separate parallel boolean that could disagree
    // with it) and "print the exact failed check and reason before
    // exiting": the same array drives the console.error() block further
    // down AND is written into the report, so the console output and the
    // on-disk report can never tell a different story about why a run
    // failed. Three checks can ever land here -- required-field
    // validation, duplicate _id/id, and unknown (unclassified)
    // collections -- because those are the only three that correspond to
    // a real rejection/conflict path in the actual CONFIRM-gated migration
    // pipeline (migrate.mjs's validateDocument()/stageCollection(), a real
    // unique-index conflict, and planImport() only ever routing KNOWN
    // collections, respectively). resume_text shape deliberately never
    // appears here -- see resumeShapeWarnings above.
    const failedChecks = []
    for (const r of perCollection) {
      if (r.requiredFieldViolationCount > 0) {
        failedChecks.push({
          check: 'required-field-validation',
          collection: r.collection,
          count: r.requiredFieldViolationCount,
          reason: `${r.requiredFieldViolationCount} document(s) in "${r.collection}" failed migrate.mjs's own validateDocument() -- the exact function stageCollection() runs against every document during the real, CONFIRM-gated migration. These documents would be REJECTED by the real migration too, not just this pre-check.`,
          sample: r.requiredFieldViolationSample,
        })
      }
      if (r.duplicateIds > 0) {
        failedChecks.push({
          check: 'duplicate-_id',
          collection: r.collection,
          count: r.duplicateIds,
          reason: `${r.duplicateIds} distinct _id value(s) in "${r.collection}" appear more than once in the export. A real import would conflict on these.`,
          values: findDuplicateValues(exportData[r.collection].documents, '_id'),
        })
      }
      if (r.duplicateApplicationIds > 0) {
        failedChecks.push({
          check: 'duplicate-id',
          collection: r.collection,
          count: r.duplicateApplicationIds,
          reason: `${r.duplicateApplicationIds} distinct application "id" value(s) in "${r.collection}" appear more than once in the export.`,
          values: findDuplicateValues(exportData[r.collection].documents, 'id'),
        })
      }
    }
    if (plan.unknown.length > 0) {
      failedChecks.push({
        check: 'unknown-collection',
        collections: plan.unknown.map(c => c.name),
        reason: 'Present in the export but not listed in lib/classification.mjs at all -- would NEVER be imported by the real migration either (planImport() only ever routes known collections), so this export cannot be treated as fully accounted-for until each name is classified (as migratable or intentionally excluded) or confirmed irrelevant.',
      })
    }

    // ---- Assemble the validation report ------------------------------------
    const report = {
      generatedAt: new Date().toISOString(),
      exportSource: args.export,
      mode: 'static-no-database',
      passed: failedChecks.length === 0,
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
      resumeShapeWarnings,
      failedChecks,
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

    console.log(`\nFull report written to: ${reportPath}`)

    if (resumeShapeWarnings.length > 0) {
      console.log(`\n⚠️  INFORMATIONAL -- does NOT fail this check: ${resumeShapeWarnings.length} resumes document(s) have non-ciphertext resume_text: ${resumeShapeWarnings.map(w => w.id).join(', ')}.`)
      console.log('This is expected for legacy/pre-encryption records: migrate.mjs\'s own validateDocument() never inspects resume_text shape, so these documents are NOT rejected by the real, CONFIRM-gated migration pipeline, and services/security/encryption.js\'s decryptText() explicitly treats non-ciphertext resume_text as accepted "legacy support", not corruption. See resumeShapeWarnings in the report for detail.')
    }

    // ---- Exit decision -------------------------------------------------
    // failedChecks (built above, before the report was assembled) is the
    // ONLY thing that decides pass/fail here -- see its own comment for
    // why. This loop is what satisfies "print the exact failed check and
    // reason before exiting": every entry names its check type, the exact
    // collection (or collections, for unknown-collection), and why.
    if (failedChecks.length > 0) {
      console.error(`\n❌ ${failedChecks.length} static check(s) failed. Exact failing check(s) and reason(s):`)
      for (const f of failedChecks) {
        const label = f.collection || (f.collections ? f.collections.join(', ') : '(unknown)')
        console.error(`  - [${f.check}] ${label}: ${f.reason}`)
      }
      console.error('\nSee the full report for detail (sample violations / exact duplicate values / unknown collection names). Do NOT treat this export as verified.')
      process.exitCode = 1
    } else {
      console.log('\n✅ All static checks passed: every migratable collection\'s documents are well-formed, correctly classified, pass migrate.mjs\'s own required-field rules, and carry no duplicate _id/id. No database was used to reach this result.')
      if (resumeShapeWarnings.length > 0) {
        console.log(`(The ${resumeShapeWarnings.length} informational resume_text warning(s) printed above are expected and do not affect this result.)`)
      }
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
