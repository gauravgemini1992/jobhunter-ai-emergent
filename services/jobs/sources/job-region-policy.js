// Nov 2026 -- "only India, Australia, the UK and the UAE for now".
//
// Gaurav, 5 Nov 2026: "if we are having issues with the storage get only India, Australia, London, UAE jobs into our
// portal as of now .. other countries we will plan later when we have traffic". The production Atlas cluster is a free
// 512 MB one that already filled up once (writes blocked for 10+ days), and about nine of every ten stored roles belong
// to countries nobody on the site is searching in yet. This file is the rule; job-region-places.js holds the names.
//
// WHAT "IN" MEANS. A role is in when the text of its location names a place of an allowed region: a country, a state, a
// city or a well-known business district ("Bengaluru", "Pune, MH, India", "London", "Canary Wharf", "Dubai", "NSW"). A role
// whose location names no place at all ("Remote", "Anywhere", empty, "Not specified") is "unplaced" and is kept by default
// -- it is open to everyone as far as the text says (JOB_REGIONS_KEEP_UNPLACED=off turns that off). A role that names a
// place that is not allowed ("Remote - USA", "Dublin, Ireland", "San Francisco, CA") is out. A role whose words nobody can
// place at all ("Corporate Park Phase 2", letters of a script this file has no names for) is unknown: it is dropped like an
// out role -- this is a whitelist, so an unknown name never lets a role in -- but it is counted and sampled in the logs (a
// name missing from job-region-places.js gets added), and the purge never deletes it: a deletion cannot be undone, and an
// unreadable name may well be an Indian suburb.
//
// WHERE IT APPLIES (one rule, five places; each one is a single call to this file):
//   1. ingestion (company-source.service.js): an out-of-region role is not stored and not refreshed, exactly like a role
//      older than the age window. One we already store therefore stops being re-seen, is closed by the closure rule once
//      two successful pulls have gone by without it, and is deleted by the retention sweep two days later. The board's size
//      for the closure rule is counted BEFORE this filter, so the rule's sanity checks (an empty pull, a sharp drop) are unchanged;
//   2. the paging adapters (Workday, SmartRecruiters): the list entry says where the role is, so an out-of-region role costs
//      no detail call (these calls are the expensive part of a pull);
//   3. search over what is stored (job-search-index.js): a stored role outside the regions is never indexed, so it vanishes
//      from the results at once, before the pipeline in 1 has deleted it;
//   4. the live job boards (Adzuna, Remotive, ... fetched on each search, never stored): their roles go through the same test,
//      and a board that cannot have any role of an allowed region (USAJOBS: US federal jobs; Arbeitnow: Germany) is not even asked;
//   5. the Country list of the location picker only offers the allowed countries.
//
// SETTINGS (environment, read on every use, no restart logic needed):
//   JOB_REGIONS                    default IN,AU,GB,AE. A list of country codes (UK = GB, UAE = AE); ALL (or OFF) switches the
//                                  rule off. An unreadable value falls back to the default: a typo can neither empty the site nor open it.
//   JOB_REGIONS_KEEP_UNPLACED      default on. off = a role with no place in its text is dropped too.
//
// To add a country later: write its names in job-region-places.js (STRONG / WEAK), add its code to REGION_CODES, list it in
// JOB_REGIONS. Nothing else needs to change.
import {
  REGION_CODES, REGION_NAMES, STRONG, STRONG_REGION_WORDS, WEAK, COUNTRY_NAMES, US_STATE_NAMES, US_STATE_CODES, CA_PROVINCE_NAMES, CA_PROVINCE_CODES,
  FOREIGN_COUNTRIES, FOREIGN_CITIES, FOREIGN_PHRASES, NEUTRAL_WORDS, AMBIGUOUS_STATE_CODES, CLEAR_NAMES, TOWN_COUNTRY_NAMES, AND_PLACES, STATE_NAMES,
} from './job-region-places.js'

export { REGION_CODES, REGION_NAMES }

export const DEFAULT_REGIONS = Object.freeze(['IN', 'AU', 'GB', 'AE'])
const MAX_PHRASE_WORDS = 4
const OFF_WORDS = new Set(['ALL', 'ANY', 'OFF', 'NONE', 'WORLD', 'WORLDWIDE', 'GLOBAL', '*'])
const ALIASES = { UK: 'GB', GBR: 'GB', UAE: 'AE', ARE: 'AE', IND: 'IN', AUS: 'AU', INDIA: 'IN', AUSTRALIA: 'AU', ENGLAND: 'GB', BRITAIN: 'GB', EMIRATES: 'AE' }

// ---------------------------------------------------------------------------------------------- configuration
const configCache = new Map()

/**
 * { enabled, regions: ['IN', ...], keepUnplaced, label } from the environment. Memoized on the raw values, so calling it for
 * every role is free, and the returned object is the same one for the same settings (the verdict memo hangs off it).
 */
export function resolveRegionConfig(env = process.env) {
  const raw = String(env?.JOB_REGIONS ?? '').trim()
  const keepRaw = String(env?.JOB_REGIONS_KEEP_UNPLACED ?? '').trim().toLowerCase()
  const cacheKey = `${raw}\u0000${keepRaw}`
  const hit = configCache.get(cacheKey)
  if (hit) return hit
  const keepUnplaced = !['off', '0', 'false', 'no'].includes(keepRaw)
  const words = raw.toUpperCase().split(/[\s,;|]+/).filter(Boolean)
  let enabled = true
  let regions = []
  if (words.some(w => OFF_WORDS.has(w))) enabled = false
  else {
    for (const w of words) {
      const code = ALIASES[w] || w
      if (REGION_CODES.includes(code) && !regions.includes(code)) regions.push(code)
    }
    if (!regions.length) regions = [...DEFAULT_REGIONS] // empty, or nothing readable: the default, never "everything" and never "nothing"
  }
  const config = Object.freeze({
    enabled,
    regions: Object.freeze(regions),
    allowed: new Set(regions),
    keepUnplaced,
    label: enabled ? regions.map(c => REGION_NAMES[c]).join(', ').replace(/, ([^,]*)$/, ' and $1') : 'every country',
  })
  if (configCache.size > 50) configCache.clear()
  configCache.set(cacheKey, config)
  return config
}

// ---------------------------------------------------------------------------------------------- the lexicon
// Accents off, plus the letters Unicode does not decompose (Turkish dotless i, ss, o with a stroke ...): without this "Kağıthane" splits
// into "Kag" and "thane" and the second half is a city in Maharashtra.
const EXTRA_LETTERS = { 'ı': 'i', 'ß': 'ss', 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'Ø': 'O', 'Æ': 'AE', 'Œ': 'OE', 'Ł': 'L', 'Đ': 'D', 'Ð': 'D', 'Þ': 'Th' }
function fold(text) {
  return String(text ?? '').normalize('NFD').replace(/\p{M}+/gu, '').replace(/[ıßøæœłđðþØÆŒŁĐÐÞ]/g, ch => EXTRA_LETTERS[ch])
}

// phrase -> { k: 'T' target | 'F' foreign | 'N' neutral, c: country code, weak?: true, clear?: true, state?: true (a clear name that is a state), sub?: 'state' | 'country' | 'other' }
function normalizePhrase(text) {
  return fold(text)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const LEX = new Map()
const CODES = new Map() // two UPPER-case letters standing on their own ("... , TX", "London, ON") -> entry; checked before the phrases
function put(map, phrase, entry) {
  const key = normalizePhrase(phrase)
  if (key) map.set(key, entry)
}
const AMBIGUOUS = new Set(AMBIGUOUS_STATE_CODES) // TN, WA, GA, IN ...: a state code of the US/Canada AND of one of the four countries
const CLEAR = new Map(REGION_CODES.map(code => [code, new Set((CLEAR_NAMES[code] || []).map(normalizePhrase))])) // names nobody else has
const STATES = new Map(REGION_CODES.map(code => [code, new Set((STATE_NAMES[code] || []).map(normalizePhrase))])) // the clear names that are a state or a territory
const TOWN_NAMED = new Set(TOWN_COUNTRY_NAMES.map(normalizePhrase)) // England, Scotland, Wales: also small US towns
for (const w of NEUTRAL_WORDS) put(LEX, w, { k: 'N' })
for (const n of US_STATE_NAMES) put(LEX, n, { k: 'F', c: 'US', sub: 'state' })
for (const n of CA_PROVINCE_NAMES) put(LEX, n, { k: 'F', c: 'CA', sub: 'state' })
for (const [code, names] of Object.entries(FOREIGN_COUNTRIES)) for (const n of names) put(LEX, n, { k: 'F', c: code, sub: 'country' })
for (const [n, code] of FOREIGN_PHRASES) put(LEX, n, { k: 'F', c: code, sub: 'other' })
for (const [code, names] of Object.entries(FOREIGN_CITIES)) for (const n of names) put(LEX, n, { k: 'F', c: code, sub: 'other' })
for (const code of REGION_CODES) {
  for (const n of STRONG[code] || []) {
    const key = normalizePhrase(n)
    put(LEX, n, !CLEAR.get(code).has(key) ? { k: 'T', c: code } : STATES.get(code).has(key) ? { k: 'T', c: code, clear: true, state: true } : { k: 'T', c: code, clear: true })
  }
  for (const n of WEAK[code] || []) put(LEX, n, { k: 'T', c: code, weak: true })
  for (const n of COUNTRY_NAMES[code] || []) { // the name of the country itself: it settles the question
    put(LEX, n, TOWN_NAMED.has(normalizePhrase(n)) ? { k: 'T', c: code, sub: 'country', town: true } : { k: 'T', c: code, sub: 'country' })
  }
}
for (const [n, code] of STRONG_REGION_WORDS) put(LEX, n, { k: 'T', c: code })
for (const c of US_STATE_CODES) CODES.set(c, { k: 'F', c: 'US', sub: 'state', amb: AMBIGUOUS.has(c) })
for (const c of CA_PROVINCE_CODES) CODES.set(c, { k: 'F', c: 'CA', sub: 'state', amb: AMBIGUOUS.has(c) })
CODES.set('AU', { k: 'T', c: 'AU' })
CODES.set('AE', { k: 'T', c: 'AE' })
CODES.set('GB', { k: 'T', c: 'GB' })
CODES.set('IE', { k: 'F', c: 'IE', sub: 'country' })

// ---------------------------------------------------------------------------------------------- reading one text
const NON_LATIN_LETTER = /(?!\p{Script=Latin})\p{L}/u // 東京, Москва, الرياض, बेंगलुरु: letters this file has no names for

function tokenize(segment) {
  const base = fold(segment)
    .replace(/\b(?:[A-Za-z]\.){2,}/g, m => m.replace(/\./g, '')) // U.K. -> UK, U.S.A. -> USA, D.C. -> DC
  const codesUsable = /[a-z]/.test(base) // an ALL-CAPS text ("SAN JOSE", "IN - BENGALURU") says nothing through its two-letter words
  const tokens = base.split(/[^A-Za-z0-9]+/).filter(Boolean).map(raw => ({
    raw,
    low: raw.toLowerCase(),
    code: codesUsable && raw.length === 2 && raw === raw.toUpperCase() && /^[A-Z]{2}$/.test(raw),
  }))
  return { tokens, unreadable: NON_LATIN_LETTER.test(base) }
}

// One text (no list separators) -> its hits, left to right, longest phrase first: { k: 'T'|'F'|'N'|'U', ... } ('U' = a word we cannot place).
// `unreadable`: the text also holds letters of another script, which say nothing here (a role in "東京都" is not a role that names no place).
function scan(segment) {
  const { tokens, unreadable } = tokenize(segment)
  const hits = []
  let i = 0
  while (i < tokens.length) {
    let entry = tokens[i].code ? CODES.get(tokens[i].raw) : undefined
    const raw = entry ? tokens[i].raw : null // the two letters themselves, kept for "Delhi, IN"
    let len = 1
    if (!entry) {
      for (let n = Math.min(MAX_PHRASE_WORDS, tokens.length - i); n >= 1; n--) {
        const found = LEX.get(tokens.slice(i, i + n).map(t => t.low).join(' '))
        if (found) { entry = found; len = n; break }
      }
    }
    if (entry && entry.k === 'F' && entry.c === 'US' && len === 1 && tokens[i].low === 'us' && tokens[i].raw !== 'US') entry = { k: 'N' } // "work with us", not the country
    if (entry) hits.push(raw ? { ...entry, raw } : { ...entry })
    else hits.push({ k: 'U' })
    i += len
  }
  return { hits, unreadable }
}

// "a; b", "a | b", "a & b" (or "&amp;"), "a / b", "a and b", "a or b", new lines: alternatives. Commas and dashes are NOT alternatives
// ("London, UK", "IN - Pune"), and neither is a slash without spaces: that is as often a hierarchy ("Kağıthane/İstanbul", "Sydney/NSW") as a list.
const SEGMENT_SPLIT = /[;|\n\r•·]+|&(?:amp;)?|\s\/\s|\s+(?:and|or)\s+/i

// A US state or Canadian province that nothing in the four countries shares its code with. A state's NAME is never ambiguous; a code is
// unless it is in AMBIGUOUS_STATE_CODES ("TN" is Tennessee as often as Tamil Nadu, "PA" is only Pennsylvania).
const isUsState = h => !!h && h.k === 'F' && h.sub === 'state' && !h.amb

// Some career sites write the address the other way round, the state (or the country) first and the town last ("US-FL-Lake Wales",
// "TX - Wales", "USA - Pennsylvania - North Wales"). Is a US state named just BEFORE the name at hits[i]? Words that say nothing about
// where ("Remote", "Hybrid") and up to two words we cannot place ("North", "Lake") may stand between. A state NAME, or a code that
// nothing else shares ("FL", "TX"), is enough. An ambiguous code ("AR" is Arkansas and Arunachal Pradesh, "TN", "OR", "WA" ...) counts only
// right after the United States itself ("US-AR-England"), so "Itanagar, AR, Wales" stays as it was.
function usAddressBefore(hits, i) {
  let j = i - 1
  let skipped = 0
  const skip = k => hits[k].k === 'N' || (hits[k].k === 'U' && skipped++ < 2)
  while (j >= 0 && skip(j)) j--
  const state = hits[j]
  if (!state || state.k !== 'F' || state.c !== 'US' || state.sub !== 'state') return false
  if (!state.amb) return true
  let q = j - 1
  while (q >= 0 && hits[q].k === 'N') q--
  return q >= 0 && hits[q].k === 'F' && hits[q].c === 'US' && hits[q].sub === 'country'
}

// Is the allowed name at hits[i] really a place of the US, the way the words around it say? Four kinds of name, four rules:
//   * a CLEAR name (Mumbai, Dubai, New South Wales) is never demoted, whatever stands beside it;
//   * a COUNTRY name settles the question, except England / Scotland / Wales, which a US state right after it ("Wales, WI") or right before
//     it ("US-FL-Wales", see usAddressBefore) turns into a town;
//   * a WEAK name ("London", "Birmingham", "Melbourne") is demoted by the very next name when that is a US state, a Canadian province or a country
//     ("London, Ontario", "Birmingham, AL"; "London, New York" is not demoted: a city is no state), and also by a US state that follows a few words
//     we cannot place ("Plymouth Meeting, PA", "Indian Wells, CA"). Exception: the code IN after an Indian name is India ("Delhi, IN");
//   * any other (STRONG) name is demoted by a US state or province that follows it directly ("Wakefield, MA", "Bradford, PA", "Brisbane, CA").
// A code that is ambiguous (TN, OR, IN ...) demotes a weak name beside it but never a strong one: "Hobart, IN" and "Madras, OR" stay allowed.
function demoted(hits, i) {
  const h = hits[i]
  const next = hits[i + 1]
  if (h.clear) return false
  if (h.sub === 'country') return !!h.town && (isUsState(next) || usAddressBefore(hits, i))
  if (h.weak) {
    if (next && next.k === 'F' && (next.sub === 'state' || next.sub === 'country')) return !(h.c === 'IN' && next.raw === 'IN')
    let j = i + 1
    while (j < hits.length && (hits[j].k === 'U' || hits[j].k === 'N') && j - i <= 3) j++
    return j > i + 1 && isUsState(hits[j])
  }
  return isUsState(next)
}

function judgeSegment(segment, allowed) {
  const { hits, unreadable } = scan(segment)
  const codes = new Set()
  let foreign = false // the text names a place that is not allowed: a country, state or city, a code that only means a US state, a demoted name
  let doubtful = unreadable // words we cannot place, or letters of another script
  let ambiguousCode = false // TN / WA / GA ... beside nothing that settles it
  let ownCountry = false // the text names an allowed country ("..., India")
  let otherCountry = false // the text names a country that is not allowed ("..., Philippines")
  let clear = false // the text names an allowed place that nobody else has ("Mumbai", "New South Wales")
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i]
    if (h.k === 'U') { doubtful = true; continue }
    if (h.k === 'F') {
      if (h.amb) ambiguousCode = true
      else foreign = true
      if (h.sub === 'country') otherCountry = true
      continue
    }
    if (h.k !== 'T') continue
    if (demoted(hits, i)) { foreign = true; continue }
    if (allowed.has(h.c)) { codes.add(h.c); if (h.sub === 'country') ownCountry = true; if (h.clear) clear = true }
    else { foreign = true; if (h.sub === 'country') otherCountry = true } // a region that is known but switched off is simply another country today
  }
  // A country named in the text outranks the cities and states beside it: "Quezon City, NCR, Philippines" is Philippine although NCR is also
  // Delhi's region, and "Debrecen, Hajdu-Bihar, Hungary" is Hungarian although Bihar is an Indian state. Not so beside a clear name: "Mumbai, Singapore"
  // lists two places, and "Canada Bay, New South Wales" is a part of Sydney.
  if (otherCountry && !ownCountry && !clear) return { verdict: 'out', codes: [] }
  if (codes.size) return { verdict: 'in', codes: [...codes] }
  if (foreign) return { verdict: 'out', codes: [] }
  // Nothing allowed, nothing foreign. A two-letter code that means two things ("Sholinganallur, TN") is unknown, never out: out means DELETED by the purge.
  return { verdict: doubtful || ambiguousCode ? 'unknown' : 'unplaced', codes: [] }
}

// Several places in one text: one allowed place is enough. Otherwise the text is still "unplaced" ONLY when none of its parts names a
// place at all: "USA / Remote" and "Remote; United States" name a foreign place, and "Remote" there only says how, not where.
const RANK = { in: 3, unknown: 2, out: 1, unplaced: 0 }
const memos = new WeakMap() // config -> Map(text -> verdict)
const MEMO_LIMIT = 50_000
const MAX_TEXT = 300 // a location is a few words; a longer text is cut here, so it can neither take time nor hold memory in the memo

/**
 * What a location text says about the allowed regions.
 *   { verdict: 'in',       codes: ['IN'] }   names a place of an allowed region (a role listed in several places is in when one of them is)
 *   { verdict: 'unplaced', codes: [] }       names no place ("Remote", "Anywhere", empty, "Not specified")
 *   { verdict: 'out',      codes: [] }       names only places that are not allowed
 *   { verdict: 'unknown',  codes: [] }       has words we cannot place at all ("Corporate Park Phase 2")
 */
export function classifyLocation(text, config = resolveRegionConfig()) {
  const whole = typeof text === 'string' ? text : String(text ?? '')
  const key = whole.length > MAX_TEXT ? whole.slice(0, MAX_TEXT) : whole
  let memo = memos.get(config)
  if (!memo) { memo = new Map(); memos.set(config, memo) }
  const cached = memo.get(key)
  if (cached) return cached
  let best = { verdict: 'unplaced', codes: [] } // an empty text is unplaced
  if (key.trim() !== '') {
    best = null
    for (const segment of key.split(SEGMENT_SPLIT)) {
      if (segment.trim() === '') continue
      const v = judgeSegment(segment, config.allowed)
      if (!best || RANK[v.verdict] > RANK[best.verdict]) best = v
      if (best.verdict === 'in') break
    }
    best = best || { verdict: 'unplaced', codes: [] }
  }
  if (memo.size >= MEMO_LIMIT) memo.clear()
  const frozen = Object.freeze({ verdict: best.verdict, codes: Object.freeze([...best.codes]) })
  memo.set(key, frozen)
  return frozen
}

// ---------------------------------------------------------------------------------------------- which countries a text names (the place search)
// Release 23. A search for a country of the Jobs page ("United Kingdom", "Australia") has to find "London", "Sydney, NSW" and "Dubai" as well as
// the texts that spell the country: it asks THIS rule which of the four countries a role's text names, the rule that already decides which roles the
// site keeps, so what a search finds and what the site stores can never disagree about where a place is. Differences from classifyLocation():
//   * it always reads against all four countries, whatever JOB_REGIONS says (that setting decides what is STORED, not what a visitor can ask for);
//   * it reads EVERY alternative of the text ("London; Bengaluru" names two countries; classifyLocation stops at the first one that is in);
//   * a country the text names outright -- the name of a country or its code ("UK", "United Kingdom", "Australia", "GB", "AU") -- outranks every other name beside it
//     except the places nobody else has: "Newcastle, UK" is Newcastle upon Tyne, "Perth, Scotland" is not Perth in Western Australia, "Penrith, Cumbria, United Kingdom"
//     is not Penrith in New South Wales, and "Sydney, New South Wales, Australia, APAC" is Australian, not Indian because APAC stands beside it. A clear name
//     (Dubai, Mumbai, New South Wales) stays: "Dubai, Mumbai, India" lists two places. Where no country is named, every name counts (the rule keeps such a text either
//     way, so none of this changes a verdict);
//   * a name that another country shares ("Canterbury", "Camden", "Windsor") followed directly by a STATE of a different allowed country is a place of that state:
//     "Canterbury, NSW" is Australian only (a suburb of Sydney), as "London, Ontario" is Canadian. A clear CITY after a name does not do this ("London, Dubai" lists two places);
//   * the few names that hold the word "and" (AND_PLACES: "Tyne and Wear", "Perth and Kinross", "Jammu and Kashmir") are ONE place, not a list of two.
const ALL_COUNTRIES = new Set(REGION_CODES)
const countriesMemo = new Map()
/** Entry counts of the memos this module keeps for the life of the process. Read by the hourly `ingestion heap` line (memory-report.js); nothing else uses it. */
export function regionMemoSizes() {
  return { region_countries_memo: countriesMemo.size, region_configs: configCache.size }
}
const COUNTRY_WORD = Object.freeze({ IN: 'India', AU: 'Australia', GB: 'United Kingdom', AE: 'United Arab Emirates' })

// "Tyne and Wear" -> the country it is in, written as that country's name: the text is only read for countries, and a place of that country IS the country
// named. "Tyne & Wear", "Tyne&Wear", "Tyne &amp; Wear" and "Tyne-and-Wear" are the same name; "Wear and Tyne" is not one.
const AND_PLACE_COUNTRY = new Map()
for (const code of REGION_CODES) for (const n of AND_PLACES[code] || []) { const key = normalizePhrase(n); if (key) AND_PLACE_COUNTRY.set(key, code) }
const AND_PLACE_PATTERN = AND_PLACE_COUNTRY.size === 0 ? null : new RegExp(`(?<![a-z0-9])(?:${[...AND_PLACE_COUNTRY.keys()]
  .sort((a, b) => b.length - a.length) // the longest name first: "dadra and nagar haveli and daman and diu" before "dadra and nagar haveli"
  .map(phrase => phrase.split(' and ').map(part => part.split(' ').join('[\\s,-]+')).join('(?:\\s+and\\s+|\\s*&(?:amp;)?\\s*|-and-)'))
  .join('|')})(?![a-z0-9])`, 'gi')
function shieldAndPlaces(text) {
  if (!AND_PLACE_PATTERN) return text
  return fold(text).replace(AND_PLACE_PATTERN, m => COUNTRY_WORD[AND_PLACE_COUNTRY.get(normalizePhrase(m.replace(/&amp;/gi, '&')))] || m)
}

// "Canterbury, NSW", "Windsor, Queensland", "Camden South, Australia" (South Australia): a name that is shared with another country, followed directly by a STATE of an
// allowed country other than its own, is a place of that state ("City, State"), as "London, Ontario" is a place of Ontario. A clear CITY after it is no such qualifier.
const qualifiedByState = (hits, i) => {
  const h = hits[i]
  const next = hits[i + 1]
  return !!next && !h.clear && !h.sub && !h.raw && next.k === 'T' && next.state === true && next.c !== h.c
}

function segmentCountries(segment) {
  const v = judgeSegment(segment, ALL_COUNTRIES)
  if (v.verdict !== 'in' || v.codes.length < 2) return v.verdict === 'in' ? v.codes : []
  const { hits } = scan(segment)
  const everywhere = new Set() // the country of every name that counts (a demoted one -- "London, Ontario" -- does not, nor "Canterbury" in "Canterbury, NSW")
  const named = new Set() // countries the text names outright: the name of a country or its code ("UK", "Australia", "GB", "AU")
  const clear = new Set() // countries of names nobody else has (Dubai, Mumbai, New South Wales)
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i]
    if (h.k !== 'T' || !ALL_COUNTRIES.has(h.c) || demoted(hits, i) || qualifiedByState(hits, i)) continue
    everywhere.add(h.c)
    if (h.sub === 'country' || h.raw) named.add(h.c)
    if (h.clear) clear.add(h.c)
  }
  if (named.size === 0) return [...everywhere]
  return [...new Set([...named, ...clear])]
}

/**
 * The countries (of India, Australia, the UK and the UAE) a location text names, as a comma-separated string in the order IN, AU, GB, AE: "GB",
 * "IN,GB" ("London; Bengaluru"); "" when it names none ("Remote", "Anywhere", "London, Ontario", "Austin, TX"). Read from the text as the board wrote it:
 * a lower-cased copy cannot tell "Perth, WA" from "Tacoma, WA" nor "Birmingham, AL" from "Birmingham". Remembered per text.
 */
export function placeCountries(text) {
  const whole = typeof text === 'string' ? text : String(text ?? '')
  const key = whole.length > MAX_TEXT ? whole.slice(0, MAX_TEXT) : whole
  const cached = countriesMemo.get(key)
  if (cached !== undefined) return cached
  const found = new Set()
  if (key.trim() !== '') {
    for (const segment of shieldAndPlaces(key).split(SEGMENT_SPLIT)) {
      if (segment.trim() === '') continue
      for (const code of segmentCountries(segment)) found.add(code)
    }
  }
  const result = REGION_CODES.filter(code => found.has(code)).join(',')
  if (countriesMemo.size >= MEMO_LIMIT) countriesMemo.clear()
  countriesMemo.set(key, result)
  return result
}

/** true = keep. With the rule switched off every text is kept. */
export function isLocationInRegions(text, config = resolveRegionConfig()) {
  if (!config.enabled) return true
  const v = classifyLocation(text, config).verdict
  return v === 'in' || (v === 'unplaced' && config.keepUnplaced)
}

/** { keep, verdict, codes } for a job (canonical or legacy shape). Only the location text is read. */
export function jobRegionVerdict(job, config = resolveRegionConfig()) {
  if (!config.enabled) return { keep: true, verdict: 'in', codes: [] }
  const c = classifyLocation(job?.location, config)
  return { keep: c.verdict === 'in' || (c.verdict === 'unplaced' && config.keepUnplaced), verdict: c.verdict, codes: c.codes }
}

/**
 * Splits `jobs` into those to keep and the rest. `counts` says what the dropped ones were; `samples` holds up to `sampleLimit`
 * distinct location texts of the roles that were dropped as UNKNOWN (so a name missing from job-region-places.js shows up in
 * the logs instead of silently costing roles).
 */
export function keepJobsInRegions(jobs, config = resolveRegionConfig(), { sampleLimit = 8 } = {}) {
  const list = Array.isArray(jobs) ? jobs : []
  const counts = { in: 0, unplaced: 0, out: 0, unknown: 0 }
  if (!config.enabled) return { kept: list, dropped: 0, counts: { ...counts, in: list.length }, samples: [] }
  const kept = []
  const samples = []
  for (const job of list) {
    const v = jobRegionVerdict(job, config)
    counts[v.verdict]++
    if (v.keep) kept.push(job)
    else if (v.verdict === 'unknown' && samples.length < sampleLimit) {
      const text = String(job?.location ?? '').slice(0, 80)
      if (!samples.includes(text)) samples.push(text)
    }
  }
  return { kept, dropped: list.length - kept.length, counts, samples }
}

// ---------------------------------------------------------------------------------------------- country codes (structured fields)
/** An ISO country code (any case) of a structured field -> true when it is an allowed region. null/unreadable -> null ("cannot tell"). */
export function countryCodeAllowed(code, config = resolveRegionConfig()) {
  if (!config.enabled) return true
  const c = String(code ?? '').trim().toUpperCase()
  if (!/^[A-Z]{2,3}$/.test(c)) return null
  return config.allowed.has(ALIASES[c] || c)
}

// ---------------------------------------------------------------------------------------------- live job boards
// Boards that list roles of one country only. A board that cannot return a role of an allowed region is not asked at all
// (saves the request and, for Arbeitnow, a 5.6 MB JSON parse on every search that misses the cache).
const PROVIDER_COUNTRIES = Object.freeze({ usajobs: ['US'], arbeitnow: ['DE'], reed: ['GB'] })

/** Can this live board return a role of an allowed region? Boards that cover many countries (or remote work) always can. */
export function providerCanServe(name, config = resolveRegionConfig()) {
  if (!config.enabled) return true
  const countries = PROVIDER_COUNTRIES[String(name || '').toLowerCase()]
  if (!countries) return true
  return countries.some(c => config.allowed.has(c))
}

/** The countries the location picker offers: with the rule on, only the allowed ones. */
export function allowedCountryCodes(config = resolveRegionConfig()) {
  return config.enabled ? [...config.regions] : null // null = no restriction
}

/** A sentence for the places that tell a person why a search came back empty. */
export function regionNotice(config = resolveRegionConfig()) {
  return config.enabled ? `NotCookedJobs lists jobs in ${config.label} for now; more countries are coming.` : null
}
