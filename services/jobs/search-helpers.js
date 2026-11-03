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

export function applyFilters(jobs, filters = {}) {
  let out = jobs
  if (filters.company) {
    const q = String(filters.company).toLowerCase()
    out = out.filter(j => String(j.company || '').toLowerCase().includes(q))
  }
  if (filters.location) {
    const q = String(filters.location).toLowerCase()
    out = out.filter(j => String(j.location || '').toLowerCase().includes(q))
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
  const byCompany = (a, b) => String(a.company || '').localeCompare(String(b.company || ''))
  switch (sort) {
    case 'newest':          return copy.sort(byDate)
    case 'oldest':          return copy.sort((a, b) => -byDate(a, b))
    case 'highest_salary':  return copy.sort(bySalary(1))
    case 'lowest_salary':   return copy.sort(bySalary(-1))
    case 'company_name':    return copy.sort(byCompany)
    case 'best_match':
    default:                return copy.sort(byMatch)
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
