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

export function daysAgo(iso) {
  if (!iso) return null
  const t = Date.parse(iso); if (isNaN(t)) return null
  return Math.floor((Date.now() - t) / 86400000)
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
