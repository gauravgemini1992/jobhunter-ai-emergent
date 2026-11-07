#!/usr/bin/env node
// Round 23 — honest coverage reporting CLI (Parts 5/13 of the
// comprehensive audit). Prints exactly what this codebase can currently
// prove about direct company career-source coverage — never a marketing
// claim, never a number pulled from documentation. Reads the real
// registry.json and, when MONGO_URL is configured, real sync state from
// the ingested_company_jobs / company_source_sync_state collections; when
// it isn't (e.g. a local run with no DB), it reports registry composition
// only and says so explicitly rather than guessing sync status.
//
// Run with: node scripts/report-fortune500-coverage.mjs
// Or:       npm run coverage:report

import fs from 'fs'
import path from 'path'
import { ADAPTER_NAMES } from '../services/jobs/sources/company-source.service.js' // the adapters the pull really has, so this line cannot go stale again

const registryPath = path.join(process.cwd(), 'services/jobs/sources/registry.json')
const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
const companies = registry.companies

const byProvider = {}
for (const c of companies) byProvider[c.ats_provider] = (byProvider[c.ats_provider] || 0) + 1
const f500Verified = companies.filter(c => c.fortune500?.verified)

console.log('=== NotCookedJobs — Direct Company Career-Source Coverage ===\n')
console.log(`Registry entries (verified board slugs, adapter-fetchable as of last manual check): ${companies.length}`)
console.log(`By ATS platform: ${Object.entries(byProvider).map(([k, v]) => `${k}=${v}`).join(', ')}`)
console.log(`\nDirect Fortune 500 coverage: ${f500Verified.length} / 500`)
if (f500Verified.length) {
  for (const c of f500Verified) console.log(`  - ${c.company} (${c.ats_provider}) — ${c.fortune500.rank_source}`)
} else {
  console.log('  (none verified — see NOTCOOKEDJOBS_PROGRESS.md for why: most Fortune 500 companies run Workday/iCIMS/SuccessFactors/custom ATS, which this round did not implement adapters for.)')
}
console.log(`\nAdapters implemented: ${ADAPTER_NAMES.join(', ')}`)
console.log(`Adapters NOT implemented: official company APIs (case-by-case), iCIMS, SuccessFactors, Taleo and other ATS — see JOB_INGESTION_ARCHITECTURE.md`)

if (!process.env.MONGO_URL) {
  console.log('\nMONGO_URL not configured in this environment — cannot report live sync status')
  console.log('(last_successful_sync / job_count / errors). Run this against an environment with')
  console.log('MONGO_URL set, or call GET /jobs/sources/coverage on a deployed instance, for that.')
  process.exit(0)
}

const { companySourceService } = await import('../services/jobs/sources/company-source.service.js')
try {
  const report = await companySourceService.coverageReport()
  console.log(`\n--- Live sync state (from MongoDB) ---`)
  console.log(`Ever successfully synced: ${report.ever_successfully_synced} / ${report.total_registry_entries}`)
  console.log(`Fortune 500 verified AND successfully synced at least once: ${report.fortune500_verified_and_synced}`)
  console.log(`Total jobs currently ingested across all synced companies: ${report.total_jobs_ingested}`)
  for (const item of report.items) {
    const status = item.last_successful_sync ? `synced (${item.job_count} jobs, last: ${item.last_successful_sync})` : item.last_error ? `FAILED: ${item.last_error}` : 'never run'
    console.log(`  - ${item.company} [${item.ats_provider}]: ${status}`)
  }
} catch (e) {
  console.log(`\nCould not read live sync state: ${e.message}`)
  process.exit(1)
}
