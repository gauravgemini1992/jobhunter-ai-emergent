#!/usr/bin/env node
// Round 23 — regression guard for the Global Location Engine (Round 8)
// dataset and its search ranking, per the comprehensive audit's Part 2
// test matrix. Reads the REAL production dataset files directly (the
// exact same countries.json/states.json/cities.json that
// services/locations/locations.service.js and packages/ui/jobs/
// LocationPicker.jsx load) so a future regeneration of the dataset
// (scripts/generate-locations-data.js) that drops or renames one of these
// specific, previously-verified paths is caught here.
//
// Deliberately dependency-free — no Next.js "@/" module alias resolution
// (locations.service.js needs the webpack/Next bundler for that), no
// network, no DB — same constraint scripts/smoke-test-ai-routing.mjs
// documents for the same reason: it must run under plain `node`. The
// three-tier ranking (whole-name prefix / word-start / substring) is
// mirrored here from services/locations/locations.service.js and
// packages/ui/jobs/LocationPicker.jsx, where it is implemented twice
// identically — if this test's copy and either production copy ever
// diverge, update all three together.
//
// Run with: node tests/locations/location-data-integrity.mjs

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.join(__dirname, '..', '..')

const countries = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/locations/countries.json'), 'utf8'))
const states = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/locations/states.json'), 'utf8'))
const cities = JSON.parse(fs.readFileSync(path.join(repoRoot, 'services/locations/data/cities.json'), 'utf8'))

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

function norm(s) { return String(s || '').trim().toLowerCase() }
function wordStarts(name, query) { return norm(name).split(/[\s()'-]+/).some(w => w.startsWith(query)) }
function rankByQuery(items, query, nameOf) {
  const starts = [], wordStart = [], rest = []
  for (const item of items) {
    const n = norm(nameOf(item))
    if (n.startsWith(query)) starts.push(item)
    else if (wordStarts(nameOf(item), query)) wordStart.push(item)
    else rest.push(item)
  }
  return [...starts, ...wordStart, ...rest]
}
// Mirrors locationsService.citiesFor()'s scoping + ranking exactly.
function citiesFor({ countryCode, stateCode = null, q = '' }) {
  const cc = norm(countryCode).toUpperCase()
  const sc = stateCode ? norm(stateCode).toUpperCase() : null
  const query = norm(q)
  const scoped = cities.filter(c => c.countryCode === cc && (!sc || c.stateCode === sc))
  if (!query) return scoped
  const starts = [], wordStart = [], rest = []
  for (const c of scoped) {
    const n = norm(c.name)
    if (n.startsWith(query)) starts.push(c)
    else if (wordStarts(c.name, query)) wordStart.push(c)
    else if (n.includes(query)) rest.push(c)
  }
  return [...starts, ...wordStart, ...rest]
}

function findCountry(name) { return countries.find(c => c.name === name) }
function findState(countryCode, name) { return states.find(s => s.countryCode === countryCode && s.name === name) }

// ---- Hierarchy: Worldwide / Remote are UI-only pseudo-nodes (see
// LocationPicker.jsx ROOT_OPTIONS), not dataset entries — nothing to check
// against the dataset for those two. This test covers the real
// Country -> State -> City tiers, which regenerate from
// scripts/generate-locations-data.js and can silently drop entries.

const REQUIRED_PATHS = [
  { country: 'India', state: 'Karnataka', city: 'Bengaluru' },
  { country: 'India', state: 'Maharashtra', city: 'Mumbai' },
  { country: 'United States', state: 'California', city: 'San Francisco' },
  { country: 'Canada', state: 'Ontario', city: 'Toronto' },
  { country: 'Australia', state: 'New South Wales', city: 'Sydney' },
  { country: 'United Kingdom', state: 'England', city: 'London' },
]

for (const { country, state, city } of REQUIRED_PATHS) {
  const c = findCountry(country)
  assert(!!c, `country dataset contains "${country}"`)
  if (!c) continue
  const s = findState(c.code, state)
  assert(!!s, `"${country}" has a state/province named "${state}"`)
  if (!s) continue
  const cityMatches = citiesFor({ countryCode: c.code, stateCode: s.code, q: city })
  assert(cityMatches.some(x => x.name === city), `${country} -> ${state} -> "${city}" exists in cities.json`)
  assert(cityMatches[0]?.name === city, `"${city}" ranks first when searched within ${country} -> ${state}`)
}

// ---- Typeahead prioritization: typing "I" and "Ind" (Part 2) ----
const qI = 'i'
const filteredI = countries.filter(c => norm(c.name).includes(qI))
const rankedI = rankByQuery(filteredI, qI, c => c.name)
const topPrefixI = rankedI.filter(c => norm(c.name).startsWith(qI)).map(c => c.name)
const expectedI = ['Iceland', 'India', 'Indonesia', 'Iran', 'Iraq', 'Ireland', 'Israel', 'Italy']
assert(
  expectedI.every(name => topPrefixI.includes(name)),
  'typing "I" surfaces India, Indonesia, Iceland, Iran, Iraq, Ireland, Israel, Italy in the whole-name-prefix tier'
)
assert(
  rankedI.slice(0, expectedI.length).every(c => norm(c.name).startsWith(qI)),
  'typing "I" ranks every whole-name-prefix match ahead of any mid-word/other match'
)

const qInd = 'ind'
const filteredInd = countries.filter(c => norm(c.name).includes(qInd))
const rankedInd = rankByQuery(filteredInd, qInd, c => c.name)
assert(rankedInd[0]?.name === 'India', 'typing "Ind" ranks India first')
assert(rankedInd[1]?.name === 'Indonesia', 'typing "Ind" ranks Indonesia second')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll location-data-integrity assertions passed.')
