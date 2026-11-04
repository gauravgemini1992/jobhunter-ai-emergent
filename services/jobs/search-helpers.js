// Pure, zero-dependency job-search helpers extracted from jobs.service.js
// (Round 23) so they can be imported and exercised directly under plain
// `node` — see tests/jobs/search-quality.mjs — without pulling in the
// "@/"-aliased repository layer jobs.service.js also depends on, which
// only resolves under the Next.js/webpack build (see jsconfig.json). No
// behavior change: these are the exact same implementations that lived
// inline in jobs.service.js before this extraction.

// Normalized-title dedup key. Strips punctuation, collapses whitespace, drops
// common suffixes like (Remote) / – India / | Google.
export function normalizeTitleForDedup(title) {
  return String(title || '').toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\b(remote|hybrid|onsite|on\s?site|full\s?time|part\s?time|contract|intern)\b/g, '')
    .replace(/\s+/g, ' ').trim()
}

// Cross-source dedup — always a combined title+company+city key, NEVER
// title alone (Part 7 of the Round 23 audit explicitly requires this: two
// jobs must not be merged merely because their titles look similar).
export function dedupeJobs(jobs) {
  const seen = new Set(); const out = []
  for (const j of jobs) {
    const k = `${normalizeTitleForDedup(j.title)}::${String(j.company || '').toLowerCase().trim()}::${String(j.location || '').toLowerCase().split(',')[0].trim()}`
    if (seen.has(k)) continue
    seen.add(k); out.push(j)
  }
  return out
}

export function daysAgo(iso, nowMs = Date.now()) {
  if (!iso) return null
  const t = Date.parse(iso); if (isNaN(t)) return null
  return Math.floor((nowMs - t) / 86400000)
}

// "Hiring Fast" = posted within the last 3 days -- but only when the date is a REAL posting date. A direct
// role the employer never dated carries the day WE first listed it, flagged posted_date_estimated (see
// withHonestPostedDate() in sources/job-age-policy.js); that says nothing about how fast anybody is hiring.
export const HIRING_FAST_DAYS = 3
export function isHiringFast(job, nowMs = Date.now()) {
  if (!job || job.posted_date_estimated === true) return false
  const age = daysAgo(job.posted_date || job.created, nowMs)
  return age !== null && age <= HIRING_FAST_DAYS
}

// `options.locationAliases` (Release 17, off unless asked for): the location test also accepts the other names of the same place and, for a
// country or a state, the places inside it (see makeLocationMatcher below) -- "Bengaluru" finds "Bangalore", "India" finds "Hyderabad, Telangana".
export function applyFilters(jobs, filters = {}, options = {}) {
  let out = jobs
  if (filters.company) {
    const q = String(filters.company).toLowerCase()
    out = out.filter(j => String(j.company || '').toLowerCase().includes(q))
  }
  if (filters.location) {
    const q = String(filters.location).toLowerCase()
    if (options.locationAliases) {
      const matches = makeLocationMatcher(q)
      out = out.filter(j => matches(String(j.location || '').toLowerCase()))
    } else {
      out = out.filter(j => String(j.location || '').toLowerCase().includes(q))
    }
  }
  if (filters.remote === 'true' || filters.remote === true) {
    out = out.filter(j => /remote|work from home/i.test(`${j.title} ${j.description_text || j.description || ''} ${j.location || ''}`))
  }
  if (filters.hybrid === 'true' || filters.hybrid === true) {
    out = out.filter(j => /hybrid/i.test(`${j.title} ${j.description_text || j.description || ''} ${j.location || ''}`))
  }
  if (filters.job_type) {
    const q = String(filters.job_type).toLowerCase()
    out = out.filter(j => String(j.contract_type || j.type || '').toLowerCase().includes(q))
  }
  if (filters.posted_within_days) {
    const d = Number(filters.posted_within_days) || 0
    if (d > 0) out = out.filter(j => { const age = daysAgo(j.posted_date || j.created); return age === null || age <= d })
  }
  if (filters.min_salary) {
    const m = Number(filters.min_salary) || 0
    if (m > 0) out = out.filter(j => (Number(j.salary_min) || Number(j.salary_max) || 0) >= m)
  }
  return out
}

export function applySort(jobs, sort) {
  const copy = [...jobs]
  const byDate = (a, b) => Date.parse(b.posted_date || b.created || 0) - Date.parse(a.posted_date || a.created || 0)
  const bySalary = (dir) => (a, b) => (Number(b.salary_max || b.salary_min || 0) - Number(a.salary_max || a.salary_min || 0)) * dir
  const byMatch = (a, b) => (b.match || 0) - (a.match || 0)
  // Release 17: when the search attached a `search_rank` (see scoreWithPlan below), what the person asked for comes first -- how fully the
  // job covers the words of the query, then how precisely its title is that role -- and only then the personal fit, so a resume can reorder
  // jobs that answer the query equally well but can no longer lift a job that does not answer it. Without a rank this is exactly byMatch.
  const ranked = copy.length > 0 && copy.some(j => typeof j.search_rank === 'number')
  const cover = j => Math.floor((j.search_rank || 0) / 10)
  const precision = j => { const q = (j.search_rank || 0) % 10; return q >= 7 ? 2 : q >= 4 ? 1 : 0 }
  const byRank = (a, b) => cover(b) - cover(a) || precision(b) - precision(a) || byMatch(a, b) || ((b.search_rank || 0) % 10) - ((a.search_rank || 0) % 10)
  const byCompany = (a, b) => String(a.company || '').localeCompare(String(b.company || ''))
  switch (sort) {
    case 'newest':          return copy.sort(byDate)
    case 'oldest':          return copy.sort((a, b) => -byDate(a, b))
    case 'highest_salary':  return copy.sort(bySalary(1))
    case 'lowest_salary':   return copy.sort(bySalary(-1))
    case 'company_name':    return copy.sort(byCompany)
    case 'best_match':
    default:                return copy.sort(ranked ? byRank : byMatch)
  }
}

// ---- Query relevance (title + company token overlap) ------------------------
//
// Oct 2026: moved here from jobs.service.js (where it was a private function)
// so the in-process job search index (sources/job-search-index.js) ranks
// direct-source jobs with the SAME function that fills each result's
// `query_relevance` field -- one definition, no chance of the ranking and the
// number shown next to a job drifting apart. Behaviour is unchanged: the three
// helpers below are the old function cut into pieces (tokenise, build the text
// to match against, score) so the index can tokenise a query once and pre-build
// each job's text once, instead of redoing both for all ~10k jobs per search.
// tests/jobs/job-search-coverage.mjs pins queryRelevance() against a verbatim
// copy of the old implementation.

// Lower-cased query words of 2+ characters; [] when the query is blank or only
// has 1-character words (the old function scored those 0 for every job).
export function queryTokens(query) {
  const q = String(query || '').toLowerCase().trim()
  return q ? q.split(/\s+/).filter(t => t.length > 1) : []
}

// The text a query is matched against.
export function jobSearchHaystack(job) {
  return `${job.title || ''} ${job.company || ''}`.toLowerCase()
}

// 0..100: the share of query tokens that occur as substrings of the haystack.
export function scoreAgainstTokens(hay, tokens) {
  let hits = 0; for (const t of tokens) if (hay.includes(t)) hits++
  return Math.round((hits / Math.max(tokens.length, 1)) * 100)
}

// Query-relevance (independent of user profile) for BEST_MATCH sort on anon or
// generic queries. Simple token-overlap on title + company.
export function queryRelevance(job, query) {
  const tokens = queryTokens(query)
  return tokens.length ? scoreAgainstTokens(jobSearchHaystack(job), tokens) : 0
}

// =====================================================================================================================================
// Release 17 -- role-family search quality ("refined" ranking)
// =====================================================================================================================================
// WHY. The old relevance above counts query words as raw substrings of "title company". Measured on a real corpus of 5,656 live roles
// (tests/jobs/role-family-search.mjs keeps real titles as a fixture) that finds "software engineer" well but fails on how people really
// type: abbreviations and other names for the same job (SDE, SWE, QA, SDET, PM, TPM, SDR/BDR, BDE, CSM, devops/SRE), plurals,
// "front-end" / "back end", filler ("jobs", "in"), a word like "pm" that sits inside "shipment", a seniority word that counts as much as the
// role itself, ties broken by nothing but the order the companies were ingested in -- and, for a place, it does not know that Bangalore
// is Bengaluru or that Hyderabad is in India, and it lets every remote job into the candidates of an "India" search only for the next
// step to throw them out, which uses up the slots that India jobs needed.
//
// WHAT. Everything below is pure, deterministic and cheap (no dependency, no index, no network; one pass of string tests per job):
//   planQuery()          the query -> groups of acceptable words (a group = one idea: "sde" = software engineer / developer / swe ...)
//   scoreWithPlan()      0..1000 for one job: coverage of the groups (weighted: a seniority word counts a third of a role word) * 10, plus 0..9
//                        for how precisely the TITLE is that role (all of it in the title, as a phrase, short)
//   makeLocationMatcher() a place -> a test that knows other names of it and what lies inside it (India -> its cities and states)
// The old functions above are untouched (tests/jobs/job-search-coverage.mjs pins them against a verbatim copy of the old code) and stay the
// behaviour when JOB_SEARCH_RANKING=legacy.
const LEGACY_WORDS = new Set(['legacy', 'off', '0', 'false', 'no'])
/** JOB_SEARCH_RANKING: "legacy" (also off / 0 / false / no) = the old substring ranking exactly; anything else, or unset = refined. */
export function resolveRankingMode(env = process.env) {
  return LEGACY_WORDS.has(String(env?.JOB_SEARCH_RANKING ?? '').trim().toLowerCase()) ? 'legacy' : 'refined'
}

const COMPOUNDS = [
  [/\bback end\b/g, 'backend'], [/\bfront end\b/g, 'frontend'], [/\bfull stack\b/g, 'fullstack'], [/\bdev ops\b/g, 'devops'],
  [/\bcyber security\b/g, 'cybersecurity'], [/\be commerce\b/g, 'ecommerce'], [/\bsr\b/g, 'senior'], [/\bjr\b/g, 'junior'], [/\bmgr\b/g, 'manager'],
]
/** Lower-case, punctuation to single spaces ("Sr. Software-Engineer (Backend)" -> "senior software engineer backend"), c++ / c# / .net kept as words. */
export function normalizeSearchText(value) {
  let s = String(value ?? '').toLowerCase()
  if (!s) return ''
  s = s.replace(/c\+\+/g, 'cplusplus').replace(/c#/g, 'csharp').replace(/\.net\b/g, 'dotnet').replace(/\bnode\.js\b/g, 'nodejs').replace(/&/g, ' and ')
  s = s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  for (const [re, to] of COMPOUNDS) s = s.replace(re, to)
  return s
}

const FILLER = new Set(['job', 'jobs', 'opening', 'openings', 'vacancy', 'vacancies', 'hiring', 'career', 'careers', 'position', 'positions', 'role', 'roles',
  'opportunity', 'opportunities', 'wanted', 'needed', 'near', 'me', 'the', 'a', 'an', 'in', 'at', 'for', 'of', 'and', 'or', 'with', 'to', 'on', 'job'])
const SENIORITY = new Set(['senior', 'junior', 'lead', 'staff', 'principal', 'associate', 'entry', 'level', 'mid', 'ii', 'iii', 'iv', 'graduate'])
// Words so short or so common inside other words that they only count as a whole word ("pm" is not "shipment", "ai" is not "Airbnb").
const WHOLE_WORD = new Set(['java', 'intern', 'interns', 'sap', 'php', 'node', 'sales', 'data', 'test', 'tech', 'it'])
const MANAGERIAL = new Set(['manager', 'director', 'head', 'vp', 'vice', 'president', 'chief', 'management', 'managers', 'directors'])
// Roles of a person who does the work themselves: a query for one of these is not a query for the manager of the people who do it.
const IC_ROLES = new Set(['engineer', 'developer', 'designer', 'analyst', 'scientist', 'architect', 'programmer', 'writer', 'accountant', 'recruiter', 'researcher',
  'specialist', 'representative', 'consultant', 'sde', 'swe', 'sdet', 'sre', 'qa', 'tester', 'devops', 'sdr', 'bdr', 'bde', 'csm', 'intern'])
const ENTRY_WORDS = new Set(['intern', 'interns', 'internship', 'internships', 'fresher', 'freshers', 'graduate', 'graduates', 'trainee', 'apprentice', 'student', 'entry', 'junior', 'campus', 'grad', 'new'])
const INTERN_IN_TITLE = /(?:^| )(?:intern|interns|internship|trainee|apprentice|student|co op)(?: |$)/
const MANAGER_IN_TITLE = /(?:^| )(?:manager|director|head of|vp|vice president|president|chief)(?: |$)/
const TECH_MODIFIERS = new Set(['software', 'backend', 'frontend', 'fullstack', 'mobile', 'ios', 'android', 'web', 'application', 'java', 'python', 'javascript',
  'react', 'nodejs', 'dotnet', 'golang', 'kotlin', 'swift', 'php', 'ruby', 'rust', 'cplusplus', 'csharp', 'embedded', 'firmware'])

// One idea per entry. `keys` are what a person may type (normalised, 1-3 words); `alts` are what a job may say instead.
const SYNONYM_GROUPS = [
  { keys: ['software engineer', 'software developer', 'software development engineer', 'software engineering', 'sde', 'swe', 'programmer', 'sde1', 'sde2', 'sde3'],
    alts: ['software engineer', 'software developer', 'software development engineer', 'software engineering', 'sde', 'swe', 'programmer', 'member of technical staff'] },
  { keys: ['devops', 'sre', 'site reliability', 'site reliability engineer', 'platform engineer', 'cloud engineer', 'infrastructure engineer', 'production engineer'],
    alts: ['devops', 'sre', 'site reliability', 'cloud engineer', 'infrastructure engineer', 'production engineer', 'devsecops', 'reliability engineer'] },
  { keys: ['qa', 'quality assurance', 'sdet', 'tester', 'test engineer', 'quality engineer', 'test automation', 'automation tester', 'software tester'],
    alts: ['qa', 'quality assurance', 'sdet', 'software engineer in test', 'test engineer', 'quality engineer', 'tester', 'test automation'] },
  { keys: ['pm', 'product manager', 'product management', 'product owner', 'apm', 'associate product manager'],
    alts: ['product manager', 'product management', 'product owner', 'pm', 'apm', 'product lead'] },
  { keys: ['tpm', 'technical program manager', 'program manager', 'technical programme manager'],
    alts: ['technical program manager', 'tpm', 'program manager', 'technical project manager', 'programme manager'] },
  { keys: ['project manager', 'project management', 'delivery manager', 'scrum master'],
    alts: ['project manager', 'project management', 'delivery manager', 'project lead', 'scrum master'] },
  { keys: ['sdr', 'bdr', 'bde', 'business development representative', 'sales development representative', 'business development executive', 'business development associate'],
    alts: ['sdr', 'bdr', 'bde', 'business development representative', 'sales development representative', 'business development executive', 'business development associate', 'business development manager', 'business development'] },
  { keys: ['csm', 'customer success', 'customer success manager', 'client success'],
    alts: ['customer success', 'csm', 'client success', 'customer success manager'] },
  { keys: ['ml', 'machine learning', 'ai', 'artificial intelligence', 'deep learning', 'genai', 'llm'],
    alts: ['machine learning', 'ml', 'ai', 'artificial intelligence', 'deep learning', 'llm', 'generative ai', 'genai', 'nlp', 'computer vision'] },
  { keys: ['ux', 'ui', 'ui ux', 'ux ui', 'user experience', 'user interface'],
    alts: ['ux', 'ui', 'user experience', 'user interface'] },
  { keys: ['product designer', 'ux designer', 'ui designer', 'ui ux designer', 'ux ui designer', 'interaction designer', 'user experience designer'],
    alts: ['product designer', 'ux designer', 'ui designer', 'ui ux designer', 'user experience designer', 'interaction designer', 'experience designer', 'visual designer'] },
  { keys: ['hr', 'human resources', 'people operations', 'hrbp', 'hr business partner', 'people partner'],
    alts: ['hr', 'human resources', 'people operations', 'hrbp', 'people partner', 'people business partner', 'people and culture', 'talent management'] },
  { keys: ['recruiter', 'recruiting', 'recruitment', 'talent acquisition', 'technical recruiter', 'sourcer'],
    alts: ['recruiter', 'recruiting', 'recruitment', 'talent acquisition', 'sourcer', 'talent partner'] },
  { keys: ['intern', 'interns', 'internship', 'internships', 'fresher', 'freshers', 'entry level', 'new grad', 'trainee', 'campus'],
    alts: ['intern', 'interns', 'internship', 'trainee', 'graduate', 'new grad', 'entry level', 'apprentice', 'early career', 'campus', 'junior', 'fresher'] },
  { keys: ['solutions engineer', 'sales engineer', 'solutions architect', 'pre sales', 'presales', 'customer engineer', 'solution engineer'],
    alts: ['solutions engineer', 'sales engineer', 'solutions architect', 'solution engineer', 'solution architect', 'pre sales', 'presales', 'customer engineer', 'forward deployed engineer'] },
  { keys: ['ae', 'account executive', 'sales executive', 'sales representative', 'sales rep'],
    alts: ['account executive', 'sales executive', 'sales representative', 'sales rep', 'ae'] },
  { keys: ['security', 'cybersecurity', 'infosec', 'information security', 'appsec'],
    alts: ['security', 'cybersecurity', 'infosec', 'information security', 'appsec'] },
  { keys: ['frontend', 'ui engineer', 'ui developer', 'web developer'],
    alts: ['frontend', 'ui engineer', 'ui developer', 'web developer', 'react', 'web engineer'] },
  { keys: ['data scientist', 'applied scientist', 'research scientist'],
    alts: ['data scientist', 'applied scientist', 'research scientist', 'decision scientist'] },
  { keys: ['bi', 'business intelligence', 'bi analyst'],
    alts: ['business intelligence', 'bi', 'analytics engineer'] },
]
const SYNONYM_INDEX = new Map()
for (const g of SYNONYM_GROUPS) for (const k of g.keys) SYNONYM_INDEX.set(k, g)

function stemWord(w) {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is|ics)$/.test(w) && !WHOLE_WORD.has(w)) return w.slice(0, -1)
  return w
}

/**
 * The query as groups of acceptable words. { groups: [{ alts, w }], phrase, legacy, tokens, key }.
 * `legacy: true` means nothing usable was left once filler was dropped, so the plan is the old whole-word-list test.
 */
export function planQuery(query) {
  const tokens = queryTokens(query)
  const words = normalizeSearchText(query).split(' ').filter(t => t.length > 1 && !FILLER.has(t))
  if (!words.length) return { groups: [], phrase: '', legacy: true, tokens, key: tokens.join(' '), size: 0, wantsManager: false, icRole: false, wantsEntry: false }
  const groups = []
  const seen = new Set()
  const plain = []
  let allPlain = true
  const hasTech = words.some(t => TECH_MODIFIERS.has(t))
  for (let i = 0; i < words.length;) {
    let hit = null; let used = 1
    for (let n = Math.min(3, words.length - i); n >= 1 && !hit; n--) {
      const slice = words.slice(i, i + n)
      const exact = slice.join(' ')
      const stemmed = [...slice.slice(0, -1), stemWord(slice[slice.length - 1])].join(' ')
      hit = SYNONYM_INDEX.get(exact) || SYNONYM_INDEX.get(stemmed) || null
      if (hit) used = n
    }
    if (hit) {
      allPlain = false
      if (!seen.has(hit)) { seen.add(hit); groups.push({ alts: hit.alts, w: 3 }) }
    } else {
      const w = words[i]
      const stem = stemWord(w)
      const seniority = SENIORITY.has(w)
      if (!seniority) plain.push(stem)
      if (hasTech && (stem === 'engineer' || stem === 'developer')) { allPlain = false; if (!seen.has('eng-dev')) { seen.add('eng-dev'); groups.push({ alts: ['engineer', 'developer'], w: 3 }) } }
      else if (!seen.has(`w:${stem}`)) { seen.add(`w:${stem}`); groups.push({ alts: [stem], w: seniority || INDIA_PLACES.includes(w) ? 1 : 3 }) }
    }
    i += used
  }
  if (groups.every(g => g.w === 1)) for (const g of groups) g.w = 3 // a query of only seniority words: they are the query
  return {
    groups, phrase: allPlain && plain.length > 1 ? plain.join(' ') : '', legacy: false, tokens, key: groups.map(g => g.alts.join('|')).join('+'),
    size: words.length, // how many words were asked for (the brevity test below)
    wantsManager: words.some(t => MANAGERIAL.has(t)), // "engineering manager" asks for managers; "software engineer" does not
    icRole: words.some(t => IC_ROLES.has(stemWord(t))), // ...and only a query that names a hands-on role has anything against managers
    wantsEntry: words.some(t => ENTRY_WORDS.has(t)), // "software engineer" is not a query for internships; "intern" / "fresher" / "graduate" are
  }
}

function wholeWordAt(hay, w) {
  let i = hay.indexOf(w)
  while (i !== -1) {
    const end = i + w.length
    if ((i === 0 || hay.charCodeAt(i - 1) === 32) && (end === hay.length || hay.charCodeAt(end) === 32)) return i
    i = hay.indexOf(w, i + 1)
  }
  return -1
}
function wordStartAt(hay, w) {
  let i = hay.indexOf(w)
  while (i !== -1) {
    if (i === 0 || hay.charCodeAt(i - 1) === 32) return i
    i = hay.indexOf(w, i + 1)
  }
  return -1
}
// Earliest place in `hay` where one of the group's words starts, or -1.
function groupAt(hay, group) {
  let best = -1
  for (const alt of group.alts) {
    const at = (alt.length <= 3 || WHOLE_WORD.has(alt)) ? wholeWordAt(hay, alt) : wordStartAt(hay, alt)
    if (at !== -1 && (best === -1 || at < best)) best = at
  }
  return best
}

/**
 * 0..1000 for one job. `hay` is normalizeSearchText(title) + ' ' + normalizeSearchText(company); `titleLen` the length of the title part.
 * tens = how much of the query the job covers (0..100, a seniority word weighs a third of a role word); units = 0..9 for how exactly
 * the TITLE is the asked-for role: every word is in the title (+4), the words form the title's phrase (+3), the title is short (+2 / +1).
 */
export function scoreWithPlan(hay, titleLen, plan) {
  if (plan.legacy) return plan.tokens.length ? scoreAgainstTokens(hay, plan.tokens) * 10 : 0
  let hit = 0; let total = 0; let allInTitle = true
  for (const g of plan.groups) {
    total += g.w
    const at = groupAt(hay, g)
    if (at === -1) continue
    hit += g.w
    if (at >= titleLen) allInTitle = false
  }
  if (!hit) return 0
  let q = 0
  if (allInTitle && hit === total) q += 4
  if (plan.phrase && hay.indexOf(plan.phrase) !== -1 && hay.indexOf(plan.phrase) < titleLen) q += 3
  let words = 1; for (let i = 0; i < titleLen; i++) if (hay.charCodeAt(i) === 32) words++
  if (words <= plan.size + 1) q += 2; else if (words <= plan.size + 3) q += 1
  // A manager / director title is a different job from the asked-for one unless the query asks for one: it keeps its coverage but loses its tie-break.
  if (plan.icRole && (!plan.wantsManager || !plan.wantsEntry)) {
    const title = hay.slice(0, titleLen)
    if ((!plan.wantsManager && MANAGER_IN_TITLE.test(title)) || (!plan.wantsEntry && INTERN_IN_TITLE.test(title))) q = 0
  }
  return Math.round((hit / total) * 100) * 10 + Math.min(9, q)
}

/** scoreWithPlan() for a job object as search results carry it (title, company). */
export function searchRankForJob(job, plan) {
  const title = normalizeSearchText(job?.title)
  return scoreWithPlan(`${title} ${normalizeSearchText(job?.company)}`, title.length, plan)
}

// ---- places ------------------------------------------------------------------------------------------------------------------------------
const PLACE_NAMES = [ // other names of the same place: any of them in a location text counts for all of them
  ['bengaluru', 'bangalore', 'bengalooru', 'bangaluru'], ['gurugram', 'gurgaon'], ['mumbai', 'bombay'], ['chennai', 'madras'], ['kolkata', 'calcutta'],
  ['kochi', 'cochin'], ['thiruvananthapuram', 'trivandrum'], ['mysuru', 'mysore'], ['visakhapatnam', 'vizag'], ['hyderabad', 'secunderabad'],
  ['delhi', 'new delhi', 'ncr'], ['noida', 'greater noida'], ['united kingdom', 'uk'],
]
const PLACES_IN_STATE = { // a state names the places a job board actually writes
  karnataka: ['bengaluru', 'bangalore', 'mysuru', 'mysore', 'hubli', 'mangaluru'], maharashtra: ['mumbai', 'bombay', 'pune', 'nagpur', 'nashik', 'thane', 'navi mumbai'],
  telangana: ['hyderabad', 'secunderabad'], 'tamil nadu': ['chennai', 'madras', 'coimbatore', 'madurai'], haryana: ['gurugram', 'gurgaon', 'faridabad'],
  'uttar pradesh': ['noida', 'lucknow', 'ghaziabad', 'greater noida', 'kanpur'], 'west bengal': ['kolkata', 'calcutta'], gujarat: ['ahmedabad', 'vadodara', 'surat', 'gandhinagar'],
  kerala: ['kochi', 'cochin', 'thiruvananthapuram', 'trivandrum'], delhi: ['new delhi', 'delhi', 'ncr'],
}
const INDIA_PLACES = ['india', ...new Set([...PLACE_NAMES.flat().filter(n => !['united kingdom', 'uk'].includes(n)), 'pune', 'ahmedabad', 'jaipur', 'chandigarh', 'mohali', 'indore', 'lucknow',
  'coimbatore', 'nagpur', 'bhubaneswar', 'vadodara', 'surat', 'nashik', 'thane', 'faridabad', 'ghaziabad', 'gandhinagar', 'madurai', 'hubli', 'mangaluru',
  ...Object.keys(PLACES_IN_STATE).filter(k => k !== 'delhi'), 'andhra pradesh', 'rajasthan', 'madhya pradesh', 'odisha'])]
const INDIA_NAMES = new Set(['india', 'in', 'ind', 'republic of india', 'bharat'])

/** The words a location text may use for the place the person asked for ("india" -> India and its cities; "bengaluru" -> also "bangalore"). */
export function locationTerms(place) {
  const q = String(place || '').toLowerCase().trim()
  if (!q) return []
  if (INDIA_NAMES.has(q)) return INDIA_PLACES
  if (PLACES_IN_STATE[q]) return [q, ...PLACES_IN_STATE[q]]
  for (const names of PLACE_NAMES) if (names.includes(q)) return names
  return [q]
}

/** (lower-cased location text) -> true when it names the asked-for place or something inside it; remembers answers (places repeat a lot). */
export function makeLocationMatcher(place) {
  const terms = locationTerms(place)
  const memo = new Map()
  return text => {
    let r = memo.get(text)
    if (r === undefined) {
      r = false
      for (const t of terms) {
        let at = text.indexOf(t)
        while (at !== -1) { // whole words only: "india" is not "Indianapolis", "pune" is not "puneet"
          if ((at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])) && (at + t.length === text.length || !/[\p{L}\p{N}]/u.test(text[at + t.length]))) { r = true; break }
          at = text.indexOf(t, at + 1)
        }
        if (r) break
      }
      memo.set(text, r)
    }
    return r
  }
}
