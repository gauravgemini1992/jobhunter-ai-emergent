#!/usr/bin/env node
// Test suite for scripts/migration/verify-emergent-export-static.mjs -- the
// database-free (no mongodb-memory-server, no real destination) export
// validator that replaced verify-emergent-import.mjs on the Render
// execution path. Modeled directly on smoke-test-emergent-export-adapter.mjs's
// own structure: pure-function unit tests first, then a real CLI subprocess
// integration test against synthetic fixture data written to a temp
// directory. No production credential, URL, or document is read anywhere in
// this file. Every synthetic id uses a `SYNTH` marker.
//
// This suite also carries one check with no equivalent in any sibling
// migration test: a permanent, static "does this script's source import
// mongodb or mongodb-memory-server" guard (section 6 below). The entire
// reason this script and this test exist is that the Render execution path
// can no longer depend on either package -- this check exists so a future
// edit that reintroduces that dependency (even indirectly, even just for a
// "quick check") fails CI immediately instead of silently reintroducing the
// exact class of bug (EACCES on a container's home/cache directory) this
// script was built to eliminate.
//
// Section 5d is the other one worth calling out on its own: it
// regression-tests the exact real-world failure (a Render run exiting 1
// with every per-collection metric clean) that motivated downgrading
// resume_text shape from a hard-failure to an informational warning, and
// adding the itemized failedChecks diagnostics section 5's other new
// assertions check for.
//
// Exit code 0 = every check passed. Exit code 1 = at least one failed.
// Exit code 2 = harness error.

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { countDuplicatesInMemory, findDuplicateValues, checkResumeTextShape } from './verify-emergent-export-static.mjs'
import { validateDocument } from './migrate.mjs'
import { specsFor } from './lib/index-plan.mjs'
import { ENC_MARKER_PREFIX } from './lib/emergent-export-adapter.mjs'
import { scanForSecrets } from './lib/redact.mjs'
import { MUST_MIGRATE } from './lib/classification.mjs'

const execFileAsync = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const VALIDATOR_CLI = path.join(__dirname, 'verify-emergent-export-static.mjs')
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'ncj-static-validator-test-'))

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

const ENC = (n) => `${ENC_MARKER_PREFIX}${'C'.repeat(n)}`

async function main() {
  // =========================================================================
  // 1. countDuplicatesInMemory — pure function unit tests
  // =========================================================================
  record('1. No duplicates -> 0', countDuplicatesInMemory([{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }], '_id') === 0)
  record('1. One duplicate pair on _id -> 1', countDuplicatesInMemory([{ _id: 'a' }, { _id: 'a' }, { _id: 'b' }], '_id') === 1)
  record('1. Two separate duplicate values -> 2', countDuplicatesInMemory([{ _id: 'a' }, { _id: 'a' }, { _id: 'b' }, { _id: 'b' }, { _id: 'c' }], '_id') === 2)
  record('1. Three-way duplicate on the same value still counts as 1 distinct dup value', countDuplicatesInMemory([{ _id: 'a' }, { _id: 'a' }, { _id: 'a' }], '_id') === 1)
  record('1. Grouping on `id`: docs missing `id` entirely are skipped (matches the real $match on `id`)', countDuplicatesInMemory([{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }], 'id') === 0)
  record('1. Grouping on `id`: a real duplicate `id` value is still caught', countDuplicatesInMemory([{ _id: 'a', id: 'x' }, { _id: 'b', id: 'x' }], 'id') === 1)
  record('1. Empty document array -> 0', countDuplicatesInMemory([], '_id') === 0)

  // =========================================================================
  // 1b. findDuplicateValues — pure function unit tests (new: returns the
  //     actual duplicated value(s) and their counts, not just a tally, so
  //     failure diagnostics can name the exact _id/id responsible instead
  //     of just "N duplicates found somewhere in this collection")
  // =========================================================================
  record('1b. No duplicates -> empty array', findDuplicateValues([{ _id: 'a' }, { _id: 'b' }], '_id').length === 0)
  record('1b. One duplicate pair -> one entry with the value and count 2', (() => {
    const d = findDuplicateValues([{ _id: 'a' }, { _id: 'a' }, { _id: 'b' }], '_id')
    return d.length === 1 && d[0].value === 'a' && d[0].count === 2
  })())
  record('1b. Three-way duplicate on the same value -> one entry with count 3', (() => {
    const d = findDuplicateValues([{ _id: 'a' }, { _id: 'a' }, { _id: 'a' }], '_id')
    return d.length === 1 && d[0].value === 'a' && d[0].count === 3
  })())
  record('1b. Two separate duplicate values -> two entries', findDuplicateValues([{ _id: 'a' }, { _id: 'a' }, { _id: 'b' }, { _id: 'b' }, { _id: 'c' }], '_id').length === 2)
  record('1b. Grouping on `id`: docs missing `id` entirely are skipped (matches the real $match on `id`)', findDuplicateValues([{ _id: 'a' }, { _id: 'b' }], 'id').length === 0)
  record('1b. .length always agrees with countDuplicatesInMemory\'s count for the same input -- the two functions can never disagree about HOW MANY duplicates exist, only whether the exact values are also returned', (() => {
    const docs = [{ _id: 'a' }, { _id: 'a' }, { _id: 'b' }, { _id: 'b' }, { _id: 'c' }]
    return findDuplicateValues(docs, '_id').length === countDuplicatesInMemory(docs, '_id')
  })())

  // =========================================================================
  // 2. checkResumeTextShape — pure function unit tests
  // =========================================================================
  {
    const rows = checkResumeTextShape([
      { id: 'r1', resume_text: ENC(40) },
      { id: 'r2', resume_text: 'THIS-IS-NOT-CIPHERTEXT-SHAPED' },
      { id: 'r3', resume_text: '' },
      { id: 'r4' }, // no resume_text field at all
      { id: 'r5', resume_text: null },
    ])
    const byId = Object.fromEntries(rows.map(r => [r.id, r]))
    record('2. Well-formed ciphertext-marker-prefixed value: hasResumeText true, looksEncrypted true', byId.r1.hasResumeText === true && byId.r1.looksEncrypted === true)
    record('2. Value reported never includes the actual value (shape only)', !Object.values(byId).some(r => 'value' in r))
    record('2. Non-ciphertext-shaped string: hasResumeText true, looksEncrypted false', byId.r2.hasResumeText === true && byId.r2.looksEncrypted === false)
    record('2. Empty string: hasResumeText false', byId.r3.hasResumeText === false)
    record('2. Field entirely absent: hasResumeText false, looksEncrypted false', byId.r4.hasResumeText === false && byId.r4.looksEncrypted === false)
    record('2. Explicit null: hasResumeText false', byId.r5.hasResumeText === false)
    record('2. length is reported for a present value', byId.r1.length === ENC(40).length)
  }

  // =========================================================================
  // 3. validateDocument reuse — this script imports migrate.mjs's REAL,
  //    exported validateDocument (the exact function stageCollection() runs
  //    during the real, gated migration), never a private reimplementation.
  //    A couple of direct checks here guard against that import silently
  //    breaking or being swapped for a stub.
  // =========================================================================
  record('3. validateDocument: pricing_plans doc missing code is rejected', typeof validateDocument('pricing_plans', { _id: 'p1' }) === 'string')
  record('3. validateDocument: pricing_plans doc with code passes', validateDocument('pricing_plans', { _id: 'p1', code: 'free' }) === null)
  record('3. validateDocument: resumes doc missing userId is rejected (user-owned collection)', typeof validateDocument('resumes', { _id: 'r1' }) === 'string')
  record('3. validateDocument: resumes doc with userId passes', validateDocument('resumes', { _id: 'r1', userId: 'user_SYNTH1' }) === null)
  record('3. specsFor is the real lib/index-plan.mjs lookup (pricing_plans has at least one index spec)', specsFor('pricing_plans').length > 0)

  // =========================================================================
  // 4. CLI integration — a real, well-formed synthetic export. Exercises
  //    classification routing, validateDocument reuse, duplicate detection,
  //    resume shape checking, and the report file, all through the actual
  //    script as a subprocess (exactly how run-local-production-restore.mjs's
  //    runSubcommand() invokes it).
  // =========================================================================
  {
    const dir = writeExportDir('export-good', {
      notifications: [
        { _id: 'n_SYNTH1', id: 'n_SYNTH1', userId: 'user_SYNTH1', createdAt: '2026-01-01T00:00:00.000Z' },
        { _id: 'n_SYNTH2', id: 'n_SYNTH2', userId: 'user_SYNTH2', createdAt: '2026-01-02T00:00:00.000Z' },
      ],
      pricing_plans: [{ _id: 'plan_SYNTH1', code: 'free_synth', name: 'Free (synthetic)', createdAt: '2026-01-01T00:00:00.000Z' }],
      resumes: [{ _id: 'r_SYNTH1', id: 'r_SYNTH1', userId: 'user_SYNTH1', resume_text: ENC(40), createdAt: '2026-01-01T00:00:00.000Z' }],
      ats_report_cache: [{ _id: 'c_SYNTH1' }], // REGENERATE -> must be excluded
      resume_analyses: [{ _id: 'ra_SYNTH1' }], // SKIP -> must be excluded
    })
    const reportPath = path.join(TMP_DIR, 'report-good.json')
    let exitCode = null, stdout = '', stderr = ''
    try {
      const r = await execFileAsync(process.execPath, [VALIDATOR_CLI, `--export=${dir}`, `--report=${reportPath}`], { timeout: 30000 })
      exitCode = 0; stdout = r.stdout; stderr = r.stderr
    } catch (e) {
      exitCode = typeof e.code === 'number' ? e.code : -1
      stdout = e.stdout || ''; stderr = e.stderr || ''
    }
    record('4. CLI exits 0 on a clean synthetic export', exitCode === 0, exitCode !== 0 ? (stdout + stderr).slice(-2000) : '')
    record('4. CLI never invokes mongodb-memory-server or any database (no MongoServerError/ECONNREFUSED-shaped output)', !/mongo(db)?(memory)?server|ECONNREFUSED|MongoServerSelectionError/i.test(stdout + stderr))

    let report = null
    try { report = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { /* checked below */ }
    record('4. Report file was written and is valid JSON', !!report)
    if (report) {
      record('4. report.mode is static-no-database', report.mode === 'static-no-database')
      record('4. Report correctly excludes ats_report_cache (REGENERATE) and resume_analyses (SKIP)', report.excludedByClassification.some(c => c.name === 'ats_report_cache' && c.bucket === 'REGENERATE') && report.excludedByClassification.some(c => c.name === 'resume_analyses' && c.bucket === 'SKIP'))
      record('4. Report never routes an excluded collection into perCollection', !report.perCollection.some(r => r.collection === 'ats_report_cache' || r.collection === 'resume_analyses'))
      record('4. Report shows zero required-field violations on the clean set', report.perCollection.every(r => r.requiredFieldViolationCount === 0))
      record('4. Report shows zero duplicate ids on the clean set', report.perCollection.every(r => r.duplicateIds === 0 && r.duplicateApplicationIds === 0))
      record('4. Report indexRequirementCount matches the real specsFor() for pricing_plans', report.perCollection.find(r => r.collection === 'pricing_plans')?.indexRequirementCount === specsFor('pricing_plans').length)
      record('4. resumeTextShape reports looksEncrypted true for the well-formed synthetic ciphertext', report.resumeTextShape?.[0]?.looksEncrypted === true)
      record('4. report.passed is true on a fully clean export', report.passed === true)
      record('4. report.failedChecks is empty on a fully clean export', Array.isArray(report.failedChecks) && report.failedChecks.length === 0)
      record('4. report.resumeShapeWarnings is empty when resume_text is properly ciphertext-shaped', Array.isArray(report.resumeShapeWarnings) && report.resumeShapeWarnings.length === 0)
      const combined = stdout + stderr + JSON.stringify(report)
      record('4. Neither stdout, stderr, nor the report file contain the actual resume_text ciphertext value', !combined.includes(ENC(40)))
    }
  }

  // =========================================================================
  // 5. CLI integration — a synthetic export with every defect this script
  //    claims to catch, planted deliberately. Confirms exit 1 and that EVERY
  //    planted defect surfaces in the report, not just some of them.
  // =========================================================================
  {
    const dir = writeExportDir('export-bad', {
      pricing_plans: [{ _id: 'plan_SYNTH2', name: 'Missing the required code field' }],
      resumes: [
        { _id: 'r_SYNTH2', id: 'r_SYNTH2', userId: 'user_SYNTH2', resume_text: 'NOT-CIPHERTEXT-SHAPED' },
        { _id: 'r_SYNTH3', id: 'r_SYNTH3' }, // missing userId
      ],
      notifications: [
        { _id: 'dup_SYNTH', id: 'n_SYNTH3', userId: 'user_SYNTH3' },
        { _id: 'dup_SYNTH', id: 'n_SYNTH4', userId: 'user_SYNTH4' }, // duplicate _id
      ],
      totally_made_up_collection_name: [{ _id: 'x_SYNTH1' }], // unknown to lib/classification.mjs
    })
    const reportPath = path.join(TMP_DIR, 'report-bad.json')
    let exitCode = null, stdout = '', stderr = ''
    try {
      const r = await execFileAsync(process.execPath, [VALIDATOR_CLI, `--export=${dir}`, `--report=${reportPath}`], { timeout: 30000 })
      exitCode = 0; stdout = r.stdout; stderr = r.stderr
    } catch (e) {
      exitCode = typeof e.code === 'number' ? e.code : -1
      stdout = e.stdout || ''; stderr = e.stderr || ''
    }
    record('5. CLI exits 1 when defects are present', exitCode === 1, `exitCode=${exitCode} ${(stdout + stderr).slice(-1000)}`)
    record('5. Failure banner is printed (to stderr, since it is an error condition)', stderr.includes('static check(s) failed'))
    record('5. Stderr prints an exact, itemized reason for the pricing_plans required-field violation', /\[required-field-validation\] pricing_plans:/.test(stderr))
    record('5. Stderr prints an exact, itemized reason for the resumes required-field violation', /\[required-field-validation\] resumes:/.test(stderr))
    record('5. Stderr prints an exact, itemized reason for the notifications duplicate _id', /\[duplicate-_id\] notifications:/.test(stderr))
    record('5. Stderr prints an exact, itemized reason for the unknown collection', /\[unknown-collection\] totally_made_up_collection_name:/.test(stderr))
    record('5. Stderr never lists resume_text shape as one of the itemized FAILING checks (informational only, see 5d below)', !/\[resume/i.test(stderr))

    let report = null
    try { report = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { /* checked below */ }
    record('5. Report file was still written despite the failure (for inspection)', !!report)
    if (report) {
      const byName = Object.fromEntries(report.perCollection.map(r => [r.collection, r]))
      record('5. Catches: pricing_plans missing required code', byName.pricing_plans?.requiredFieldViolationCount === 1)
      record('5. Catches: resumes missing required userId', byName.resumes?.requiredFieldViolationCount >= 1 && byName.resumes.requiredFieldViolationSample.some(s => s.includes('userId')))
      record('5. Catches: duplicate _id in notifications', byName.notifications?.duplicateIds === 1)
      record('5. Catches: unknown collection, and never imports it', report.unknownCollections.some(c => c.name === 'totally_made_up_collection_name') && !report.perCollection.some(r => r.collection === 'totally_made_up_collection_name'))
      record('5. Catches: resume_text not shaped like ciphertext (still reported, just not as a failing check)', report.resumeTextShape?.find(r => r.id === 'r_SYNTH2')?.looksEncrypted === false)
      record('5. report.passed is false', report.passed === false)
      record('5. report.failedChecks itemizes required-field-validation for pricing_plans', !!report.failedChecks?.some(f => f.check === 'required-field-validation' && f.collection === 'pricing_plans'))
      record('5. report.failedChecks itemizes required-field-validation for resumes with count 1 (only r_SYNTH3, not r_SYNTH2)', !!report.failedChecks?.some(f => f.check === 'required-field-validation' && f.collection === 'resumes' && f.count === 1))
      record('5. report.failedChecks itemizes duplicate-_id for notifications with the exact duplicated value', !!report.failedChecks?.some(f => f.check === 'duplicate-_id' && f.collection === 'notifications' && f.values?.some(v => v.value === 'dup_SYNTH' && v.count === 2)))
      record('5. report.failedChecks itemizes unknown-collection naming totally_made_up_collection_name', !!report.failedChecks?.some(f => f.check === 'unknown-collection' && f.collections?.includes('totally_made_up_collection_name')))
      record('5. report.failedChecks NEVER contains a resume-shape entry (informational only, never blocking -- see 5d below)', !report.failedChecks?.some(f => String(f.check).includes('resume')))
      record('5. report.resumeShapeWarnings still surfaces r_SYNTH2 informationally even though the run failed for unrelated reasons', !!report.resumeShapeWarnings?.some(w => w.id === 'r_SYNTH2'))
    }
  }

  // =========================================================================
  // 5b. CLI integration: the exact real-world shape that motivated this
  //     categorization -- every MUST_MIGRATE collection present (so
  //     worthChecking is genuinely empty, not just untested), 4 of 5
  //     GLOBAL_CONFIG present (coupons absent), 4 of 6 OPTIONAL present
  //     (client_perf/users absent) -- mirroring the real 24-of-27 export a
  //     live Render run reported. Exit code must stay 0: an absent OPTIONAL
  //     or GLOBAL_CONFIG collection is never, by itself, a reason to fail.
  // =========================================================================
  {
    const files = {}
    for (const name of MUST_MIGRATE) {
      // Plain userId satisfies validateDocument() for every MUST_MIGRATE
      // collection, admin_users included (NEVER_USER_OWNED means it isn't
      // REQUIRED there, but an extra field is never itself a violation).
      files[name] = [{ _id: `${name}_SYNTH1`, userId: 'user_SYNTH1', createdAt: '2026-01-01T00:00:00.000Z' }]
    }
    files.pricing_plans = [{ _id: 'pp_SYNTH1', code: 'free_synth', createdAt: '2026-01-01T00:00:00.000Z' }]
    files.feature_registry = [{ _id: 'fr_SYNTH1', code: 'flag_synth', createdAt: '2026-01-01T00:00:00.000Z' }]
    files.seo_pages = [{ _id: 'seo_SYNTH1', createdAt: '2026-01-01T00:00:00.000Z' }]
    files.system_config = [{ _id: 'sc_SYNTH1', key: 'key_synth', createdAt: '2026-01-01T00:00:00.000Z' }]
    // coupons (GLOBAL_CONFIG) deliberately absent -- the real scenario.
    files.client_errors = [{ _id: 'ce_SYNTH1', userId: 'user_SYNTH1' }]
    files.nova_analytics_events = [{ _id: 'nae_SYNTH1' }] // OPTIONAL_OWNERSHIP in migrate.mjs -- no userId required
    files.visits = [{ _id: 'v_SYNTH1', userId: 'user_SYNTH1', anonId: 'anon_SYNTH1' }]
    // client_perf and users (OPTIONAL) deliberately absent -- the real scenario.

    const dir = writeExportDir('export-realistic-24-of-27', files)
    const reportPath = path.join(TMP_DIR, 'report-realistic.json')
    let exitCode = null, stdout = '', stderr = ''
    try {
      const r = await execFileAsync(process.execPath, [VALIDATOR_CLI, `--export=${dir}`, `--report=${reportPath}`], { timeout: 30000 })
      exitCode = 0; stdout = r.stdout; stderr = r.stderr
    } catch (e) {
      exitCode = typeof e.code === 'number' ? e.code : -1
      stdout = e.stdout || ''; stderr = e.stderr || ''
    }
    record('5b. CLI exits 0 on a complete-MUST_MIGRATE export missing only OPTIONAL/GLOBAL_CONFIG collections (the exact shape that used to read as "verify before proceeding")', exitCode === 0, `exitCode=${exitCode} ${(stdout + stderr).slice(-2000)}`)

    let report = null
    try { report = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { /* checked below */ }
    record('5b. Report file was written and is valid JSON', !!report)
    if (report) {
      const cat = report.absentCollectionsByCategory
      record('5b. worthChecking is EMPTY -- every MUST_MIGRATE collection is present', Array.isArray(cat?.worthChecking) && cat.worthChecking.length === 0)
      record('5b. safeToLeaveUntouched includes the absent GLOBAL_CONFIG collection (coupons)', !!cat?.safeToLeaveUntouched.includes('coupons'))
      record('5b. optional includes both absent OPTIONAL collections (client_perf, users)', !!cat?.optional.includes('client_perf') && !!cat?.optional.includes('users'))
      record('5b. worthChecking never includes an OPTIONAL or GLOBAL_CONFIG name', !cat?.worthChecking.includes('coupons') && !cat?.worthChecking.includes('client_perf') && !cat?.worthChecking.includes('users'))
    }
  }

  // =========================================================================
  // 5c. CLI integration: a genuinely missing MUST_MIGRATE collection still
  //     surfaces in worthChecking. This does NOT fail the run -- exit code
  //     stays governed only by required-field/duplicate/resume-shape/unknown
  //     checks, exactly as before this fix. The reporting layer flags it for
  //     a human to review; it is deliberately not a new hard-failure mode
  //     that could block a legitimate run for a reason not yet vetted.
  // =========================================================================
  {
    const dir = writeExportDir('export-missing-must-migrate', {
      pricing_plans: [{ _id: 'pp_SYNTH2', code: 'free_synth2' }],
      // Every MUST_MIGRATE collection (resumes included) is absent here.
    })
    const reportPath = path.join(TMP_DIR, 'report-missing-must-migrate.json')
    let exitCode = null
    try {
      await execFileAsync(process.execPath, [VALIDATOR_CLI, `--export=${dir}`, `--report=${reportPath}`], { timeout: 30000 })
      exitCode = 0
    } catch (e) {
      exitCode = typeof e.code === 'number' ? e.code : -1
    }
    record('5c. CLI still exits 0 when only a MUST_MIGRATE collection is absent (absence alone is a reporting concern here, not a new hard-failure mode)', exitCode === 0)
    let report = null
    try { report = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { /* checked below */ }
    if (report) {
      record('5c. resumes (MUST_MIGRATE, absent) surfaces in worthChecking for a human to review', !!report.absentCollectionsByCategory?.worthChecking.includes('resumes'))
    }
  }

  // =========================================================================
  // 5d. CLI integration: an export whose ONLY defect is a legacy/plaintext
  //     resume_text -- every other metric (required-field violations,
  //     duplicate ids, unknown collections) is completely clean. This
  //     mirrors EXACTLY what a real Render run reported: every
  //     per-collection metric at 0, "resumes shape check completed", yet
  //     the CLI exited 1 with no visible reason. This is the single most
  //     important regression test in this file -- it proves the validator
  //     no longer exits 1 on a condition the real, CONFIRM-gated migration
  //     pipeline would never itself reject (migrate.mjs's validateDocument()
  //     never inspects resume_text shape, and services/security/encryption.js's
  //     decryptText() explicitly treats non-ciphertext resume_text as
  //     accepted "legacy support", not corruption -- see the top-of-file
  //     comment block for the full citation).
  // =========================================================================
  {
    const dir = writeExportDir('export-legacy-plaintext-resume-only', {
      pricing_plans: [{ _id: 'pp_SYNTH3', code: 'free_synth3', createdAt: '2026-01-01T00:00:00.000Z' }],
      resumes: [
        { _id: 'r_SYNTH4', id: 'r_SYNTH4', userId: 'user_SYNTH4', resume_text: 'LEGACY-PLAINTEXT-NOT-CIPHERTEXT-SHAPED', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
    })
    const reportPath = path.join(TMP_DIR, 'report-legacy-plaintext-resume-only.json')
    let exitCode = null, stdout = '', stderr = ''
    try {
      const r = await execFileAsync(process.execPath, [VALIDATOR_CLI, `--export=${dir}`, `--report=${reportPath}`], { timeout: 30000 })
      exitCode = 0; stdout = r.stdout; stderr = r.stderr
    } catch (e) {
      exitCode = typeof e.code === 'number' ? e.code : -1
      stdout = e.stdout || ''; stderr = e.stderr || ''
    }
    record('5d. CLI exits 0 when the ONLY issue is non-ciphertext resume_text (this is the exact fix for the reported Render exit-1-with-everything-clean failure)', exitCode === 0, `exitCode=${exitCode} ${(stdout + stderr).slice(-2000)}`)
    record('5d. The informational warning is still clearly printed, naming the exact document id (never silently dropped)', /INFORMATIONAL/.test(stdout) && stdout.includes('r_SYNTH4'))
    record('5d. Success banner is still printed alongside the warning', stdout.includes('All static checks passed'))
    record('5d. Nothing is written to stderr as a failing check (no [required-field-validation]/[duplicate-*]/[unknown-collection] lines)', !/\[(required-field-validation|duplicate-|unknown-collection)/.test(stderr))

    let report = null
    try { report = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { /* checked below */ }
    record('5d. Report file was written and is valid JSON', !!report)
    if (report) {
      record('5d. report.passed is true', report.passed === true)
      record('5d. report.failedChecks is empty', Array.isArray(report.failedChecks) && report.failedChecks.length === 0)
      record('5d. report.resumeShapeWarnings surfaces the exact document id', report.resumeShapeWarnings?.length === 1 && report.resumeShapeWarnings[0].id === 'r_SYNTH4')
      record('5d. report.resumeTextShape (full per-document detail) still shows looksEncrypted false for it', report.resumeTextShape?.find(r => r.id === 'r_SYNTH4')?.looksEncrypted === false)
    }
  }

  // =========================================================================
  // 6. Permanent static guard: this script must never import mongodb or
  //    mongodb-memory-server, directly or indirectly through its own
  //    top-level import graph (one level deep -- lib/emergent-export-adapter.mjs,
  //    migrate.mjs, lib/index-plan.mjs, lib/redact.mjs). This is the entire
  //    point of this script's existence; a regression here silently
  //    reintroduces the exact EACCES failure class Render hit twice before
  //    this script replaced verify-emergent-import.mjs on that path.
  // =========================================================================
  {
    const filesToCheck = [
      VALIDATOR_CLI,
      path.join(__dirname, 'lib/emergent-export-adapter.mjs'),
      path.join(__dirname, 'lib/index-plan.mjs'),
      path.join(__dirname, 'lib/redact.mjs'),
    ]
    // migrate.mjs is deliberately NOT in this list -- it legitimately uses
    // the real `mongodb` driver for its own DB-backed functions
    // (stageCollection, migrateOneCollection, etc.), which this validator
    // never calls. Only validateDocument (a pure function) is imported from
    // it, so what matters is that THIS script's own module never triggers
    // any of migrate.mjs's mongodb-touching code paths -- proven by section
    // 4/5 above running to completion with no MongoDB instance reachable
    // anywhere in this test process.
    for (const file of filesToCheck) {
      const src = readFileSync(file, 'utf8')
      const importLines = src.split('\n').filter(l => /^\s*import\b/.test(l) || /\brequire\(/.test(l))
      const bad = importLines.filter(l => /['"]mongodb['"]|mongodb-memory-server/.test(l))
      record(`6. ${path.basename(file)} never imports mongodb or mongodb-memory-server`, bad.length === 0, bad.join(' | '))
    }
  }

  // =========================================================================
  // 7. Security scan — same paranoid scan the sibling migration test suites
  //    run, applied to everything this test itself produced.
  // =========================================================================
  {
    const combined = results.map(r => `${r.name} ${r.detail}`).join('\n')
    const findings = scanForSecrets(combined).filter(f => f.name !== 'phone_number_like' && f.name !== 'email_address')
    record('7. Security scan: no credentials/API keys/URIs-with-auth found in this test\'s own output', findings.length === 0, JSON.stringify(findings))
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
    console.log('\n✅ All static export validator checks passed.')
  }
}

main().catch(e => {
  console.error('\n❌ Test harness error:', e?.stack || e?.message || e)
  process.exitCode = 2
})
