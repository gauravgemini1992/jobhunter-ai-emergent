#!/usr/bin/env node
// Round 23 — live verification for the direct company career-source
// adapters (services/jobs/sources/adapters/*). Unlike every other test in
// this repo, this one DELIBERATELY makes real network calls to third-party
// ATS APIs (Greenhouse/Lever/Ashby) — that IS the thing being verified: can
// this adapter actually fetch and correctly normalize real postings from a
// company genuinely on that platform. It is intentionally NOT wired into
// npm run production:readiness or test:security-static (neither should
// depend on a third-party API being reachable/unchanged at deploy time) —
// run it manually to spot-check the adapters, e.g. after adding a new
// registry.json entry.
//
// Run with: node tests/jobs/company-source-adapters.mjs

import { greenhouseAdapter } from '../../services/jobs/sources/adapters/greenhouse.adapter.js'
import { leverAdapter } from '../../services/jobs/sources/adapters/lever.adapter.js'
import { ashbyAdapter } from '../../services/jobs/sources/adapters/ashby.adapter.js'
import { workdayAdapter } from '../../services/jobs/sources/adapters/workday.adapter.js'
import { smartrecruitersAdapter } from '../../services/jobs/sources/adapters/smartrecruiters.adapter.js'
import { toLegacySearchShape } from '../../services/jobs/sources/canonical-job.js'
import { resolveRunLimits } from '../../services/jobs/sources/listing-window.js'

// Release 17: the Workday and SmartRecruiters adapters now page through every
// role inside the window, so a bare call from this manual spot-check would
// walk a whole tenant. Keep the check polite: a handful of list pages and at
// most 3 detail calls per tenant is plenty to prove the adapter still talks to
// the real API and normalises what it gets back.
const POLITE_LIMITS = {
  ...resolveRunLimits(),
  workdayDetailBudget: 3,
  smartrecruitersDetailBudget: 3,
  workdayMaxListings: 60,
  smartrecruitersMaxListings: 100,
}

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// Canonical fields an adapter itself is responsible for (excludes
// first_seen_at/last_seen_at/status, which only the ingestion pipeline sets).
const ADAPTER_OWNED_FIELDS = ['title', 'company', 'description', 'location', 'workplace_type', 'employment_type', 'source', 'source_job_id', 'last_verified_at', 'source_metadata']

async function verify(adapter, args, label) {
  let out
  try {
    out = await adapter.fetchJobs(args)
  } catch (e) {
    console.error(`SKIP: ${label} — network/API call failed (${e.message}); not counted as a failure, since this test depends on third-party availability.`)
    return
  }
  // Greenhouse/Lever/Ashby return the jobs array; Workday and SmartRecruiters
  // (Release 17) return { jobs, meta } so the service can tell a complete pull
  // from a partial one. Accept both shapes.
  const jobs = Array.isArray(out) ? out : out?.jobs
  assert(Array.isArray(jobs) && jobs.length > 0, `${label} returns at least one real job`)
  if (!jobs.length) return
  const job = jobs[0]
  for (const field of ADAPTER_OWNED_FIELDS) {
    assert(job[field] !== undefined, `${label} job has canonical field "${field}"`)
  }
  assert(job.company === args.companyName, `${label} job carries the expected company name`)
  assert(['remote', 'hybrid', 'onsite', 'unspecified'].includes(job.workplace_type), `${label} job.workplace_type is a valid enum value, never a fabricated guess`)
  const legacy = toLegacySearchShape(job)
  assert(legacy.external_id === job.source_job_id, `${label} toLegacySearchShape bridges source_job_id -> external_id`)
  assert(legacy.title === job.title && legacy.company === job.company, `${label} toLegacySearchShape preserves title/company for the existing search pipeline`)
}

await verify(greenhouseAdapter, { sourceIdentifier: 'airbnb', companyName: 'Airbnb', careersUrl: 'https://careers.airbnb.com', domain: 'airbnb.com' }, 'Greenhouse/Airbnb')
await verify(leverAdapter, { sourceIdentifier: 'palantir', companyName: 'Palantir Technologies', careersUrl: 'https://www.palantir.com/careers', domain: 'palantir.com' }, 'Lever/Palantir')
await verify(ashbyAdapter, { sourceIdentifier: 'ramp', companyName: 'Ramp', careersUrl: 'https://ramp.com/careers', domain: 'ramp.com' }, 'Ashby/Ramp')

// Directive #2 Step 3 — the two new ATS platforms, verified live against
// real registry.json entries (Visa/Workday, ServiceNow/SmartRecruiters).
// workdayAdapter reads tenant/wd_shard/site_name off `company`, not off
// `sourceIdentifier` (a single slug can't address a Workday board) -- see
// workday.adapter.js's header for why.
await verify(workdayAdapter, {
  companyName: 'Visa Inc.',
  careersUrl: 'https://visa.wd5.myworkdayjobs.com/Visa',
  company: { tenant: 'visa', wd_shard: 'wd5', site_name: 'Visa' },
  ctx: { limits: POLITE_LIMITS },
}, 'Workday/Visa')
await verify(smartrecruitersAdapter, {
  sourceIdentifier: 'ServiceNow',
  companyName: 'ServiceNow',
  careersUrl: 'https://jobs.smartrecruiters.com/ServiceNow',
  ctx: { limits: POLITE_LIMITS },
}, 'SmartRecruiters/ServiceNow')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll company-source adapter live-verification assertions passed (or were skipped due to network).')
