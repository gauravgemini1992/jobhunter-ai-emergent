#!/usr/bin/env node
// Round 8 — Global Location Engine data generator.
//
// One-time (re-runnable) build script. Reads the MIT-licensed
// `country-state-city` npm package's bundled dataset and writes three plain
// JSON files this repo actually ships/serves — the npm package itself is
// NOT a runtime dependency of the app, only these generated files are, so
// there is nothing to install or fetch at request time.
//
// No AI, no LLM, no paid geocoding API — this is a static, deterministic
// dataset. Re-run this script (`npm install country-state-city --no-save`
// first, if it's not already present) any time the underlying dataset
// needs refreshing.
//
// Usage: node scripts/generate-locations-data.js
const fs = require('fs')
const path = require('path')

let CSC
try {
  CSC = require('country-state-city')
} catch {
  console.error('country-state-city is not installed. Run: npm install country-state-city --no-save')
  process.exit(1)
}
const { Country, State, City } = CSC

const countries = Country.getAllCountries().map(c => ({
  code: c.isoCode,
  name: c.name,
  flag: c.flag || null,
}))

const states = State.getAllStates().map(s => ({
  code: s.isoCode,
  name: s.name,
  countryCode: s.countryCode,
}))

const cities = City.getAllCities().map(c => ({
  name: c.name,
  countryCode: c.countryCode,
  stateCode: c.stateCode || null,
}))

const root = path.join(__dirname, '..')
fs.writeFileSync(path.join(root, 'packages/locations/countries.json'), JSON.stringify(countries))
fs.writeFileSync(path.join(root, 'packages/locations/states.json'), JSON.stringify(states))
fs.writeFileSync(path.join(root, 'services/locations/data/cities.json'), JSON.stringify(cities))

console.log(`Wrote ${countries.length} countries, ${states.length} states/provinces, ${cities.length} cities.`)
