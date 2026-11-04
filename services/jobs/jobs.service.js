import { providerRegistry } from './providers/registry.js'
import { generateDeepLinks } from './deeplinks.js'
import { repos } from '@/repositories'
import { diag } from '@/services/observability/rc22-log'
// Pure, zero-dependency search helpers (dedup/filter/sort/title-normalize)
// live in their own module specifically so they can be imported and
// exercised directly under plain `node` (tests/jobs/search-quality.mjs)
// without pulling in the "@/"-aliased repository layer above, which only
// resolves under the Next.js/webpack build (see jsconfig.json).
import { normalizeTitleForDedup, dedupeJobs, applyFilters, applySort, daysAgo, isHiringFast, queryRelevance, planQuery, searchRankForJob, resolveRankingMode } from './search-helpers.js'
import { legacyJobKey } from './sources/canonical-job.js'
// Release 16: aggregator results follow the same 60-day window as the stored roles (pure; see the policy file).
import { keepAggregatorJobsInWindow, withProviderPostedDate } from './sources/job-age-policy.js'
import { workDone } from '@/services/gating/work-flag.js'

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

// Real-signal badges. No fake data.
function minutesAgo(iso) {
  if (!iso) return null
  const t = Date.parse(iso); if (isNaN(t)) return null
  return Math.max(0, Math.floor((Date.now() - t) / 60000))
}
function badgesFor(job) {
  const badges = []
  // Release 16: only a REAL posting date earns "Hiring Fast" (see isHiringFast in search-helpers.js).
  if (isHiringFast(job)) badges.push({ code: 'hiring_fast', label: 'Hiring Fast' })
  // Easy Apply = provider gave us a direct URL AND no external application redirect proxy
  if (job.url && /apply|jobs|careers/i.test(job.url)) badges.push({ code: 'easy_apply', label: 'Easy Apply' })
  // Round 23, Part 9 — freshness/trust badge. Only ever shown when we can
  // honestly point to a real verification timestamp from a genuine direct
  // ingestion run (services/jobs/sources/) — never applied to aggregator
  // jobs, which have no such verified-at concept in this codebase (Part 7
  // audit finding: no lastVerifiedAt exists for the aggregator pipeline).
  if (typeof job.source === 'string' && job.source.startsWith('direct:') && job.last_verified_at) {
    const mins = minutesAgo(job.last_verified_at)
    badges.push({
      code: 'official_source_verified',
      label: mins === null ? 'Official company source' : `Official company source · Verified ${mins < 1 ? 'just now' : mins < 60 ? `${mins}m ago` : `${Math.floor(mins / 60)}h ago`}`,
    })
  }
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

// queryRelevance() (title + company token overlap, independent of the user's
// profile) now lives in search-helpers.js: the direct-source search index ranks
// with that same function, so the ranking and the `query_relevance` number
// attached to each result below can never disagree.

// Round 23 — direct company career-source jobs (services/jobs/sources/).
// Read-only against an already-ingested Mongo collection (populated on an
// hourly schedule, never live-fetched per search — see
// company-source.service.js's own header comment for why), so a slow or
// unreachable company ATS can never slow down or fail a user's search.
// Best-effort: if Mongo isn't configured for this environment at all (e.g.
// a local dev/test run with no MONGO_URL), direct-source jobs are simply
// omitted rather than failing the whole search — the aggregator pipeline
// works completely independently of this.
//
// Oct 2026 coverage fix: this used to call getActiveJobs(), which returned the
// first 1,000 live jobs in natural order whatever the query was, so only ~1,000
// of ~10,300 live jobs were ever searchable. searchActiveJobs() takes the query
// and ranks ALL live jobs against it (see sources/job-search-index.js), handing
// back the best matches as full documents in the same row shape.
async function fetchDirectSourceJobs({ query, location, country }) {
  try {
    const { companySourceService } = await import('./sources/company-source.service.js')
    const { toLegacySearchShape } = await import('./sources/canonical-job.js')
    const jobs = await companySourceService.searchActiveJobs({ query, location, country })
    return jobs.map(toLegacySearchShape)
  } catch (e) {
    diag.start('jobs.directSource.fetch', { location, country }).fail(e)
    return []
  }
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
    const [res, directJobs] = await Promise.all([
      providerRegistry.searchAll({ query, location, country, limit: 25 }),
      fetchDirectSourceJobs({ query, location, country }),
    ])
    // Release 16: roles the provider itself dated before the 60-day window are dropped (what cannot be
    // judged is kept), and a role shows the provider's real posting date, never the "now" every provider
    // stamps when its source gave none. See keepAggregatorJobsInWindow() / withProviderPostedDate().
    const { kept: inWindow, dropped: tooOld } = keepAggregatorJobsInWindow(res.jobs || [])
    const aggregatorJobs = inWindow.map(j => withProviderPostedDate(j))
    t.ok({ jobs_count: res.jobs?.length || 0, direct_source_count: directJobs.length, aggregator_too_old: tooOld, skipped: res.skipped_country_locked || [] })
    // Direct-source jobs are listed FIRST — dedupeJobs() (below) keeps the
    // first occurrence of a given title+company+city key and drops later
    // duplicates, so a job present both via a verified direct company
    // source AND an aggregator is kept in its direct-source (canonical)
    // form (Part 7: "prefer the direct/official source as canonical where
    // the same job can be confidently matched").
    // Every board that was asked failed (a timeout, a 5xx, a refused connection: the registry reports these as ok:false and never throws) and nothing
    // else answered either: that is an outage, not "no jobs". search() passes it on (work_done false) so the route hands the search back to the person.
    // Boards that answered with nothing (ok:true, no jobs) are healthy: a search with no results is still a search.
    const asked = Array.isArray(res.results) ? res.results : []
    const providersFailed = asked.length > 0 && asked.every((r) => r && r.ok === false) && directJobs.length === 0
    return { jobs: [...directJobs, ...aggregatorJobs], skipped: res.skipped_country_locked || [], directSourceCount: directJobs.length, providersFailed }
  } catch (e) { t.fail(e); throw e }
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
    let directSourceCount = 0
    let providersFailed = false

    if (!forceRefresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
      allJobs = cached.jobs; cached.hits = (cached.hits || 0) + 1; _cacheHits++; cacheState = 'hit'
      skippedProviders = cached.skipped || []
      directSourceCount = cached.directSourceCount || 0
      providersFailed = !!cached.providersFailed // an outage answer stays an outage answer for as long as the cache keeps it (an hour; unchanged)
    } else {
      const { jobs: raw, skipped, directSourceCount: dsc, providersFailed: failed } = await fetchProviders({ query, location, country })
      providersFailed = !!failed
      allJobs = dedupeJobs(raw)
      skippedProviders = skipped
      // Recount after dedup — some direct-source jobs may have been
      // superseded by nothing (they always win ties, see fetchProviders),
      // but an aggregator duplicate of a direct job is dropped either way,
      // so this stays an honest count of what's actually still in allJobs.
      directSourceCount = allJobs.filter(j => typeof j.source === 'string' && j.source.startsWith('direct:')).length
      _jobsCache.set(key, { at: Date.now(), jobs: allJobs, hits: 0, skipped, directSourceCount, providersFailed })
      pruneCache(); _cacheMiss++
    }

    // Personalized scoring + badges enrichment (done once against the full set)
    const latest = (await repos.resume.findByUser(userId, { limit: 1 }))[0]
    const cp = await repos.careerProfile.getForUser(userId)
    const savedExternalIds = new Set((await repos.favoriteJob.findByUser(userId, { limit: 500 })).map(f => f.external_id))
    // Step 5 (Application Command Center) — mirrors the is_favorite pattern
    // directly above: one cheap list call, keyed by the same job_key
    // convention applyToJob() writes (see legacyJobKey in
    // services/jobs/sources/canonical-job.js), so a job the user already
    // applied to shows its real in-app status/id here instead of a bare
    // "Apply" button that would silently let them fork a second application
    // for the same job.
    const applicationsByJobKey = new Map(
      (await repos.application.findByUser(userId, { limit: 500 }))
        .filter(a => a.job_key)
        .map(a => [a.job_key, a])
    )

    // Release 17: the same query plan that ranked the direct-source jobs (job-search-index.js) ranks everything that is shown, aggregator jobs
    // included, so what the query asked for comes before the personal fit (applySort). JOB_SEARCH_RANKING=legacy restores the old behaviour.
    const refined = resolveRankingMode() === 'refined'
    const plan = refined && query ? planQuery(query) : null
    const ranked = plan && plan.groups.length > 0 ? plan : null
    let enriched = allJobs.map(j => {
      const jobKey = legacyJobKey(j)
      const existingApp = jobKey ? applicationsByJobKey.get(jobKey) : null
      return {
        ...j,
        match: matchScore(j, latest?.analysis, cp),
        query_relevance: queryRelevance(j, query),
        ...(ranked ? { search_rank: searchRankForJob(j, ranked) } : {}),
        badges: badgesFor(j),
        is_favorite: savedExternalIds.has(String(j.external_id)),
        posted_age_days: daysAgo(j.posted_date || j.created),
        application_id: existingApp?.id || null,
        application_stage: existingApp?.stage || null,
      }
    })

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
    const filtered = applyFilters(enriched, effectiveFilters, { locationAliases: refined })
    const sorted = applySort(filtered, sort)

    const totalFound = sorted.length
    const totalPages = Math.max(1, Math.ceil(totalFound / pageSize))
    const currentPage = Math.min(page, totalPages)
    const startIdx = (currentPage - 1) * pageSize
    const items = sorted.slice(startIdx, startIdx + pageSize)

    return workDone({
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
        // Round 23, Part 4/7/9 — honest, real count of jobs in this result
        // set that came from a verified direct company career source
        // (services/jobs/sources/), never a documentation-only claim.
        direct_source_jobs_count: directSourceCount,
      },
    }, !providersFailed) // work_done false = every job board failed (see services/gating/work-flag.js); not part of the JSON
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
