#!/usr/bin/env node
// Nov 2026 (Release 23) -- picking a COUNTRY, a STATE or a CITY on the Jobs page must find the roles of that place, however the job board wrote it.
//
// THE BUG (measured 6 Nov 2026 with tests of this shape against Release 22). The Jobs page sends the place a person picked as plain text
// (location=United Kingdom for a country, location=New South Wales for a state, location=Dubai for a city) and the search kept a role only
// when that text, or one of a few other names of it, stood in the role's own location text:
//   * United Kingdom found "London, UK" and missed "London", "London, England", "Manchester", "Edinburgh, Scotland", "Cardiff, Wales", "GB-London";
//   * United Arab Emirates found only the words "United Arab Emirates" and missed "Dubai", "Dubai, UAE", "Abu Dhabi", "Sharjah", "DIFC, Dubai";
//   * Australia found "Sydney, Australia" and missed "Sydney", "Sydney, NSW", "Melbourne VIC", "Brisbane, QLD", "Perth, WA", "Canberra";
//   * India found a few dozen cities and missed Kozhikode, Panchkula, Vijayawada, Goa, Guwahati, Assam, Patna, Bhopal, Trichy, Hubballi;
//   * a state (New South Wales, Karnataka, England, Abu Dhabi Emirate) found only texts that held its own name, and a picker city written with a
//     qualifier ("Bangalore Urban", "City of London", "Cochin") found nothing at all.
// That is the exact set of places the site offers for now, so a visitor who picked the UK, the UAE or Australia saw almost nothing although
// the roles were stored (and the live boards' roles, which carry the same kind of text, were thrown out by the same test).
//
// THE FIX under test (services/jobs/place-match.js, used by search-helpers.js makeLocationMatcher and by the search index): a COUNTRY is
// asked of the region rule that already decides which roles the site keeps (job-region-policy.js classifyLocation: it reads "Sydney, NSW",
// "Perth, WA", "London" and tells "London, Ontario" and "Birmingham, AL" apart), a STATE or NATION is asked of the places inside it (taken
// from the location picker's own data), and a picked city is also read without its qualifier. Nothing a text matched before is lost.
//
// Pure functions plus the real search index over an in-memory Mongo: no network, no database, no environment settings needed.
// Run with: npm run test:search-country-places   (= node tests/jobs/search-country-places.mjs)

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FakeDb } from '../_support/fake-mongo.mjs'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
async function section(name, fn) {
  try { await fn() }
  catch (e) { failures++; console.error(`FAIL: section "${name}" threw ${e?.name || 'Error'}: ${String(e?.stack || e?.message || e).slice(0, 600)}`) }
}
const here = path.dirname(fileURLToPath(import.meta.url))
void here

const H = await import('../../services/jobs/search-helpers.js')
const P = await import('../../services/jobs/place-match.js')
const policy = await import('../../services/jobs/sources/job-region-policy.js')
const { createJobSearchIndex } = await import('../../services/jobs/sources/job-search-index.js')

// what a search keeps when `place` is picked: the same call jobs.service.js makes (applyFilters with the place names switched on)
const kept = (place, texts) => H.applyFilters(texts.map(t => ({ location: t, title: 'x' })), { location: place }, { locationAliases: true }).map(j => j.location)
const missing = (place, texts) => { const k = kept(place, texts); return texts.filter(t => !k.includes(t)) }
const allFound = (place, texts, label) => { const m = missing(place, texts); assert(m.length === 0, `${label}${m.length ? ` -- MISSED: ${m.join(' | ')}` : ''}`) }
const noneFound = (place, texts, label) => { const k = kept(place, texts); assert(k.length === 0, `${label}${k.length ? ` -- WRONGLY FOUND: ${k.join(' | ')}` : ''}`) }

// ===================================================================================================== A. which country a text belongs to
await section('A. placeCountryCodes()', async () => {
  const cc = P.placeCountryCodes
  assert(typeof cc === 'function', 'place-match.js exports placeCountryCodes()')
  assert(cc('London') === 'GB' && cc('London, UK') === 'GB' && cc('Edinburgh, Scotland') === 'GB' && cc('GB-London') === 'GB', 'UK places read as GB, with or without the country in the text')
  assert(cc('Dubai') === 'AE' && cc('Dubai, UAE') === 'AE' && cc('Abu Dhabi, United Arab Emirates') === 'AE' && cc('DIFC, Dubai') === 'AE', 'UAE places read as AE')
  assert(cc('Sydney') === 'AU' && cc('Sydney, NSW') === 'AU' && cc('Perth, WA') === 'AU' && cc('Melbourne VIC') === 'AU' && cc('Canberra, ACT') === 'AU', 'Australian places read as AU (state codes included)')
  assert(cc('Bengaluru') === 'IN' && cc('Pune, MH') === 'IN' && cc('Chennai, TN') === 'IN' && cc('Remote - India') === 'IN' && cc('Kozhikode') === 'IN' && cc('Bhopal') === 'IN', 'Indian places read as IN')
  assert(cc('Remote') === '' && cc('') === '' && cc(null) === '' && cc(undefined) === '' && cc('Anywhere') === '', 'a text with no place, an empty one and a missing one have no country')
  assert(cc('Birmingham, AL') === '' && cc('London, Ontario') === '' && cc('Perth Amboy, NJ') === '' && cc('Austin, TX') === '' && cc('Dublin, Ireland') === '', 'look-alike places of other countries have no country of ours')
  assert(cc('Indianapolis, IN') === '' && cc('Hyderabad, Pakistan') === '' && cc('Quezon City, NCR, Philippines') === '', 'neither do Indianapolis, Hyderabad in Pakistan or Quezon City')
  assert(cc('London; Bengaluru').split(',').sort().join() === 'GB,IN', 'a text that lists two places of ours has both countries')
  // the reading does not depend on the JOB_REGIONS setting: it asks about all four countries, always
  const was = process.env.JOB_REGIONS
  process.env.JOB_REGIONS = 'IN'
  assert(cc('London, UK') === 'GB' && cc('Dubai') === 'AE', 'the answer is the same when only India is offered (that setting decides what is STORED, not what a search can ask for)')
  if (was === undefined) delete process.env.JOB_REGIONS; else process.env.JOB_REGIONS = was
  assert(P.countryOfPlace('United Kingdom') === 'GB' && P.countryOfPlace('UK') === 'GB' && P.countryOfPlace('gb') === 'GB' && P.countryOfPlace('Great Britain') === 'GB', 'the UK is asked for as United Kingdom, UK, GB or Great Britain')
  assert(P.countryOfPlace('United Arab Emirates') === 'AE' && P.countryOfPlace('UAE') === 'AE' && P.countryOfPlace('ae') === 'AE', 'the UAE is asked for as United Arab Emirates, UAE or AE')
  assert(P.countryOfPlace('Australia') === 'AU' && P.countryOfPlace('AU') === 'AU' && P.countryOfPlace('India') === 'IN' && P.countryOfPlace('IN') === 'IN' && P.countryOfPlace('Bharat') === 'IN', 'Australia and India likewise')
  assert(P.countryOfPlace('London') === null && P.countryOfPlace('Karnataka') === null && P.countryOfPlace('Germany') === null && P.countryOfPlace('') === null && P.countryOfPlace(null) === null, 'a city, a state, another country and nothing are not one of the four')
})

// ===================================================================================================== B. a country picked
await section('B. a country is picked', async () => {
  allFound('United Kingdom', ['London', 'London, UK', 'London, England', 'London, United Kingdom', 'Manchester', 'Edinburgh, Scotland', 'Cardiff, Wales', 'Remote - UK',
    'GB-London', 'Leeds, West Yorkshire', 'Belfast, Northern Ireland', 'Bristol', 'Canary Wharf, London', 'Cambridge, UK', 'Glasgow'], 'United Kingdom finds London, Manchester, Edinburgh, Cardiff, Belfast, Bristol ... however they are written')
  allFound('United Arab Emirates', ['Dubai', 'Dubai, UAE', 'Dubai, United Arab Emirates', 'Abu Dhabi', 'Abu Dhabi, UAE', 'Sharjah', 'DIFC, Dubai', 'Dubai Internet City', 'Remote - UAE'],
    'United Arab Emirates finds Dubai, Abu Dhabi, Sharjah, DIFC ... however they are written')
  allFound('Australia', ['Sydney', 'Sydney, NSW', 'Sydney, Australia', 'Melbourne VIC', 'Melbourne, Victoria', 'Brisbane, QLD', 'Perth, WA', 'Canberra', 'Remote - Australia',
    'North Sydney, NSW', 'Adelaide, SA', 'Hobart, TAS', 'Darwin, NT'], 'Australia finds Sydney, Melbourne, Brisbane, Perth, Canberra ... however they are written')
  allFound('India', ['Bengaluru', 'Bangalore, Karnataka', 'Bangalore, KA, IN', 'Pune, Maharashtra', 'Kochi', 'Kozhikode', 'Panchkula', 'Vijayawada', 'Goa', 'Guwahati, Assam', 'Patna, Bihar',
    'Bhopal', 'Bhubaneswar', 'Trichy', 'Hubballi', 'Mohali, Punjab', 'Jaipur, Rajasthan', 'Noida, UP', 'Gurgaon, HR', 'Chennai, Tamil Nadu', 'Indore, MP', 'Remote - India', 'Hyderabad, TS',
    'Hyderabad, TG', 'IN - Bengaluru, India', 'Kolkata, WB', 'Thane', 'Ranchi', 'Dehradun'], 'India finds its cities and states, even the smaller ones, however they are written')

  noneFound('United Kingdom', ['Birmingham, AL', 'London, Ontario', 'Manchester, NH', 'Wales, WI', 'Dublin, Ireland', 'Remote - USA', 'Remote', 'Dubai', 'Bengaluru', 'Sydney', 'Austin, TX', 'Reading, MA'],
    'United Kingdom does not find a look-alike town of another country, a remote role, or the other three countries')
  noneFound('United Arab Emirates', ['London', 'Riyadh, Saudi Arabia', 'Doha, Qatar', 'Remote', 'Pune', 'Sydney', 'Remote - USA'], 'United Arab Emirates does not find Riyadh, Doha, a remote role or the other three countries')
  noneFound('Australia', ['Sydney, Nova Scotia', 'Melbourne, FL', 'Perth Amboy, NJ', 'Auckland, New Zealand', 'Remote', 'London', 'Dubai', 'Pune'], 'Australia does not find Sydney in Canada, Melbourne in Florida, Auckland, a remote role or the other three countries')
  noneFound('India', ['Indianapolis, IN', 'Hyderabad, Pakistan', 'Quezon City, NCR, Philippines', 'Remote - USA', 'Remote', 'Dubai', 'London', 'Sydney', 'Plainfield, IN', 'Dublin, Ireland', 'Lisbon, Portugal'],
    'India does not find Indianapolis, Hyderabad in Pakistan, Quezon City, a remote role or the other three countries')

  // every way the place can be asked for, the same answer
  const uk = ['London, England', 'Manchester', 'Edinburgh']
  for (const name of ['United Kingdom', 'united kingdom', 'UK', 'uk', 'GB', 'Great Britain']) allFound(name, uk, `the UK asked for as "${name}" finds ${uk.join(', ')}`)
  for (const name of ['United Arab Emirates', 'UAE', 'uae', 'AE']) allFound(name, ['Dubai', 'Abu Dhabi'], `the UAE asked for as "${name}" finds Dubai and Abu Dhabi`)
  for (const name of ['Australia', 'AU', 'au']) allFound(name, ['Sydney, NSW', 'Perth'], `Australia asked for as "${name}" finds Sydney and Perth`)
  for (const name of ['India', 'IN', 'in', 'IND', 'Bharat']) allFound(name, ['Kozhikode', 'Pune, MH'], `India asked for as "${name}" finds Kozhikode and Pune`)

  // a text that lists two places of ours is found under both
  allFound('United Kingdom', ['London; Bengaluru', 'Bengaluru | London'], 'a role in London and Bengaluru is found when the UK is picked...')
  allFound('India', ['London; Bengaluru', 'Bengaluru | London'], '...and when India is picked')
  allFound('United Kingdom', ['London or Remote'], 'a role "London or Remote" is a London role')

  // what was found before is still found
  const old = [['bengaluru', ['Bangalore, India', 'Bengaluru, KA', 'Bengaluru']], ['gurgaon', ['Gurugram, Haryana']], ['bombay', ['Mumbai, MH']], ['india', ['Hyderabad, Telangana', 'Pune', 'Remote - India', 'IN - Bengaluru, India']]]
  for (const [place, texts] of old) allFound(place, texts, `as before: "${place}" finds ${texts.join(', ')}`)
  assert(H.makeLocationMatcher('india')('hyderabad, telangana') === true && H.makeLocationMatcher('india')('remote - usa') === false && H.makeLocationMatcher('karnataka')('mumbai') === false, 'the matcher still works on a lower-cased text alone (the old way of calling it)')
  assert(H.applyFilters([{ location: 'Bangalore' }, { location: 'Hyderabad, Telangana' }], { location: 'India' }).length === 0, 'without the option applyFilters is still the plain substring test (Release 17 behaviour kept)')
})

// ===================================================================================================== C. a state or nation picked
await section('C. a state, an emirate or a nation is picked', async () => {
  // Australia: the picker offers the eight states and territories
  allFound('New South Wales', ['Sydney', 'Sydney, NSW', 'Newcastle, NSW', 'Wollongong', 'New South Wales'], 'New South Wales finds Sydney, Newcastle NSW, Wollongong')
  noneFound('New South Wales', ['Melbourne', 'Brisbane, QLD', 'Perth, WA', 'London', 'Remote'], 'New South Wales does not find the other states, London or a remote role')
  allFound('Victoria', ['Melbourne', 'Melbourne VIC', 'Geelong', 'Melbourne, Victoria'], 'Victoria finds Melbourne and Geelong')
  noneFound('Victoria', ['Sydney', 'Brisbane', 'Victoria, British Columbia', 'London'], 'Victoria does not find Sydney, Brisbane or Victoria in Canada')
  allFound('Queensland', ['Brisbane', 'Brisbane, QLD', 'Gold Coast', 'Cairns'], 'Queensland finds Brisbane, the Gold Coast, Cairns')
  allFound('Western Australia', ['Perth', 'Perth, WA', 'Perth WA'], 'Western Australia finds Perth')
  allFound('South Australia', ['Adelaide', 'Adelaide SA', 'Adelaide, SA'], 'South Australia finds Adelaide')
  allFound('Tasmania', ['Hobart', 'Hobart, TAS'], 'Tasmania finds Hobart')
  allFound('Australian Capital Territory', ['Canberra', 'Canberra, ACT'], 'the Australian Capital Territory finds Canberra')
  allFound('Northern Territory', ['Darwin', 'Darwin, NT'], 'the Northern Territory finds Darwin')

  // the UAE: the picker offers the seven emirates under names of its own
  allFound('Dubai', ['Dubai', 'Dubai, UAE', 'DIFC, Dubai', 'DIFC', 'Jebel Ali', 'Business Bay', 'Dubai Internet City'], 'Dubai finds Dubai and its districts (DIFC, Jebel Ali, Business Bay)')
  allFound('Abu Dhabi Emirate', ['Abu Dhabi', 'Abu Dhabi, UAE', 'Al Ain', 'ADGM', 'Masdar City', 'Khalifa City'], 'Abu Dhabi Emirate finds Abu Dhabi, Al Ain, ADGM, Masdar')
  allFound('Sharjah Emirate', ['Sharjah', 'Sharjah, UAE'], 'Sharjah Emirate finds Sharjah')
  allFound('Ras al-Khaimah', ['Ras Al Khaimah', 'RAK', 'Ras Al Khaimah, UAE'], 'Ras al-Khaimah finds Ras Al Khaimah')
  allFound('Ajman Emirate', ['Ajman'], 'Ajman Emirate finds Ajman')
  allFound('Umm al-Quwain', ['Umm Al Quwain'], 'Umm al-Quwain finds Umm Al Quwain')
  allFound('Fujairah', ['Fujairah'], 'Fujairah finds Fujairah')
  noneFound('Dubai', ['Abu Dhabi', 'Sharjah', 'London', 'Remote'], 'Dubai does not find the other emirates')
  noneFound('Abu Dhabi Emirate', ['Dubai', 'Sharjah'], 'Abu Dhabi Emirate does not find Dubai or Sharjah')

  // the UK: the nations
  allFound('England', ['London', 'London, UK', 'Manchester', 'Leeds, West Yorkshire', 'Cambridge, UK', 'Bristol', 'London, England'], 'England finds London, Manchester, Leeds, Bristol')
  noneFound('England', ['Edinburgh', 'Glasgow, Scotland', 'Cardiff', 'Belfast', 'Dubai', 'London, Ontario'], 'England does not find Edinburgh, Glasgow, Cardiff or Belfast')
  allFound('Scotland', ['Edinburgh', 'Glasgow', 'Edinburgh, Scotland', 'Aberdeen', 'Dundee'], 'Scotland finds Edinburgh, Glasgow, Aberdeen, Dundee')
  noneFound('Scotland', ['London', 'Cardiff', 'Belfast'], 'Scotland does not find London, Cardiff or Belfast')
  allFound('Wales', ['Cardiff', 'Swansea', 'Cardiff, Wales', 'Newport, Wales'], 'Wales finds Cardiff, Swansea')
  noneFound('Wales', ['London', 'Edinburgh', 'Wales, WI'], 'Wales does not find London, Edinburgh or Wales in Wisconsin')
  allFound('Northern Ireland', ['Belfast', 'Belfast, Northern Ireland', 'Derry', 'Lisburn'], 'Northern Ireland finds Belfast, Derry, Lisburn')
  noneFound('Northern Ireland', ['London', 'Dublin, Ireland', 'Cardiff'], 'Northern Ireland does not find London, Dublin or Cardiff')
  // the picker's data lists the UK's counties but holds no towns under them, so a county is found by the roles that NAME it (a bare "Maidstone" is not Kent here)
  allFound('Kent', ['Kent', 'Kent, UK', 'Maidstone, Kent', 'Canterbury, Kent'], 'a county the picker lists (Kent) is found by the roles that name it')
  noneFound('Kent', ['London', 'Manchester', 'Remote - UK', 'Kent, Ohio'], 'Kent does not find London, Manchester, a role open anywhere in the UK or Kent in Ohio')
  allFound('London Borough of Camden', ['Camden, London', 'Camden'], 'a London borough is found by its distinctive name')

  // India: the picker offers the thirty-six states and union territories
  allFound('Karnataka', ['Bengaluru', 'Bangalore', 'Bangalore, India', 'Mysuru', 'Mysore', 'Mangaluru', 'Hubballi', 'Karnataka'], 'Karnataka finds Bengaluru and its other cities')
  noneFound('Karnataka', ['Pune', 'Mumbai', 'Hyderabad', 'Remote - India', 'London'], 'Karnataka does not find Pune, Mumbai, Hyderabad or a role open anywhere in India')
  allFound('Maharashtra', ['Pune', 'Mumbai', 'Navi Mumbai', 'Nagpur', 'Thane', 'Mumbai, MH', 'Nashik'], 'Maharashtra finds Pune, Mumbai, Nagpur, Thane')
  allFound('Tamil Nadu', ['Chennai', 'Coimbatore', 'Madurai', 'Trichy', 'Chennai, TN'], 'Tamil Nadu finds Chennai, Coimbatore, Madurai, Trichy')
  allFound('Telangana', ['Hyderabad', 'Hyderabad, TS', 'Secunderabad', 'Warangal'], 'Telangana finds Hyderabad, Secunderabad, Warangal')
  allFound('Delhi', ['New Delhi', 'Delhi', 'Delhi NCR', 'Delhi, India'], 'Delhi finds New Delhi and Delhi NCR')
  allFound('Haryana', ['Gurugram', 'Gurgaon', 'Gurgaon, HR', 'Faridabad', 'Panchkula'], 'Haryana finds Gurugram, Faridabad, Panchkula')
  allFound('Uttar Pradesh', ['Noida', 'Lucknow', 'Ghaziabad', 'Noida, UP', 'Greater Noida'], 'Uttar Pradesh finds Noida, Lucknow, Ghaziabad')
  allFound('Kerala', ['Kochi', 'Cochin', 'Thiruvananthapuram', 'Trivandrum', 'Kozhikode'], 'Kerala finds Kochi, Thiruvananthapuram, Kozhikode')
  allFound('West Bengal', ['Kolkata', 'Calcutta', 'Kolkata, WB', 'Siliguri'], 'West Bengal finds Kolkata and Siliguri')
  allFound('Gujarat', ['Ahmedabad', 'Vadodara', 'Surat', 'Gandhinagar'], 'Gujarat finds Ahmedabad, Vadodara, Surat')
  allFound('Rajasthan', ['Jaipur', 'Jodhpur', 'Udaipur'], 'Rajasthan finds Jaipur, Jodhpur, Udaipur')
  allFound('Assam', ['Guwahati', 'Guwahati, Assam'], 'Assam finds Guwahati')
  allFound('Bihar', ['Patna', 'Patna, Bihar'], 'Bihar finds Patna')
  allFound('Goa', ['Goa', 'Panaji', 'Panaji, Goa', 'Margao'], 'Goa finds Goa, Panaji, Margao')
  allFound('Madhya Pradesh', ['Bhopal', 'Indore', 'Indore, MP'], 'Madhya Pradesh finds Bhopal and Indore')
  allFound('Odisha', ['Bhubaneswar', 'Cuttack', 'Bhubaneshwar'], 'Odisha finds Bhubaneswar and Cuttack')
  allFound('Punjab', ['Mohali', 'Ludhiana', 'Amritsar', 'Jalandhar'], 'Punjab finds Mohali, Ludhiana, Amritsar, Jalandhar')
  allFound('Jammu and Kashmir', ['Srinagar', 'Jammu'], 'Jammu and Kashmir finds Srinagar and Jammu')
  noneFound('Maharashtra', ['India', 'Remote - India', 'Washington, DC', 'Dubai'], 'Maharashtra does not find a role open anywhere in India (the picker data holds a place literally named "India"), Washington or Dubai')

  // texts as boards really write them (taken from public career pages, 5 Nov 2026): empty parts, state codes, districts instead of cities
  allFound('Maharashtra', ['Hatgad, MH, India', 'Pune, , India'], 'Maharashtra finds "Hatgad, MH, India": the state code after a place counts in a text read as Indian')
  allFound('Gujarat', ['Bavla, GJ, India'], 'Gujarat finds "Bavla, GJ, India"')
  allFound('Andhra Pradesh', ['Kadapa, AP, India', 'Visakhapatnam'], 'Andhra Pradesh finds "Kadapa, AP, India" and Visakhapatnam')
  allFound('Karnataka', ['Bannikuppe (Bidadi), KA, India', 'Manyata Embassy Business Park'], 'Karnataka finds a text with only the state code, and a business park of Bengaluru')
  allFound('Telangana', ['Madhapur, , India', 'Hyderabad, , India', 'HITEC City'], 'Telangana finds Madhapur and HITEC City (districts of Hyderabad)')
  noneFound('Odisha', ['Remote or Bangalore, India', 'Bangalore, India (hybrid or remote)'], 'the word "or" is not Odisha')
  noneFound('Uttar Pradesh', ['Remote - Bengaluru, up to 3 days a week', 'Gurugram, HR, India', 'Sector 62, Gurugram'], 'the word "up", HR and a sector number are not Uttar Pradesh')
  noneFound('Sikkim', ['South Delhi', 'East Godavari, Andhra Pradesh', 'Pune, West India', 'North Goa'], 'South, East, West and North are no place of Sikkim')

  // words and names that two places share (found by running the lists over real role locations)
  noneFound('Northern Ireland', ['Newcastle upon Tyne, UK', 'Newcastle, UK', 'London, UK'], 'Northern Ireland does not find Newcastle upon Tyne')
  allFound('Northern Ireland', ['Londonderry, UK', 'Derry, Northern Ireland'], 'Northern Ireland finds Londonderry and Derry')
  allFound('England', ['Newcastle upon Tyne, UK', 'Blackburn, UK'], 'England finds Newcastle upon Tyne and Blackburn')
  noneFound('Scotland', ['Blackburn, UK', 'Blackburn, Lancashire'], 'Scotland does not find Blackburn in Lancashire')
  noneFound('Tasmania', ['Perth', 'Perth, WA', 'Sydney, NSW'], 'Tasmania does not find Perth in Western Australia')
  allFound('Rajasthan', ['Kota', 'Jodhpur, India'], 'Rajasthan finds Kota and Jodhpur (the famous ones of those names)')
  noneFound('Chhattisgarh', ['Kota', 'Jodhpur'], 'Chhattisgarh does not find Kota or Jodhpur')
  noneFound('Uttar Pradesh', ['Kota', 'Nizamabad'], 'Uttar Pradesh does not find Kota or Nizamabad either')
  allFound('Telangana', ['Nizamabad'], 'Telangana finds Nizamabad')

  // a state's two-letter code ("WA", "SA") is a word of its own only beside a place the text is read as Australian: asked without a country reading (the plain text test
  // that callers outside the Jobs page use) it must not turn Tacoma, WA or Johannesburg, SA into Australia
  const plain = place => P.makeLocationMatcher(place)
  assert(plain('Western Australia')('tacoma, wa') === false && plain('Western Australia')('seattle, wa') === false && plain('South Australia')('johannesburg, sa') === false,
    'asked as plain text, Western Australia and South Australia do not find "tacoma, wa", "seattle, wa" or "johannesburg, sa"')
  assert(plain('Western Australia')('perth, wa') === true && plain('South Australia')('adelaide, sa') === true, '...but still find "perth, wa" and "adelaide, sa" (the places inside them)')
})

// ===================================================================================================== D. a city picked
await section('D. a city is picked', async () => {
  // the picker writes some cities with a qualifier; a job board never does
  allFound('Bangalore Urban', ['Bengaluru', 'Bangalore, Karnataka', 'Bengaluru, India'], 'Bangalore Urban (as the picker writes Bengaluru) finds Bengaluru and Bangalore')
  allFound('Bangalore Rural', ['Bengaluru, India'], 'Bangalore Rural finds Bengaluru too (it is the district around the city)')
  allFound('Mumbai Suburban', ['Mumbai', 'Mumbai, MH'], 'Mumbai Suburban finds Mumbai')
  allFound('Cochin', ['Kochi', 'Kochi, Kerala'], 'Cochin finds Kochi')
  allFound('City of London', ['London', 'London, UK'], 'City of London finds London')
  allFound('City of Sydney', ['Sydney', 'Sydney, NSW'], 'City of Sydney finds Sydney')
  allFound('Perth city centre', ['Perth', 'Perth, WA'], 'Perth city centre finds Perth')
  allFound('Abu Dhabi Municipality', ['Abu Dhabi', 'Abu Dhabi, UAE'], 'Abu Dhabi Municipality finds Abu Dhabi')
  allFound('Ras Al Khaimah City', ['Ras Al Khaimah'], 'Ras Al Khaimah City finds Ras Al Khaimah')
  allFound('Bhubaneshwar', ['Bhubaneswar'], 'the other spelling of Bhubaneswar')
  allFound('Delhi', ['New Delhi', 'Delhi'], 'Delhi finds New Delhi')
  allFound('Gurgaon', ['Gurugram'], 'Gurgaon finds Gurugram')
  allFound('Pune', ['Pune', 'Pune, Maharashtra', 'Pune, India', 'Hinjewadi, Pune'], 'Pune finds Pune however written')
  allFound('Dubai', ['Dubai', 'Dubai, UAE'], 'Dubai finds Dubai')
  allFound('London', ['London', 'London, UK', 'Greater London'], 'London finds London')
  noneFound('London', ['London, Ontario', 'Londonderry, Northern Ireland', 'Remote - UK'], 'London does not find London in Canada, Londonderry or a role open anywhere in the UK')
  noneFound('Pune', ['Puneet Nagar', 'Remote - India', 'Mumbai'], 'Pune does not find a word that merely starts with it, or other cities')
  noneFound('Bangalore Urban', ['Pune', 'Remote - India', 'Hyderabad'], 'Bangalore Urban does not find other cities')
  // a city that is also another name of its emirate stays a city: asking for it is not asking for the whole emirate (the emirate is asked for by its own name)
  noneFound('Abu Dhabi', ['Al Ain, UAE', 'Dubai', 'Sharjah'], 'the city Abu Dhabi does not find Al Ain, which lies in the emirate but not in the city')
  noneFound('Sharjah', ['Khor Fakkan, UAE', 'Dubai'], 'the city Sharjah does not find Khor Fakkan, which lies in the emirate of Sharjah')
  noneFound('Ajman', ['Masfout, UAE'], 'the city Ajman does not find Masfout')
  allFound('Sharjah Emirate', ['Khor Fakkan, UAE'], 'while the emirate of Sharjah does find Khor Fakkan')
  allFound('Abu Dhabi', ['Abu Dhabi', 'Abu Dhabi, UAE', 'Yas Island, Abu Dhabi'], 'and the city still finds itself, however written')
  // a place the region rule does not know but the picker's data does ("Rohini" is in Delhi's list) stays tied to the country that data says: the text must read as Indian
  allFound('Rohini', ['Rohini, Delhi', 'Rohini, India'], 'Rohini finds Rohini in Delhi and Rohini in India')
  noneFound('Rohini', ['Rohini, Texas'], 'Rohini does not find a text that is not read as a place of ours (Rohini, Texas)')
  allFound('Kalba', ['Kalba, UAE'], 'Kalba finds Kalba in the UAE')
  noneFound('Kalba', ['Kalba, Ohio'], 'Kalba does not find Kalba, Ohio')
  // a city nobody gave another name to is still the plain whole-word test
  allFound('Paris', ['paris, france'], 'any other place is still the plain text test')
  noneFound('Paris', ['comparison, texas'], '...and a word that only contains it is not it')
  // the qualifier words are only dropped from a picked place that has something left
  assert(P.stripPlaceQualifiers('Bangalore Urban') === 'bangalore' && P.stripPlaceQualifiers('City of London') === 'london' && P.stripPlaceQualifiers('London Borough of Camden') === 'camden'
    && P.stripPlaceQualifiers('Perth city centre') === 'perth' && P.stripPlaceQualifiers('Sharjah Emirate') === 'sharjah' && P.stripPlaceQualifiers('Abu Dhabi Municipality') === 'abu dhabi', 'stripPlaceQualifiers(): Urban, City of, London Borough of, city centre, Emirate and Municipality are dropped')
  assert(P.stripPlaceQualifiers('City') === 'city' && P.stripPlaceQualifiers('Urban') === 'urban' && P.stripPlaceQualifiers('') === '' && P.stripPlaceQualifiers('Pune') === 'pune', '...but never down to nothing')
})

// ===================================================================================================== E. the search index (what a search reads)
await section('E. the search index', async () => {
  const NOW = Date.parse('2026-11-06T09:00:00.000Z')
  const db = new FakeDb()
  const col = db.collection('ingested_company_jobs')
  let n = 0
  const add = (title, location, over = {}) => { n++; col.docs.push({ _id: `j${n}`, title, company: 'Acme', location, status: 'active', workplace_type: /remote/i.test(location) ? 'remote' : 'onsite', posted_at: new Date(NOW - 2 * 86400e3).toISOString(), ...over }); return `j${n}` }
  const ids = {
    london: add('Software Engineer', 'London'), manchester: add('Software Engineer', 'Manchester, England'), edinburgh: add('Software Engineer', 'Edinburgh, Scotland'), cardiff: add('Software Engineer', 'Cardiff'),
    dubai: add('Software Engineer', 'Dubai'), abudhabi: add('Software Engineer', 'Abu Dhabi, UAE'), sydney: add('Software Engineer', 'Sydney, NSW'), melbourne: add('Software Engineer', 'Melbourne VIC'),
    perth: add('Software Engineer', 'Perth, WA'), kochi: add('Software Engineer', 'Kochi'), bhopal: add('Software Engineer', 'Bhopal'), pune: add('Software Engineer', 'Pune, MH'), blr: add('Software Engineer', 'Bangalore, KA'),
    remoteIn: add('Software Engineer', 'Remote - India'), remote: add('Software Engineer', 'Remote'), nowhere: add('Software Engineer', 'Anywhere'),
    ontario: add('Software Engineer', 'London, Ontario'), alabama: add('Software Engineer', 'Birmingham, AL'), dublin: add('Software Engineer', 'Dublin, Ireland'),
    other: add('Product Manager', 'London, UK'), closed: add('Software Engineer', 'London, UK', { status: 'stale' }),
  }
  const regionOk = job => policy.jobRegionVerdict(job, policy.resolveRegionConfig({})).keep
  const makeIndex = (extra = {}) => createJobSearchIndex({ getCollection: async () => col, log: () => {}, now: () => NOW, windowDays: 30, ranking: 'refined', regionOk, ...extra })
  const idx = makeIndex()
  const found = async (location, query = 'software engineer') => ((await idx.search({ query, location })) || []).map(d => d._id).sort().join()
  const want = (...keys) => keys.map(k => ids[k]).sort().join()

  assert(await found('United Kingdom') === want('london', 'manchester', 'edinburgh', 'cardiff'), `a UK search reads London, Manchester, Edinburgh, Cardiff from the index: ${await found('United Kingdom')}`)
  assert(await found('United Arab Emirates') === want('dubai', 'abudhabi'), 'a UAE search reads Dubai and Abu Dhabi')
  assert(await found('Australia') === want('sydney', 'melbourne', 'perth'), 'an Australia search reads Sydney, Melbourne, Perth')
  assert(await found('India') === want('kochi', 'bhopal', 'pune', 'blr', 'remoteIn'), `an India search reads the Indian cities and the role open anywhere in India: ${await found('India')}`)
  assert(await found('England') === want('london', 'manchester'), 'a search for England reads London and Manchester, not Edinburgh or Cardiff')
  assert(await found('New South Wales') === want('sydney') && await found('Victoria') === want('melbourne') && await found('Western Australia') === want('perth'), 'a search for a state reads the cities of that state')
  assert(await found('Dubai') === want('dubai') && await found('Abu Dhabi Emirate') === want('abudhabi'), 'a search for an emirate reads its cities')
  assert(await found('Karnataka') === want('blr') && await found('Maharashtra') === want('pune') && await found('Kerala') === want('kochi'), 'a search for an Indian state reads its cities')
  assert(await found('Bangalore Urban') === want('blr'), 'a search for the picker name Bangalore Urban reads the Bengaluru role')
  assert(await found('United Kingdom', 'product manager') === want('other'), 'the query still decides WHICH roles of the place come back')
  const noPlace = ((await idx.search({ query: 'software engineer', location: '' })) || []).map(d => d._id)
  assert(noPlace.includes(ids.remote) && noPlace.includes(ids.nowhere) && noPlace.includes(ids.london), 'with no place picked (Worldwide or Remote) the roles with no place are searchable too')
  assert(!noPlace.includes(ids.ontario) && !noPlace.includes(ids.alabama) && !noPlace.includes(ids.dublin) && !noPlace.includes(ids.closed), '...and London in Canada, Birmingham in Alabama, Dublin and a closed role never are')
  const st = idx.stats()
  assert(st.rows === 17, `the index holds the 17 live roles of the offered places and no more (${st.rows})`)

  // the index rows carry the country, read once, from the text as the board wrote it (an upper-case code like "WA" cannot be read from a lower-cased copy)
  const lowerOnly = makeIndex()
  const perthRole = ((await lowerOnly.search({ query: 'software engineer', location: 'Western Australia' })) || []).map(d => d._id)
  assert(perthRole.join() === ids.perth, '"Perth, WA" is found for Western Australia (the code is read from the original text)')

  // the old ranking switch still means the old behaviour, exactly
  const legacy = createJobSearchIndex({ getCollection: async () => col, log: () => {}, now: () => NOW, windowDays: 30, ranking: 'legacy', regionOk })
  const legacyUk = ((await legacy.search({ query: 'software engineer', location: 'United Kingdom' })) || []).map(d => d._id)
  assert(!legacyUk.includes(ids.london), 'JOB_SEARCH_RANKING=legacy keeps the old substring behaviour (it is the way back)')
})

// ===================================================================================================== F. the generated place lists
await section('F. the generated place lists', async () => {
  const fs = await import('node:fs')
  const gen = await import('../../scripts/generate-region-places.mjs')
  const names = await import('../../services/jobs/place-names.js')
  const { REGION_PLACES } = await import('../../services/jobs/region-places.generated.js')

  // the file on disk is exactly what the location data produces (npm run generate:region-places writes it; npm run check:region-places says whether it is current)
  assert(gen.buildSource() === fs.readFileSync(gen.OUTPUT_PATH, 'utf8'), 'region-places.generated.js is what the location data produces (run: npm run generate:region-places)')
  assert(REGION_PLACES.length === 55, `55 regions: 36 Indian states and territories, 8 Australian, 7 emirates and the 4 nations of the UK (${REGION_PLACES.length})`)
  const byCountry = {}
  for (const [country] of REGION_PLACES) byCountry[country] = (byCountry[country] || 0) + 1
  assert(byCountry.IN === 36 && byCountry.AU === 8 && byCountry.AE === 7 && byCountry.GB === 4, `regions per country: ${JSON.stringify(byCountry)}`)

  const all = []
  for (const [country, code, name, raw] of REGION_PLACES) for (const n of raw ? raw.split('|') : []) all.push({ country, code, name, n })
  assert(all.length > 10000 && all.length < 14000, `about 11,600 place names in the lists (${all.length})`)
  const bad = all.filter(({ n }) => n !== names.normalizePlace(n) || n.length < 4 || n.split(' ').length > 4 || /^\d+$/.test(n))
  assert(bad.length === 0, `every name is normalized, has at least four letters and at most four words${bad.length ? `: ${bad.slice(0, 5).map(b => b.n).join(' | ')}` : ''}`)

  // what was found to be wrong with the raw data (see the header of scripts/generate-region-places.mjs)
  const generic = new Set(gen.GENERIC_WORDS.map(names.normalizePlace))
  const countryNames = new Set(Object.values(names.COUNTRY_QUERY_NAMES).flat().map(names.normalizePlace))
  const regionNames = new Set(REGION_PLACES.map(r => names.normalizePlace(r[2])))
  const hasGeneric = all.filter(({ n }) => generic.has(n))
  assert(hasGeneric.length === 0, `no ordinary word is a place ("south", "sector", "page" ...)${hasGeneric.length ? `: ${hasGeneric.slice(0, 5).map(b => `${b.n} in ${b.name}`).join(' | ')}` : ''}`)
  const hasCountry = all.filter(({ n }) => countryNames.has(n))
  assert(hasCountry.length === 0, `no place is called after a whole country ("india", "uk", "britain")${hasCountry.length ? `: ${hasCountry.map(b => `${b.n} in ${b.name}`).join(' | ')}` : ''}`)
  const hasOtherRegion = all.filter(({ n, name }) => regionNames.has(n) && n !== names.normalizePlace(name))
  assert(hasOtherRegion.length === 0, `no place is called after ANOTHER state, emirate or nation${hasOtherRegion.length ? `: ${hasOtherRegion.slice(0, 6).map(b => `${b.n} in ${b.name}`).join(' | ')}` : ''}`)
  const owners = new Map()
  for (const { country, code, n } of all) { const k = `${country}\u0000${n}`; if (!owners.has(k)) owners.set(k, []); owners.get(k).push(`${country}:${code}`) }
  const shared = [...owners.entries()].filter(([, v]) => v.length > 1)
  assert(shared.length === 0, `a name is held by ONE region of a country${shared.length ? `: ${shared.slice(0, 5).map(([k, v]) => `${k.split('\u0000')[1]} in ${v.join('/')}`).join(' | ')}` : ''}`)
  const strayHome = Object.entries(gen.HOME_REGION).filter(([n, key]) => !(owners.get(`${key.split(':')[0]}\u0000${n}`) || []).includes(key))
  assert(strayHome.length === 0, `every famous city is in its home region's list${strayHome.length ? `: ${strayHome.map(([n, key]) => `${n} not in ${key}`).join(' | ')}` : ''}`)
  assert(!all.some(({ n, code, country }) => n === 'newcastle' && country === 'GB' && code === 'NIR'), 'Newcastle in County Down is not in the Northern Ireland list (Newcastle upon Tyne is the one boards mean)')
  assert(!all.some(({ n, country }) => n === 'dwarka' && country === 'IN'), 'Dwarka is in no Indian list (the one boards mean is in Delhi, and Delhi\'s own list does not hold it; a role in Dwarka, Gujarat names Gujarat)')
})

// ===================================================================================================== G. the independent review of this release (6 Nov 2026)
// A second reader ran the place lists over every picker city and over 17,333 real role locations and found nine ways the first version could still be wrong.
// Each section below is one finding, written first as a failing test. (Findings 6 and 9 are written down as limits at the end: see G7.)
const nodeFs = await import('node:fs')
const { spawnSync } = await import('node:child_process')
const { CLEAR_NAMES, COUNTRY_NAMES, AND_PLACES } = await import('../../services/jobs/sources/job-region-places.js')
const FOUR = ['IN', 'AU', 'GB', 'AE']
const COUNTRY_WORD = { IN: 'India', AU: 'Australia', GB: 'United Kingdom', AE: 'United Arab Emirates' }
// what a search keeps when the Jobs page sends the place AND the country the person picked (the pair it always sends for a state or a city)
const keptIn = (place, country, texts) => H.applyFilters(texts.map(t => ({ location: t, title: 'x' })), { location: place }, { locationAliases: true, country }).map(j => j.location)
const foundIn = (place, country, texts, label) => { const k = keptIn(place, country, texts); const m = texts.filter(t => !k.includes(t)); assert(m.length === 0, `${label}${m.length ? ` -- MISSED: ${m.join(' | ')}` : ''}`) }
const notFoundIn = (place, country, texts, label) => { const k = keptIn(place, country, texts); assert(k.length === 0, `${label}${k.length ? ` -- WRONGLY FOUND: ${k.join(' | ')}` : ''}`) }

await section('G1. the country the person picked settles a name two countries share (finding 1)', async () => {
  foundIn('Newcastle', 'GB', ['Newcastle, UK', 'Newcastle upon Tyne, UK', 'Newcastle, England', 'Newcastle upon Tyne, England, United Kingdom', 'Newcastle, Tyne and Wear'],
    'Newcastle picked under the United Kingdom finds Newcastle upon Tyne however the board wrote it')
  notFoundIn('Newcastle', 'GB', ['Newcastle, NSW', 'Newcastle, Australia', 'Newcastle NSW'], '...and never Newcastle in New South Wales')
  foundIn('Newcastle', 'AU', ['Newcastle, NSW', 'Newcastle, Australia', 'Newcastle NSW', 'Newcastle'], 'Newcastle picked under Australia finds Newcastle, New South Wales')
  notFoundIn('Newcastle', 'AU', ['Newcastle, UK', 'Newcastle upon Tyne, UK', 'Newcastle, England', 'Newcastle, Tyne and Wear', 'Newcastle upon Tyne, England, United Kingdom'], '...and never Newcastle upon Tyne')
  foundIn('Windsor', 'AU', ['Windsor, NSW', 'Windsor, Australia', 'Windsor, New South Wales, Australia'], 'Windsor under Australia is Windsor, New South Wales')
  notFoundIn('Windsor', 'AU', ['Windsor, UK', 'Windsor, England', 'Windsor, Berkshire, United Kingdom'], '...not Windsor in Berkshire')
  foundIn('Windsor', 'GB', ['Windsor, UK', 'Windsor, England', 'Windsor, Berkshire, UK'], 'Windsor under the United Kingdom is Windsor in Berkshire')
  notFoundIn('Windsor', 'GB', ['Windsor, NSW', 'Windsor, Australia'], '...not Windsor in New South Wales')
  foundIn('Hamilton', 'AU', ['Hamilton, Australia', 'Hamilton, Victoria', 'Hamilton, QLD', 'Hamilton, NSW'], 'Hamilton under Australia is an Australian one')
  notFoundIn('Hamilton', 'AU', ['Hamilton, Scotland', 'Hamilton, UK'], '...not Hamilton in Scotland')
  foundIn('Hamilton', 'GB', ['Hamilton, Scotland', 'Hamilton, UK'], 'Hamilton under the United Kingdom is Hamilton in Scotland')
  notFoundIn('Hamilton', 'GB', ['Hamilton, Victoria', 'Hamilton, QLD', 'Hamilton, Australia'], '...not Hamilton in Victoria or in Queensland')
  foundIn('Bangor', 'GB', ['Bangor, Wales', 'Bangor, Northern Ireland', 'Bangor, UK', 'Bangor, Gwynedd, Wales'], 'Bangor under the United Kingdom finds Bangor in Wales and in Northern Ireland')
  foundIn('Canterbury', 'GB', ['Canterbury, UK', 'Canterbury, Kent', 'Canterbury, England'], 'Canterbury under the United Kingdom finds Canterbury, Kent')
  notFoundIn('Canterbury', 'GB', ['Canterbury, NSW', 'Canterbury NSW', 'Canterbury, New South Wales', 'Canterbury, Australia'], '...not Canterbury in New South Wales (a state right after the name says which country it is in)')
  foundIn('Canterbury', 'AU', ['Canterbury, NSW', 'Canterbury, Australia'], 'Canterbury under Australia finds Canterbury, New South Wales')
  // with no country sent (a typed place) the longer, more specific name is not widened by a shorter name of the same place
  allFound('Newcastle upon Tyne', ['Newcastle upon Tyne, UK', 'Newcastle, UK', 'Newcastle, England', 'Newcastle upon Tyne, England, United Kingdom'], 'a typed "Newcastle upon Tyne" finds the roles of Newcastle upon Tyne however they are written')
  noneFound('Newcastle upon Tyne', ['Newcastle, NSW', 'Newcastle, Australia'], '...and not Newcastle in New South Wales')
  allFound('Newcastle', ['Newcastle, NSW', 'Newcastle, Australia'], 'a typed "Newcastle" is read as the best-known one, in New South Wales (the picker asks for the country; a typed place does not)')
})

await section('G2. a country the text names outranks the other names beside it (findings 2 and 3)', async () => {
  const UKTEXTS = ['Newcastle, Tyne and Wear', 'Newcastle, Tyne & Wear', 'Newcastle, Tyne and Wear, United Kingdom', 'Gateshead, Tyne and Wear, United Kingdom', 'Perth and Kinross', 'Perth and Kinross, Scotland, UK',
    'Perth &amp; Kinross', 'Penrith, Cumbria, United Kingdom', 'Croydon, UK', 'Windsor, UK', 'Hove, UK', 'Newcastle, GB', 'Perth, GB', 'Dumfries and Galloway', 'Brighton and Hove, England']
  allFound('United Kingdom', UKTEXTS, 'the United Kingdom finds Tyne and Wear, Perth and Kinross, Penrith in Cumbria and the others, however they are written')
  noneFound('Australia', UKTEXTS, 'Australia finds none of them (Newcastle and Perth beside "Tyne and Wear", "Kinross" or a UK country name are not the Australian ones; Penrith and Croydon neither)')
  const AUTEXTS = ['Croydon, Australia', 'Hove, Australia', 'Penrith, NSW', 'Newcastle, AU', 'Sydney, New South Wales, Australia, APAC', 'Remote, Australia, APAC', 'Australia, APAC']
  allFound('Australia', AUTEXTS, 'Australia finds Croydon, Hove and Penrith when the text says Australia or a state of it')
  noneFound('United Kingdom', AUTEXTS, '...and the United Kingdom does not')
  noneFound('India', ['Sydney, New South Wales, Australia, APAC', 'Remote, Australia, APAC', 'Australia, APAC', 'Croydon, Australia'], 'India does not find a role that names Australia just because APAC stands beside it')
  allFound('India', ['India, APAC', 'APAC', 'Bengaluru, India, APAC', 'Remote - APAC'], 'India still finds a role open to APAC, and one that names India beside it')
  allFound('United Kingdom', ['Remote - EMEA'], 'the United Kingdom finds a role open to EMEA')
  // a text that really lists places of several countries is still found under each
  allFound('United Kingdom', ['London and Bengaluru', 'Tyne and Wear and Bengaluru', 'Sydney, Scotland'], 'a role in London and Bengaluru, or in Tyne and Wear and Bengaluru, is a UK role...')
  allFound('India', ['London and Bengaluru', 'Tyne and Wear and Bengaluru', 'Dubai, Mumbai, India'], '...and an Indian one')
  allFound('United Arab Emirates', ['Dubai, Mumbai, India', 'Perth and Dubai'], 'a role in Dubai and Mumbai is a UAE role too')
  allFound('Australia', ['Sydney and Melbourne', 'Perth and Dubai'], 'Sydney and Melbourne, and Perth and Dubai, are Australian roles')
  noneFound('Australia', ['Wear and Tyne'], 'the words "Tyne" and "Wear" apart are nothing')
})

await section('G3. the picker\'s spelling is linked to the boards\' (finding 4)', async () => {
  foundIn('Newcastle upon Tyne', 'GB', ['Newcastle upon Tyne, UK', 'Newcastle, UK', 'Newcastle, England', 'Newcastle on Tyne, UK', 'Newcastle-upon-Tyne, England'], 'Newcastle upon Tyne finds the way every board writes it')
  notFoundIn('Newcastle upon Tyne', 'GB', ['Newcastle, NSW', 'Newcastle, Australia'], '...and not Newcastle in New South Wales')
  foundIn('Kingston upon Hull', 'GB', ['Hull, UK', 'Hull, England', 'Kingston upon Hull, United Kingdom', 'Kingston-upon-Hull, UK', 'Hull, Yorkshire'], 'Kingston upon Hull finds Hull')
  foundIn('Brighton and Hove', 'GB', ['Brighton', 'Brighton, UK', 'Brighton and Hove, UK', 'Hove', 'Hove, UK', 'Brighton, England'], 'Brighton and Hove finds Brighton and Hove')
  notFoundIn('Brighton and Hove', 'GB', ['Brighton, Australia', 'Brighton, Victoria, Australia', 'Brighton, QLD', 'Brighton, MA'], '...and not Brighton in Victoria, in Queensland or in Massachusetts')
  foundIn('Stratford-upon-Avon', 'GB', ['Stratford-on-Avon, UK', 'Stratford upon Avon, UK', 'Stratford-upon-Avon, Warwickshire'], 'Stratford-upon-Avon finds "on" for "upon"')
  foundIn('Burton upon Trent', 'GB', ['Burton-on-Trent, UK', 'Burton upon Trent, Staffordshire, UK'], 'Burton upon Trent finds Burton-on-Trent')
  foundIn('Stockton-on-Tees', 'GB', ['Stockton on Tees, UK', 'Stockton-upon-Tees, UK'], 'Stockton-on-Tees finds "upon" for "on"')
  // the UAE: the picker's spelling of an emirate's towns
  foundIn('Al Fujairah City', 'AE', ['Fujairah', 'Fujairah, UAE', 'Al Fujairah', 'Fujairah City', 'Al Fujairah City, UAE'], 'Al Fujairah City finds Fujairah')
  foundIn('Ar Ruways', 'AE', ['Ruwais, UAE', 'Ruwais, Abu Dhabi', 'Ar Ruways, UAE'], 'Ar Ruways finds Ruwais')
  foundIn('Khawr Fakkān', 'AE', ['Khor Fakkan, UAE', 'Khorfakkan, UAE', 'Khawr Fakkan, UAE'], 'Khawr Fakkān finds Khor Fakkan and Khorfakkan')
  foundIn('Musaffah', 'AE', ['Mussafah', 'Musaffah, Abu Dhabi', 'Mussafah Industrial Area, Abu Dhabi'], 'Musaffah finds Mussafah')
  foundIn('Abu Dhabi Island and Internal Islands City', 'AE', ['Abu Dhabi', 'Abu Dhabi, UAE', 'AbuDhabi'], 'the picker\'s long name for the city of Abu Dhabi finds Abu Dhabi')
  // a council area the picker writes as "A and B" is found by A or by B (when it is a place somebody knows)
  notFoundIn('Mid and East Antrim', 'GB', ['Mid Wales, UK', 'Mid Sussex, England', 'Mid Glamorgan, Wales'], 'a part of three letters is no name of its own: Mid and East Antrim does not find Mid Wales or Mid Sussex')
  foundIn('Mid and East Antrim', 'GB', ['Mid and East Antrim, Northern Ireland', 'East Antrim, Northern Ireland'], '...and still finds its own name and its longer part')
  foundIn('Perth and Kinross', 'GB', ['Perth, Scotland', 'Perth, UK', 'Perth and Kinross, Scotland, UK', 'Kinross, Scotland'], 'Perth and Kinross finds Perth in Scotland')
  notFoundIn('Perth and Kinross', 'GB', ['Perth, WA', 'Perth, Australia', 'Perth'], '...and not Perth in Western Australia')
  foundIn('Dumfries and Galloway', 'GB', ['Dumfries, Scotland', 'Dumfries and Galloway, UK', 'Dumfries'], 'Dumfries and Galloway finds Dumfries')
  foundIn('Telford and Wrekin', 'GB', ['Telford, UK', 'Telford, Shropshire'], 'Telford and Wrekin finds Telford')
  foundIn('Royal Borough of Windsor and Maidenhead', 'GB', ['Maidenhead, UK', 'Maidenhead', 'Windsor, Berkshire, UK'], 'Royal Borough of Windsor and Maidenhead finds Maidenhead and Windsor')
  foundIn('Lahul and Spiti', 'IN', ['Lahul and Spiti, Himachal Pradesh', 'Spiti, India'], 'Lahul and Spiti finds Spiti')
  foundIn('Tyne and Wear', 'GB', ['Newcastle, Tyne and Wear', 'Gateshead, Tyne and Wear, United Kingdom', 'Tyne & Wear', 'Tyne and Wear'], 'Tyne and Wear (a county the picker lists) finds the roles that name it, however the "and" is written')
  notFoundIn('Tyne and Wear', 'GB', ['Newcastle, NSW', 'Newcastle, Australia', 'London'], '...and not Newcastle in New South Wales, nor London')
  foundIn('Jammu and Kashmir', 'IN', ['Srinagar, Jammu and Kashmir', 'Jammu & Kashmir', 'Srinagar'], 'Jammu and Kashmir finds Srinagar')
  // the name a text is built from may carry the same word twice
  assert(keptIn('Perth and Kinross', 'GB', ['Perth, Scotland', 'Perth, WA']).join() === 'Perth, Scotland', 'only the Scottish one of the two Perths comes back for Perth and Kinross')
})

await section('G4. a street is not a town, and Dwarka is in Delhi (finding 5)', async () => {
  notFoundIn('Tamil Nadu', 'IN', ['Hosur Road, Bangalore, India', 'Hosur Road, Bengaluru', 'hosur road bangalore, , India', 'Hosur Rd, Bangalore'], 'Tamil Nadu does not find Hosur Road, a street in Bengaluru')
  foundIn('Tamil Nadu', 'IN', ['Hosur', 'Hosur, India', 'Hosur, Tamil Nadu'], '...but still finds Hosur, the town in Tamil Nadu')
  foundIn('Karnataka', 'IN', ['Hosur Road, Bangalore, India', 'Hosur Road, Bengaluru'], 'Karnataka finds Hosur Road: the street is in Bengaluru')
  notFoundIn('Hosur', 'IN', ['Hosur Road, Bangalore, India', 'Hosur Road, Bengaluru'], 'a search for the town Hosur does not find Hosur Road in Bengaluru')
  foundIn('Hosur', 'IN', ['Hosur', 'Hosur, India', 'Hosur, Tamil Nadu'], '...and finds the town')
  notFoundIn('Mysuru', 'IN', ['Mysore Road, Bengaluru, India', 'Mysuru Road, Bangalore'], 'a search for Mysuru does not find Mysore Road in Bengaluru')
  foundIn('Mysuru', 'IN', ['Mysore', 'Mysuru, Karnataka', 'Mysore, India'], '...and finds Mysore')
  notFoundIn('Victoria', 'AU', ['Victoria Road, Ryde NSW', 'Victoria Street, Sydney, NSW'], 'Victoria does not find Victoria Road in Ryde or Victoria Street in Sydney')
  foundIn('Victoria', 'AU', ['Melbourne VIC', 'Victoria Road, Melbourne', 'Geelong'], '...and finds Melbourne, even on Victoria Road')
  notFoundIn('Gujarat', 'IN', ['Dwarka, New Delhi, DELHI, India', 'Dwarka, Delhi', 'Dwarka Sector 21, New Delhi'], 'Gujarat does not find Dwarka in Delhi')
  foundIn('Gujarat', 'IN', ['Dwarka, Gujarat, India', 'Devbhumi Dwarka, Gujarat'], '...it finds Dwarka when the text says Gujarat')
  foundIn('Delhi', 'IN', ['Dwarka, New Delhi, DELHI, India', 'Dwarka, Delhi'], 'Delhi finds Dwarka')
  foundIn('Dubai', 'AE', ['Sheikh Zayed Road, Dubai', 'Sheikh Zayed Road', 'Sheikh Zayed Road, UAE'], 'Dubai finds Sheikh Zayed Road: the street IS the district a board names instead of the city')
  // "St", "Main" and "Cross" are NOT street words: they are as often the start of another name ("London, St Pancras", "Pune Main Campus", "Pune Cross Roads")
  foundIn('London', 'GB', ['London, St Pancras', 'London St Pancras', 'London, St James'], 'a name followed by "St" is still a place (St Pancras, St James)')
  foundIn('Pune', 'IN', ['Pune Main Campus', 'Pune Cross Roads', 'Pune Main Office'], '...and so is one followed by "Main" or "Cross"')
})

await section('G5. a place named like a property of every JavaScript object (finding 7)', async () => {
  const bad = []
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'prototype', 'Constructor', 'CONSTRUCTOR']) {
    for (const country of [null, 'GB', 'IN', 'AU', 'AE']) {
      try {
        const m = P.makeLocationMatcher(name, country)
        const hit = ['London', 'London, UK', 'Dubai', 'Sydney, NSW', 'Pune'].filter(t => m(t.toLowerCase(), m.needsCodes ? P.placeCountryCodes(t) : undefined))
        if (hit.length) bad.push(`${name}/${country} found ${hit.join(', ')}`)
        H.applyFilters([{ location: 'London' }], { location: name }, { locationAliases: true, country })
      } catch (e) { bad.push(`${name}/${country} threw ${e.name}: ${e.message}`) }
    }
  }
  assert(bad.length === 0, `no place name makes the matcher throw, and none of them finds London, Dubai, Sydney or Pune${bad.length ? `: ${bad.slice(0, 4).join(' | ')}` : ''}`)
})

await section('G6. the generated place lists do not depend on the language of the machine (finding 8)', async () => {
  const script = path.resolve(here, '../../scripts/generate-region-places.mjs')
  const bad = []
  for (const loc of ['C', 'en_US.UTF-8', 'sv_SE.UTF-8', 'sk_SK.UTF-8', 'cs_CZ.UTF-8', 'de_DE.UTF-8', 'tr_TR.UTF-8', 'lt_LT.UTF-8', 'es_ES.UTF-8']) {
    const r = spawnSync(process.execPath, [script, '--check'], { env: { ...process.env, LC_ALL: loc, LANG: loc, LANGUAGE: loc }, encoding: 'utf8' })
    if (r.status !== 0) bad.push(`${loc}: exit ${r.status} ${String(r.stderr || '').trim().slice(0, 120)}`)
  }
  assert(bad.length === 0, `generate-region-places.mjs --check passes under nine locales (C, English, Swedish, Slovak, Czech, German, Turkish, Lithuanian, Spanish)${bad.length ? ` -- FAILED: ${bad.join(' | ')}` : ''}`)
  const { REGION_PLACES } = await import('../../services/jobs/region-places.generated.js')
  const keys = REGION_PLACES.map(r => P.normalizePlace(r[2]))
  assert(new Set(keys).size === keys.length, 'no two regions share a (normalized) name, so the order of the rows cannot change which one a name asks for')
  const ROW_ORDER = ['IN', 'AU', 'AE', 'GB'] // the order of the countries in the file
  const order = REGION_PLACES.map(r => `${ROW_ORDER.indexOf(r[0])}\u0000${r[2]}`)
  assert(order.every((k, i) => i === 0 || order[i - 1] < k), 'the rows are in a fixed order: the four countries as listed, then by name in plain code-point order')
})

await section('G7. what is known not to be perfect (finding 6, and limits written down in JOB_INGESTION_ARCHITECTURE.md)', async () => {
  // These pin today\'s behaviour so that a change is noticed; each is a limit, not a wish.
  assert(keptIn('London', 'GB', ['London, Ontario; Manchester, UK']).length === 1, 'KNOWN LIMIT: a role listing two places is judged as a whole, so "London, Ontario; Manchester, UK" is found by London under the UK (none of 17,333 real roles has that shape)')
  notFoundIn('Newcastle', 'GB', ['Newcastle'], 'KNOWN LIMIT: a text with no country is read as the best-known place of that name, so a bare "Newcastle" is the Australian one even under the United Kingdom')
  foundIn('Victoria', 'AU', ['Victoria Park, WA'], 'KNOWN LIMIT: a text that begins with the name of a state ("Victoria Park, WA") is found by that state when the text is read as Australian')
  notFoundIn('United Kingdom', 'GB', ['Burton-on-Trent'], 'KNOWN LIMIT: a name the region rule has no word for ("Burton-on-Trent" alone) is not read at all, so it is neither stored nor found')
  foundIn('Brighton', 'GB', ['Brighton, VIC'], 'KNOWN LIMIT: the rule has no word for the state codes VIC, TAS, ACT and NT, so "Brighton, VIC" is read as Brighton in England')
  notFoundIn('Hamilton', 'AU', ['Hamilton, VIC'], 'KNOWN LIMIT: ... and "Hamilton, VIC" (nothing else the rule knows) is not read at all, so it is neither stored nor found')
  foundIn('Canterbury', 'GB', ['Canterbury, Sydney, NSW'], 'KNOWN LIMIT: only a state RIGHT AFTER the name says which country it is in, so "Canterbury, Sydney, NSW" is read as both')
})

await section('G8. every picker city finds the roles written with its own country (the sweep of finding 9)', async () => {
  const cities = JSON.parse(nodeFs.readFileSync(path.resolve(here, '../../services/locations/data/cities.json'), 'utf8'))
  const normalize = P.normalizePlace
  const clearWords = Object.fromEntries(FOUR.map(c => [c, (CLEAR_NAMES[c] || []).map(normalize)]))
  const countryWords = Object.fromEntries(FOUR.map(c => [c, (COUNTRY_NAMES[c] || []).map(normalize)]))
  // a picker name that itself holds the name of another of the four countries, or a place nobody else has ("Holland Park" is a London address), may fairly read as that country too
  const holdsOther = (name, own) => FOUR.filter(c => c !== own).some(c => [...clearWords[c], ...countryWords[c]].some(p => ` ${normalize(name)} `.includes(` ${p} `)))
  const total = {}
  for (const code of FOUR) {
    const names = [...new Set(cities.filter(c => c.countryCode === code).map(c => c.name))]
    total[code] = names.length
    const miss = names.filter(n => { const m = P.makeLocationMatcher(n, code); const t = `${n}, ${COUNTRY_WORD[code]}`; return !m(t.toLowerCase(), m.needsCodes ? P.placeCountryCodes(t) : undefined) })
    assert(miss.length === 0, `${code}: all ${names.length} picker places find "<name>, ${COUNTRY_WORD[code]}"${miss.length ? ` -- MISSED ${miss.length}: ${miss.slice(0, 12).join(' | ')}` : ''}`)
    const wrong = names.filter(n => !holdsOther(n, code) && P.placeCountryCodes(`${n}, ${COUNTRY_WORD[code]}`) !== code)
    assert(wrong.length === 0, `${code}: "<name>, ${COUNTRY_WORD[code]}" is read as ${COUNTRY_WORD[code]} and nothing else, for every picker name${wrong.length ? ` -- ${wrong.length} read otherwise: ${wrong.slice(0, 12).map(n => `${n} -> ${P.placeCountryCodes(`${n}, ${COUNTRY_WORD[code]}`)}`).join(' | ')}` : ''}`)
  }
  assert(total.IN > 4000 && total.AU > 3900 && total.GB > 3800 && total.AE === 39, `the sweep covered the picker\'s whole lists (${JSON.stringify(total)})`)
  // the other direction: the country picked decides. A name two countries share finds its own country's roles and not the other's.
  // Left out: a picker name that itself says which country it is in -- a clear name of its own country ("Visakhapatnam"), the name of its country ("Dangs (India)") or one of the
  // "A and B" names ("Dadra & Nagar Haveli"). Beside the name of another country such a text lists TWO places ("Mumbai, Australia", as the storing rule reads "Mumbai, Singapore").
  const phrase = s => String(s).normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()
  const ownSignal = Object.fromEntries(FOUR.map(c => [c, [...(CLEAR_NAMES[c] || []), ...(COUNTRY_NAMES[c] || []), ...(AND_PLACES[c] || [])].map(phrase)]))
  const holdsOwn = (name, own) => ownSignal[own].some(p => ` ${phrase(name)} `.includes(` ${p} `))
  const wrongWay = []
  let swept = 0
  let skipped = 0
  for (const code of FOUR) {
    const all = [...new Set(cities.filter(c => c.countryCode === code).map(c => c.name))].filter(n => !holdsOther(n, code))
    const names = all.filter(n => !holdsOwn(n, code))
    skipped += all.length - names.length
    swept += names.length
    for (const other of FOUR.filter(c => c !== code)) {
      for (const n of names) {
        const m = P.makeLocationMatcher(n, code); const t = `${n}, ${COUNTRY_WORD[other]}`
        if (m(t.toLowerCase(), m.needsCodes ? P.placeCountryCodes(t) : undefined)) wrongWay.push(`${n} (${code}) found "${t}"`)
      }
    }
  }
  assert(wrongWay.length === 0, `a picker place never finds a role that names one of the OTHER three countries (${swept} names swept)${wrongWay.length ? ` -- ${wrongWay.length}: ${wrongWay.slice(0, 8).join(' | ')}` : ''}`)
  assert(skipped > 0 && skipped < swept / 10, `the sweep left out only the names that say their own country themselves (${skipped} of ${swept + skipped}), not a tenth of the list`)
})

// ===================================================================================================== H. the real roles of 5 Nov 2026
// The location text of 17,333 real roles (140 company boards, fetched on 5 Nov 2026) is kept in tests/_support/real-job-locations-2026-11-05.json, so the claims made for the
// place search about real data can be repeated by anyone: no search finds a role in a country the storing rule does not put it in, and every role the site stores with
// a place in its text is found by the search for at least one of the four countries.
await section('H. the real location texts of 5 Nov 2026', async () => {
  const data = JSON.parse(nodeFs.readFileSync(path.resolve(here, '../_support/real-job-locations-2026-11-05.json'), 'utf8'))
  const locations = data.locations
  const roles = locations.reduce((n, [, c]) => n + c, 0)
  assert(roles === data.roles && locations.length === data.distinctTexts && locations.length === 3669 && roles === 17332, `the saved data is whole: ${roles} roles with a text, ${locations.length} distinct texts`)
  const DEFAULT = policy.resolveRegionConfig({})
  const single = Object.fromEntries(FOUR.map(c => [c, policy.resolveRegionConfig({ JOB_REGIONS: c })]))

  // 1. the search never reads a country that the storing rule would not read for that text (looked at with only that country allowed)
  const wrongCountry = []
  const notRead = []
  const stricter = [] // the storing rule credits a country the search leaves out
  let rolesRead = 0
  for (const [text, n] of locations) {
    const cc = policy.placeCountries(text)
    if (cc) rolesRead += n
    for (const code of cc ? cc.split(',') : []) if (policy.classifyLocation(text, single[code]).verdict !== 'in') wrongCountry.push(`${text} (${n}) -> ${code}`)
    const stored = policy.classifyLocation(text, DEFAULT)
    if (stored.verdict === 'in') {
      if (!cc) notRead.push(`${text} (${n})`)
      for (const code of stored.codes) if (!cc.split(',').includes(code)) stricter.push(text)
    }
  }
  assert(wrongCountry.length === 0, `no real text is read as a country the storing rule would refuse it for${wrongCountry.length ? ` -- ${wrongCountry.length}: ${wrongCountry.slice(0, 6).join(' | ')}` : ''}`)
  assert(notRead.length === 0, `every real text the site stores (as a place of the four) is found by a search for one of the four countries${notRead.length ? ` -- NOT FOUND: ${notRead.slice(0, 6).join(' | ')}` : ''}`)
  assert(rolesRead >= 4300 && rolesRead <= 4400, `about 4,300 of the 17,332 real roles are read as roles of the four countries (${rolesRead}; 4,321 on 5 Nov 2026) -- far fewer would mean the reader lost places, far more that it admits anything`)
  // where the storing rule credits a second country that the text itself rules out ("Penrith, Cumbria, United Kingdom" is not in Australia, "..., Australia, APAC" is not in India)
  assert(stricter.length === 3 && stricter.every(t => /united kingdom|australia/i.test(t)), `only 3 real texts are read more narrowly than the storing rule reads them, and each names its country outright (${stricter.join(' | ')})`)

  // 2. a search through the real index and through applyFilters gives the same roles, for 35 places picked the way the Jobs page sends them
  const db = new FakeDb()
  const col = db.collection('ingested_company_jobs')
  const NOW = Date.parse('2026-11-06T09:00:00.000Z')
  const textById = new Map()
  locations.forEach(([text], i) => {
    const id = `r${i + 1}`
    col.docs.push({ _id: id, title: 'Software Engineer', company: 'Acme', location: text, status: 'active', workplace_type: /remote/i.test(text) ? 'remote' : 'onsite', posted_at: new Date(NOW - 2 * 86400e3).toISOString() })
    textById.set(id, text)
  })
  const regionOk = job => policy.jobRegionVerdict(job, DEFAULT).keep
  const idx = createJobSearchIndex({ getCollection: async () => col, log: () => {}, now: () => NOW, windowDays: 30, ranking: 'refined', regionOk, defaultLimit: 100000, maxLimit: 100000 })
  const PICKS = [['United Kingdom', 'GB'], ['Australia', 'AU'], ['India', 'IN'], ['United Arab Emirates', 'AE'], ['England', 'GB'], ['Scotland', 'GB'], ['New South Wales', 'AU'], ['Victoria', 'AU'],
    ['Western Australia', 'AU'], ['Karnataka', 'IN'], ['Maharashtra', 'IN'], ['Telangana', 'IN'], ['Tamil Nadu', 'IN'], ['Delhi', 'IN'], ['Haryana', 'IN'], ['Dubai', 'AE'], ['Abu Dhabi Emirate', 'AE'],
    ['London', 'GB'], ['Sydney', 'AU'], ['Melbourne', 'AU'], ['Perth', 'AU'], ['Bengaluru', 'IN'], ['Bangalore Urban', 'IN'], ['Pune', 'IN'], ['Mumbai', 'IN'], ['Hyderabad', 'IN'], ['Chennai', 'IN'],
    ['Gurugram', 'IN'], ['Noida', 'IN'], ['Manchester', 'GB'], ['Newcastle', 'GB'], ['Newcastle upon Tyne', 'GB'], ['Newcastle', 'AU'], ['Cochin', 'IN'], ['City of London', 'GB']]
  const allDocs = [...textById].map(([id, text]) => ({ _id: id, location: text }))
  const keptIds = new Set(allDocs.filter(regionOk).map(d => d._id))
  const differ = []
  const counts = {}
  for (const [place, country] of PICKS) {
    const viaIndex = new Set(((await idx.search({ query: 'software engineer', location: place, country, limit: 100000 })) || []).map(d => d._id))
    const viaFilters = new Set(H.applyFilters(allDocs, { location: place }, { locationAliases: true, country }).map(d => d._id).filter(id => keptIds.has(id)))
    counts[`${place}/${country}`] = viaIndex.size
    const a = [...viaIndex].filter(id => !viaFilters.has(id)).map(id => textById.get(id))
    const b = [...viaFilters].filter(id => !viaIndex.has(id)).map(id => textById.get(id))
    if (a.length || b.length) differ.push(`${place}/${country}: index only ${JSON.stringify(a.slice(0, 3))}, filters only ${JSON.stringify(b.slice(0, 3))}`)
  }
  assert(differ.length === 0, `the real index and applyFilters return the same roles for ${PICKS.length} places picked the Jobs page's way${differ.length ? ` -- ${differ.join(' | ')}` : ''}`)
  assert(counts['United Kingdom/GB'] > 150 && counts['India/IN'] > 250 && counts['Australia/AU'] > 20 && counts['United Arab Emirates/AE'] > 15, `and they are not empty: ${JSON.stringify({ UK: counts['United Kingdom/GB'], IN: counts['India/IN'], AU: counts['Australia/AU'], AE: counts['United Arab Emirates/AE'] })} stored roles for the four countries (5 Nov 2026: 221, 293, 40, 22)`)

  // 3. the two real texts the first version got wrong, and the real Newcastles
  const stored = text => locations.some(([t]) => t === text)
  const real = (place, country, text) => { const m = P.makeLocationMatcher(place, country); return m(text.toLowerCase(), m.needsCodes ? P.placeCountryCodes(text) : undefined) }
  const hosur = locations.map(([t]) => t).filter(t => /^hosur road/i.test(t))
  assert(hosur.length >= 1 && hosur.every(t => !real('Tamil Nadu', 'IN', t) && real('Karnataka', 'IN', t)), `the real roles on Hosur Road (a street in Bengaluru: ${hosur.length} text) are found under Karnataka and not under Tamil Nadu`)
  const dwarka = locations.map(([t]) => t).filter(t => /dwarka/i.test(t) && /delhi/i.test(t))
  assert(dwarka.length >= 1 && dwarka.every(t => !real('Gujarat', 'IN', t) && real('Delhi', 'IN', t)), `the real roles in Dwarka, New Delhi (${dwarka.length} text) are found under Delhi and not under Gujarat`)
  assert(stored('Newcastle upon Tyne, England, United Kingdom') && real('Newcastle', 'GB', 'Newcastle upon Tyne, England, United Kingdom') && !real('Newcastle', 'AU', 'Newcastle upon Tyne, England, United Kingdom'), 'the real "Newcastle upon Tyne, England, United Kingdom" is found by Newcastle under the UK and not by Newcastle under Australia')
  assert(stored('Newcastle, Australia') && real('Newcastle', 'AU', 'Newcastle, Australia') && !real('Newcastle', 'GB', 'Newcastle, Australia'), 'and the real "Newcastle, Australia" the other way round')
})

console.log(`\n${passed} passed, ${failures} failed`)
if (failures) process.exit(1)
