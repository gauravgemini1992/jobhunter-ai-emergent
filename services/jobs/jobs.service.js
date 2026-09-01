import { providerRegistry } from './providers/registry.js'
import { generateDeepLinks } from './deeplinks.js'
import { repos } from '@/repositories'
import { diag } from '@/services/observability/rc22-log'

// v3.1.0 — Enterprise search engine.
// Server-side pagination, sort, filter, relevance, badges, dedup, LRU+TTL cache,
// response envelope with performance metrics.

const CACHE_TTL_MS = 60 * 60 * 1000 // 1h
const CACHE_MAX_ENTRIES = 500
const _jobsCache = new Map() // key -> { at, jobs, hits }
let _cacheHits = 0, _cacheMiss = 0

function cacheKey({ query, location, country, scope }) {
  // ROUND 8: `scope` is included so 'global' (no country, no location text)
  // never collides with, say, a 'country' search that also happens to have
  // no location text — they must hit providers completely differently
  // (global skips country-locked providers entirely; see fetchProviders).
  return `${(query || '').toLowerCase().trim()}::${(location || '').toLowerCase().trim()}::${(country || '').toLowerCase().trim()}::${scope || 'country'}`
}

function pruneCache() {
  // LRU-ish: drop oldest if over cap; also purge stale entries.
  const now = Date.now()
  for (const [k, v] of _jobsCache) if (now - v.at > CACHE_TTL_MS * 2) _jobsCache.delete(k)
  if (_jobsCache.size > CACHE_MAX_ENTRIES) {
    const oldest = [..._jobsCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, _jobsCache.size - CACHE_MAX_ENTRIES)
    for (const [k] of oldest) _jobsCache.delete(k)
  }
}

// Normalized-title dedup key. Strips punctuation, collapses whitespace, drops
// common suffixes like (Remote) / – India / | Google.
function normalizeTitleForDedup(title) {
  return String(title || '').toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\b(remote|hybrid|onsite|on\s?site|full\s?time|part\s?time|contract|intern)\b/g, '')
    .replace(/\s+/g, ' ').trim()
}

function dedupeJobs(jobs) {
  const seen = new Set(); const out = []
  for (const j of jobs) {
    const k = `${normalizeTitleForDedup(j.title)}::${String(j.company || '').toLowerCase().trim()}::${String(j.location || '').toLowerCase().split(',')[0].trim()}`
    if (seen.has(k)) continue
    seen.add(k); out.push(j)
  }
  return out
}

// Real-signal badges. No fake data.
function daysAgo(iso) {
  if (!iso) return null
  const t = Date.parse(iso); if (isNaN(t)) return null
  return Math.floor((Date.now() - t) / 86400000)
}
function badgesFor(job) {
  const badges = []
  const age = daysAgo(job.posted_date || job.created)
  if (age !== null && age <= 3) badges.push({ code: 'hiring_fast', label: 'Hiring Fast' })
  // Easy Apply = provider gave us a direct URL AND no external application redirect proxy
  if (job.url && /apply|jobs|careers/i.test(job.url)) badges.push({ code: 'easy_apply', label: 'Easy Apply' })
  return badges
}

// Personalized match score — kept from v3.0 with minor polish.
function matchScore(job, resumeAnalysis, careerProfile) {
  const cp = careerProfile?.profile || {}
  const matched = (resumeAnalysis?.matched_keywords || []).map(s => String(s).toLowerCase())
  const missing = (resumeAnalysis?.missing_keywords || []).map(s => String(s).toLowerCase())
  const cpSkills = (cp.skills || []).map(s => String(s).toLowerCase())
  const cpTech = (cp.technologies || []).map(s => String(s).toLowerCase())
  const cpIndustries = (cp.industries || []).map(s => String(s).toLowerCase())
  const resumeSkills = (resumeAnalysis?.skills || resumeAnalysis?.top_skills || []).map(s => String(s).toLowerCase())
  const detectedTitle = String(resumeAnalysis?.detected_title || cp.target_role || cp.current_role || '').toLowerCase()
  const allSignals = new Set([...matched, ...cpSkills, ...cpTech, ...resumeSkills].filter(Boolean))
  const hay = `${job.title || ''} ${job.description_text || job.description || ''} ${(job.tags || []).join(' ')}`.toLowerCase()
  if (!allSignals.size) return 55
  let hits = 0; for (const kw of allSignals) if (kw && hay.includes(kw)) hits++
  const skillCoverage = Math.min(60, (hits / Math.max(allSignals.size, 6)) * 60)
  let titleHits = 0; for (const kw of matched) if (kw && (job.title || '').toLowerCase().includes(kw)) titleHits++
  const detectedRoleTokens = detectedTitle.split(/\s+/).filter(t => t.length > 3)
  const detectedTitleHit = detectedRoleTokens.some(t => (job.title || '').toLowerCase().includes(t))
  const titleAlignment = Math.min(20, (titleHits * 4) + (detectedTitleHit ? 12 : 0))
  const industryHit = cpIndustries.some(ind => hay.includes(ind)) ? 8 : 0
  const missingBonus = Math.min(10, (missing.filter(k => hay.includes(k)).length) * 2)
  const cpLocation = String(cp.location || '').toLowerCase()
  const location = String(job.location || '').toLowerCase()
  const locationBonus = cpLocation && location.includes(cpLocation.split(',')[0]?.trim()) ? 5 : 0
  const remoteBonus = /remote|work from home|hybrid/i.test(hay) ? 3 : 0
  return Math.min(99, Math.max(20, Math.round(skillCoverage + titleAlignment + industryHit + missingBonus + locationBonus + remoteBonus)))
}

// Query-relevance (independent of user profile) for BEST_MATCH sort on anon or
// generic queries. Simple token-overlap on title + company.
function queryRelevance(job, query) {
  const q = String(query || '').toLowerCase().trim(); if (!q) return 0
  const tokens = q.split(/\s+/).filter(t => t.length > 1)
  const hay = `${job.title || ''} ${job.company || ''}`.toLowerCase()
  let hits = 0; for (const t of tokens) if (hay.includes(t)) hits++
  return Math.round((hits / Math.max(tokens.length, 1)) * 100)
}

async function fetchProviders({ query, location, country }) {
  const t = diag.start('jobs.providers.fetchAll', { query, location, country })
  try {
    // Ask providers for as many as they'll give (25 per is a reasonable ceiling
    // across Adzuna/Arbeitnow/Remotive free tiers).
    // ROUND 8: `country` is now either a real ISO code or undefined/null —
    // never a silently-injected default. providerRegistry.searchAll() skips
    // any country-locked provider (Adzuna, Reed) outright when country is
    // falsy, rather than the old behavior of always defaulting to 'in' and
    // quietly restricting every "worldwide" or country-less search to India.
    const res = await providerRegistry.searchAll({ query, location, country, limit: 25 })
    t.ok({ jobs_count: res.jobs?.length || 0, skipped: res.skipped_country_locked || [] })
    return { jobs: res.jobs, skipped: res.skipped_country_locked || [] }
  } catch (e) { t.fail(e); throw e }
}

function applyFilters(jobs, filters = {}) {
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

function applySort(jobs, sort) {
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

export class JobsService {
  // ROUND 8 — Global Location Engine.
  // `country` no longer defaults to 'in' here or in the API route — a
  // missing/undefined country is now a real, distinct state meaning "no
  // country restriction", not a silent stand-in for India. `scope` records
  // which tier of the location hierarchy the caller actually selected
  // (global | remote | country | region | city) so provider selection and
  // the cache key can both treat "Worldwide" as genuinely different from
  // "a country search that happens to have empty location text".
  async search({ userId, query, location, country = null, scope = null, page = 1, pageSize = 20, sort = 'best_match', filters = {}, forceRefresh = false }) {
    const start = Date.now()
    page = Math.max(1, Number(page) || 1)
    pageSize = [20, 50, 100].includes(Number(pageSize)) ? Number(pageSize) : 20

    const key = cacheKey({ query, location, country, scope })
    let cached = _jobsCache.get(key)
    let cacheState = 'miss'
    let allJobs
    let skippedProviders = []

    if (!forceRefresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
      allJobs = cached.jobs; cached.hits = (cached.hits || 0) + 1; _cacheHits++; cacheState = 'hit'
      skippedProviders = cached.skipped || []
    } else {
      const { jobs: raw, skipped } = await fetchProviders({ query, location, country })
      allJobs = dedupeJobs(raw)
      skippedProviders = skipped
      _jobsCache.set(key, { at: Date.now(), jobs: allJobs, hits: 0, skipped })
      pruneCache(); _cacheMiss++
    }

    // Personalized scoring + badges enrichment (done once against the full set)
    const latest = (await repos.resume.findByUser(userId, { limit: 1 }))[0]
    const cp = await repos.careerProfile.getForUser(userId)
    const savedExternalIds = new Set((await repos.favoriteJob.findByUser(userId, { limit: 500 })).map(f => f.external_id))

    let enriched = allJobs.map(j => ({
      ...j,
      match: matchScore(j, latest?.analysis, cp),
      query_relevance: queryRelevance(j, query),
      badges: badgesFor(j),
      is_favorite: savedExternalIds.has(String(j.external_id)),
      posted_age_days: daysAgo(j.posted_date || j.created),
    }))

    // ROUND 8: "Remote" is its own location tier, not just a text filter —
    // but the actual result-narrowing mechanism this app has is the
    // existing `filters.remote` regex-based filter, so selecting Remote
    // applies it automatically (unless the caller already set it
    // explicitly). This is deliberately independent from `country`: Remote
    // never implies or requires a country.
    const effectiveFilters = (scope === 'remote' && filters.remote === undefined)
      ? { ...filters, remote: 'true' }
      : filters

    // Filter, then sort, then paginate
    const filtered = applyFilters(enriched, effectiveFilters)
    const sorted = applySort(filtered, sort)

    const totalFound = sorted.length
    const totalPages = Math.max(1, Math.ceil(totalFound / pageSize))
    const currentPage = Math.min(page, totalPages)
    const startIdx = (currentPage - 1) * pageSize
    const items = sorted.slice(startIdx, startIdx + pageSize)

    return {
      items,
      // Deep-links to external portals (LinkedIn, Naukri, Indeed, ...) still
      // need SOME country to pick the right Indeed subdomain etc. — that's
      // a cosmetic default for those external URLs only and never affects
      // which jobs this app's own providers actually search for.
      deep_links: generateDeepLinks({ query, location, country: country || 'in' }),
      providers: providerRegistry.list(),
      pagination: {
        page: currentPage,
        page_size: pageSize,
        total_pages: totalPages,
        total_found: totalFound,
        has_next: currentPage < totalPages,
        has_prev: currentPage > 1,
      },
      _meta: {
        cache: cacheState,
        search_time_ms: Date.now() - start,
        cache_stats: { hits: _cacheHits, misses: _cacheMiss, size: _jobsCache.size },
        sort, filters: effectiveFilters,
        // ROUND 8 — transparency for exactly what location scope was
        // actually searched, and which providers were skipped because they
        // can't honor it (never faked).
        location: { query_sent_to_providers: location || null, country_sent_to_providers: country || null, scope: scope || null },
        skipped_providers: skippedProviders,
      },
    }
  }

  // ---- Similar Jobs ----
  async similar({ userId, externalId, limit = 10 }) {
    // Find the source job across all cached results; fall back to a fresh search.
    let source = null
    for (const { jobs } of _jobsCache.values()) {
      source = jobs.find(j => String(j.external_id) === String(externalId))
      if (source) break
    }
    if (!source) return { items: [], reason: 'source_not_cached' }
    const bag = []
    for (const { jobs } of _jobsCache.values()) bag.push(...jobs)
    const dedupBag = dedupeJobs(bag).filter(j => String(j.external_id) !== String(externalId))
    const scored = dedupBag.map(j => {
      const titleSim = normalizeTitleForDedup(j.title).split(' ').filter(t => normalizeTitleForDedup(source.title).includes(t)).length
      const sameCompany = String(j.company || '').toLowerCase() === String(source.company || '').toLowerCase() ? 5 : 0
      const sameLoc = String(j.location || '').split(',')[0].toLowerCase() === String(source.location || '').split(',')[0].toLowerCase() ? 3 : 0
      return { ...j, similarity: titleSim + sameCompany + sameLoc }
    }).filter(j => j.similarity > 0).sort((a, b) => b.similarity - a.similarity).slice(0, limit)
    return { items: scored, source: { external_id: source.external_id, title: source.title, company: source.company } }
  }

  // ---- Legacy save/unsave (via generic job repo) preserved for backward compat ----
  async savedList(userId) { return repos.job.findByUser(userId, { filter: { saved: true }, limit: 100 }) }
  async save(userId, job) {
    const external_id = String(job?.external_id || '')
    if (!external_id) return { ok: false, error: 'external_id required' }
    // SECURITY (Round 11): `job` is the raw client request body. Strip any
    // client-supplied `userId` before it can reach a spread — the same bug
    // class fixed in app/api/[[...path]]/route.js commit d388207 (a spread
    // placed after a named `userId` lets the spread's value win). Trusted
    // `userId` is applied last on both branches below so it always wins.
    const { userId: _clientUserId, ...clientJobFields } = job || {}
    const safeJob = { ...clientJobFields, external_id, saved: true }
    const e = (await repos.job.findByUser(userId, { filter: { external_id }, limit: 1 }))[0]
    return e ? repos.job.update(e.id, userId, safeJob) : repos.job.create({ ...safeJob, userId })
  }
  async unsave(userId, external_id) {
    const eid = String(external_id || '')
    if (!eid) return { ok: false }
    const e = (await repos.job.findByUser(userId, { filter: { external_id: eid }, limit: 1 }))[0]
    if (e) await repos.job.update(e.id, userId, { saved: false })
    return { ok: true }
  }

  // ---- Favorite jobs (new, dedicated collection) ----
  async favoritesList(userId) { return repos.favoriteJob.findByUser(userId, { limit: 200 }) }
  async favoriteToggle(userId, job) {
    const external_id = String(job?.external_id || '')
    if (!external_id) return { ok: false, error: 'external_id required' }
    const existing = (await repos.favoriteJob.findByUser(userId, { filter: { external_id }, limit: 1 }))[0]
    if (existing) { await repos.favoriteJob.delete(existing.id, userId); return { ok: true, favorited: false } }
    await repos.favoriteJob.create({ userId, external_id, title: job.title || null, company: job.company || null, location: job.location || null, url: job.url || null, source: job.source || null, favorited_at: new Date().toISOString() })
    return { ok: true, favorited: true }
  }

  // ---- Saved searches ----
  async savedSearchesList(userId) { return repos.savedSearch.findByUser(userId, { limit: 50 }) }
  async saveSearch(userId, { name, query, location, country, locData, filters, sort }) {
    if (!query && !location) return { ok: false, error: 'query or location required' }
    // ROUND 8: `locData` is the full normalized location object (see
    // packages/ui/jobs/LocationPicker.jsx build* helpers) — stored alongside
    // the legacy human-readable `location` string so a restored saved
    // search can reconstruct the exact hierarchical selection (country vs
    // region vs city, and the real country code) instead of re-deriving it
    // from free text, which is lossy/ambiguous. Saved searches created
    // before this round simply won't have it, which the frontend handles by
    // asking the user to reselect a location rather than guessing one.
    return repos.savedSearch.create({ userId, name: name || `${query || 'Any'} · ${location || 'Anywhere'}`, query: query || null, location: location || null, country: country || null, locData: locData || null, filters: filters || {}, sort: sort || 'best_match' })
  }
  async deleteSavedSearch(userId, id) { return repos.savedSearch.delete(String(id), userId) }

  // ---- Recently viewed ----
  async recordView(userId, job) { return repos.jobViewHistory.recordView(userId, job) }
  async recentlyViewed(userId, limit = 20) { return repos.jobViewHistory.listRecent(userId, limit) }
}

export const jobsService = new JobsService()
