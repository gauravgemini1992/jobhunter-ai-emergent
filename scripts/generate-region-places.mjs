#!/usr/bin/env node
// Nov 2026 (Release 23) -- builds services/jobs/region-places.generated.js: for every state, emirate or nation of the four countries NotCookedJobs offers
// (India, Australia, the UK, the UAE), the names of the places inside it, taken from the location picker's own data
// (services/locations/data/cities.json + packages/locations/states.json). A search for "New South Wales" or "Karnataka" is answered with them
// (services/jobs/place-match.js), so the places a person can pick and the places a search finds come from ONE list.
//
//   node scripts/generate-region-places.mjs            writes the file
//   node scripts/generate-region-places.mjs --check    exits 1 when the file is not what the data would produce (tests/jobs/search-country-places.mjs runs it)
//
// What goes in a list: every city name of the region, normalized (accents off, lower case, punctuation as spaces), its parts when the data file writes
// "Balapur, Akola district", and the name without the words the picker adds ("Bangalore Urban" -> "bangalore", "Abu Dhabi Municipality" -> "abu dhabi").
// What stays out: names under four letters (letters that are also words), more than four words (a search reads at most four at a time), and any name that
// is also the name of a foreign country, state or well-known city or a word that says "no place" ("Boston, Lincolnshire", "Portland", "city"): such a
// name would let a role of the other place in. Found by running the lists over 17,000 real role locations (Nov 2026), these stay out too:
//   * the name of one of the four countries ("India" is a place in the picker's Maharashtra list: every role "India" would have been a Maharashtra role) and the
//     name of ANOTHER state, emirate or nation (a village called "Victoria" must not make a Victoria search find a role in New South Wales);
//   * ordinary words and parts of an address (GENERIC_WORDS: "South", "East" and "Sector" are places in the data, "Sector 62, Noida" is not a role in Uttar Pradesh);
//   * a name that two or more regions of ONE country share (Kota is in three Indian states, Perth in two Australian ones): it belongs to none of them, unless it is
//     the famous one of that name (HOME_REGION), because a search for one state would otherwise bring in the roles of the other;
//   * a few small places whose name only gets in the way of a big one (DROP_FROM_REGION: Newcastle in County Down against Newcastle upon Tyne, Dwarka in
//     Gujarat against the Dwarka of Delhi that every board means).
//
// The data file has two quirks that are corrected here, not worked around later: it files the towns of Northern Ireland under "North Yorkshire"
// (NYK, Belfast among them), and for the UK it has cities only under England, Scotland, Wales and that bucket, so the UK's counties are not regions here.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { normalizePlace, stripPlaceQualifiers, COUNTRY_QUERY_NAMES } from '../services/jobs/place-names.js'
import { FOREIGN_COUNTRIES, FOREIGN_CITIES, FOREIGN_PHRASES, US_STATE_NAMES, CA_PROVINCE_NAMES, NEUTRAL_WORDS } from '../services/jobs/sources/job-region-places.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const OUTPUT_PATH = path.join(root, 'services', 'jobs', 'region-places.generated.js')
const CITIES_PATH = path.join(root, 'services', 'locations', 'data', 'cities.json')
const STATES_PATH = path.join(root, 'packages', 'locations', 'states.json')

const COUNTRIES = ['IN', 'AU', 'AE', 'GB']
const GB_NATIONS = new Set(['ENG', 'SCT', 'WLS', 'NIR'])
const STATE_FIX = { 'GB:NYK': 'NIR' }
const MIN_LENGTH = 4
const MAX_WORDS = 4

// Words that are ordinary words or parts of an address, but also names of places in the picker's data (a hamlet called "Page", a district called "South").
export const GENERIC_WORDS = Object.freeze([
  'east', 'north', 'south', 'west', 'central', 'sector', 'mandal', 'nagar', 'fort', 'manor', 'banks', 'grange', 'abbey', 'bridge', 'bury', 'church', 'ford', 'mere',
  'pool', 'rock', 'stone', 'street', 'wells', 'wick', 'valley', 'page', 'than', 'send', 'success', 'over', 'light', 'hook',
])

// A name two or more regions of one country share goes to the region everybody means, and is dropped from the others. 'IN:RJ' = the state's code in the data file.
export const HOME_REGION = Object.freeze({
  kota: 'IN:RJ', jodhpur: 'IN:RJ', udaipur: 'IN:RJ', pali: 'IN:RJ', srinagar: 'IN:JK', katra: 'IN:JK', nizamabad: 'IN:TG', raipur: 'IN:CT', bilaspur: 'IN:CT',
  aurangabad: 'IN:MH', kharagpur: 'IN:WB', gorakhpur: 'IN:UP', hajipur: 'IN:BR', manali: 'IN:HP', hamirpur: 'IN:HP', ramgarh: 'IN:JH', patan: 'IN:GJ', sirsa: 'IN:HR',
  richmond: 'AU:VIC', brighton: 'AU:VIC', perth: 'AU:WA', penrith: 'AU:NSW', blackburn: 'GB:ENG', newport: 'GB:WLS',
})

// A small place whose name only gets in the way of a bigger one: dropped from that region's list.
export const DROP_FROM_REGION = Object.freeze({
  'GB:NIR': ['newcastle'], // Newcastle upon Tyne (England) is the one job boards mean
  'IN:GJ': ['dwarka'], // Dwarka in Delhi is the one boards mean ("Dwarka, New Delhi" is not a Gujarat role); a role in Dwarka, Gujarat names Gujarat
})

function dropSet() {
  const drop = new Set(NEUTRAL_WORDS.map(normalizePlace))
  for (const names of Object.values(FOREIGN_COUNTRIES)) for (const n of names) drop.add(normalizePlace(n))
  for (const names of Object.values(FOREIGN_CITIES)) for (const n of names) drop.add(normalizePlace(n))
  for (const n of [...US_STATE_NAMES, ...CA_PROVINCE_NAMES]) drop.add(normalizePlace(n))
  for (const [n] of FOREIGN_PHRASES) drop.add(normalizePlace(n))
  return drop
}

/** The text of services/jobs/region-places.generated.js for the data on disk. */
export function buildSource({ citiesPath = CITIES_PATH, statesPath = STATES_PATH } = {}) {
  const cities = JSON.parse(fs.readFileSync(citiesPath, 'utf8'))
  const states = JSON.parse(fs.readFileSync(statesPath, 'utf8'))
  const drop = dropSet()
  const regions = new Map() // 'IN:KA' -> { country, code, name, names: Set }
  for (const s of states) {
    if (!COUNTRIES.includes(s.countryCode)) continue
    if (s.countryCode === 'GB' && !GB_NATIONS.has(s.code)) continue
    regions.set(`${s.countryCode}:${s.code}`, { country: s.countryCode, code: s.code, name: s.name, names: new Set() })
  }
  for (const n of GENERIC_WORDS) drop.add(normalizePlace(n))
  for (const names of Object.values(COUNTRY_QUERY_NAMES)) for (const n of names) drop.add(normalizePlace(n))
  for (const [key, region] of regions) region.key = key
  const regionNameOwner = new Map([...regions.values()].map(r => [normalizePlace(r.name), r.key])) // "victoria" -> 'AU:VIC'
  for (const [name, key] of Object.entries(HOME_REGION)) if (!regions.has(key)) throw new Error(`HOME_REGION: ${name} names a region that is not in the data (${key})`)
  for (const key of Object.keys(DROP_FROM_REGION)) if (!regions.has(key)) throw new Error(`DROP_FROM_REGION: ${key} is not a region in the data`)
  const keep = (text, region) => {
    const n = normalizePlace(text)
    if (n.length < MIN_LENGTH || n.split(' ').length > MAX_WORDS || /^\d+$/.test(n) || drop.has(n)) return ''
    const owner = regionNameOwner.get(n)
    if (owner && owner !== region.key) return '' // the name of another state, emirate or nation
    if ((DROP_FROM_REGION[region.key] || []).includes(n)) return ''
    return n
  }
  for (const c of cities) {
    if (!COUNTRIES.includes(c.countryCode)) continue
    const region = regions.get(`${c.countryCode}:${STATE_FIX[`${c.countryCode}:${c.stateCode}`] || c.stateCode}`)
    if (!region) continue
    const raw = String(c.name || '')
    for (const text of [raw, stripPlaceQualifiers(raw), ...raw.split(',')]) {
      const n = keep(text, region)
      if (n) region.names.add(n)
    }
  }
  // A name that two or more regions of one country share goes to the home region of that name, if it has one, and to none otherwise.
  for (const country of COUNTRIES) {
    const owners = new Map() // name -> [regions of this country that hold it]
    for (const region of regions.values()) if (region.country === country) for (const n of region.names) { if (!owners.has(n)) owners.set(n, []); owners.get(n).push(region) }
    for (const [n, holders] of owners) {
      if (holders.length < 2) continue
      const home = HOME_REGION[n]
      for (const region of holders) if (region.key !== home) region.names.delete(n)
    }
  }
  // A fixed order that does not depend on the language of the machine (localeCompare sorts "Ch" after "H" in Czech and Slovak, which made --check fail there).
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  const rows = [...regions.values()]
    .sort((a, b) => COUNTRIES.indexOf(a.country) - COUNTRIES.indexOf(b.country) || byText(a.name, b.name) || byText(a.code, b.code))
    .map(r => `  [${JSON.stringify(r.country)}, ${JSON.stringify(r.code)}, ${JSON.stringify(r.name)}, ${JSON.stringify([...r.names].sort().join('|'))}],`)
  const placeCount = [...regions.values()].reduce((n, r) => n + r.names.size, 0)
  return `// AUTO-GENERATED by scripts/generate-region-places.mjs -- do not edit by hand (npm run generate:region-places; tests/jobs/search-country-places.mjs checks it is current).
// The places inside every state, emirate or nation of India, Australia, the UK and the UAE, from the location picker's own data
// (services/locations/data/cities.json, packages/locations/states.json): ${regions.size} regions, ${placeCount} place names.
// One row per region: [country, the state's code in the data file, the name the picker shows, the place names, normalized, separated by "|"].
// services/jobs/place-match.js reads this when a search asks for a state or a nation ("New South Wales", "Karnataka", "England").
export const REGION_PLACES = Object.freeze([
${rows.join('\n')}
])
`
}

function main() {
  const source = buildSource()
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(OUTPUT_PATH) ? fs.readFileSync(OUTPUT_PATH, 'utf8') : ''
    if (current !== source) { console.error(`${path.relative(root, OUTPUT_PATH)} is not what the location data produces: run  node scripts/generate-region-places.mjs`); process.exit(1) }
    console.log(`${path.relative(root, OUTPUT_PATH)} is current`)
    return
  }
  fs.writeFileSync(OUTPUT_PATH, source)
  console.log(`wrote ${path.relative(root, OUTPUT_PATH)} (${(source.length / 1024).toFixed(0)} KB)`)
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main()
