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

let _citiesCache = null
function loadCities() {
  if (_citiesCache) return _citiesCache
  const file = path.join(process.cwd(), 'services/locations/data/cities.json')
  const raw = fs.readFileSync(file, 'utf8')
  _citiesCache = JSON.parse(raw)
  return _citiesCache
}

function norm(s) { return String(s || '').trim().toLowerCase() }

export const locationsService = {
  /**
   * Cities for one country (optionally narrowed to one state/region),
   * optionally prefix/substring-filtered by `q`. Pure in-memory array scan
   * — no DB, no network, deterministic, same result every time for the
   * same inputs.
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
    // Prefix matches first (what the user is most likely typing toward),
    // then substring matches, both case-insensitive.
    const starts = [], contains = []
    for (const c of scoped) {
      const n = norm(c.name)
      if (n.startsWith(query)) starts.push(c)
      else if (n.includes(query)) contains.push(c)
    }
    return [...starts, ...contains].slice(0, limit)
  },

  // Exposed for a lightweight readiness/debug check — never a full dump.
  cityCount() { return loadCities().length },

  allCountries() { return countriesData },
  allStates() { return statesData },
}
