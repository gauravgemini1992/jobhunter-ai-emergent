// Nov 2026 (Release 23) -- the NAMES a place goes by, for the place search of the Jobs page (place-match.js). Pure: no imports, no state.
//
// Picking a place on the Jobs page sends its NAME as plain text ("United Kingdom", "New South Wales", "Bangalore Urban", "City of London") and
// a job board writes the same place in its own way ("London", "Greater London", "Bengaluru, KA, IN"). The location picker's data (the
// generated region-places.generated.js) and the region rule (sources/job-region-policy.js) say which places lie in which country and state;
// this file holds what no dataset says: the other names of one place, the words the picker puts around a name (Urban, City of, Emirate ...),
// the districts a board names instead of its city, and the short names of the Australian states. Everything is written in natural form and
// normalized by normalizePlace() where it is used.

const EXTRA_LETTERS = { 'ı': 'i', 'ß': 'ss', 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th' }

/** Accents off, lower case, "&" read as "and", every run of other characters one space: "Ras al-Khaimah" -> "ras al khaimah", "Kağıthane" -> "kagithane". */
export function normalizePlace(text) {
  return String(text ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()
    .replace(/[ıßøæœłđðþ]/g, ch => EXTRA_LETTERS[ch])
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()
}

// ---------------------------------------------------------------------------------------------------- the words the picker puts around a name
// "Bangalore Urban" is how the picker writes Bengaluru; "City of London", "London Borough of Camden", "Abu Dhabi Municipality", "Perth city centre"
// and "Sharjah Emirate" likewise. No job board writes these, so a search for them is a search for what is left when the words are taken off.
const PREFIXES = ['city and borough of', 'city and county of', 'london borough of', 'royal borough of', 'metropolitan borough of', 'borough of', 'county of', 'city of', 'greater']
  .map(p => p.split(' '))
const SUFFIXES = ['central business district', 'city centre', 'city center', 'county borough', 'borough council', 'district council', 'city council', 'regional council',
  'municipality', 'suburban', 'urban', 'rural', 'district', 'division', 'emirate', 'shire', 'borough', 'county', 'city', 'council']
  .map(p => p.split(' '))
const startsWith = (words, phrase) => phrase.every((w, i) => words[i] === w)
const endsWith = (words, phrase) => { const at = words.length - phrase.length; return at >= 0 && phrase.every((w, i) => words[at + i] === w) }

/**
 * A place without the words the picker adds, normalized: "Bangalore Urban" -> "bangalore", "City of London" -> "london", "London Borough of Camden" ->
 * "camden", "Perth city centre" -> "perth", "Sharjah Emirate" -> "sharjah". Never down to nothing: "City" stays "city", "Urban" stays "urban".
 * (It is only a candidate: "Welwyn Garden City" becomes "welwyn garden", which place-match.js ignores because it is no place it knows.)
 */
export function stripPlaceQualifiers(place) {
  let words = normalizePlace(place).split(' ').filter(Boolean)
  for (const p of PREFIXES) if (words.length > p.length && startsWith(words, p)) { words = words.slice(p.length); break }
  for (let again = true; again;) {
    again = false
    for (const s of SUFFIXES) if (words.length > s.length && endsWith(words, s)) { words = words.slice(0, words.length - s.length); again = true; break }
  }
  return words.join(' ')
}

// ---------------------------------------------------------------------------------------------------- Release 17's list of Indian places, kept exactly
// planQuery() (search-helpers.js) gives a word of this list in a QUERY the weight of a place, not of a role ("software engineer pune"); a search for the place
// "india" asked for any of them before Release 23, and still does when it is called with a lower-cased text alone (place-match.js). The lists are copied, not
// shared with PLACE_NAMES / PLACES_INSIDE below, so that adding a name there can never change how a query is weighed.
const RELEASE_17_PLACE_NAMES = [
  ['bengaluru', 'bangalore', 'bengalooru', 'bangaluru'], ['gurugram', 'gurgaon'], ['mumbai', 'bombay'], ['chennai', 'madras'], ['kolkata', 'calcutta'],
  ['kochi', 'cochin'], ['thiruvananthapuram', 'trivandrum'], ['mysuru', 'mysore'], ['visakhapatnam', 'vizag'], ['hyderabad', 'secunderabad'],
  ['delhi', 'new delhi', 'ncr'], ['noida', 'greater noida'], ['united kingdom', 'uk'],
]
const RELEASE_17_STATES = ['karnataka', 'maharashtra', 'telangana', 'tamil nadu', 'haryana', 'uttar pradesh', 'west bengal', 'gujarat', 'kerala', 'delhi']
export const INDIA_PLACES = Object.freeze(['india', ...new Set([...RELEASE_17_PLACE_NAMES.flat().filter(n => !['united kingdom', 'uk'].includes(n)), 'pune', 'ahmedabad', 'jaipur', 'chandigarh', 'mohali', 'indore', 'lucknow',
  'coimbatore', 'nagpur', 'bhubaneswar', 'vadodara', 'surat', 'nashik', 'thane', 'faridabad', 'ghaziabad', 'gandhinagar', 'madurai', 'hubli', 'mangaluru',
  ...RELEASE_17_STATES.filter(k => k !== 'delhi'), 'andhra pradesh', 'rajasthan', 'madhya pradesh', 'odisha'])])

// ---------------------------------------------------------------------------------------------------- how a COUNTRY is asked for
// The location picker sends "United Kingdom", "United Arab Emirates", "Australia" or "India"; a typed link or an old saved search may say UK, UAE, AU or IN.
export const COUNTRY_QUERY_NAMES = Object.freeze({
  IN: ['india', 'in', 'ind', 'republic of india', 'bharat'],
  AU: ['australia', 'au', 'aus', 'commonwealth of australia'],
  GB: ['united kingdom', 'uk', 'u k', 'the uk', 'gb', 'gbr', 'great britain', 'britain'],
  AE: ['united arab emirates', 'uae', 'u a e', 'the uae', 'ae'],
})

// ---------------------------------------------------------------------------------------------------- other names of ONE place
// Any of the names in a text counts for all the others ("Bengaluru" finds "Bangalore", and "Bangalore" finds "Bengaluru").
export const PLACE_NAMES = Object.freeze([
  ['bengaluru', 'bangalore', 'bengalooru', 'bangaluru', 'blr'], ['gurugram', 'gurgaon'], ['mumbai', 'bombay'], ['chennai', 'madras'], ['kolkata', 'calcutta'],
  ['kochi', 'cochin', 'ernakulam'], ['thiruvananthapuram', 'trivandrum'], ['mysuru', 'mysore'], ['visakhapatnam', 'vishakhapatnam', 'vizag'], ['hyderabad', 'secunderabad'],
  ['delhi', 'new delhi', 'ncr'], ['noida', 'greater noida'], ['united kingdom', 'uk'],
  // Release 23: the other spellings and the old names of the Indian cities (a board writes either, the picker one of them)
  ['bhubaneswar', 'bhubaneshwar'], ['pune', 'poona'], ['kozhikode', 'calicut'], ['tiruchirappalli', 'tiruchchirappalli', 'tiruchirapalli', 'trichy', 'tiruchi'],
  ['hubballi', 'hubli'], ['belagavi', 'belgaum'], ['mangaluru', 'mangalore'], ['vadodara', 'baroda'], ['prayagraj', 'allahabad'], ['kalaburagi', 'gulbarga'],
  ['shivamogga', 'shimoga'], ['thrissur', 'trichur'], ['puducherry', 'pondicherry'], ['panaji', 'panjim'], ['tumakuru', 'tumkur'], ['ballari', 'bellary'],
  ['vijayapura', 'bijapur'], ['aurangabad', 'chhatrapati sambhajinagar', 'chhatrapati sambhaji nagar', 'sambhajinagar'], ['ahmednagar', 'ahilyanagar'],
  ['osmanabad', 'dharashiv'], ['mohali', 'sas nagar', 'sahibzada ajit singh nagar'], ['varanasi', 'banaras', 'benares'], ['derry', 'londonderry'],
  ['abu dhabi', 'abudhabi', 'abu dhabi island and internal islands'],
  // Release 23 (review): the picker writes these towns one way, the boards another. Each group is ONE place; the country the person picked keeps
  // Newcastle in New South Wales, Brighton in Victoria and Hull in Canada out (place-match.js gates a search by the picked country).
  ['newcastle upon tyne', 'newcastle'], ['kingston upon hull', 'hull'],
  ['al fujairah', 'fujairah'], ['ar ruways', 'ruwais'], ['khawr fakkan', 'khor fakkan', 'khorfakkan'], ['musaffah', 'mussafah'],
])

// ---------------------------------------------------------------------------------------------------- what makes a name a street, not a town
// "Hosur Road" is a street in Bengaluru, not the town of Hosur in Tamil Nadu; "Victoria Road" is in Ryde, not in Victoria. A place name that is directly
// followed by one of these words names a street, and does not count as the place. Kept short on purpose: "St" is also "Saint", "Main" is a river and a
// street, "Cross" is a district of London -- none of them is on the list.
export const STREET_WORDS = Object.freeze(['road', 'rd', 'street', 'lane', 'avenue', 'highway', 'hwy', 'expressway', 'boulevard', 'marg', 'bypass'])

// ---------------------------------------------------------------------------------------------------- the places INSIDE a place
// A search for the place also finds a text that names one of these and not the place itself ("Whitefield" is Bengaluru, "DIFC" is Dubai).
// Written for the cities a board names by district; a state or an emirate takes the places of the picker's own data (region-places.generated.js)
// in addition. The old list of Release 17 (the big cities of the Indian states) is kept in the first block.
export const PLACES_INSIDE = Object.freeze({
  karnataka: ['bengaluru', 'bangalore', 'mysuru', 'mysore', 'hubli', 'mangaluru'], maharashtra: ['mumbai', 'bombay', 'pune', 'nagpur', 'nashik', 'thane', 'navi mumbai'],
  telangana: ['hyderabad', 'secunderabad'], 'tamil nadu': ['chennai', 'madras', 'coimbatore', 'madurai'], haryana: ['gurugram', 'gurgaon', 'faridabad'],
  'uttar pradesh': ['noida', 'lucknow', 'ghaziabad', 'greater noida', 'kanpur'], 'west bengal': ['kolkata', 'calcutta'], gujarat: ['ahmedabad', 'vadodara', 'surat', 'gandhinagar'],
  kerala: ['kochi', 'cochin', 'thiruvananthapuram', 'trivandrum'], delhi: ['new delhi', 'delhi', 'ncr'],
  punjab: ['mohali', 'zirakpur', 'ludhiana', 'amritsar', 'jalandhar'], goa: ['panaji', 'margao', 'vasco'], ladakh: ['leh'],
  // Release 23: what a board names instead of the city
  bengaluru: ['electronic city', 'whitefield', 'koramangala', 'indiranagar', 'hsr layout', 'marathahalli', 'bellandur', 'sarjapur', 'manyata', 'embassy tech village',
    'embassy business park', 'embassy golf links', 'bagmane', 'prestige tech park', 'ecospace'],
  pune: ['hinjewadi', 'hinjawadi', 'magarpatta', 'kharadi', 'baner', 'viman nagar', 'hadapsar'],
  mumbai: ['powai', 'andheri', 'bkc', 'bandra kurla', 'lower parel', 'worli', 'navi mumbai'],
  hyderabad: ['gachibowli', 'hitec city', 'hi tech city', 'madhapur', 'financial district hyderabad', 'cyberabad', 'kondapur'],
  gurugram: ['dlf cyber city', 'cyber city', 'cybercity', 'manesar', 'udyog vihar'],
  chennai: ['siruseri', 'guindy', 'taramani', 'perungudi', 'omr', 'tidel park', 'sholinganallur'],
  london: ['greater london', 'city of london', 'inner london', 'central london', 'canary wharf', 'shoreditch', 'kings cross', 'king s cross', 'paddington', 'hammersmith', 'wimbledon',
    'croydon', 'ealing', 'harrow', 'heathrow', 'holborn', 'farringdon', 'clerkenwell', 'moorgate', 'bishopsgate', 'aldgate', 'whitechapel', 'vauxhall', 'battersea', 'southwark',
    'lambeth', 'lewisham', 'woolwich', 'twickenham', 'wembley', 'barnet', 'bromley', 'hounslow', 'ruislip', 'bloomsbury', 'fitzrovia', 'marylebone', 'mayfair', 'camden',
    'kensington', 'westminster', 'islington', 'hackney', 'greenwich', 'enfield'],
  sydney: ['north sydney', 'surry hills', 'barangaroo', 'pyrmont', 'ultimo', 'chatswood', 'macquarie park', 'parramatta', 'bondi', 'manly', 'sydney olympic park'],
  melbourne: ['south melbourne', 'southbank', 'docklands', 'melbourne cbd', 'richmond vic'],
  brisbane: ['fortitude valley', 'south brisbane', 'brisbane cbd'],
  dubai: ['difc', 'dubai internet city', 'dubai silicon oasis', 'jebel ali', 'business bay', 'dubai marina', 'jumeirah lake towers', 'jlt', 'dubai media city', 'dubai knowledge park',
    'dubai studio city', 'dubai south', 'dubai international financial centre', 'downtown dubai', 'deira', 'bur dubai', 'sheikh zayed road', 'al quoz', 'jumeirah', 'palm jumeirah',
    'al barsha', 'tecom', 'dso', 'al maktoum', 'dubai airport free zone', 'dafza', 'dubai world central'],
  'abu dhabi': ['adgm', 'abu dhabi global market', 'masdar', 'masdar city', 'khalifa city', 'yas island', 'al reem island', 'saadiyat', 'mussafah', 'musaffah', 'zayed city',
    'al shamkhah', 'bani yas', 'kizad'],
  'abu dhabi emirate': ['al ain', 'al dhafra', 'ruwais', 'madinat zayed', 'liwa'], // the towns of the emirate, which a search for the CITY of Abu Dhabi must not return
  sharjah: ['sharjah airport', 'sharjah airport international free zone', 'saif zone', 'al majaz', 'al nahda'],
  'sharjah emirate': ['hamriyah', 'al hamriyah', 'kalba', 'khor fakkan', 'khorfakkan', 'dhaid', 'al madam'],
  'ras al khaimah': ['rak', 'rakez', 'al hamra'],
  ajman: ['ajman free zone'],
  fujairah: ['dibba'],
  'umm al quwain': ['uaq'],
})

// ---------------------------------------------------------------------------------------------------- other names of a REGION (a state, an emirate, a nation)
// Keys are the picker's names, normalized. A board writes "Melbourne VIC" and "Sydney, NSW": the short names stand for the state in a text that
// is read as Australian (place-match.js asks the region rule first, so "WA" in "Tacoma, WA" is never Western Australia). The same for the codes some
// boards put after an Indian place ("Hatgad, MH, India"): only the codes that are no ordinary word -- "UP", "OR", "HR" and "MP" stay out.
export const REGION_NAME_ALIASES = Object.freeze({
  'new south wales': ['nsw'], victoria: ['vic'], queensland: ['qld'], 'western australia': ['wa'], 'south australia': ['sa'], tasmania: ['tas'], 'northern territory': ['nt'],
  'australian capital territory': ['act', 'canberra'],
  maharashtra: ['mh'], karnataka: ['ka'], gujarat: ['gj'], 'andhra pradesh': ['ap'], 'tamil nadu': ['tn'], telangana: ['tg', 'ts'], 'west bengal': ['wb'], rajasthan: ['rj'],
  'abu dhabi emirate': ['abu dhabi', 'abudhabi'], 'sharjah emirate': ['sharjah'], 'ajman emirate': ['ajman'], 'ras al khaimah': ['rak'], 'umm al quwain': ['uaq'],
  odisha: ['orissa'], uttarakhand: ['uttaranchal'], puducherry: ['pondicherry'], 'jammu and kashmir': ['jammu', 'kashmir'], delhi: ['new delhi', 'ncr', 'delhi ncr', 'national capital region'],
  'andaman and nicobar islands': ['andaman', 'nicobar'], 'dadra and nagar haveli and daman and diu': ['dadra', 'daman', 'diu'],
})
