#!/usr/bin/env node
// Sept 2026 — Directive #2 Step 3: static schema/consistency validation for
// services/jobs/sources/registry.json. Deliberately NO network calls here
// (that's tests/jobs/company-source-adapters.mjs's job) — this only checks
// that the data file itself is internally consistent and matches the shape
// company-source.service.js actually depends on, so a bad hand-edit to
// registry.json fails fast in CI instead of surfacing as a silent
// "no_adapter" or a broken dedup key in production.
//
// Run with: node tests/jobs/company-source-registry.mjs

import fs from 'fs'
import path from 'path'
import { ADAPTER_NAMES } from '../../services/jobs/sources/company-source.service.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const registryPath = path.join(process.cwd(), 'services/jobs/sources/registry.json')
const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'))
const companies = registry.companies

assert(typeof registry.schema_version === 'number' && registry.schema_version >= 2, 'registry.json declares a schema_version (>= 2, the Directive #2 Step 3 schema)')
assert(Array.isArray(companies) && companies.length >= 66, `registry.json has grown from the pre-Step-3 baseline of 13 companies (currently ${companies.length}) -- expansion is real, not just claimed`)

const seenKeys = new Set()
const REQUIRED_STRING_FIELDS = ['company', 'domain', 'careers_url', 'ats_provider', 'source_type', 'source_identifier', 'ingestion_adapter', 'country', 'industry']

for (const c of companies) {
  const label = c.company || '(unnamed entry)'
  for (const field of REQUIRED_STRING_FIELDS) {
    assert(typeof c[field] === 'string' && c[field].length > 0, `${label}: "${field}" is a non-empty string`)
  }
  assert(typeof c.enabled === 'boolean', `${label}: "enabled" is a boolean, never left undefined`)
  assert(typeof c.startup === 'boolean', `${label}: "startup" is a boolean (Part 6 schema)`)
  assert(c.fortune500 === null || (typeof c.fortune500 === 'object' && typeof c.fortune500.verified === 'boolean' && typeof c.fortune500.rank_source === 'string'),
    `${label}: "fortune500" is either null or a real {verified, rank_source} citation -- never a bare true/false guess`)
  if (c.fortune500?.verified) {
    assert(c.fortune500.rank_source.length > 10, `${label}: a verified fortune500 claim carries an actual citation string, not a placeholder`)
  }

  // Every ENABLED company must point at a real, dispatchable adapter --
  // otherwise it silently no-ops in production (ingestOne()'s "no_adapter"
  // branch) despite claiming to be active.
  if (c.enabled) {
    assert(ADAPTER_NAMES.includes(c.ingestion_adapter), `${label}: enabled company's "ingestion_adapter" ("${c.ingestion_adapter}") is one of the adapters actually implemented (${ADAPTER_NAMES.join(', ')})`)
  }

  // Workday specifically needs three extra fields no other adapter uses --
  // a plain source_identifier string can't carry a tenant+shard+site triple.
  if (c.ats_provider === 'workday') {
    assert(typeof c.tenant === 'string' && c.tenant.length > 0, `${label}: workday entry has a "tenant"`)
    assert(typeof c.wd_shard === 'string' && /^wd\d+$/.test(c.wd_shard), `${label}: workday entry has a valid "wd_shard" (e.g. "wd5")`)
    assert(typeof c.site_name === 'string' && c.site_name.length > 0, `${label}: workday entry has a "site_name"`)
  }

  const key = `${c.ats_provider}:${c.source_identifier}`
  assert(!seenKeys.has(key), `${label}: (ats_provider, source_identifier) key "${key}" is unique -- the sync-state collection is keyed on exactly this pair, so a duplicate would silently merge two companies' sync history`)
  seenKeys.add(key)
}

// Fortune 500 honesty check (Directive #2 Step 3, point 9): never claim
// blanket "Fortune 500 coverage" -- but real, cited coverage should exist
// and grow, not stay permanently at zero either.
const fortune500Count = companies.filter(c => c.fortune500?.verified).length
assert(fortune500Count > 0, `at least one company carries a real, cited Fortune 500 verification (found: ${fortune500Count})`)
assert(fortune500Count < companies.length, 'not EVERY company is claimed Fortune 500 -- a healthy mix of verified-large and verified-smaller employers, never inflated')

// Adapter diversity (point 1/2/4): the registry must genuinely span more
// than the original 3 ATS platforms after Step 3, not just grow within them.
const byAdapter = {}
for (const c of companies) byAdapter[c.ats_provider] = (byAdapter[c.ats_provider] || 0) + 1
assert(Object.keys(byAdapter).length >= 5, `registry spans at least 5 distinct ATS platforms after Step 3 (found: ${Object.keys(byAdapter).join(', ')})`)
assert((byAdapter.workday || 0) > 0, 'at least one real workday company is registered')
assert((byAdapter.smartrecruiters || 0) > 0, 'at least one real smartrecruiters company is registered')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log(`\nAll company-source-registry assertions passed. ${companies.length} companies across ${Object.keys(byAdapter).length} ATS platforms: ${JSON.stringify(byAdapter)}`)
