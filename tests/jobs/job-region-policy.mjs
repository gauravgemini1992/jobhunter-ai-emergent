#!/usr/bin/env node
// Nov 2026 -- the "only India, Australia, the UK and the UAE for now" rule (services/jobs/sources/job-region-policy.js).
//
// Gaurav, 5 Nov 2026: "if we are having issues with the storage get only India, Australia, London, UAE jobs into our portal as of now".
// The rule decides, from the TEXT of a role's location alone, whether the role is kept. Getting it wrong has two prices:
//   * a false "in" stores roles nobody can use and fills the 512 MB database again;
//   * a false "out" silently hides a real Indian, Australian, British or Emirati role from the people the site is for.
// So this suite pins the verdict of a long list of location texts that were checked by hand (every one of them is a text that really
// appears on the career sites of the companies we pull, or a deliberately nasty look-alike: "London, Ontario", "Indiana", "Perth Amboy, NJ"),
// the way the settings are read (a typo may neither empty the site nor open it), and every helper the other files call.
//
// Pure functions only: no network, no database, no clock.
//
// Run with: node tests/jobs/job-region-policy.mjs

import {
  DEFAULT_REGIONS, REGION_CODES, REGION_NAMES,
  resolveRegionConfig, classifyLocation, isLocationInRegions, jobRegionVerdict, keepJobsInRegions,
  countryCodeAllowed, providerCanServe, allowedCountryCodes, regionNotice, placeCountries,
} from '../../services/jobs/sources/job-region-policy.js'
import {
  STRONG, WEAK, COUNTRY_NAMES, FOREIGN_COUNTRIES, FOREIGN_CITIES, FOREIGN_PHRASES, US_STATE_NAMES, CA_PROVINCE_NAMES, NEUTRAL_WORDS,
  US_STATE_CODES, CA_PROVINCE_CODES, AMBIGUOUS_STATE_CODES, CLEAR_NAMES, TOWN_COUNTRY_NAMES, STATE_NAMES,
} from '../../services/jobs/sources/job-region-places.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b) }

const DEFAULT = resolveRegionConfig({})

// ------------------------------------------------------------------------------------------------ 1. reading the settings
assert(same([...DEFAULT_REGIONS], ['IN', 'AU', 'GB', 'AE']), 'the default regions are India, Australia, the United Kingdom and the United Arab Emirates')
assert(same([...REGION_CODES], ['IN', 'AU', 'GB', 'AE']), 'the places file knows exactly those four regions today')
assert(DEFAULT.enabled === true && same([...DEFAULT.regions], ['IN', 'AU', 'GB', 'AE']) && DEFAULT.keepUnplaced === true, 'nothing set: the rule is ON with the four regions and keeps roles that name no place')
assert(DEFAULT.label === 'India, Australia, the United Kingdom and the United Arab Emirates', 'the label reads as a sentence: ' + DEFAULT.label)
assert(Object.isFrozen(DEFAULT) && Object.isFrozen(DEFAULT.regions), 'the config object cannot be changed by a caller')
assert(resolveRegionConfig({}) === DEFAULT, 'the same settings give the very same config object (the verdict memo hangs off it)')
assert(resolveRegionConfig({ JOB_REGIONS: '' }) === DEFAULT, 'an empty JOB_REGIONS is the default')
assert(resolveRegionConfig(undefined).enabled === true && resolveRegionConfig(null).enabled === true, 'no environment at all is the default, not a crash')

const cases = [
  ['in', ['IN'], 'India'],
  ['IN, AU', ['IN', 'AU'], 'India and Australia'],
  ['UK, UAE', ['GB', 'AE'], 'the United Kingdom and the United Arab Emirates'],
  ['india;australia|england', ['IN', 'AU', 'GB'], 'India, Australia and the United Kingdom'],
  ['GB,GB,UK', ['GB'], 'the United Kingdom'],
  ['  au   ae ', ['AU', 'AE'], 'Australia and the United Arab Emirates'],
  ['US,IN', ['IN'], 'India'],
]
for (const [raw, regions, label] of cases) {
  const c = resolveRegionConfig({ JOB_REGIONS: raw })
  assert(c.enabled && same([...c.regions], regions) && c.label === label, `JOB_REGIONS=${JSON.stringify(raw)} -> ${regions.join(',')}`)
}
for (const raw of ['ALL', 'all', 'OFF', 'none', 'any', 'world', 'worldwide', 'global', '*', 'IN,ALL', 'off, IN']) {
  const c = resolveRegionConfig({ JOB_REGIONS: raw })
  assert(c.enabled === false && c.label === 'every country', `JOB_REGIONS=${JSON.stringify(raw)} switches the rule off`)
}
for (const raw of ['banana', 'US', 'DE,FR', '123', '???']) {
  const c = resolveRegionConfig({ JOB_REGIONS: raw })
  assert(c.enabled === true && same([...c.regions], ['IN', 'AU', 'GB', 'AE']), `JOB_REGIONS=${JSON.stringify(raw)} (no region we know) falls back to the default: a typo can neither empty the site nor open it`)
}
for (const raw of ['off', 'OFF', '0', 'false', 'No']) {
  assert(resolveRegionConfig({ JOB_REGIONS_KEEP_UNPLACED: raw }).keepUnplaced === false, `JOB_REGIONS_KEEP_UNPLACED=${raw} drops roles that name no place`)
}
for (const raw of ['on', '1', 'true', 'banana', '']) {
  assert(resolveRegionConfig({ JOB_REGIONS_KEEP_UNPLACED: raw }).keepUnplaced === true, `JOB_REGIONS_KEEP_UNPLACED=${JSON.stringify(raw)} keeps them (only an explicit off turns it off)`)
}
{
  // The no-argument call reads process.env at the moment it is called ("read on every use").
  const before = { r: process.env.JOB_REGIONS, k: process.env.JOB_REGIONS_KEEP_UNPLACED }
  try {
    delete process.env.JOB_REGIONS; delete process.env.JOB_REGIONS_KEEP_UNPLACED
    assert(same([...resolveRegionConfig().regions], ['IN', 'AU', 'GB', 'AE']), 'resolveRegionConfig() reads the process environment: default when nothing is set')
    process.env.JOB_REGIONS = 'IN'
    assert(same([...resolveRegionConfig().regions], ['IN']), 'resolveRegionConfig() sees a change of JOB_REGIONS without a restart')
    process.env.JOB_REGIONS = 'ALL'
    assert(resolveRegionConfig().enabled === false, 'resolveRegionConfig() sees JOB_REGIONS=ALL (the kill switch)')
  } finally {
    if (before.r === undefined) delete process.env.JOB_REGIONS; else process.env.JOB_REGIONS = before.r
    if (before.k === undefined) delete process.env.JOB_REGIONS_KEEP_UNPLACED; else process.env.JOB_REGIONS_KEEP_UNPLACED = before.k
  }
}

// ------------------------------------------------------------------------------------------------ 2. what a location text says
// [text, verdict, the one country code it must be credited to (optional)]. Every line was read and judged by a person.
const IN_TEXTS = [
  // India
  ['Remote - India', 'IN'], ['Remote, India', 'IN'], ['Work from home - India', 'IN'], ['India', 'IN'], ['India - Remote', 'IN'], ['IND', 'IN'], ['Bharat', 'IN'],
  ['Bangalore, Karnataka', 'IN'], ['Bengaluru, KA', 'IN'], ['Bengaluru, Karnataka, India', 'IN'], ['Bangalore, Karnataka, IN', 'IN'], ['Bangalore, IN', 'IN'],
  ['BENGALURU', 'IN'], ['HYDERABAD', 'IN'], ['IN - Bengaluru', 'IN'], ['Hybrid - Bengaluru', 'IN'], ['On-site - Pune', 'IN'], ['Bengaluru (Hybrid)', 'IN'], ['Bangalore Urban', 'IN'],
  ['Remote - India (Bengaluru)', 'IN'], ['Pune', 'IN'], ['Pune, MH, India; Remote', 'IN'], ['Pune, Maharashtra, IN', 'IN'], ['Mumbai, MH', 'IN'], ['Navi Mumbai', 'IN'], ['Thane', 'IN'],
  ['Hyderabad, Telangana, India', 'IN'], ['Hyderabad, TG', 'IN'], ['Gurugram', 'IN'], ['Gurgaon, HR', 'IN'], ['Noida, Uttar Pradesh', 'IN'], ['Greater Noida', 'IN'],
  ['Delhi', 'IN'], ['New Delhi', 'IN'], ['Chennai', 'IN'], ['Chennai, Tamil Nadu, India', 'IN'], ['Kolkata', 'IN'], ['Ahmedabad', 'IN'], ['Jaipur', 'IN'], ['Kochi', 'IN'], ['Coimbatore', 'IN'],
  ['Mohali, Punjab', 'IN'], ['Kota, Rajasthan', 'IN'], ['Salem, Tamil Nadu', 'IN'],
  // Australia
  ['Sydney', 'AU'], ['Sydney, NSW', 'AU'], ['Sydney, New South Wales', 'AU'], ['Melbourne', 'AU'], ['Melbourne, Victoria', 'AU'], ['Brisbane', 'AU'], ['Brisbane City QLD', 'AU'], ['Gold Coast QLD', 'AU'],
  ['Canberra ACT', 'AU'], ['Adelaide', 'AU'], ['Adelaide, SA', 'AU'], ['Perth', 'AU'], ['Perth, WA', 'AU'], ['Darwin', 'AU'], ['Hobart, Tasmania', 'AU'], ['Geelong', 'AU'], ['Wollongong', 'AU'],
  ['Alice Springs', 'AU'], ['Victoria', 'AU'], ['Victoria, Australia', 'AU'], ['Victoria, VIC', 'AU'], ['NSW', 'AU'], ['Queensland', 'AU'], ['Western Australia', 'AU'], ['Australia', 'AU'], ['Aus', 'AU'],
  ['Remote - Australia', 'AU'], ['AU - Sydney, Australia', 'AU'], ['Newcastle, NSW', 'AU'], ['Richmond, Victoria', 'AU'], ['Oceania', 'AU'],
  // United Kingdom
  ['London', 'GB'], ['London, UK', 'GB'], ['London, England, United Kingdom', 'GB'], ['London, Greater London, England, GB', 'GB'], ['Greater London', 'GB'], ['City of London', 'GB'], ['Canary Wharf', 'GB'],
  ['Hybrid - London', 'GB'], ['Manchester', 'GB'], ['Birmingham', 'GB'], ['Birmingham, UK', 'GB'], ['Bristol', 'GB'], ['Leeds', 'GB'], ['Glasgow', 'GB'], ['Edinburgh, Scotland', 'GB'], ['Cardiff, Wales', 'GB'],
  ['Belfast', 'GB'], ['Belfast, Northern Ireland', 'GB'], ['Slough', 'GB'], ['Milton Keynes', 'GB'], ['Exeter, UK', 'GB'], ['Cambridge, UK', 'GB'], ['Newcastle upon Tyne', 'GB'], ['Bath', 'GB'], ['Cornwall', 'GB'],
  ['Richmond, Surrey', 'GB'], ['Remote (UK)', 'GB'], ['UK - Remote', 'GB'], ['U.K.', 'GB'], ['United Kingdom (Remote)', 'GB'], ['Remote - United Kingdom', 'GB'], ['Remote - Great Britain', 'GB'],
  // United Arab Emirates
  ['Dubai', 'AE'], ['Dubai, United Arab Emirates', 'AE'], ['Dubai Internet City', 'AE'], ['DIFC, Dubai', 'AE'], ['Abu Dhabi', 'AE'], ['Abu Dhabi, UAE', 'AE'], ['Sharjah', 'AE'], ['Ajman', 'AE'],
  ['Fujairah', 'AE'], ['Ras Al Khaimah', 'AE'], ['Al Ain', 'AE'], ['Jebel Ali', 'AE'], ['Remote, UAE', 'AE'], ['Middle East', 'AE'],
  // region words and several places in one text: one allowed place is enough
  ['Remote (APAC)', 'IN'], ['APAC', 'IN'], ['Asia', 'IN'], ['Remote - EMEA', 'GB'], ['EMEA', 'GB'],
  ['Mumbai, India / London, UK', 'IN'], ['Mumbai or Remote', 'IN'], ['Mumbai / Remote (US)', 'IN'], ['London / Paris', 'GB'],
  // names that exist in an allowed region AND elsewhere: in (either way), codes not pinned
  ['Perth, Scotland'], ['Newcastle, UK'], ['Newcastle'], ['Docklands'],
]
const OUT_TEXTS = [
  // the United States and Canada, in every spelling the career sites use
  'Remote - USA', 'USA / Remote', 'US-Remote', 'Remote - US', 'US', 'USA', 'United States', 'U.S.A.', 'Austin, TX', 'Austin', 'San Francisco, CA', 'SAN JOSE', 'New York', 'New York, NY', 'NYC',
  'Remote - New York', 'Washington, DC', 'Washington, D.C.', 'Plano, TX', 'Reading, PA', 'Oxford, MS', 'Bristol, TN', 'Richmond, VA', 'Plymouth, MI', 'Bath, ME', 'Manchester, NH', 'Cambridge, MA',
  'Birmingham, AL', 'Melbourne, FL', 'Salem, OR', 'Delhi, NY', 'New London, CT', 'Perth Amboy, NJ', 'Indianapolis, IN', 'Indiana', 'Georgia', 'Remote - North America', 'North America', 'Americas', 'Latin America', 'LATAM',
  'Canada', 'Toronto', 'Toronto, Canada', 'Vancouver, BC', 'Remote - Canada', 'Hamilton, Ontario', 'Cornwall, Ontario', 'London, Ontario', 'London, ON', 'Victoria, BC', 'Sydney, NS', 'Sydney, Nova Scotia',
  // places that share a name with an allowed one
  'Dublin', 'Dublin, Ireland', 'Dublin, CA', 'Remote - Dublin', 'Hamilton, New Zealand', 'Wellington', 'Wellington, New Zealand', 'Auckland', 'Hyderabad, Pakistan', 'Kota Kinabalu, Sabah, Malaysia',
  'Quezon City, NCR, Philippines', 'Debrecen, Hajdu-Bihar, Hungary', 'Kağıthane/İstanbul, Turkey', 'PH - Manila, Philippines', 'Tbilisi, Georgia',
  // everywhere else
  'Singapore', 'Hong Kong', 'Tokyo, Japan', 'Beijing, China', 'Manila', 'Jakarta', 'Kuala Lumpur', 'Dhaka, Bangladesh', 'Sri Lanka', 'Nepal', 'Colombo', 'Karachi',
  'Riyadh', 'Riyadh, Saudi Arabia', 'Jeddah', 'Kingdom of Saudi Arabia', 'Doha, Qatar', 'Muscat, Oman', 'Kuwait City', 'Manama, Bahrain', 'Tel Aviv', 'Istanbul', 'Cairo, Egypt', 'Lagos, Nigeria', 'Johannesburg',
  'Remote - Europe', 'Europe', 'Germany', 'Berlin', 'Paris, France', 'Paris / Berlin', 'Remote / Paris', 'Amsterdam', 'Madrid', 'Lisbon', 'Rome', 'Milan', 'Barcelona', 'Warsaw, Poland', 'Prague', 'Budapest',
  'Bucharest', 'Kyiv', 'Moscow', 'Stockholm', 'Oslo', 'Copenhagen', 'Helsinki', 'Vienna', 'Brussels', 'Zürich, Switzerland', 'São Paulo, Brazil', 'Mexico City',
]
const UNPLACED_TEXTS = ['Remote', '', '   ', 'Not specified', 'N/A', 'Worldwide', 'Anywhere in the world', 'Multiple Location', 'All locations', 'Hybrid', 'Onsite', 'us', ' ; ; ']
const UNKNOWN_TEXTS = ['Corporate Park Phase 2', '2 Locations', 'Building 5, Tech Park', 'Join us (Remote)', 'Work with us', 'Telecommute']
// Bare names that exist on both sides of the line: they are never let in on a guess. Whatever the list says about them later, "in" is not an
// acceptable answer for a text that could as well be Cambridge, Massachusetts.
const NEVER_BY_GUESS = ['Washington', 'Hamilton', 'Richmond', 'Cambridge', 'Oxford', 'Reading']

{
  const wrong = []
  for (const [text, code] of IN_TEXTS) {
    const v = classifyLocation(text, DEFAULT)
    if (v.verdict !== 'in') wrong.push(`${JSON.stringify(text)} -> ${v.verdict}`)
    else if (code && !(v.codes.length >= 1 && v.codes.includes(code))) wrong.push(`${JSON.stringify(text)} credited to ${v.codes.join(',')} (wanted ${code})`)
  }
  assert(wrong.length === 0, `${IN_TEXTS.length} places of the four regions are IN, each credited to the right country${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const wrong = OUT_TEXTS.filter(t => classifyLocation(t, DEFAULT).verdict !== 'out').map(t => `${JSON.stringify(t)} -> ${classifyLocation(t, DEFAULT).verdict}`)
  assert(wrong.length === 0, `${OUT_TEXTS.length} places outside the four regions (and look-alikes of places inside) are OUT${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const wrong = UNPLACED_TEXTS.filter(t => classifyLocation(t, DEFAULT).verdict !== 'unplaced').map(t => `${JSON.stringify(t)} -> ${classifyLocation(t, DEFAULT).verdict}`)
  assert(wrong.length === 0, `${UNPLACED_TEXTS.length} texts that name no place are UNPLACED${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const wrong = UNKNOWN_TEXTS.filter(t => classifyLocation(t, DEFAULT).verdict !== 'unknown').map(t => `${JSON.stringify(t)} -> ${classifyLocation(t, DEFAULT).verdict}`)
  assert(wrong.length === 0, `${UNKNOWN_TEXTS.length} texts with words nobody can place are UNKNOWN (never let in, never deleted by the purge)${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const wrong = NEVER_BY_GUESS.filter(t => classifyLocation(t, DEFAULT).verdict === 'in')
  assert(wrong.length === 0, `bare names that exist in the US and the UK are never IN on a guess${wrong.length ? ': ' + wrong.join(', ') : ''}`)
}

// Mixed texts: how several parts are combined.
assert(classifyLocation('USA / Remote', DEFAULT).verdict === 'out', '"USA / Remote": "Remote" only says how, the place named is foreign -> out')
assert(classifyLocation('Remote; United States', DEFAULT).verdict === 'out', '"Remote; United States" -> out')
assert(classifyLocation('Remote / Bangalore', DEFAULT).verdict === 'in', '"Remote / Bangalore": one allowed place is enough -> in')
assert(classifyLocation('New York or Pune', DEFAULT).verdict === 'in', 'alternatives written with "or": one allowed place is enough -> in')
assert(classifyLocation('Seattle or San Francisco', DEFAULT).verdict === 'out', 'two foreign alternatives -> out')
assert(classifyLocation('Seattle | Remote', DEFAULT).verdict === 'out', 'pipe separated: a foreign place and "Remote" -> out')
assert(classifyLocation('Remote\nAustin, TX', DEFAULT).verdict === 'out', 'a line break separates alternatives')
assert(classifyLocation('Austin, TX; Sydney', DEFAULT).verdict === 'in', 'semicolon separated: Sydney is enough -> in')
assert(classifyLocation('Sydney Or Melbourne', DEFAULT).verdict === 'in', 'upper-case "Or" separates alternatives (both are Australian)')
assert(classifyLocation('London OR Dublin', DEFAULT).verdict === 'in', 'London or Dublin: London is enough -> in')
assert(classifyLocation('Dublin OR Berlin', DEFAULT).verdict === 'out', 'Dublin or Berlin -> out')
assert(classifyLocation('Poland - Remote OR Romania - Remote', DEFAULT).verdict === 'out', 'two foreign countries and "Remote" -> out')
assert(classifyLocation('London, New York', DEFAULT).verdict === 'in', '"London, New York": the next name being a city does not demote London')
assert(classifyLocation('London, Ontario', DEFAULT).verdict === 'out', '"London, Ontario": a province after a weak name demotes it')
assert(classifyLocation('Melbourne, Florida', DEFAULT).verdict === 'out', '"Melbourne, Florida": a US state after a weak name demotes it')
assert(classifyLocation('Birmingham, Alabama', DEFAULT).verdict === 'out', '"Birmingham, Alabama" -> out')
assert(classifyLocation('Quezon City, NCR, Philippines', DEFAULT).verdict === 'out', 'a country named in the text outranks the state beside it (NCR is also in India)')
assert(classifyLocation('Bangalore, India, Remote - USA', DEFAULT).verdict === 'in' || classifyLocation('Bangalore, India, Remote - USA', DEFAULT).verdict === 'out', 'a text with an allowed and a foreign country in one segment never throws and is always a verdict')
// Letters that do not decompose must not split a name in two ("Kağıthane" must not leave "thane", a city in Maharashtra).
assert(classifyLocation('Kağıthane, Istanbul', DEFAULT).verdict === 'out', 'Turkish dotless i is folded, so "Kağıthane" is not read as "Kag" + "thane"')
assert(classifyLocation('Zürich', DEFAULT).verdict === 'out' && classifyLocation('Malmö', DEFAULT).verdict === 'out', 'accents are folded before the lookup')
assert(classifyLocation('BENGALURU', DEFAULT).verdict === 'in' && classifyLocation('bengaluru', DEFAULT).verdict === 'in' && classifyLocation('BenGaLuRu', DEFAULT).verdict === 'in', 'case does not matter for names')
// Two-letter codes count only when they stand alone in a text that has lower-case letters; an ALL-CAPS text says nothing through its short words.
assert(classifyLocation('Austin, TX', DEFAULT).verdict === 'out', '"TX" after a city is the state code')
assert(classifyLocation('IN - Pune', DEFAULT).verdict === 'in', '"IN - Pune" is Pune (the code is only a prefix)')
assert(classifyLocation('SAN JOSE', DEFAULT).verdict === 'out', 'ALL-CAPS "SAN JOSE" is read by its words, not as the codes SA and N')
assert(classifyLocation('WORK IN OFFICE', DEFAULT).verdict === 'unplaced' && classifyLocation('ANYWHERE IN THE WORLD', DEFAULT).verdict === 'unplaced' && classifyLocation('REMOTE - IN', DEFAULT).verdict === 'unplaced',
  'in an ALL-CAPS text "IN" is the English word, not the state of Indiana (mixed case "Remote - IN" is the state code)')
assert(classifyLocation('Remote - IN', DEFAULT).verdict === 'unknown', 'in a mixed-case text a stand-alone "IN" is Indiana or India: unknown (dropped at ingest, never deleted by the purge)')
// "us" the pronoun vs "US" the country
assert(classifyLocation('us', DEFAULT).verdict === 'unplaced', 'lower-case "us" is the pronoun')
assert(classifyLocation('US', DEFAULT).verdict === 'out', 'upper-case "US" is the country')

// results are frozen plain objects, and the same text always gives the same answer
{
  const v = classifyLocation('Pune', DEFAULT)
  assert(Object.isFrozen(v) && Object.isFrozen(v.codes), 'a verdict cannot be modified by a caller (it is shared through the memo)')
  assert(classifyLocation('Pune', DEFAULT) === v, 'a repeated text is answered from the memo')
}

// ------------------------------------------------------------------------------------------------ 3. strange input
{
  let threw = null
  const odd = [null, undefined, 0, 42, true, {}, [], ['Pune'], () => 1, Symbol.iterator.toString(), 'x'.repeat(100_000), '💼 Remote 🌍', '\u0000\u0001', '--', '...', ',,,', '()', '/', ' / ', 'a\tb\nc']
  const verdicts = new Set(['in', 'out', 'unplaced', 'unknown'])
  try {
    for (const o of odd) {
      const v = classifyLocation(o, DEFAULT)
      if (!verdicts.has(v.verdict) || !Array.isArray(v.codes)) throw new Error('bad verdict for ' + String(o).slice(0, 20))
    }
  } catch (e) { threw = e }
  assert(!threw, `${odd.length} strange inputs (null, numbers, objects, 100,000 characters, emoji, control characters) always get a verdict and never throw${threw ? ': ' + threw.message : ''}`)
  assert(classifyLocation(null, DEFAULT).verdict === 'unplaced' && classifyLocation(undefined, DEFAULT).verdict === 'unplaced', 'no location at all is unplaced')
}
{
  // Memo: 50,000 distinct texts fill it; it must reset without changing any answer.
  let wrong = 0
  for (let i = 0; i < 51_000; i++) {
    const city = i % 3 === 0 ? 'Pune' : i % 3 === 1 ? 'Austin, TX' : 'Remote'
    const want = i % 3 === 0 ? 'in' : i % 3 === 1 ? 'out' : 'unplaced'
    if (classifyLocation(`${city} ${i % 3 === 0 ? 'Office ' : ''}#${i}`.replace(/#\d+$/, '').trim() + (i % 3 === 2 ? '' : '') + ' '.repeat(i % 7), DEFAULT).verdict !== want) wrong++
    classifyLocation(`Desk ${i}, Pune`, DEFAULT) // keeps adding distinct keys
  }
  assert(wrong === 0, 'after the memo has filled and been cleared (51,000 distinct texts) the answers are still right')
  assert(classifyLocation('Pune', DEFAULT).verdict === 'in' && classifyLocation('Dublin', DEFAULT).verdict === 'out', 'and a fresh lookup after the reset agrees')
}

// ------------------------------------------------------------------------------------------------ 4. other settings give other answers (memo is per config)
{
  const IN_ONLY = resolveRegionConfig({ JOB_REGIONS: 'IN' })
  const GB_AE = resolveRegionConfig({ JOB_REGIONS: 'GB,AE' })
  const AU_ONLY = resolveRegionConfig({ JOB_REGIONS: 'AU' })
  assert(classifyLocation('London', DEFAULT).verdict === 'in' && classifyLocation('London', IN_ONLY).verdict === 'out', 'the same text is in for the default and out for India-only: the memo is kept per config')
  assert(classifyLocation('Mumbai', IN_ONLY).verdict === 'in' && classifyLocation('Mumbai', GB_AE).verdict === 'out', 'Mumbai is in for India, out for UK+UAE')
  assert(classifyLocation('Dubai', GB_AE).verdict === 'in' && classifyLocation('Dubai', IN_ONLY).verdict === 'out' && classifyLocation('Dubai', AU_ONLY).verdict === 'out', 'Dubai follows the AE switch')
  assert(classifyLocation('Sydney', AU_ONLY).verdict === 'in' && classifyLocation('Sydney', GB_AE).verdict === 'out', 'Sydney follows the AU switch')
  assert(classifyLocation('Remote - APAC', IN_ONLY).verdict === 'in' && classifyLocation('Remote - APAC', GB_AE).verdict === 'out', 'APAC stands for India, so it is in only when India is allowed')
  assert(classifyLocation('EMEA', GB_AE).verdict === 'in' && classifyLocation('EMEA', IN_ONLY).verdict === 'out', 'EMEA stands for the UK and the UAE')
  assert(classifyLocation('Remote', IN_ONLY).verdict === 'unplaced' && classifyLocation('Austin, TX', IN_ONLY).verdict === 'out', 'unplaced and US texts do not change with the regions')
  assert(classifyLocation('Newcastle, UK', AU_ONLY).verdict === 'out', 'Newcastle, UK is not Australian (and so out when only Australia is allowed)')
}

// ------------------------------------------------------------------------------------------------ 5. keep / drop helpers
assert(isLocationInRegions('Pune', DEFAULT) === true && isLocationInRegions('Austin, TX', DEFAULT) === false, 'isLocationInRegions: Pune kept, Austin dropped')
assert(isLocationInRegions('Remote', DEFAULT) === true && isLocationInRegions('', DEFAULT) === true, 'isLocationInRegions: "Remote" and empty are kept by default')
assert(isLocationInRegions('Corporate Park Phase 2', DEFAULT) === false, 'isLocationInRegions: an unknown text is dropped (whitelist)')
{
  const strict = resolveRegionConfig({ JOB_REGIONS_KEEP_UNPLACED: 'off' })
  assert(isLocationInRegions('Remote', strict) === false && isLocationInRegions('', strict) === false && isLocationInRegions('Pune', strict) === true, 'JOB_REGIONS_KEEP_UNPLACED=off drops "Remote" and empty, still keeps Pune')
  assert(jobRegionVerdict({ location: 'Remote' }, strict).keep === false && jobRegionVerdict({ location: 'Remote' }, strict).verdict === 'unplaced', 'jobRegionVerdict says unplaced + not kept under keep-unplaced=off')
}
{
  const off = resolveRegionConfig({ JOB_REGIONS: 'ALL' })
  assert(isLocationInRegions('Austin, TX', off) === true && isLocationInRegions('Corporate Park Phase 2', off) === true, 'with the rule off every text is kept')
  assert(jobRegionVerdict({ location: 'Austin, TX' }, off).keep === true, 'with the rule off jobRegionVerdict keeps every role')
  const list = [{ location: 'Austin, TX' }, { location: 'Pune' }]
  const r = keepJobsInRegions(list, off)
  assert(r.kept === list && r.dropped === 0 && r.counts.in === 2 && r.samples.length === 0, 'with the rule off keepJobsInRegions hands back the same list untouched')
  assert(countryCodeAllowed('US', off) === true && providerCanServe('usajobs', off) === true && allowedCountryCodes(off) === null && regionNotice(off) === null, 'with the rule off: every country code, every board, no restriction, no notice')
}
assert(jobRegionVerdict({ location: 'Pune, India' }, DEFAULT).keep === true && same(jobRegionVerdict({ location: 'Pune, India' }, DEFAULT).codes, ['IN']), 'jobRegionVerdict reads job.location')
assert(jobRegionVerdict(null, DEFAULT).verdict === 'unplaced' && jobRegionVerdict({}, DEFAULT).keep === true, 'jobRegionVerdict copes with a missing job or location')
{
  const jobs = [
    { id: 1, location: 'Austin, TX' }, { id: 2, location: 'Pune' }, { id: 3, location: 'Remote' }, { id: 4, location: 'Corporate Park Phase 2' },
    { id: 5, location: 'Corporate Park Phase 2' }, { id: 6, location: 'Telecommute' }, { id: 7 }, null, { id: 9, location: 'London' }, { id: 10, location: 'Berlin' },
  ]
  const r = keepJobsInRegions(jobs, DEFAULT, { sampleLimit: 1 })
  assert(same(r.kept.map(j => j?.id ?? null), [2, 3, 7, null, 9]), 'keepJobsInRegions keeps in + unplaced, in the original order')
  assert(r.dropped === 5 && same(r.counts, { in: 2, unplaced: 3, out: 2, unknown: 3 }), `keepJobsInRegions counts every verdict (${JSON.stringify(r.counts)}), dropped ${r.dropped}`)
  assert(same(r.samples, ['Corporate Park Phase 2']), 'unknown samples are distinct and limited by sampleLimit')
  const r2 = keepJobsInRegions(jobs, DEFAULT)
  assert(same(r2.samples, ['Corporate Park Phase 2', 'Telecommute']), 'by default up to 8 distinct unknown texts are listed (so a missing name shows in the logs)')
  const long = keepJobsInRegions([{ location: 'Zzzxq '.repeat(40) }], DEFAULT)
  assert(long.samples.length === 1 && long.samples[0].length === 80, 'a long unknown text is cut to 80 characters in the sample')
  assert(keepJobsInRegions('nope', DEFAULT).kept.length === 0 && keepJobsInRegions(undefined, DEFAULT).dropped === 0, 'a non-array input gives an empty result')
}

// ------------------------------------------------------------------------------------------------ 6. structured country fields
assert(countryCodeAllowed('IN', DEFAULT) === true && countryCodeAllowed('in', DEFAULT) === true && countryCodeAllowed(' au ', DEFAULT) === true, 'a two-letter code is read in any case, with spaces')
assert(countryCodeAllowed('IND', DEFAULT) === true && countryCodeAllowed('AUS', DEFAULT) === true && countryCodeAllowed('GBR', DEFAULT) === true && countryCodeAllowed('ARE', DEFAULT) === true, 'the three-letter codes of the four countries are allowed')
assert(countryCodeAllowed('UK', DEFAULT) === true, '"UK" is read as GB')
assert(countryCodeAllowed('US', DEFAULT) === false && countryCodeAllowed('DE', DEFAULT) === false && countryCodeAllowed('CA', DEFAULT) === false, 'other countries are not allowed')
assert(countryCodeAllowed('', DEFAULT) === null && countryCodeAllowed(null, DEFAULT) === null && countryCodeAllowed(undefined, DEFAULT) === null && countryCodeAllowed('India', DEFAULT) === null && countryCodeAllowed('X', DEFAULT) === null, 'an unreadable value answers null ("cannot tell"), never a guess')
assert(countryCodeAllowed('IN', resolveRegionConfig({ JOB_REGIONS: 'GB' })) === false && countryCodeAllowed('GB', resolveRegionConfig({ JOB_REGIONS: 'GB' })) === true, 'the answer follows the configured regions')

// ------------------------------------------------------------------------------------------------ 7. live job boards
for (const name of ['adzuna', 'remotive', 'remoteok', 'themuse', 'jobicy', 'someNewBoard', '', null, undefined]) {
  assert(providerCanServe(name, DEFAULT) === true, `board ${JSON.stringify(name)} can serve (a board that covers many countries or remote work is always asked)`)
}
assert(providerCanServe('reed', DEFAULT) === true, 'Reed (UK only) is asked while the UK is allowed')
assert(providerCanServe('reed', resolveRegionConfig({ JOB_REGIONS: 'IN,AU,AE' })) === false, 'Reed is not asked when the UK is switched off')
assert(providerCanServe('usajobs', DEFAULT) === false && providerCanServe('USAJOBS', DEFAULT) === false, 'USAJOBS (US federal jobs) is never asked while the US is not allowed')
assert(providerCanServe('arbeitnow', DEFAULT) === false, 'Arbeitnow (Germany) is never asked: that saves its 5.6 MB download and parse on every search that misses the cache')

// ------------------------------------------------------------------------------------------------ 8. what the screens say
assert(same(allowedCountryCodes(DEFAULT), ['IN', 'AU', 'GB', 'AE']), 'the country picker offers the four countries')
assert(allowedCountryCodes(DEFAULT) !== DEFAULT.regions, 'allowedCountryCodes returns a copy (a caller cannot change the config through it)')
assert(same(allowedCountryCodes(resolveRegionConfig({ JOB_REGIONS: 'IN' })), ['IN']), 'India-only: the picker offers India')
assert(regionNotice(DEFAULT) === 'NotCookedJobs lists jobs in India, Australia, the United Kingdom and the United Arab Emirates for now; more countries are coming.', 'the empty-search notice names the countries')
assert(regionNotice(resolveRegionConfig({ JOB_REGIONS: 'IN' })) === 'NotCookedJobs lists jobs in India for now; more countries are coming.', 'the notice follows the setting')
for (const code of REGION_CODES) assert(typeof REGION_NAMES[code] === 'string' && REGION_NAMES[code].length > 2, `REGION_NAMES has a readable name for ${code}`)

// ------------------------------------------------------------------------------------------------ 9. the places file agrees with the rule
// Every name written in the lists must be judged the way the list says. This catches a typo, a name pasted into the wrong list, and a
// later addition that quietly overrides an older one. (Names with "and" inside are skipped: " and " separates alternatives, so
// "Tyne and Wear" and "Bosnia and Herzegowina" are read as two names; they only matter when they stand alone.)
{
  let checked = 0
  const wrong = []
  for (const code of REGION_CODES) {
    const only = resolveRegionConfig({ JOB_REGIONS: code })
    for (const [kind, map] of [['strong', STRONG], ['weak', WEAK], ['country', COUNTRY_NAMES]]) {
      for (const name of map[code] || []) {
        if (/\band\b/i.test(name)) continue
        checked++
        const v = classifyLocation(name, only)
        if (v.verdict !== 'in' || !v.codes.includes(code)) wrong.push(`${code}/${kind} ${JSON.stringify(name)} -> ${v.verdict}`)
      }
    }
  }
  assert(checked > 600 && wrong.length === 0, `all ${checked} names of the four regions are IN under a config that allows their country${wrong.length ? ': ' + wrong.slice(0, 8).join('; ') : ''}`)
}
{
  let checked = 0
  const wrong = []
  const check = (label, name) => {
    if (/\band\b/i.test(name) || name.toLowerCase() === 'us') return
    checked++
    const v = classifyLocation(name, DEFAULT)
    if (v.verdict !== 'out') wrong.push(`${label} ${JSON.stringify(name)} -> ${v.verdict}`)
  }
  for (const names of Object.values(FOREIGN_COUNTRIES)) for (const n of names) check('country', n)
  for (const names of Object.values(FOREIGN_CITIES)) for (const n of names) check('city', n)
  for (const [n] of FOREIGN_PHRASES) check('phrase', n)
  for (const n of US_STATE_NAMES) check('us state', n)
  for (const n of CA_PROVINCE_NAMES) check('ca province', n)
  assert(checked > 450 && wrong.length === 0, `all ${checked} foreign countries, cities, states and provinces are OUT${wrong.length ? ': ' + wrong.slice(0, 8).join('; ') : ''}`)
}
{
  const wrong = NEUTRAL_WORDS.filter(w => classifyLocation(w, DEFAULT).verdict !== 'unplaced')
  assert(NEUTRAL_WORDS.length > 30 && wrong.length === 0, `all ${NEUTRAL_WORDS.length} neutral words ("remote", "hybrid", "anywhere" ...) alone are UNPLACED${wrong.length ? ': ' + wrong.join(', ') : ''}`)
}

// ------------------------------------------------------------------------------------------------ 10. what the independent review found (5 Nov 2026)
// A second reader tried the rule on texts a person meets every day and found five families of mistakes. Each block below is one family.
// The price of a wrong "out" is the purge, which DELETES. So wherever a text can be read two ways ("Sholinganallur, TN" is Tamil Nadu or
// Tennessee) the answer is "unknown": dropped at ingest and written to the log, but never deleted.
const wrongOf = (texts, verdict, config = DEFAULT) => texts
  .filter(t => classifyLocation(t, config).verdict !== verdict)
  .map(t => `${JSON.stringify(t)} -> ${classifyLocation(t, config).verdict}`)
const creditedWrong = pairs => pairs
  .filter(([t, code]) => !classifyLocation(t, DEFAULT).codes.includes(code))
  .map(([t, code]) => `${JSON.stringify(t)} credited to ${classifyLocation(t, DEFAULT).codes.join(',') || 'nobody'} (wanted ${code})`)

// 10a. Two letters that mean two things: TN is Tamil Nadu and Tennessee, WA is Western Australia and Washington, GA is Goa and Georgia ...
{
  const US_CA = new Set([...US_STATE_CODES, ...CA_PROVINCE_CODES])
  const ISO_CODES_OF_THE_FOUR_COUNTRIES = new Set([
    'IN', 'AU', 'AE', 'GB', // the countries themselves
    'AN', 'AP', 'AR', 'AS', 'BR', 'CH', 'CG', 'DH', 'DL', 'GA', 'GJ', 'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD', 'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'PB', 'PY',
    'RJ', 'SK', 'TN', 'TG', 'TR', 'UP', 'UK', 'WB', // India: ISO 3166-2:IN
    'CT', 'DD', 'DN', 'OR', 'TS', 'UL', 'UT', // India: older codes that some systems still print
    'NT', 'SA', 'WA', // Australia (ACT, NSW, QLD, TAS and VIC have three letters)
    'AJ', 'AZ', 'DU', 'FU', 'RK', 'SH', 'UQ', // the seven emirates
  ])
  const collide = [...US_CA].filter(c => ISO_CODES_OF_THE_FOUR_COUNTRIES.has(c)).sort()
  assert(same(collide, [...AMBIGUOUS_STATE_CODES].sort()), `AMBIGUOUS_STATE_CODES is exactly the set of US and Canadian codes that are also ISO codes of the four countries (${collide.join(' ')})`)
  assert([...AMBIGUOUS_STATE_CODES].every(c => US_CA.has(c)), 'every ambiguous code is one that would otherwise be read as a US state or a Canadian province')
}
{
  const UNKNOWN_BY_CODE = ['Sholinganallur, TN', 'Ambattur, TN', 'Karratha, WA', 'Bunbury, WA', 'Betim, GA', 'Remote - IN', 'Remote, TN', 'Somewhere, OR', 'Remote, WA',
    'Zunheboto, NL', 'Gyalshing, SK', 'Tezu, AR', 'Pithoragarh, UT', 'Remote, AZ']
  const wrong = wrongOf(UNKNOWN_BY_CODE, 'unknown')
  assert(wrong.length === 0, `${UNKNOWN_BY_CODE.length} unlisted places beside TN / WA / GA / IN / OR are UNKNOWN, not OUT (the purge never deletes a role that may be in Tamil Nadu or Western Australia)${wrong.length ? ': ' + wrong.join('; ') : ''}`)
  assert(UNKNOWN_BY_CODE.every(t => !isLocationInRegions(t, DEFAULT)), 'and they are still dropped at ingest (a whitelist never lets a guess in)')
}
{
  const STILL_IN = [['Chennai, TN', 'IN'], ['Perth, WA', 'AU'], ['Fremantle, WA', 'AU'], ['Panaji, GA', 'IN'], ['Dehradun, UT', 'IN'], ['Rourkela, OR', 'IN'], ['Abu Dhabi, AZ', 'AE'],
    ['Itanagar, AR', 'IN'], ['Bangalore, IN', 'IN'], ['Hyderabad, IN', 'IN'], ['Delhi, IN', 'IN'], ['New Delhi, IN', 'IN'], ['Pune, IN', 'IN'], ['Salem, TN', 'IN'], ['Sydney, NSW, AU', 'AU']]
  const wrong = wrongOf(STILL_IN.map(p => p[0]), 'in').concat(creditedWrong(STILL_IN))
  assert(wrong.length === 0, `${STILL_IN.length} listed places followed by one of those codes are still IN, credited to the right country${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const STILL_OUT = ['Memphis, TN', 'Seattle, WA', 'Tacoma, WA', 'Atlanta, GA', 'Portland, OR', 'Phoenix, AZ', 'Indianapolis, IN', 'Baton Rouge, LA', 'Minneapolis, MN', 'Salt Lake City, UT',
    'Little Rock, AR', 'Stamford, CT', 'Bristol, TN', 'Salem, OR', 'Smallville, TX', 'Foo Bar, CA', 'Sholinganallur, TX', 'Karratha, TX', 'Tirupur, Tennessee', 'Ambattur, Tennessee',
    'Birmingham Office, AL', 'Plymouth Hybrid, MI']
  const wrong = wrongOf(STILL_OUT, 'out')
  assert(wrong.length === 0, `${STILL_OUT.length} US places (listed, or beside a code that only means a US state, or beside a state's name) are still OUT${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const r = keepJobsInRegions([{ location: 'Ambattur, TN' }, { location: 'Seattle, WA' }, { location: 'Chennai, TN' }], DEFAULT)
  assert(r.counts.unknown === 1 && r.counts.out === 1 && r.counts.in === 1 && same(r.samples, ['Ambattur, TN']), 'an unlisted place beside TN shows up as an unknown sample in the log, a listed US place does not')
}

// 10b. Names that nobody else has: a foreign country written beside them does not make the text foreign ("Mumbai, Singapore" lists two places).
{
  const bad = []
  for (const [code, names] of Object.entries(CLEAR_NAMES)) {
    const strong = new Set((STRONG[code] || []).map(n => n.toLowerCase()))
    for (const n of names) if (!strong.has(n.toLowerCase())) bad.push(`${code} ${n}`)
  }
  const total = Object.values(CLEAR_NAMES).reduce((n, list) => n + list.length, 0)
  assert(total > 60 && bad.length === 0, `all ${total} clear names are also strong names of their region${bad.length ? ': ' + bad.join(', ') : ''}`)
}
{
  const wrong = []
  let checked = 0
  for (const [code, names] of Object.entries(CLEAR_NAMES)) {
    for (const n of names) {
      for (const text of [n, `${n}, Singapore`, `${n} - USA`, `${n}, TX`, `Remote - ${n}`, `${n}, Pakistan`]) {
        checked++
        const v = classifyLocation(text, DEFAULT)
        if (v.verdict !== 'in' || !v.codes.includes(code)) wrong.push(`${JSON.stringify(text)} -> ${v.verdict}`)
      }
    }
  }
  assert(wrong.length === 0, `${checked} texts that put a foreign country or a US state beside a clear name are IN: the clear name is never demoted${wrong.length ? ': ' + wrong.slice(0, 6).join('; ') : ''}`)
}
{
  const JOINERS = [['Mumbai, Singapore', 'IN'], ['Bengaluru & Singapore', 'IN'], ['Mumbai/Singapore', 'IN'], ['Pune - USA', 'IN'], ['Mumbai / Singapore', 'IN'], ['Mumbai; Singapore', 'IN'],
    ['Mumbai and Singapore', 'IN'], ['Singapore / Mumbai', 'IN'], ['Singapore, Mumbai', 'IN'], ['India, Singapore', 'IN'], ['Canada Bay, New South Wales', 'AU'], ['Holland Park, Queensland', 'AU'],
    ['Denmark, Western Australia', 'AU'], ['Canada Bay', 'AU'], ['One Canada Square, London', 'GB'], ['Holland Park, London', 'GB'], ['Canada Water, London', 'GB'], ['Denmark Hill, London', 'GB'],
    ['Poland Street, London', 'GB'], ['Dubai, Saudi Arabia', 'AE'], ['Sydney & Singapore', 'AU'], ['Dubai & Riyadh', 'AE'], ['Melbourne and Auckland', 'AU']]
  const wrong = wrongOf(JOINERS.map(p => p[0]), 'in').concat(creditedWrong(JOINERS))
  assert(wrong.length === 0, `${JOINERS.length} texts that list an allowed place together with a foreign country (or a street that carries a country's name) are IN${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const STAYS_OUT = ['Hyderabad, Pakistan', 'Quezon City, NCR, Philippines', 'Debrecen, Hajdu-Bihar, Hungary', 'Kota Kinabalu, Sabah, Malaysia', 'Singapore / Manila', 'Holland, Michigan', 'Denmark, Wisconsin']
  const wrong = wrongOf(STAYS_OUT, 'out')
  assert(wrong.length === 0, `${STAYS_OUT.length} texts where a foreign country or state names the place beside a name that is NOT clear (or beside no allowed name at all) stay OUT${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
// Alternatives: one allowed place is enough; otherwise a part that may be an allowed place (unknown) outranks a part that is foreign, so a role listed in
// several places is never deleted because one of them was unreadable.
assert(classifyLocation('Corporate Park Phase 2; Austin, TX', DEFAULT).verdict === 'unknown' && classifyLocation('Sholinganallur, TN | Seattle, WA', DEFAULT).verdict === 'unknown', 'an unreadable alternative beside a foreign one is UNKNOWN, not OUT')
assert(classifyLocation('Corporate Park Phase 2; Pune', DEFAULT).verdict === 'in' && classifyLocation('Remote; Austin, TX', DEFAULT).verdict === 'out', 'an allowed alternative wins; "Remote" beside a foreign place stays OUT')
// "&" separates alternatives like "and" does; a slash without spaces does not (it is as often a hierarchy: "Kağıthane/İstanbul", "Sydney/NSW").
assert(classifyLocation('Sydney & Singapore', DEFAULT).verdict === 'in' && classifyLocation('Singapore&Sydney', DEFAULT).verdict === 'in', '"&" separates alternatives, spaced or not')
assert(classifyLocation('Mumbai &amp; Singapore', DEFAULT).verdict === 'in' && classifyLocation('Seattle &amp; Portland', DEFAULT).verdict === 'out', 'an entity-encoded ampersand ("&amp;") is one separator, not a word nobody can place')
assert(classifyLocation('Kağıthane/İstanbul, Turkey', DEFAULT).verdict === 'out' && classifyLocation('Sydney/NSW', DEFAULT).verdict === 'in' && classifyLocation('Pune/Mumbai', DEFAULT).verdict === 'in', 'a slash without spaces is read together with its neighbours: a hierarchy stays one text')
assert(classifyLocation('N/A', DEFAULT).verdict === 'unplaced' && classifyLocation('Hybrid/Remote', DEFAULT).verdict === 'unplaced' && classifyLocation('Remote/USA', DEFAULT).verdict === 'out', 'N/A, Hybrid/Remote and Remote/USA are read as before')

// 10c. Letters nobody here can read: a role in "東京都" or "Москва" is not "a role that names no place".
{
  const UNREADABLE = ['東京都', 'Москва', 'الرياض', 'बेंगलुरु, कर्नाटक', 'Remote - 全球', 'Αθήνα', 'Remote (서울)']
  const wrong = wrongOf(UNREADABLE, 'unknown')
  assert(wrong.length === 0, `${UNREADABLE.length} texts in another script are UNKNOWN: dropped at ingest and listed in the log, never kept as "no place" and never deleted${wrong.length ? ': ' + wrong.join('; ') : ''}`)
  const MIXED_OUT = ['Tokyo 東京', '北京, China', 'Москва, Russia', 'Seoul (서울)']
  const MIXED_IN = ['Mumbai (मुंबई)', 'मुंबई, India', 'Dubai - دبي', 'Bengaluru 🇮🇳', 'Pune, महाराष्ट्र']
  assert(wrongOf(MIXED_OUT, 'out').length === 0 && wrongOf(MIXED_IN, 'in').length === 0, `a readable name beside the other script decides: ${MIXED_OUT.length} foreign are OUT, ${MIXED_IN.length} allowed are IN${wrongOf(MIXED_OUT, 'out').concat(wrongOf(MIXED_IN, 'in')).join('; ')}`)
  const SYMBOLS = ['💼 Remote 🌍', '🌍', 'Remote 🏠', '— Remote —', '★ Hybrid ★']
  assert(wrongOf(SYMBOLS, 'unplaced').length === 0, `emoji and symbols are not letters: ${SYMBOLS.length} texts that only carry them stay UNPLACED${wrongOf(SYMBOLS, 'unplaced').join('; ')}`)
}

// 10d. US towns named after an allowed place, and allowed places that look like US towns.
{
  const TOWNS_OUT = ['Wakefield, MA', 'Bradford, PA', 'Brisbane, CA', 'Peterborough, ON', 'Indian Wells, CA', 'Indian Trail, NC', 'Wales, WI', 'Scotland, PA', 'Plymouth Meeting, PA',
    'Newbury Park, CA', 'Hobart, Indiana', 'Madras, Oregon', 'England, Arkansas', 'Wales, Wisconsin', 'Bradford, Pennsylvania', 'Kota Kinabalu', 'Kota Bharu', 'Kota Damansara, Selangor']
  const wrong = wrongOf(TOWNS_OUT, 'out')
  assert(wrong.length === 0, `${TOWNS_OUT.length} towns that share a name with an allowed place (Wakefield MA, Brisbane CA, Indian Wells CA, Kota Kinabalu ...) are OUT${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  const TOWNS_IN = [['Bradford, UK', 'GB'], ['Bradford', 'GB'], ['Bradford, West Yorkshire', 'GB'], ['Wakefield, West Yorkshire', 'GB'], ['Brisbane, QLD', 'AU'], ['Peterborough, England', 'GB'],
    ['Plymouth, UK', 'GB'], ['Newbury, Berkshire', 'GB'], ['Wales', 'GB'], ['Wales, UK', 'GB'], ['Cardiff, Wales', 'GB'], ['Scotland', 'GB'], ['England', 'GB'], ['Sydney Business Park, NSW', 'AU'],
    ['Manchester Road, Reading, UK', 'GB'], ['London Bridge, UK', 'GB'], ['Newcastle Business Park, NSW', 'AU'], ['Kota', 'IN'], ['Kota, Rajasthan', 'IN'], ['Delhi', 'IN'], ['Indian Ocean Territory, Perth', 'AU'],
    ['Perth Airport, WA', 'AU'], ['Perth Business Park, WA', 'AU'], ['Indian Subcontinent', 'IN']]
  const wrong = wrongOf(TOWNS_IN.map(p => p[0]), 'in').concat(creditedWrong(TOWNS_IN))
  assert(wrong.length === 0, `${TOWNS_IN.length} places of the four regions with a famous namesake are still IN when nothing says the other one${wrong.length ? ': ' + wrong.join('; ') : ''}`)
}
{
  // A country name settles the question: a US state beside it does not turn it into a town. Only England, Scotland and Wales (also small US towns) can be.
  const SETTLES = [['India, Texas', 'IN'], ['Australia, Ohio', 'AU'], ['United Arab Emirates, Florida', 'AE'], ['United Kingdom, Texas', 'GB'], ['UK, Ohio', 'GB'], ['Mumbai, India, Texas', 'IN'], ['Remote, India, California', 'IN']]
  const wrong = wrongOf(SETTLES.map(p => p[0]), 'in').concat(creditedWrong(SETTLES))
  assert(wrong.length === 0, `${SETTLES.length} country names followed by a US state are still IN: the country settles the question${wrong.length ? ': ' + wrong.join('; ') : ''}`)
  const TOWN_NAMED_OUT = ['England, Texas', 'Scotland, Texas', 'Wales, Ohio', 'England, Ohio']
  assert(wrongOf(TOWN_NAMED_OUT, 'out').length === 0, 'but England, Scotland and Wales followed by a US state (not an ambiguous code) are small US towns: OUT')
}
// Release 28: the address written the other way round (the state, or "US", first and the town last: "US-FL-Lake Wales"), and three names that
// contain a word of an allowed place without being one.
{
  const BACKWARDS_OUT = ['US-FL-Lake Wales', 'FL - Lake Wales', 'Lake Wales', 'Lake Wales, FL', 'Lake Wales, Florida', 'US-AR-England', 'US-AR-Wales', 'TX - Wales', 'Texas, England',
    'Texas - Remote - Wales', 'PA - North Wales', 'USA - Pennsylvania - North Wales', 'Pennsylvania, North Wales', 'Remote, TX, Wales', 'Scotland, SD']
  const wrong = wrongOf(BACKWARDS_OUT, 'out')
  assert(wrong.length === 0, `${BACKWARDS_OUT.length} US towns named England, Scotland or Wales (or Lake Wales) are OUT whether the state comes after the town or before it${wrong.length ? ': ' + wrong.join('; ') : ''}`)
  const BACKWARDS_IN = [['Wales', 'GB'], ['Cardiff, Wales', 'GB'], ['Wales, Cardiff', 'GB'], ['Remote - Wales', 'GB'], ['South Wales', 'GB'], ['North Wales, UK', 'GB'], ['Cardiff, South Glamorgan, Wales, UK', 'GB'],
    ['London, England, United Kingdom', 'GB'], ['Remote, United Kingdom, Wales', 'GB'], ['United States, England', 'GB'], ['US, Wales', 'GB'], ['USA - Wales', 'GB'],
    ['Houston, TX, London, England', 'GB'], ['Houston, TX, Wales, UK', 'GB'], ['Itanagar, AR, Wales', 'IN'], ['WA - Wales', 'GB'], ['TN - Wales', 'GB'], ['India - AR - Itanagar', 'IN'],
    ['New South Wales', 'AU'], ['Sydney, New South Wales', 'AU']]
  const wrongIn = wrongOf(BACKWARDS_IN.map(p => p[0]), 'in').concat(creditedWrong(BACKWARDS_IN))
  assert(wrongIn.length === 0, `${BACKWARDS_IN.length} real places of the four regions stay IN: a country named after the town, an ambiguous code on its own (WA, TN, AR) or "US" without a state do not make England or Wales a US town${wrongIn.length ? ': ' + wrongIn.join('; ') : ''}`)
  const NAMES_OUT = ['British Indian Ocean Territory', 'Diego Garcia, British Indian Ocean Territory', 'Ali Al Salem', 'Ali Al Salem Air Base', 'Ali Al Salem, Kuwait']
  assert(wrongOf(NAMES_OUT, 'out').length === 0, 'the British Indian Ocean Territory (not "Indian") and the Ali Al Salem air base in Kuwait (not Salem in Tamil Nadu) are OUT')
  const NAMES_STAY = [['Salem', 'IN'], ['Salem, Tamil Nadu', 'IN'], ['Indian Ocean Territory, Perth', 'AU'], ['Indian Subcontinent', 'IN']]
  const wrongStay = wrongOf(NAMES_STAY.map(p => p[0]), 'in').concat(creditedWrong(NAMES_STAY))
  assert(wrongStay.length === 0, `Salem in Tamil Nadu and the Australian Indian Ocean Territories stay IN${wrongStay.length ? ': ' + wrongStay.join('; ') : ''}`)
}
assert(same([...TOWN_COUNTRY_NAMES].sort(), ['england', 'scotland', 'wales']) && TOWN_COUNTRY_NAMES.every(n => COUNTRY_NAMES.GB.includes(n)), 'the country names that are also US town names are England, Scotland and Wales')
// What the rule gets wrong on purpose, written down so that a later change that fixes one of these does so knowingly.
{
  const KNOWN_LIMITS_KEPT = [['Hobart, IN', 'AU'], ['Madras, OR', 'IN'], ['England, AR', 'GB'], ['Scotland, CT', 'GB'], ['LONDON, ON', 'GB'], ['BIRMINGHAM, AL', 'GB']]
  const wrong = wrongOf(KNOWN_LIMITS_KEPT.map(p => p[0]), 'in').concat(creditedWrong(KNOWN_LIMITS_KEPT))
  assert(wrong.length === 0, `known limit: ${KNOWN_LIMITS_KEPT.length} US towns whose code is also Indian or Australian (IN OR AR CT), or written in capitals, are kept as the allowed place${wrong.length ? ': ' + wrong.join('; ') : ''}`)
  const KNOWN_LIMITS_DROPPED = ['Sydney, Singapore', 'Sydney/Singapore', 'Hyderabad, Singapore']
  assert(wrongOf(KNOWN_LIMITS_DROPPED, 'out').length === 0, 'known limit: a list that puts a foreign country next to a name that is not clear (Sydney, Hyderabad) is read as foreign')
}

// 10e. A very long text: only its first 300 characters are read (a location is never that long), so it can neither take time nor fill the memo.
{
  const long = 'Zzzxq '.repeat(20_000)
  const t0 = performance.now()
  let last
  for (let i = 0; i < 100; i++) last = classifyLocation(`${i} ${long}`, DEFAULT)
  const ms = performance.now() - t0
  assert(last.verdict === 'unknown' && ms < 300, `100 distinct texts of 120,000 characters are judged in ${Math.round(ms)} ms (limit 300)`)
  assert(classifyLocation('Pune ' + long, DEFAULT).verdict === 'in', 'a place named at the start of a very long text is found')
  assert(classifyLocation(long + ' Pune', DEFAULT).verdict === 'unknown', 'a place named after the first 300 characters is not read')
  assert(classifyLocation(`${'Remote, '.repeat(30)}Pune`, DEFAULT).verdict === 'in', 'a 240-character text is read to its end')
}

// ------------------------------------------------------------------------------------------------ 11. which countries a text names (Release 23)
// The place search of the Jobs page asks THIS rule where a role's text is, instead of looking for the bare words: a search for "United Kingdom" has
// to find "London", "Manchester" and "Edinburgh, Scotland", a search for "Australia" has to find "Sydney, NSW", and neither may find
// "London, Ontario" or "Tacoma, WA". placeCountries() is the one function it asks; the search suites (tests/jobs/search-country-places.mjs and
// search-region-service.mjs) pin what the search does with the answer, this block pins the answer itself.
{
  const NAMES_ONE = [
    ['London', 'GB'], ['London, UK', 'GB'], ['Manchester, UK', 'GB'], ['Birmingham', 'GB'], ['Cardiff', 'GB'], ['Edinburgh, Scotland', 'GB'], ['Glasgow, Scotland', 'GB'], ['Belfast', 'GB'], ['Greater London', 'GB'],
    ['Hybrid - London, UK', 'GB'], ['Remote, UK', 'GB'], ['UK', 'GB'], ['United Kingdom', 'GB'], ['England', 'GB'], ['Wales', 'GB'], ['Northern Ireland', 'GB'], ['Newcastle upon Tyne', 'GB'],
    ['Sydney', 'AU'], ['Sydney, NSW', 'AU'], ['Brisbane', 'AU'], ['Canberra', 'AU'], ['Hobart, TAS', 'AU'], ['Perth', 'AU'], ['Perth, WA', 'AU'], ['Melbourne, VIC, Australia', 'AU'], ['Remote, Australia', 'AU'], ['Australia', 'AU'],
    ['Dubai', 'AE'], ['Dubai, UAE', 'AE'], ['Abu Dhabi', 'AE'], ['Abu Dhabi Emirate', 'AE'], ['Sharjah', 'AE'], ['Ras Al Khaimah', 'AE'], ['United Arab Emirates', 'AE'],
    ['Mumbai', 'IN'], ['New Delhi', 'IN'], ['Delhi NCR', 'IN'], ['Bangalore Urban', 'IN'], ['Whitefield, Bengaluru', 'IN'], ['Pune, Maharashtra', 'IN'], ['Hyderabad, Telangana', 'IN'], ['Bengaluru, Karnataka, India', 'IN'],
    ['Gurgaon; Noida; Pune', 'IN'], ['Remote - India', 'IN'], ['India', 'IN'], ['Mumbai, Singapore', 'IN'],
  ]
  const wrongOne = NAMES_ONE.filter(([t, code]) => placeCountries(t) !== code).map(([t, code]) => `${JSON.stringify(t)} -> ${JSON.stringify(placeCountries(t))} (wanted ${code})`)
  assert(wrongOne.length === 0, `${NAMES_ONE.length} texts that name a place of one country are read as that country (bare city names and spelled-out countries alike)${wrongOne.length ? ': ' + wrongOne.join('; ') : ''}`)
  // the same texts are kept by the rule that decides what the site stores: the search and the store agree on every one of them
  const disagree = NAMES_ONE.filter(([t, code]) => { const v = classifyLocation(t, DEFAULT); return v.verdict !== 'in' || !v.codes.includes(code) }).map(([t]) => JSON.stringify(t))
  assert(disagree.length === 0, `and the storing rule keeps every one of them, credited to the same country (${disagree.length ? 'disagree: ' + disagree.join('; ') : 'no disagreement'})`)

  const NAMES_NONE = ['Remote', 'Anywhere', 'Austin, TX', 'London, Ontario', 'London, ON', 'Tacoma, WA', 'Birmingham, AL', 'Manchester, NH', 'Wales, WI', 'Indianapolis, IN',
    'Singapore', 'Dublin, Ireland', 'Hyderabad, Singapore', 'Sydney, Singapore', 'tacoma, wa', '']
  const wrongNone = NAMES_NONE.filter(t => placeCountries(t) !== '').map(t => `${JSON.stringify(t)} -> ${JSON.stringify(placeCountries(t))}`)
  assert(wrongNone.length === 0, `${NAMES_NONE.length} texts that name none of the four countries (remote, US and Canadian namesakes, other countries, empty) are read as no country${wrongNone.length ? ': ' + wrongNone.join('; ') : ''}`)
  assert(placeCountries(null) === '' && placeCountries(undefined) === '' && placeCountries(12345) === '' && placeCountries({}) === '' && placeCountries(NaN) === '', 'a missing or non-text location is read as no country, never an error')

  // a name two of the countries share is settled by what stands beside it
  assert(placeCountries('Newcastle, UK') === 'GB' && placeCountries('Newcastle, NSW') === 'AU', 'Newcastle is Newcastle upon Tyne beside "UK" and Newcastle in New South Wales beside "NSW"')
  assert(placeCountries('Perth, Scotland') === 'GB' && placeCountries('Perth, WA') === 'AU' && placeCountries('Perth') === 'AU', 'Perth is Scottish beside "Scotland", Australian beside "WA" and on its own')
  // the text is read as the board wrote it: a two-letter code only counts in capitals beside a lower-case word
  assert(placeCountries('Perth, WA') === 'AU' && placeCountries('Tacoma, WA') === '', '"WA" is Western Australia beside Perth and Washington beside Tacoma')
  assert(placeCountries('LONDON, ON') === 'GB', 'known limit: a text written all in capitals cannot use its state code, so "LONDON, ON" is read as London (the storing rule keeps it too)')

  // a text that lists places of several countries names all of them, always in the order India, Australia, UK, UAE
  assert(placeCountries('London; Bengaluru') === 'IN,GB' && placeCountries('Bengaluru, India; London, UK') === 'IN,GB', 'two countries in one text: both are named, in the fixed order (India before the UK, whichever comes first in the text)')
  assert(placeCountries('London and Dubai') === 'GB,AE' && placeCountries('Dubai & London') === 'GB,AE' && placeCountries('Sydney / London') === 'AU,GB' && placeCountries('Bengaluru | Pune | London') === 'IN,GB', 'a list split by "and", "&", "/" or "|" is read place by place')
  assert(placeCountries('Dubai; London; Mumbai') === 'IN,GB,AE', 'three countries: all three, in the fixed order')
  // a region whose NAME holds the word "and" is read whole (Release 23, after the independent review): it is one place, not the end of one and the start of another
  assert(placeCountries('Tyne and Wear') === 'GB' && placeCountries('Tyne & Wear') === 'GB' && placeCountries('Tyne&Wear') === 'GB' && placeCountries('Jammu and Kashmir') === 'IN' && placeCountries('Dumfries and Galloway') === 'GB',
    'Tyne and Wear, Dumfries and Galloway and Jammu and Kashmir are read as one place each, with or without "&" (the storing rule still splits them: a text with nothing else in it is not stored, as before)')
  // a name that something beside it turns into a place of another country is not counted, even in a text that names places of two of ours
  const DEMOTED = ['Birmingham, AL, Dubai, Mumbai', 'London, Ontario, Dubai, Mumbai', 'Tacoma, WA, Dubai, Mumbai', 'Sydney, Nova Scotia, Dubai, Mumbai', 'Perth Amboy, NJ, Dubai, Mumbai']
  const wrongDemoted = DEMOTED.filter(t => placeCountries(t) !== 'IN,AE').map(t => `${JSON.stringify(t)} -> ${JSON.stringify(placeCountries(t))}`)
  assert(wrongDemoted.length === 0, `${DEMOTED.length} texts that list Dubai and Mumbai after a US or Canadian look-alike (Birmingham, AL; London, Ontario ...) name India and the UAE only${wrongDemoted.length ? ': ' + wrongDemoted.join('; ') : ''}`)

  // Release 23, after the independent review. A country the text names outright ("United Kingdom", "Australia", the code GB) settles the places beside it, whatever
  // kind of name they are: "Penrith, Cumbria, United Kingdom" is Cumbria's Penrith, not the one in New South Wales, and "Sydney, New South Wales, Australia, APAC" is
  // Sydney, not India (APAC stands for India only when nothing better is said). Only a CLEAR name (Mumbai, Dubai ...) stays beside a named country: there the text
  // lists two places, as the storing rule already reads "Mumbai, Singapore".
  const SETTLED = [
    ['Penrith, Cumbria, United Kingdom', 'GB'], ['Croydon, Australia', 'AU'], ['Windsor, UK', 'GB'], ['Hove, Australia', 'AU'], ['Sydney, Scotland', 'GB'],
    ['Sydney, New South Wales, Australia, APAC', 'AU'], ['Remote, Australia, APAC', 'AU'], ['Australia, APAC', 'AU'], ['India, APAC', 'IN'], ['APAC', 'IN'], ['Remote - EMEA', 'GB'],
    ['Newcastle, GB', 'GB'], ['Perth, GB', 'GB'], ['Newcastle, AU', 'AU'],
    ['Dubai, Mumbai, India', 'IN,AE'], ['India, UK', 'IN,GB'], ['Australia, India', 'IN,AU'],
  ]
  const wrongSettled = SETTLED.filter(([t, codes]) => placeCountries(t) !== codes).map(([t, codes]) => `${JSON.stringify(t)} -> ${JSON.stringify(placeCountries(t))} (wanted ${codes})`)
  assert(wrongSettled.length === 0, `${SETTLED.length} texts that name a country outright are read as that country (a clear name beside it stays; anything else yields)${wrongSettled.length ? ': ' + wrongSettled.join('; ') : ''}`)
  // ... and a "Name and Name" that is ONE region is not a list: the county of Newcastle is Tyne and Wear, the council area of Perth is Perth and Kinross
  const WHOLE = [
    ['Newcastle, Tyne and Wear', 'GB'], ['Newcastle, Tyne & Wear', 'GB'], ['Newcastle, Tyne and Wear, United Kingdom', 'GB'], ['Perth and Kinross', 'GB'], ['Perth and Kinross, Scotland, UK', 'GB'],
    ['Perth &amp; Kinross', 'GB'],
  ]
  const wrongWhole = WHOLE.filter(([t, codes]) => placeCountries(t) !== codes).map(([t, codes]) => `${JSON.stringify(t)} -> ${JSON.stringify(placeCountries(t))} (wanted ${codes})`)
  assert(wrongWhole.length === 0, `${WHOLE.length} texts with Tyne and Wear or Perth and Kinross are read as the UK, not as Newcastle or Perth in Australia${wrongWhole.length ? ': ' + wrongWhole.join('; ') : ''}`)
  // "City, State": a name another country shares (Canterbury, Camden, Windsor ...), followed directly by a STATE of a different allowed country, is a place of that state
  const QUALIFIED = [
    ['Canterbury, NSW', 'AU'], ['Canterbury NSW', 'AU'], ['Camden, NSW', 'AU'], ['Kensington, New South Wales', 'AU'], ['Enfield, NSW', 'AU'], ['Greenwich, NSW', 'AU'], ['Chester, NSW', 'AU'],
    ['Croydon, NSW', 'AU'], ['Windsor, Queensland', 'AU'], ['Hamilton, QLD', 'AU'], ['Camden South, Australia', 'AU'], ['Cardiff South, Australia', 'AU'], ['Blackburn South, Australia', 'AU'],
    ['Leeds, Tasmania', 'AU'], ['Bristol, Western Australia', 'AU'], ['Salem, Maharashtra', 'IN'], ['Camden, Karnataka', 'IN'],
  ]
  const wrongQualified = QUALIFIED.filter(([t, codes]) => placeCountries(t) !== codes).map(([t, codes]) => `${JSON.stringify(t)} -> ${JSON.stringify(placeCountries(t))} (wanted ${codes})`)
  assert(wrongQualified.length === 0, `${QUALIFIED.length} "City, State" texts whose city is shared with another country are read as the country of the state (Canterbury, NSW is Sydney's, not Kent's)${wrongQualified.length ? ': ' + wrongQualified.join('; ') : ''}`)
  // ... but only a STATE does that: a clear CITY beside a name lists two places, and the same country's state changes nothing
  const STILL_TWO = [
    ['Mumbai, NSW', 'IN,AU'], ['Dubai, Queensland', 'AU,AE'], // a clear name is never turned into a place of the state beside it
    ['Remote, GB, NSW', 'AU,GB'], // nor is a country code: the text names the UK AND a state of Australia
    ['London, Dubai', 'GB,AE'], ['Dubai, London', 'GB,AE'], ['London, Mumbai', 'IN,GB'], ['Camden, Mumbai', 'IN,GB'], ['Sydney, Mumbai', 'IN,AU'], ['Perth, Dubai', 'AU,AE'], ['Pune, Perth', 'IN,AU'],
    ['Canterbury, Kent', 'GB'], ['Canterbury, UK', 'GB'], ['Canterbury, Australia', 'AU'], ['Sydney, NSW', 'AU'], ['Perth, Western Australia', 'AU'], ['Camden, England', 'GB'],
    ['Canterbury, Sydney, NSW', 'AU,GB'], // KNOWN LIMIT: only a state right after the name qualifies it, so the suburb-then-city form is read as both
    ['London, Sydney NSW', 'AU,GB'], // ... which is also what keeps a list of a city and a suburb read as the two places it names
  ]
  const wrongTwo = STILL_TWO.filter(([t, codes]) => placeCountries(t) !== codes).map(([t, codes]) => `${JSON.stringify(t)} -> ${JSON.stringify(placeCountries(t))} (wanted ${codes})`)
  assert(wrongTwo.length === 0, `${STILL_TWO.length} texts with a clear city, the state of the same country, or a country beside the name are read as before${wrongTwo.length ? ': ' + wrongTwo.join('; ') : ''}`)
  // ... and the storing rule is untouched: it still credits "Canterbury, NSW" to both countries and keeps it, so nothing stored changes
  const sc = classifyLocation('Canterbury, NSW', DEFAULT)
  assert(sc.verdict === 'in' && sc.codes.includes('GB') && sc.codes.includes('AU'), 'the storing rule still keeps "Canterbury, NSW" and credits it to both countries (the search is the only reader that settles it)')
  // the lists in the lexicon: every state is a clear name of its own country (the rule treats a state as a name nobody else has)
  const stateNotClear = Object.entries(STATE_NAMES).flatMap(([code, list]) => list.filter(n => !(CLEAR_NAMES[code] || []).includes(n)).map(n => `${n} (${code})`))
  assert(stateNotClear.length === 0, `every STATE_NAMES entry is also a CLEAR_NAMES entry of the same country${stateNotClear.length ? ': ' + stateNotClear.join(', ') : ''}`)
  // the lists still work: "and" between two places is still the end of one and the start of the next
  assert(placeCountries('Sydney and Melbourne') === 'AU' && placeCountries('London and Bengaluru') === 'IN,GB' && placeCountries('Perth and Dubai') === 'AU,AE' && placeCountries('Tyne and Wear and London') === 'GB' && placeCountries('Wear and Tyne') === '',
    'a list split by "and" is still read place by place ("Perth and Dubai" is two places, "Tyne and Wear and London" is two, "Wear and Tyne" is none)')
  // the storing rule is untouched by all of this: it keeps every text above that it kept before (and names no country the search does not)
  const notKept = [...SETTLED, ...WHOLE].filter(([t]) => classifyLocation(t, DEFAULT).verdict !== 'in').map(([t]) => JSON.stringify(t))
  assert(notKept.length === 0, `the storing rule keeps all of those texts (${notKept.length ? 'not kept: ' + notKept.join('; ') : 'all in'})`)
  const beyond = SETTLED.filter(([t, codes]) => { const seen = classifyLocation(t, DEFAULT).codes; return codes.split(',').some(c => !seen.includes(c)) }).map(([t]) => JSON.stringify(t))
  assert(beyond.length === 0, `and the search names no country that the storing rule did not see in them${beyond.length ? ': ' + beyond.join('; ') : ''}`)

  // it does not look at the JOB_REGIONS setting: that decides what is STORED, a visitor can still ask for a country that is not stored
  const indiaOnly = resolveRegionConfig({ JOB_REGIONS: 'IN' })
  assert(classifyLocation('London, UK', indiaOnly).verdict === 'out' && placeCountries('London, UK') === 'GB', 'with only India stored the rule drops "London, UK", but placeCountries still says it is a text of the UK')

  // a very long text is cut at 300 characters, like the storing rule: it can neither take time nor fill the memo
  const long = 'Zzzxq '.repeat(20_000)
  const t0 = performance.now()
  let last = ''
  for (let i = 0; i < 100; i++) last = placeCountries(`${i} ${long}`)
  const ms = performance.now() - t0
  assert(last === '' && ms < 300, `100 distinct texts of 120,000 characters are read in ${Math.round(ms)} ms (limit 300)`)
  assert(placeCountries('Pune ' + long) === 'IN' && placeCountries(long + ' Pune') === '', 'a place named at the start of a very long text is found, one named after the first 300 characters is not read')
}

console.log(failures ? `\n${failures} FAILED` : '\nall job-region-policy checks passed')
process.exit(failures ? 1 : 0)
