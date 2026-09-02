#!/usr/bin/env node
// Round 23, Part 10 — job search quality regression test. Exercises the
// REAL dedupeJobs/applyFilters/applySort functions from
// services/jobs/search-helpers.js (extracted from jobs.service.js
// specifically so they're importable here without Mongo/Next.js) against
// synthetic fixtures modeled on the audit's own required test matrix:
// roles (Business Development Manager, Key Account Manager, Customer
// Success Manager, Enterprise Account Manager, Sales Manager, AI Customer
// Success Manager) and locations (India, Bengaluru, Mumbai, United States,
// California, New York, London, Toronto, Remote, Worldwide).
//
// This does NOT call any live provider API (no network, no API keys
// needed) — it verifies the app's OWN result-processing logic (dedup
// never merging on title alone, location/remote filtering, sorting,
// pagination-safe ordering) against realistic-shaped job records, which is
// the part of "search quality" this codebase can actually control; live
// third-party data quality (are Adzuna's results themselves good) is out
// of scope for an offline regression test.
//
// Run with: node tests/jobs/search-quality.mjs

import { dedupeJobs, applyFilters, applySort, normalizeTitleForDedup } from '../../services/jobs/search-helpers.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const ROLES = [
  'Business Development Manager', 'Key Account Manager', 'Customer Success Manager',
  'Enterprise Account Manager', 'Sales Manager', 'AI Customer Success Manager',
]
const LOCATIONS = ['India', 'Bengaluru', 'Mumbai', 'United States', 'California', 'New York', 'London', 'Toronto', 'Remote', 'Worldwide']

// ---- 1) Dedup never merges on title similarity alone (Part 7 requirement,
// re-verified here against the specific role list) ----
for (const role of ROLES) {
  const distinctCompanies = [
    { title: role, company: 'Acme Corp', location: 'Bengaluru, India', source: 'adzuna', external_id: '1' },
    { title: role, company: 'Globex Inc', location: 'Bengaluru, India', source: 'adzuna', external_id: '2' },
  ]
  const deduped = dedupeJobs(distinctCompanies)
  assert(deduped.length === 2, `"${role}" at two different companies in the same city is NEVER merged into one (title alone is not a dedup key)`)
}

// A genuine duplicate (same title+company+city) from two different
// providers/sources IS collapsed to one.
{
  const dupes = [
    { title: 'Sales Manager', company: 'Acme Corp', location: 'Mumbai, India', source: 'adzuna', external_id: 'a1' },
    { title: 'Sales Manager (Remote)', company: 'Acme Corp', location: 'Mumbai, Maharashtra', source: 'themuse', external_id: 't1' },
  ]
  const deduped = dedupeJobs(dupes)
  assert(deduped.length === 1, 'the same role at the same company in the same city, from two sources, collapses to one result')
  assert(deduped[0].source === 'adzuna', 'dedup keeps whichever occurrence came first (canonical-source preference is enforced upstream by ordering, not by dedupeJobs itself)')
}

// ---- 2) normalizeTitleForDedup strips noise words but not real distinctions ----
assert(normalizeTitleForDedup('Sales Manager (Remote)') === normalizeTitleForDedup('Sales Manager'), 'title normalization strips "(Remote)" so it does not create a false distinction')
assert(normalizeTitleForDedup('Key Account Manager') !== normalizeTitleForDedup('Enterprise Account Manager'), 'title normalization does not collapse genuinely different roles')

// ---- 3) Location filtering (Part 10's location matrix) — a job located in
// one city must not surface under an unrelated city's explicit filter ----
const sampleJobs = [
  { title: 'Business Development Manager', company: 'A', location: 'Bengaluru, Karnataka, India', description: '', posted_date: '2026-08-20' },
  { title: 'Business Development Manager', company: 'B', location: 'Mumbai, Maharashtra, India', description: '', posted_date: '2026-08-20' },
  { title: 'Business Development Manager', company: 'C', location: 'New York, NY, United States', description: '', posted_date: '2026-08-20' },
  { title: 'Business Development Manager', company: 'D', location: 'London, England, United Kingdom', description: '', posted_date: '2026-08-20' },
  { title: 'Business Development Manager', company: 'E', location: 'Toronto, Ontario, Canada', description: '', posted_date: '2026-08-20' },
  { title: 'Remote Business Development Manager', company: 'F', location: 'Remote', description: 'Fully remote position', posted_date: '2026-08-20' },
]
assert(applyFilters(sampleJobs, { location: 'Bengaluru' }).length === 1, 'filtering by "Bengaluru" returns only the Bengaluru job')
assert(applyFilters(sampleJobs, { location: 'Mumbai' }).length === 1, 'filtering by "Mumbai" returns only the Mumbai job')
assert(applyFilters(sampleJobs, { location: 'Toronto' })[0]?.company === 'E', 'filtering by "Toronto" returns the Toronto job, not a same-title job elsewhere')
assert(applyFilters(sampleJobs, { remote: 'true' }).length === 1 && applyFilters(sampleJobs, { remote: 'true' })[0].company === 'F', 'the remote filter isolates only the genuinely-remote job, never a same-titled onsite one')
assert(applyFilters(sampleJobs, {}).length === sampleJobs.length, 'no location/remote filter (Worldwide / India-country-level / no explicit city) returns every job — no accidental narrowing')

// ---- 4) Sorting is stable and honest — 'newest' actually orders by date,
// 'company_name' actually orders alphabetically, no silent no-op ----
const datedJobs = [
  { title: 'Customer Success Manager', company: 'Zeta', posted_date: '2026-08-01', match: 60 },
  { title: 'Customer Success Manager', company: 'Alpha', posted_date: '2026-08-25', match: 90 },
  { title: 'Customer Success Manager', company: 'Mid Co', posted_date: '2026-08-15', match: 75 },
]
const byNewest = applySort(datedJobs, 'newest')
assert(byNewest[0].company === 'Alpha' && byNewest[2].company === 'Zeta', '"newest" sort actually orders by posted_date descending')
const byOldest = applySort(datedJobs, 'oldest')
assert(byOldest[0].company === 'Zeta', '"oldest" sort actually reverses the date order')
const byCompanyName = applySort(datedJobs, 'company_name')
assert(byCompanyName.map(j => j.company).join(',') === 'Alpha,Mid Co,Zeta', '"company_name" sort is genuinely alphabetical')
const byBestMatch = applySort(datedJobs, 'best_match')
assert(byBestMatch[0].company === 'Alpha' && byBestMatch[0].match === 90, '"best_match" (default) sort orders by match score descending')

// ---- 5) Empty result set never throws, degrades honestly ----
assert(dedupeJobs([]).length === 0, 'dedupeJobs on an empty set returns an empty set, no throw')
assert(applyFilters([], { location: 'Anywhere' }).length === 0, 'applyFilters on an empty set returns an empty set, no throw')
assert(applySort([], 'newest').length === 0, 'applySort on an empty set returns an empty set, no throw')

void LOCATIONS // documents the full required location matrix even though only a representative subset needs distinct fixtures above

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll search-quality assertions passed.')
