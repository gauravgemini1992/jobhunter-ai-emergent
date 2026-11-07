// Nov 2026 -- the place names behind the region rule (see job-region-policy.js for the rule itself).
//
// A job board writes a location in whatever way its customer typed it: "Bengaluru", "Bangalore, Karnataka, India",
// "IN - Bengaluru, India", "Hyderabad Knowledge Park Tower 2", "London, , United Kingdom", "Remote - USA". There is no
// standard, and the three simple boards (Greenhouse, Lever, Ashby) give no country field NotCookedJobs stores. So the
// rule works from the text, with a WHITELIST: a role is in when the text names a place of one of the allowed regions
// (a country, a state, a city, a well-known business district), and everything else is out unless it names no place
// at all ("Remote", "Anywhere", empty). This file is just the names; it holds no logic.
//
// Three tiers of target names:
//   STRONG  names that mean the region wherever they appear (a country, its states, a city with no famous namesake);
//   WEAK    names that are also a well-known place elsewhere (London in Ontario, Birmingham in Alabama, Melbourne in
//           Florida). They count only when the very next place named is NOT a US state, a Canadian province or a country
//           ("London, Ontario" and "Birmingham, AL" are out, "London" and "London, UK" are in);
//   left out on purpose: names too ambiguous to help (Cambridge, Oxford, Reading, York, Richmond, Windsor, Durham ...). Such a
//           role is in when its text also says England / UK / United Kingdom, which is how every board writes it that
//           matters ("Cambridge, UK").
// Foreign names exist only to (a) tell a foreign role apart from an unplaced one in the counters and (b) demote a WEAK
// name. They are not a blacklist: a role whose text names nothing we know is out all the same.
//
// All phrases are written in natural form and normalized by the policy at load time (accents removed, lower case,
// punctuation turned into single spaces); a phrase may have up to FOUR words.

export const REGION_CODES = Object.freeze(['IN', 'AU', 'GB', 'AE'])

export const REGION_NAMES = Object.freeze({ IN: 'India', AU: 'Australia', GB: 'the United Kingdom', AE: 'the United Arab Emirates' })

// ---------------------------------------------------------------------------------------------------- STRONG target names
export const STRONG = Object.freeze({
  IN: [
    // the country, and the ways a board writes it
    'india', 'ind', 'bharat', 'republic of india',
    // states and union territories
    'andhra pradesh', 'arunachal pradesh', 'assam', 'bihar', 'chhattisgarh', 'goa', 'gujarat', 'haryana', 'himachal pradesh', 'jharkhand', 'karnataka',
    'kerala', 'madhya pradesh', 'maharashtra', 'manipur', 'meghalaya', 'mizoram', 'nagaland', 'odisha', 'orissa', 'rajasthan', 'sikkim', 'tamil nadu',
    'telangana', 'tripura', 'uttar pradesh', 'uttarakhand', 'uttaranchal', 'west bengal', 'jammu', 'kashmir', 'ladakh', 'puducherry', 'pondicherry',
    'andaman', 'dadra', 'daman', 'lakshadweep', 'ncr', 'national capital region', 'delhi ncr', 'ncr delhi',
    // the big cities and the many names of them
    'bengaluru', 'bangalore', 'bengalooru', 'bangaluru', 'blr', 'mumbai', 'bombay', 'new delhi', 'gurugram', 'gurgaon', 'noida', 'greater noida',
    'hyderabad', 'secunderabad', 'chennai', 'madras', 'pune', 'poona', 'kolkata', 'calcutta', 'ahmedabad', 'jaipur', 'chandigarh', 'mohali', 'panchkula',
    'zirakpur', 'kochi', 'cochin', 'ernakulam', 'kozhikode', 'calicut', 'thrissur', 'kollam', 'thiruvananthapuram', 'trivandrum', 'coimbatore', 'madurai',
    'tiruchirappalli', 'trichy', 'tirunelveli', 'vellore', 'hosur', 'erode', 'tiruppur', 'mysuru', 'mysore', 'hubli', 'hubballi', 'dharwad', 'belgaum',
    'belagavi', 'mangalore', 'mangaluru', 'udupi', 'visakhapatnam', 'vizag', 'vijayawada', 'guntur', 'tirupati', 'warangal', 'nellore', 'rajahmundry',
    'kakinada', 'bhubaneswar', 'bhubaneshwar', 'cuttack', 'rourkela', 'howrah', 'siliguri', 'durgapur', 'lucknow', 'kanpur', 'agra', 'varanasi',
    'allahabad', 'prayagraj', 'meerut', 'ghaziabad', 'faridabad', 'indore', 'bhopal', 'ujjain', 'jabalpur', 'gwalior', 'nagpur', 'nashik', 'thane',
    'navi mumbai', 'aurangabad', 'kolhapur', 'solapur', 'pimpri', 'chinchwad', 'vadodara', 'baroda', 'surat', 'rajkot', 'gandhinagar', 'jodhpur',
    'udaipur', 'ajmer', 'patna', 'ranchi', 'jamshedpur', 'dhanbad', 'raipur', 'bhilai', 'guwahati', 'dehradun', 'roorkee', 'haridwar', 'amritsar',
    'ludhiana', 'jalandhar', 'srinagar', 'shimla', 'panaji', 'margao', 'vasco', 'pondicherry', 'thiruvallur', 'sriperumbudur', 'sriperumpudur',
    'chengalpattu', 'oragadam', 'manesar', 'bawal', 'sonipat', 'panipat', 'karnal', 'gorakhpur', 'bareilly', 'moradabad', 'aligarh', 'mathura',
    // business districts a board names instead of the city
    'electronic city', 'whitefield', 'koramangala', 'indiranagar', 'hsr layout', 'marathahalli', 'bellandur', 'sarjapur', 'manyata', 'embassy tech village',
    'hinjewadi', 'hinjawadi', 'magarpatta', 'kharadi', 'baner', 'viman nagar', 'powai', 'andheri', 'bkc', 'bandra kurla', 'lower parel', 'worli', 'airoli',
    'vashi', 'gachibowli', 'hitec city', 'hi tech city', 'madhapur', 'financial district hyderabad', 'cyberabad', 'okhla', 'connaught place', 'cyber city',
    'sector 62', 'sector 125', 'sector 132', 'siruseri', 'guindy', 'taramani', 'perungudi', 'omr', 'tidel park',
    'dlf', 'dlf cyber city', 'cybercity', 'manyatha', 'embassy business park', 'embassy golf links', 'bagmane', 'prestige tech park', 'rmz', 'ecospace',
    'deoria', 'jhansi', 'saharanpur', 'muzaffarnagar', 'sitapur', 'unnao', 'jamnagar', 'bhavnagar', 'bharuch', 'vapi', 'valsad', 'ankleshwar', 'mehsana',
    'bhuj', 'nanded', 'latur', 'sangli', 'satara', 'ahmednagar', 'jalgaon', 'akola', 'amravati', 'chakan', 'talegaon', 'palghar', 'bhiwandi', 'kalyan',
    'dombivli', 'vasai', 'panvel', 'kharghar', 'belapur', 'mahape', 'thiruvananthapuram', 'kannur', 'palakkad', 'alappuzha', 'salem tamil nadu', 'salem tn', 'kanchipuram',
    'dindigul', 'karur', 'hassan', 'shivamogga', 'shimoga', 'davangere', 'tumkur', 'tumakuru', 'bidar', 'gulbarga', 'kalaburagi', 'ballari', 'bellary',
    'anantapur', 'kurnool', 'kadapa', 'eluru', 'ongole', 'khammam', 'karimnagar', 'nizamabad', 'puri', 'berhampur', 'sambalpur', 'bokaro', 'bilaspur',
    'korba', 'itanagar', 'imphal', 'aizawl', 'kohima', 'agartala', 'shillong', 'gangtok', 'jammu and kashmir', 'leh', 'daman and diu', 'silvassa', 'kavaratti',
    'port blair', 'hisar', 'rohtak', 'ambala', 'yamunanagar', 'bhiwadi', 'alwar', 'kota rajasthan', 'bikaner', 'bhilwara', 'sikar', 'neemrana', 'greater noida west',
  ],
  AU: [
    'australia', 'aus', 'australian', 'commonwealth of australia', 'oceania', 'anz',
    'new south wales', 'queensland', 'south australia', 'western australia', 'tasmania', 'northern territory', 'australian capital territory', 'nsw', 'qld',
    'brisbane', 'canberra', 'gold coast', 'wollongong', 'hobart', 'geelong', 'cairns', 'townsville',
    'sunshine coast', 'parramatta', 'north sydney', 'surry hills', 'barangaroo', 'pyrmont', 'ultimo', 'chatswood', 'macquarie park', 'richmond vic',
    'south melbourne', 'southbank', 'docklands', 'toowoomba', 'launceston', 'ballarat', 'bendigo', 'albury', 'wagga wagga', 'mackay', 'rockhampton',
    'newcastle nsw', 'newcastle australia', 'central coast nsw', 'penrith', 'liverpool nsw', 'blacktown', 'bondi', 'manly', 'bankstown', 'campbelltown', 'wollongong nsw',
    'melbourne cbd', 'melbourne vic', 'fortitude valley', 'south brisbane', 'brisbane cbd', 'adelaide sa', 'perth wa', 'fremantle', 'darwin nt', 'alice springs',
    'mildura', 'shepparton', 'bundaberg', 'hervey bay', 'gladstone', 'orange nsw', 'dubbo', 'tamworth', 'coffs harbour', 'port macquarie', 'nowra', 'bathurst', 'canada bay',
  ],
  GB: [
    'united kingdom', 'uk', 'gb', 'gbr', 'great britain', 'britain', 'british', 'england', 'scotland', 'wales', 'northern ireland', 'u k', 'the uk',
    'greater london', 'city of london', 'inner london', 'central london', 'canary wharf', 'shoreditch', 'kings cross', 'king s cross', 'paddington',
    'stratford london', 'hammersmith', 'wimbledon', 'croydon', 'richmond upon thames', 'kingston upon thames', 'harrow', 'ealing', 'heathrow',
    'salford', 'stockport', 'solihull', 'wolverhampton', 'bradford', 'wakefield', 'huddersfield', 'newcastle upon tyne', 'gateshead', 'middlesbrough',
    'swindon', 'cheltenham', 'southampton', 'hove', 'crawley', 'guildford', 'woking', 'watford', 'slough', 'bracknell', 'maidenhead', 'basingstoke',
    'milton keynes', 'luton', 'stevenage', 'hemel hempstead', 'high wycombe', 'colchester', 'peterborough', 'oxfordshire', 'cambridgeshire',
    'hertfordshire', 'berkshire', 'yorkshire', 'lancashire', 'merseyside', 'west midlands', 'east midlands', 'swansea', 'newport wales',
    'londonderry', 'truro',
    'bedfordshire', 'buckinghamshire', 'cumbria', 'derbyshire', 'dorset', 'hampshire', 'herefordshire', 'leicestershire',
    'lincolnshire', 'northamptonshire', 'northumberland', 'nottinghamshire', 'shropshire', 'staffordshire',
    'warwickshire', 'wiltshire', 'worcestershire', 'tyne and wear', 'greater manchester', 'west yorkshire', 'south yorkshire', 'north yorkshire',
    'east riding', 'clackmannanshire', 'lothian', 'west lothian', 'east lothian', 'midlothian', 'lanarkshire', 'renfrewshire', 'ayrshire',
    'knutsford', 'telford', 'basildon', 'southend', 'blackpool', 'blackburn', 'burnley', 'oldham',
    'rochdale', 'wigan', 'st helens', 'runcorn', 'crewe', 'macclesfield', 'stoke on trent', 'lichfield', 'tamworth staffordshire', 'walsall',
    'shrewsbury', 'redditch', 'nuneaton', 'leamington spa', 'stratford upon avon', 'banbury', 'bicester', 'didcot', 'farnborough',
    'aldershot', 'camberley', 'fareham', 'eastleigh', 'bournemouth', 'poole', 'weymouth', 'yeovil', 'torquay',
    'maidstone', 'tunbridge wells', 'sevenoaks', 'dartford', 'gravesend', 'worthing', 'eastbourne',
    'epsom', 'reigate', 'redhill', 'staines', 'hounslow', 'ruislip', 'wembley', 'barnet', 'bromley', 'twickenham', 'lewisham', 'woolwich',
    'southwark', 'lambeth', 'battersea', 'vauxhall', 'whitechapel', 'aldgate', 'bishopsgate', 'moorgate', 'farringdon', 'clerkenwell', 'holborn', 'bloomsbury',
    'fitzrovia', 'marylebone', 'mayfair', 'paisley', 'kilmarnock', 'dumfries', 'falkirk', 'dunfermline', 'kirkcaldy', 'tillicoultry', 'alloa',
    'wrexham', 'bridgend', 'llanelli', 'pontypridd', 'merthyr tydfil', 'caerphilly', 'cwmbran', 'neath', 'port talbot', 'lisburn', 'newry', 'armagh', 'antrim',
    'ballymena', 'coleraine', 'omagh', 'craigavon', 'newcastle under lyme', 'east anglia', 'home counties', 'south east england', 'south west england',
    'canada square', 'canada water', 'holland park', 'denmark hill', 'poland street', // London addresses that carry a country's name (One Canada Square is in Canary Wharf)
  ],
  AE: [
    'united arab emirates', 'uae', 'emirates', 'the uae', 'dubai', 'abu dhabi', 'abudhabi', 'sharjah', 'ajman', 'ras al khaimah', 'fujairah', 'umm al quwain',
    'al ain', 'difc', 'dubai internet city', 'dubai silicon oasis', 'jebel ali', 'business bay', 'dubai marina', 'jumeirah lake towers', 'jlt', 'adgm',
    'masdar', 'khalifa city', 'yas island', 'al maktoum', 'dubai media city', 'dubai knowledge park', 'dubai studio city', 'dubai south', 'dso',
    'dubai international financial centre', 'downtown dubai', 'deira', 'bur dubai', 'sheikh zayed road', 'al quoz', 'jumeirah', 'palm jumeirah',
    'al barsha', 'tecom', 'al reem island', 'saadiyat', 'mussafah', 'rak', 'hamriyah', 'sharjah airport',
  ],
})

// The NAME of an allowed country (not a city or a state in it). A text that names a country says where the role is: "Quezon City, NCR,
// Philippines" is Philippine although "NCR" is also Delhi's region. Three-letter codes and adjectives are left out on purpose ("P. Ind."
// is no country), and so is anything that is also a well-known foreign word.
export const COUNTRY_NAMES = Object.freeze({
  IN: ['india', 'bharat', 'republic of india'],
  AU: ['australia', 'commonwealth of australia'],
  GB: ['united kingdom', 'uk', 'u k', 'the uk', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland'],
  AE: ['united arab emirates', 'uae', 'the uae'],
})

// Region words that include the allowed countries (a role open to "APAC" or "EMEA" is open in them).
export const STRONG_REGION_WORDS = Object.freeze([
  ['apac', 'IN'], ['asia pacific', 'IN'], ['asiapac', 'IN'], ['asia pac', 'IN'], ['south asia', 'IN'], ['asia', 'IN'], ['emea', 'GB'], ['mena', 'AE'],
  ['gcc', 'AE'], ['middle east', 'AE'], ['uk and ireland', 'GB'], ['uk ireland', 'GB'], ['uki', 'GB'], ['apj', 'IN'],
])

// ---------------------------------------------------------------------------------------------------- names that hold the word "and"
// The rule reads "A and B" (and "A & B") as a LIST of two places: right for "Sydney and Melbourne", wrong for the council areas and the union territories below
// ("Tyne and Wear" is one place, not "Tyne" and "Wear"). Release 23's reader of the place search (job-region-policy.js placeCountries()) reads each of these as
// ONE place of the country given here; the rule that decides what is STORED is not told about them and still splits as before, so nothing stored changes.
// Written in natural form; normalized where used. Longer names first is not needed: the reader sorts them.
export const AND_PLACES = Object.freeze({
  GB: ['tyne and wear', 'perth and kinross', 'dumfries and galloway', 'argyll and bute', 'brighton and hove', 'bath and north east somerset', 'cheshire west and chester',
    'telford and wrekin', 'redcar and cleveland', 'windsor and maidenhead', 'hammersmith and fulham', 'kensington and chelsea', 'barking and dagenham',
    'antrim and newtownabbey', 'ards and north down', 'causeway coast and glens', 'derry city and strabane', 'fermanagh and omagh', 'lisburn and castlereagh',
    'mid and east antrim', 'newry mourne and down', 'armagh city banbridge and craigavon', 'armagh banbridge and craigavon', 'city and county of swansea', 'city and county of cardiff'],
  IN: ['jammu and kashmir', 'andaman and nicobar islands', 'andaman and nicobar', 'dadra and nagar haveli and daman and diu', 'dadra and nagar haveli', 'daman and diu', 'lahul and spiti'],
  AU: [],
  AE: [],
})

// ---------------------------------------------------------------------------------------------------- WEAK target names
export const WEAK = Object.freeze({
  IN: ['salem', 'kota', 'delhi', 'indian'], // "Indian Wells, CA" and "Indian Trail, NC" are US towns: a weak name is demoted by a US state after it
  AU: ['sydney', 'perth', 'newcastle', 'melbourne', 'victoria', 'darwin', 'adelaide'],
  GB: ['london', 'manchester', 'birmingham', 'bristol', 'coventry', 'leeds', 'sheffield', 'liverpool', 'nottingham', 'leicester', 'cardiff', 'belfast',
    'glasgow', 'edinburgh', 'aberdeen', 'dundee', 'inverness', 'stirling', 'brighton', 'norwich', 'portsmouth', 'plymouth', 'exeter', 'warrington',
    'preston', 'ipswich', 'chelmsford', 'northampton', 'uxbridge', 'bath', 'derby', 'derry', 'gloucester', 'cornwall', 'devon', 'camden', 'kensington',
    'westminster', 'islington', 'hackney', 'surrey', 'chester', 'lancaster', 'canterbury', 'winchester', 'salisbury', 'bolton', 'newbury', 'taunton', 'chatham', 'carlisle', 'stafford', 'sunderland', 'abingdon', 'chichester', 'enfield', 'greenwich', 'livingston', 'essex', 'kent', 'norfolk', 'suffolk', 'sussex', 'somerset', 'cheshire', 'rutland', 'fife', 'medway', 'dudley', 'horsham', 'sutton'],
})

// ---------------------------------------------------------------------------------------------------- two lists added after the independent review (5 Nov 2026)
// Two-letter codes that a board ALSO uses for a state (or an emirate) of an allowed country: "Chennai, TN" is Tamil Nadu and "Memphis, TN" is Tennessee,
// "Perth, WA" is Western Australia and "Tacoma, WA" is Washington, "Panaji, GA" is Goa, "Dehradun, UT" is Uttarakhand, "Rourkela, OR" is Odisha,
// "Abu Dhabi, AZ" is Abu Dhabi, "Bangalore, IN" is India. The rule never lets such a code push an unlisted place OUT (and so never lets the purge delete
// it): a place it cannot read plus one of these codes is "unknown", which is dropped at ingest and shown in the log, but never deleted by the purge.
// The test checks this list against the ISO 3166-2 codes of India, Australia and the UAE, so a code cannot be missing.
export const AMBIGUOUS_STATE_CODES = Object.freeze(['AR', 'AZ', 'CT', 'GA', 'IN', 'LA', 'MN', 'NL', 'OR', 'SK', 'TN', 'UT', 'WA'])

// Names of allowed places that nobody else has: a famous city or a state with no namesake abroad. A foreign COUNTRY named beside one of these does
// not make the text foreign: "Mumbai, Singapore" and "Pune - USA" list two places, and "Canada Bay, New South Wales" is a district of Sydney. (A foreign
// country beside any OTHER allowed name still wins -- "Quezon City, NCR, Philippines" is Philippine although NCR is Delhi's region, "Hyderabad, Pakistan"
// is Pakistani -- because those names are shared.) Every name here must also be a STRONG name of its region; the test checks it.
export const CLEAR_NAMES = Object.freeze({
  IN: ['mumbai', 'bengaluru', 'bangalore', 'pune', 'chennai', 'kolkata', 'ahmedabad', 'gurugram', 'gurgaon', 'noida', 'greater noida', 'navi mumbai', 'new delhi',
    'chandigarh', 'bhubaneswar', 'thiruvananthapuram', 'trivandrum', 'mysuru', 'visakhapatnam', 'vadodara', 'nagpur', 'indore', 'kochi', 'coimbatore', 'lucknow', 'jaipur',
    'karnataka', 'maharashtra', 'tamil nadu', 'telangana', 'kerala', 'gujarat', 'rajasthan', 'uttar pradesh', 'haryana', 'andhra pradesh', 'madhya pradesh', 'odisha', 'west bengal'],
  AU: ['canberra', 'new south wales', 'nsw', 'queensland', 'qld', 'western australia', 'south australia', 'tasmania', 'northern territory', 'australian capital territory',
    'gold coast', 'townsville', 'cairns', 'geelong', 'wollongong', 'sunshine coast'],
  AE: ['dubai', 'abu dhabi', 'sharjah', 'ajman', 'fujairah', 'ras al khaimah', 'umm al quwain', 'al ain'],
  GB: [],
})

// The clear names above that are a STATE or a territory, not a city. Release 23's reader of the place search (job-region-policy.js placeCountries()) lets one of these,
// standing right after another name, say which country that name is in: "Canterbury, NSW" is a suburb of Sydney, not the town in Kent, and "Windsor, Queensland" is
// not Windsor in Berkshire. (A clear CITY after a name is no such qualifier: "London, Dubai" lists two places.) Every name here must also be in CLEAR_NAMES; the test checks it.
export const STATE_NAMES = Object.freeze({
  IN: ['karnataka', 'maharashtra', 'tamil nadu', 'telangana', 'kerala', 'gujarat', 'rajasthan', 'uttar pradesh', 'haryana', 'andhra pradesh', 'madhya pradesh', 'odisha', 'west bengal'],
  AU: ['new south wales', 'nsw', 'queensland', 'qld', 'western australia', 'south australia', 'tasmania', 'northern territory', 'australian capital territory'],
  AE: [],
  GB: [],
})

// Country names of an allowed country that are ALSO the name of a small US town: "Wales, WI", "Scotland, PA", "England, Arkansas". A US state that follows one
// of them directly (its name, or a code that only means a US state) makes the text American; the other country names (UK, India, Australia, the UAE) never do.
export const TOWN_COUNTRY_NAMES = Object.freeze(['england', 'scotland', 'wales'])

// ---------------------------------------------------------------------------------------------------- foreign names
export const US_STATE_NAMES = Object.freeze([
  'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida', 'georgia', 'hawaii', 'idaho', 'illinois',
  'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri',
  'montana', 'nebraska', 'nevada', 'new hampshire', 'new jersey', 'new mexico', 'new york state', 'north carolina', 'north dakota', 'ohio', 'oklahoma',
  'oregon', 'pennsylvania', 'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas', 'utah', 'vermont', 'virginia', 'washington state',
  'west virginia', 'wisconsin', 'wyoming', 'district of columbia', 'washington dc', 'puerto rico',
])
export const US_STATE_CODES = Object.freeze([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT',
  'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY', 'DC',
])
export const CA_PROVINCE_NAMES = Object.freeze([
  'ontario', 'quebec', 'british columbia', 'alberta', 'manitoba', 'saskatchewan', 'nova scotia', 'new brunswick', 'newfoundland', 'prince edward island',
])
export const CA_PROVINCE_CODES = Object.freeze(['ON', 'QC', 'BC', 'AB', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE'])

// Foreign countries (a name, then every other way a board writes it). Used only as "this role names a place and it is not ours".
export const FOREIGN_COUNTRIES = Object.freeze({
  US: ['united states', 'united states of america', 'usa', 'us', 'america', 'nationwide', 'conus', 'north america', 'americas', 'latam', 'latin america'],
  CA: ['canada', 'canadian'],
  IE: ['ireland', 'republic of ireland', 'eire'],
  DE: ['germany', 'deutschland'], FR: ['france'], ES: ['spain'], IT: ['italy'], NL: ['netherlands', 'the netherlands', 'holland'], BE: ['belgium'],
  CH: ['switzerland'], AT: ['austria'], SE: ['sweden'], NO: ['norway'], DK: ['denmark'], FI: ['finland'], PL: ['poland'], CZ: ['czechia', 'czech republic'],
  RO: ['romania'], BG: ['bulgaria'], HU: ['hungary'], PT: ['portugal'], GR: ['greece'], EE: ['estonia'], LV: ['latvia'], LT: ['lithuania'], UA: ['ukraine'],
  RS: ['serbia'], HR: ['croatia'], SK: ['slovakia'], SI: ['slovenia'], LU: ['luxembourg'], MT: ['malta'], CY: ['cyprus'], IS: ['iceland'], EU: ['europe', 'european union', 'eu', 'eea'],
  SG: ['singapore'], JP: ['japan'], KR: ['south korea', 'korea', 'republic of korea'], CN: ['china', 'prc'], HK: ['hong kong'], TW: ['taiwan'],
  PH: ['philippines'], ID: ['indonesia'], MY: ['malaysia'], TH: ['thailand'], VN: ['vietnam', 'viet nam'], NZ: ['new zealand'],
  PK: ['pakistan'], BD: ['bangladesh'], LK: ['sri lanka'], NP: ['nepal'],
  SA: ['saudi arabia', 'ksa'], QA: ['qatar'], KW: ['kuwait'], BH: ['bahrain'], OM: ['oman'], IL: ['israel'], TR: ['turkey', 'turkiye'], EG: ['egypt'],
  ZA: ['south africa'], NG: ['nigeria'], KE: ['kenya'], MA: ['morocco'],
  MX: ['mexico'], BR: ['brazil', 'brasil'], AR: ['argentina'], CO: ['colombia'], CL: ['chile'], PE: ['peru'], CR: ['costa rica'], UY: ['uruguay'],
  HN: ['honduras'], NI: ['nicaragua'], PA: ['panama'], GT: ['guatemala'], SV: ['el salvador'], DO: ['dominican republic'], JM: ['jamaica'], KY: ['cayman islands'],
  EC: ['ecuador'], BO: ['bolivia'], PY: ['paraguay'], VE: ['venezuela'], CU: ['cuba'],
  KZ: ['kazakhstan'], UZ: ['uzbekistan'], MM: ['myanmar', 'burma'], KH: ['cambodia'], LA: ['laos'], BN: ['brunei', 'brunei darussalam'], MN: ['mongolia'], MV: ['maldives'],
  BT: ['bhutan'], AF: ['afghanistan'], FJ: ['fiji'], PG: ['papua new guinea'],
  BA: ['bosnia', 'bosnia and herzegovina', 'bosnia and herzegowina', 'herzegovina'], AL: ['albania'], MK: ['north macedonia', 'macedonia'], MD: ['moldova'], BY: ['belarus'],
  RU: ['russia', 'russian federation'], AM: ['armenia'], AZ: ['azerbaijan'], GE: ['republic of georgia'], JE: ['jersey', 'guernsey', 'isle of man', 'channel islands'],
  LB: ['lebanon'], IQ: ['iraq'], IR: ['iran'], JO: ['hashemite kingdom of jordan'], TN: ['tunisia'], DZ: ['algeria'], GH: ['ghana'], ET: ['ethiopia'], UG: ['uganda'],
  ZM: ['zambia'], ZW: ['zimbabwe'], TZ: ['tanzania'], SN: ['senegal'], CI: ['ivory coast', 'cote d ivoire', 'cote divoire'], SS: ['south sudan'], MU: ['mauritius'],
  AMER: ['amer'], DACH: ['dach'], NORDICS: ['nordics', 'nordic'],
})

// A few places that contain the name of an allowed place and are not it (matched as phrases, so the shorter name never fires).
export const FOREIGN_PHRASES = Object.freeze([
  ['new york', 'US'], ['new york city', 'US'], ['perth amboy', 'US'], ['new england', 'US'],
  ['southeast asia', 'SG'], ['south east asia', 'SG'], ['east asia', 'JP'], ['central asia', 'KZ'], ['western asia', 'TR'],
  // Nov 2026: names that CONTAIN a word of an allowed region and are not it. "Indian" is read as India (the British Indian Ocean Territory is
  // Diego Garcia), "Salem" as the city in Tamil Nadu (Ali Al Salem is the air base in Kuwait), "Wales" as the country (Lake Wales is a city in Florida).
  ['british indian ocean territory', 'IO'], ['ali al salem', 'KW'], ['lake wales', 'US'],
])

// Well-known foreign cities and districts (only so the counters can tell "a place that is not ours" from "a place we do not know"; the rule
// would drop them either way).
export const FOREIGN_CITIES = Object.freeze({
  US: ['san francisco', 'sf', 'san francisco bay area', 'bay area', 'south san francisco', 'nyc', 'brooklyn', 'manhattan', 'los angeles', 'san diego', 'san jose',
    'seattle', 'bellevue', 'redmond', 'portland', 'austin', 'dallas', 'houston', 'san antonio', 'chicago', 'boston', 'atlanta', 'miami', 'denver', 'boulder',
    'phoenix', 'tempe', 'scottsdale', 'chandler', 'las vegas', 'salt lake city', 'minneapolis', 'detroit', 'philadelphia', 'pittsburgh', 'charlotte', 'raleigh',
    'nashville', 'orlando', 'tampa', 'jacksonville', 'columbus', 'cleveland', 'cincinnati', 'indianapolis', 'st louis', 'saint louis', 'kansas city', 'baltimore',
    'palo alto', 'mountain view', 'sunnyvale', 'santa clara', 'menlo park', 'redwood city', 'cupertino', 'foster city', 'irvine', 'plano', 'bentonville',
    'grand rapids', 'honolulu', 'sacramento', 'oakland', 'fresno', 'jersey city', 'stamford', 'hartford', 'providence', 'buffalo', 'albany', 'east coast',
    'west coast', 'midwest', 'northeast', 'cary', 'pleasanton', 'rocklin', 'trenton', 'whippany', 'moonachie', 'runnemede', 'old hickory', 'west memphis', 'high point',
    // Nov 2026 (review): cities of the states whose two-letter code is ALSO a state of an allowed country (TN Tamil Nadu, WA Western Australia, GA Goa, OR Odisha,
    // UT Uttarakhand, CT Chhattisgarh, AR Arunachal, LA Ladakh, MN Manipur, AZ Abu Dhabi, IN India). A text "<city>, TN" whose city is not listed here cannot be
    // told from an Indian place with the same code, so it is "unknown" (dropped, never deleted by the purge); listing the common US cities keeps them "out".
    'memphis', 'knoxville', 'chattanooga', 'murfreesboro', 'clarksville', 'tacoma', 'spokane', 'kirkland', 'bothell', 'everett', 'olympia', 'renton', 'issaquah', 'bellingham',
    'yakima', 'eugene', 'beaverton', 'hillsboro', 'lake oswego', 'tigard', 'medford', 'corvallis', 'lehi', 'provo', 'orem', 'draper', 'ogden', 'south jordan', 'st george',
    'st paul', 'saint paul', 'eden prairie', 'minnetonka', 'maple grove', 'new haven', 'norwalk', 'danbury', 'new britain', 'alpharetta', 'savannah', 'marietta',
    'peachtree city', 'johns creek', 'sandy springs', 'roswell', 'norcross', 'kennesaw', 'macon', 'little rock', 'fort smith', 'new orleans', 'baton rouge', 'shreveport',
    'metairie', 'lake charles', 'tucson', 'gilbert', 'flagstaff', 'fort wayne', 'west lafayette', 'south bend', 'evansville', 'fishers'],
  CA: ['toronto', 'vancouver', 'montreal', 'ottawa', 'calgary', 'edmonton', 'winnipeg', 'halifax', 'mississauga', 'kitchener', 'waterloo ontario'],
  IE: ['dublin', 'cork', 'galway', 'limerick', 'dundrum'],
  DE: ['berlin', 'munich', 'hamburg', 'frankfurt', 'cologne', 'stuttgart', 'dusseldorf', 'duesseldorf', 'nuremberg', 'leipzig', 'dresden', 'essen', 'bonn', 'hanover',
    'paderborn', 'offenburg', 'offenbach', 'chemnitz', 'luebeck', 'lubeck', 'brandenburg', 'aschaffenburg', 'menden', 'kleinmachnow', 'hoppegarten', 'feldkirchen'],
  FR: ['paris', 'lyon', 'toulouse', 'marseille', 'nice', 'nantes', 'bordeaux', 'lille', 'cesson sevigne', 'rennes'],
  NL: ['amsterdam', 'rotterdam', 'eindhoven', 'utrecht', 'nijmegen', 'the hague', 'den haag'], BE: ['brussels', 'antwerp', 'ghent'],
  CH: ['zurich', 'geneva', 'basel', 'lausanne', 'zug'], AT: ['vienna', 'graz', 'salzburg', 'gratkorn'],
  ES: ['madrid', 'barcelona', 'valencia', 'seville', 'malaga', 'bilbao'], PT: ['lisbon', 'porto'], IT: ['rome', 'milan', 'milano', 'turin', 'naples', 'florence', 'bologna', 'pisa'],
  GR: ['athens'], PL: ['warsaw', 'krakow', 'wroclaw', 'gdansk', 'gdynia', 'poznan', 'lodz'], CZ: ['prague', 'brno'], HU: ['budapest'], RO: ['bucharest', 'cluj'], BG: ['sofia'],
  RS: ['belgrade', 'novi sad'], HR: ['zagreb'], SI: ['ljubljana'], SK: ['bratislava'], LT: ['vilnius'], LV: ['riga'], EE: ['tallinn'], UA: ['kyiv', 'kiev'],
  SE: ['stockholm', 'gothenburg', 'malmo'], NO: ['oslo', 'bergen'], DK: ['copenhagen', 'aarhus'], FI: ['helsinki', 'espoo', 'tampere'], IS: ['reykjavik'],
  RU: ['moscow', 'st petersburg'], TR: ['istanbul', 'ankara'], IL: ['tel aviv', 'jerusalem', 'haifa'],
  JP: ['tokyo', 'osaka', 'kyoto', 'yokohama'], KR: ['seoul', 'busan', 'gyeonggi do'], CN: ['beijing', 'shanghai', 'shenzhen', 'guangzhou', 'hangzhou', 'chengdu', 'wuhan', 'nanjing', 'dalian'],
  TW: ['taipei', 'hsinchu', 'kaohsiung', 'taichung'], MY: ['kuala lumpur', 'penang', 'johor', 'kota kinabalu', 'kota bharu', 'kota damansara', 'kota kemuning', 'kota samarahan', 'kota tinggi'], ID: ['jakarta', 'surabaya'],
  PH: ['manila', 'taguig', 'makati', 'quezon city', 'cebu', 'pasay'], TH: ['bangkok'], VN: ['ho chi minh city', 'ho chi minh', 'hanoi', 'da nang'], KH: ['phnom penh'], MM: ['yangon'],
  LK: ['colombo'], BD: ['dhaka'], PK: ['karachi', 'lahore', 'islamabad'], NP: ['kathmandu'], KZ: ['almaty'], UZ: ['tashkent'],
  SA: ['riyadh', 'jeddah'], QA: ['doha'], KW: ['kuwait city'], BH: ['manama'], OM: ['muscat'], JO: ['amman'], LB: ['beirut'],
  EG: ['cairo'], MA: ['casablanca'], TN: ['tunis'], NG: ['lagos', 'abuja'], KE: ['nairobi'], GH: ['accra'], ZA: ['johannesburg', 'cape town', 'durban'], ET: ['addis ababa'],
  BR: ['sao paulo', 'rio de janeiro', 'brasilia', 'belo horizonte', 'curitiba'], AR: ['buenos aires'], CL: ['santiago'], PE: ['lima'], CO: ['bogota', 'medellin'],
  EC: ['quito'], UY: ['montevideo'], MX: ['mexico city', 'cdmx', 'guadalajara', 'monterrey', 'zapopan'], NZ: ['auckland', 'wellington'],
})

// Words that say "remote" or "no particular place" and nothing else. A text made ONLY of these (and of nothing unexplained) names no place.
export const NEUTRAL_WORDS = Object.freeze([
  'remote', 'remotely', 'hybrid', 'onsite', 'on', 'site', 'office', 'offices', 'anywhere', 'worldwide', 'global', 'globally', 'international', 'world',
  'work', 'from', 'home', 'wfh', 'virtual', 'flexible', 'distributed', 'based', 'location', 'locations', 'multiple', 'various', 'several', 'any', 'all',
  'not', 'specified', 'unspecified', 'unknown', 'none', 'na', 'n', 'a', 'tbd', 'tba', 'other', 'others', 'open', 'to', 'in', 'the', 'of', 'and', 'or', 'at',
  'for', 'city', 'area', 'region', 'full', 'fully', 'time', 'zone', 'timezone', 'only', 'jobs', 'job', 'opening', 'openings',
])
