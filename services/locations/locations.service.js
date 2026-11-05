// Round 8 — Global Location Engine.
//
// Deterministic, offline location dataset (derived from the MIT-licensed
// `country-state-city` package's data at build time — see
// scripts/generate-locations-data.js for provenance; the npm package itself
// is NOT a runtime dependency, only these generated JSON files are). No AI,
// no LLM, no paid geocoding API, no per-keystroke network call to a third
// party.
//
// Three tiers, deliberately split by where they may live AND by how they're
// loaded:
//  - countries.json (packages/locations/, ~13KB) and states.json
//    (packages/locations/, ~280KB): small enough to import statically below.
//    Webpack inlines a static JSON import straight into the compiled server
//    bundle at build time, so there is no separate file for a standalone
//    deployment to lose track of.
//  - cities.json (services/locations/data/, ~8.4MB, 148k rows): NEVER sent
//    to the client in full ("cities should be sufficient... rather than
//    unnecessarily loading millions of cities into the browser" — Round 8
//    spec, item 14) and too large to statically import without slowing the
//    build, so it's read from disk instead via a computed fs path — the
//    exact same shape as this repo's existing pdfkit standard-fonts asset
//    (see next.config.js), which is why it's paired with the matching
//    `outputFileTracingIncludes` entry there so a standalone deployment
//    actually ships the file next to the server instead of silently
//    dropping it.
import fs from 'fs'
import path from 'path'
import countriesData from '@/packages/locations/countries.json'
import statesData from '@/packages/locations/states.json'
// Nov 2026: only India, Australia, the UK and the UAE for now -- the picker offers just those (relative import: the rule itself is plain JS).
import { resolveRegionConfig, allowedCountryCodes } from '../jobs/sources/job-region-policy.js'

let _citiesCache = null
function loadCities() {
  if (_citiesCache) return _citiesCache
  const file = path.join(process.cwd(), 'services/locations/data/cities.json')
  const raw = fs.readFileSync(file, 'utf8')
  _citiesCache = JSON.parse(raw)
  return _citiesCache
}

function norm(s) { return String(s || '').trim().toLowerCase() }

// A name "word-starts" with the query if any of its whitespace/punctuation-
// separated words begins with it — e.g. "New York" word-starts with "york"
// (not just "new"), and "Port-au-Prince" word-starts with "au". This sits
// between a full prefix match and an anywhere-in-the-string substring match.
function wordStarts(name, query) {
  return norm(name).split(/[\s()'-]+/).some(w => w.startsWith(query))
}

export const locationsService = {
  /**
   * Cities for one country (optionally narrowed to one state/region),
   * optionally filtered by `q`. Pure in-memory array scan — no DB, no
   * network, deterministic, same result every time for the same inputs.
   *
   * Three-tier ranking (Round 8 follow-up — found live during acceptance
   * testing that a plain prefix/substring split let "Can" surface Canada
   * first but then immediately trail it with American Samoa, Central
   * African Republic, Dominican Republic and Vatican City — all of them
   * matching only because "can" appears mid-word): whole-name prefix
   * matches rank first, then matches where some WORD in the name starts
   * with the query, then everything else that merely contains it anywhere.
   * Substring matches are ranked last, never dropped — a search like "stan"
   * for Pakistan/Afghanistan/Kazakhstan still needs to work.
   */
  citiesFor({ countryCode, stateCode = null, q = '', limit = 50 }) {
    if (!countryCode) return []
    const cc = norm(countryCode).toUpperCase()
    const sc = stateCode ? norm(stateCode).toUpperCase() : null
    const query = norm(q)
    const all = loadCities()
    const scoped = []
    for (const c of all) {
      if (c.countryCode !== cc) continue
      if (sc && c.stateCode !== sc) continue
      scoped.push(c)
    }
    if (!query) return scoped.slice(0, limit)
    const starts = [], wordStart = [], rest = []
    for (const c of scoped) {
      const n = norm(c.name)
      if (n.startsWith(query)) starts.push(c)
      else if (wordStarts(c.name, query)) wordStart.push(c)
      else if (n.includes(query)) rest.push(c)
    }
    return [...starts, ...wordStart, ...rest].slice(0, limit)
  },

  // Exposed for a lightweight readiness/debug check — never a full dump.
  cityCount() { return loadCities().length },

  allCountries() { return countriesData },
  allStates() { return statesData },

  // Nov 2026: what the location picker offers (GET /api/locations/meta). With the region rule on (the default) only the allowed countries and
  // their states; with JOB_REGIONS=ALL everything, as before. allCountries()/allStates() above stay the whole dataset.
  offeredCountries(config = resolveRegionConfig()) {
    const codes = allowedCountryCodes(config)
    return codes ? countriesData.filter(c => codes.includes(c.code)) : countriesData
  },
  offeredStates(config = resolveRegionConfig()) {
    const codes = allowedCountryCodes(config)
    return codes ? statesData.filter(s => codes.includes(s.countryCode)) : statesData
  },
  isCountryOffered(countryCode, config = resolveRegionConfig()) {
    const codes = allowedCountryCodes(config)
    return !codes || codes.includes(norm(countryCode).toUpperCase())
  },
}
