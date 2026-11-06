// Nov 2026 (Release 23) -- the place test of the Jobs page: which roles does a search for a PLACE find?
//
// THE DEFECT THIS FIXES (measured 6 Nov 2026). The Jobs page sends the place a person picked as plain text ("United Kingdom", "New South Wales", "Dubai",
// "Bangalore Urban") and the search kept a role only when that text, or one of a few other names of it, stood in the role's own location text. So:
//   * the UK found "London, UK" and missed "London", "Manchester", "Edinburgh, Scotland", "Cardiff" -- 3 of the 280 places the region rule knows;
//   * the UAE found only the words "United Arab Emirates" -- 1 of 47 -- and Australia 5 of 85, India 70 of 329;
//   * a state found only texts that held its own name, and a picker city written with a qualifier ("Cochin", "City of London") found nothing.
// Those are exactly the four countries the site offers, so a visitor who picked the UK, the UAE or Australia saw almost nothing although the roles were stored.
//
// THE RULE NOW. One place, one question, three ways to ask it:
//   COUNTRY ("United Kingdom", "UK", "India" ...): a role is found when the region rule (sources/job-region-policy.js placeCountries()) reads its location
//     text as a place of that country. That is the rule that already decides which roles the site keeps, so a search and the store can never disagree
//     about where "Sydney, NSW", "Perth, WA" or "London" is -- and it tells "London, Ontario" and "Birmingham, AL" from the real ones.
//   STATE / EMIRATE / NATION ("New South Wales", "Karnataka", "Abu Dhabi Emirate", "England" ...): the text names the place or one of its other names
//     (NSW, Orissa), or it is read as a place of that country AND names a place inside it. The places inside come from the location picker's own data
//     (region-places.generated.js), so the places a person can pick and the places a search finds come from ONE list.
//   CITY, or anything else ("Bengaluru", "Cochin", "City of London", "Pune"): the text names the place or another name of it ("Bangalore"), the picker's
//     qualifier is taken off ("Bangalore Urban" is Bangalore), and the districts a board names instead of the city count (Whitefield, DIFC). When the region
//     rule knows the place it also has to read the text as that country ("London, Ontario" is not London); a place nobody knows is the plain whole-word test.
// Nothing here changes what is STORED or what the region rule keeps; it only decides which of the kept roles a search for a place returns.
import { REGION_CODES } from './sources/job-region-places.js'
import { placeCountries } from './sources/job-region-policy.js'
import { REGION_PLACES } from './region-places.generated.js'
import { normalizePlace, stripPlaceQualifiers, INDIA_PLACES, COUNTRY_QUERY_NAMES, PLACE_NAMES, PLACES_INSIDE, REGION_NAME_ALIASES, STREET_WORDS } from './place-names.js'

export { normalizePlace, stripPlaceQualifiers }

// The tables of place-names.js are plain objects, so a place called "constructor" (a typed search, or a link a stranger made up) would find a function where a list
// belongs. Only a name the table really holds is looked up.
const listOf = (table, key) => (Object.hasOwn(table, key) ? table[key] : [])
const STREET = new Set(STREET_WORDS)
const nextWord = (padded, from) => { const end = padded.indexOf(' ', from); return end === -1 ? '' : padded.slice(from, end) }

/**
 * The countries (of India, Australia, the UK and the UAE) a role's location text names, as a comma-separated string: "GB", "IN,GB" ("London; Bengaluru"),
 * "" when it names none ("Remote", "Anywhere", "London, Ontario", "Austin, TX"). Read from the text as the board wrote it -- pass the ORIGINAL text, not a
 * lower-cased copy (a copy cannot tell "Perth, WA" from "Tacoma, WA"). Independent of the JOB_REGIONS setting: that decides what is stored, not what a
 * visitor can ask for. Remembered per text.
 */
export const placeCountryCodes = placeCountries

const MAX_WORDS = 4 // the longest place name a text is read for (the region data holds nothing longer)

// ---------------------------------------------------------------------------------------------------- a country
const COUNTRY_BY_NAME = new Map()
for (const code of REGION_CODES) for (const name of COUNTRY_QUERY_NAMES[code] || []) COUNTRY_BY_NAME.set(normalizePlace(name), code)

/** 'IN' | 'AU' | 'GB' | 'AE' when `place` is the name of one of the four countries (UK, GB, Great Britain ... ), else null. A city, a state or another country is null. */
export function countryOfPlace(place) {
  const q = normalizePlace(place)
  return q ? COUNTRY_BY_NAME.get(q) || null : null
}

// What a text may say for a country when it is read WITHOUT the region rule (the lower-cased text alone, the way search-helpers.js was called before Release 23).
const COUNTRY_TEXT_NAMES = {
  IN: INDIA_PLACES,
  AU: ['australia'],
  GB: ['united kingdom', 'uk', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland'],
  AE: ['united arab emirates', 'uae'],
}

// ---------------------------------------------------------------------------------------------------- the states and nations of the picker's data
const hasName = (raw, name) => raw === name || raw.startsWith(`${name}|`) || raw.endsWith(`|${name}`) || raw.includes(`|${name}|`)
let regionIndex = null
function regions() {
  if (regionIndex) return regionIndex
  const list = REGION_PLACES.map(([country, code, name, raw]) => ({ id: `${country}-${code}`, country, code, name, key: normalizePlace(name), raw, set: null }))
  const byKey = new Map(list.map(r => [r.key, r]))
  for (const r of list) {
    for (const alias of listOf(REGION_NAME_ALIASES, r.key)) {
      const a = normalizePlace(alias)
      // an alias that is also a CITY of the data ("sharjah", "canberra", "new delhi") stays a city: asking for it is not asking for the whole state
      if (a && !byKey.has(a) && !hasName(r.raw, a)) byKey.set(a, r)
    }
  }
  regionIndex = { list, byKey }
  return regionIndex
}

/** The countries whose picker data holds a place of this (normalized) name. */
function datasetCountries(name) {
  const found = new Set()
  for (const r of regions().list) if (!found.has(r.country) && hasName(r.raw, name)) found.add(r.country)
  return found
}

function regionPlaces(region) {
  if (region.set) return region.set
  const set = new Set(region.raw ? region.raw.split('|') : [])
  for (const group of PLACE_NAMES) { // "Trichy" for Tiruchirappalli, "Bhubaneshwar" for Bhubaneswar: any name of a place in the list is every name of it
    const names = group.map(normalizePlace)
    if (names.some(n => set.has(n))) for (const n of names) set.add(n)
  }
  region.set = set
  return set
}

/** `padded` = " words of the text ", normalized. true when some run of 1..4 of its words is a place of the region (a run followed by "Road" or "Street" is a street). */
function placeInRegion(padded, region) {
  const set = regionPlaces(region)
  if (!set.size) return false
  const words = padded.trim().split(' ')
  for (let i = 0; i < words.length; i++) {
    let phrase = ''
    for (let n = 0; n < MAX_WORDS && i + n < words.length; n++) {
      phrase = n === 0 ? words[i] : `${phrase} ${words[i + n]}`
      if (set.has(phrase) && !STREET.has(words[i + n + 1] || '')) return true
    }
  }
  return false
}

// ---------------------------------------------------------------------------------------------------- what a search for one place is made of
const pad = term => ` ${term} `
const EMPTY_SPEC = Object.freeze({ empty: true, country: null, region: null, gate: [], terms: [], textTerms: [], needsCodes: false })
const hintCode = hint => COUNTRY_BY_NAME.get(normalizePlace(hint)) || null
const knownPlace = name => placeCountries(name) !== '' || datasetCountries(name).size > 0

const specs = new Map()
const SPEC_LIMIT = 300

// "Stratford-upon-Avon" is "Stratford-on-Avon" on half the boards, "Burton-on-Trent" "Burton upon Trent" on the other half.
const variantsOf = name => {
  const out = []
  if (name.includes(' upon ')) out.push(name.split(' upon ').join(' on '))
  if (name.includes(' on ')) out.push(name.split(' on ').join(' upon '))
  return out
}
// "Perth and Kinross" is a council area the picker lists as one name; a board writes Perth, or Kinross. Each part of an "A and B" name is a name of the place
// when it is a word of its own (four letters or more, and not only "north", "county", "island" ...).
const PART_STOP = new Set(['north', 'south', 'east', 'west', 'central', 'upper', 'lower', 'inner', 'outer', 'greater', 'great', 'little', 'royal', 'city', 'county', 'council', 'borough', 'district', 'island', 'islands', 'coast', 'valley', 'valleys', 'upon', 'with', 'the'])
const andParts = name => {
  if (!name.includes(' and ')) return []
  const out = []
  for (const part of name.split(' and ')) {
    const p = stripPlaceQualifiers(part)
    if (p.length >= 4 && p.split(' ').some(w => !PART_STOP.has(w))) out.push(p)
  }
  return out
}

function buildSpec(place, hint) {
  const q = normalizePlace(place)
  if (!q) return EMPTY_SPEC
  const country = COUNTRY_BY_NAME.get(q)
  if (country) return Object.freeze({ empty: false, country, region: null, gate: [], terms: [], textTerms: COUNTRY_TEXT_NAMES[country].map(normalizePlace).map(pad), needsCodes: true })

  const region = regions().byKey.get(q) || null
  const names = new Set([q])
  const stripped = stripPlaceQualifiers(place) // "Bangalore Urban" -> "bangalore": only when what is left is a place somebody knows ("welwyn garden" is not)
  if (stripped && stripped !== q && knownPlace(stripped)) names.add(stripped)
  const shortAliases = new Set() // "wa", "sa", "nt": fine beside a text read as Australian, never on their own
  if (region) {
    names.add(region.key)
    for (const alias of listOf(REGION_NAME_ALIASES, region.key)) { const a = normalizePlace(alias); names.add(a); if (a.length <= 3) shortAliases.add(a) }
  }
  for (const n of [...names]) { for (const v of variantsOf(n)) names.add(v); for (const p of andParts(n)) names.add(p) }
  for (const group of PLACE_NAMES) { // other names of the same place
    const members = group.map(normalizePlace)
    if (members.some(m => names.has(m))) for (const m of members) names.add(m)
  }
  // The countries the place ITSELF reads as: its own name (and the state it is). Another name of it never widens that -- "Newcastle upon Tyne" is a UK place although
  // "Newcastle" alone is read as the Australian one. A place whose own name says nothing is asked of the picker's data below.
  const own = new Set(region ? [region.country] : [])
  for (const n of [q, stripped]) for (const code of placeCountries(n).split(',')) if (code) own.add(code)
  const hinted = hintCode(hint)
  let gate
  if (hinted) gate = [hinted] // the picker said which country (the Jobs page always sends it with a state or a city): "Perth" under Australia is not Perth in Scotland, and Newcastle under the UK is not Newcastle in New South Wales, whatever the lists below hold
  else if (own.size) gate = [...own]
  else { const data = new Set(); for (const n of names) for (const code of datasetCountries(n)) data.add(code); gate = [...data] } // a place only the picker's data knows
  const inside = new Set()
  for (const n of names) for (const p of listOf(PLACES_INSIDE, n)) inside.add(normalizePlace(p))
  // A state or an emirate also takes what a board names instead of its big cities ("Madhapur" is Hyderabad, so a Telangana role): one step further in.
  if (region) for (const p of [...inside]) for (const d of listOf(PLACES_INSIDE, p)) inside.add(normalizePlace(d))
  const all = [...new Set([...names, ...inside])].filter(Boolean)
  return Object.freeze({
    empty: false, country: null, region, gate,
    terms: all.map(pad),
    textTerms: all.filter(t => !shortAliases.has(t)).map(pad),
    needsCodes: gate.length > 0 || region !== null,
  })
}

function specFor(place, hint) {
  const key = `${normalizePlace(place)}\u0000${hintCode(hint) || ''}`
  let spec = specs.get(key)
  if (!spec) {
    spec = buildSpec(place, hint)
    if (specs.size >= SPEC_LIMIT) specs.clear()
    specs.set(key, spec)
  }
  return spec
}

/** The words a location text may use for the place asked for (the old export; the test is makeLocationMatcher). */
export function locationTerms(place) {
  return specFor(place, null).textTerms.map(t => t.trim())
}

/**
 * A test for one place: (lower-cased location text, countries) -> true when a role with that location is a role of the place.
 *   countries  what placeCountryCodes() says of the text AS THE BOARD WROTE IT. Pass it whenever matcher.needsCodes is true: a country, a state and a place
 *              the region rule knows are asked of it. Without it (undefined) the test is the plain one of Release 17 -- the place's names and what lies inside
 *              it, found as whole words -- which cannot tell "London" from "London, Ontario".
 *   hint       the country the person picked (a code or a name), when there is one: it settles a name that two of the four countries share (Perth, Newcastle).
 * Remembers its answers (places repeat a lot).
 */
export function makeLocationMatcher(place, hint = null) {
  const spec = specFor(place, hint)
  const memo = new Map()
  const stateOf = text => {
    let s = memo.get(text)
    if (s === undefined) { s = { n: pad(normalizePlace(text)), plain: undefined, term: undefined, reg: undefined }; memo.set(text, s) }
    return s
  }
  // a name directly followed by "Road" or "Street" is a street ("Hosur Road, Bangalore" is not the town of Hosur), unless the name appears again without one
  const named = (s, terms) => {
    for (const t of terms) {
      for (let at = s.n.indexOf(t); at !== -1; at = s.n.indexOf(t, at + 1)) if (!STREET.has(nextWord(s.n, at + t.length))) return true
    }
    return false
  }
  const matcher = (text, countries) => {
    if (spec.empty) return false
    const s = stateOf(typeof text === 'string' ? text : String(text ?? ''))
    if (countries === undefined) {
      if (s.plain === undefined) s.plain = named(s, spec.textTerms) || (spec.region !== null && placeInRegion(s.n, spec.region))
      return s.plain
    }
    if (spec.country) return countries.includes(spec.country)
    if (spec.gate.length && !spec.gate.some(code => countries.includes(code))) return false
    if (s.term === undefined) s.term = named(s, spec.terms)
    if (s.term) return true
    if (spec.region && countries.includes(spec.region.country)) {
      if (s.reg === undefined) s.reg = placeInRegion(s.n, spec.region)
      return s.reg
    }
    return false
  }
  matcher.needsCodes = spec.needsCodes
  return matcher
}
