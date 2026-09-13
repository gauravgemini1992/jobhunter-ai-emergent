#!/usr/bin/env node
// Sept 2026 — Directive #2 Step 3, Part 10: Company Career Guides metadata
// mismatch fix. The /company page's headline count ("N+ Company Career
// Guides") had drifted from the real registry twice before this test existed
// (metadata claimed "200+" while the real COMPANIES array held 98 entries;
// the body copy separately said "90+", also stale). This test guards against
// that regression class in two ways: (1) a content-quality floor -- the
// registry must genuinely contain at least 200 real companies, matching the
// Step 3 "prefer expanding the registry over just fixing the label" choice
// -- and (2) a structural check that app/company/page.jsx derives its
// displayed count FROM services/seo/taxonomy.js at build time (via
// COMPANY_COUNT_FLOOR = Math.floor(COMPANIES.length / 10) * 10) rather than
// hardcoding a number that can silently go stale again.
//
// Deliberately zero network calls. Run with: node tests/seo/company-taxonomy.mjs

import fs from 'fs'
import path from 'path'
import { COMPANIES } from '../../services/seo/taxonomy.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// -- Content-quality floor (point 10, "Prefer B": actually grow the registry) --
assert(Array.isArray(COMPANIES) && COMPANIES.length >= 200,
  `services/seo/taxonomy.js's COMPANIES registry has genuinely grown to 200+ real companies (currently ${COMPANIES.length}), not just a relabeled claim`)

// -- Per-entry shape --
const REQUIRED_FIELDS = ['slug', 'name', 'hq', 'industry', 'logo']
const seenSlugs = new Set()
const seenNames = new Map() // lowercased name -> first slug seen, to catch near-duplicate padding (e.g. "ServiceNow" + "ServiceNow EMEA")

for (const c of COMPANIES) {
  const label = c.name || c.slug || '(unnamed entry)'
  for (const field of REQUIRED_FIELDS) {
    assert(typeof c[field] === 'string' && c[field].length > 0, `${label}: "${field}" is a non-empty string`)
  }
  assert(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.slug || ''), `${label}: slug "${c.slug}" is lowercase, hyphenated, URL-safe`)
  assert(/^https?:\/\//.test(c.logo || ''), `${label}: logo "${c.logo}" is a real URL, not a placeholder path`)

  assert(!seenSlugs.has(c.slug), `${label}: slug "${c.slug}" is unique (duplicate slugs silently collide at /company/[slug])`)
  seenSlugs.add(c.slug)

  const nameKey = (c.name || '').toLowerCase().trim()
  const priorSlug = seenNames.get(nameKey)
  assert(!priorSlug, `${label}: company name is not a near-duplicate of an existing entry${priorSlug ? ` (found existing slug "${priorSlug}")` : ''} -- guards against artificially padding the count by splitting one real company into multiple guide entries`)
  if (!priorSlug) seenNames.set(nameKey, c.slug)
}

// -- Structural check: app/company/page.jsx must derive its displayed count
// from COMPANIES.length, never a hardcoded literal, so this exact bug class
// (title says one stale number, body copy says a different stale number)
// cannot silently reoccur as the registry keeps growing (50 -> 100 -> 250 ->
// 500+, per point 9's stated trajectory).
const pagePath = path.join(process.cwd(), 'app/company/page.jsx')
const pageSrc = fs.readFileSync(pagePath, 'utf8')

assert(/COMPANY_COUNT_FLOOR\s*=\s*Math\.floor\(COMPANIES\.length\s*\/\s*10\)\s*\*\s*10/.test(pageSrc),
  'app/company/page.jsx computes its displayed count from COMPANIES.length (never a hardcoded literal)')
assert(/title:\s*`\$\{COMPANY_COUNT_FLOOR\}\+/.test(pageSrc),
  'the page <title> metadata interpolates COMPANY_COUNT_FLOOR, not a hardcoded "200+"/"90+"/etc. string')
assert(/\{COMPANY_COUNT_FLOOR\}\+ top companies globally/.test(pageSrc),
  'the visible body copy interpolates the SAME COMPANY_COUNT_FLOOR the title uses, so the two can never drift apart again')
assert(!/90\+ top companies/.test(pageSrc), 'the old stale "90+" literal is gone from the page source')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log(`\nAll company-taxonomy assertions passed. ${COMPANIES.length} real companies, displayed floor = ${Math.floor(COMPANIES.length / 10) * 10}+.`)
