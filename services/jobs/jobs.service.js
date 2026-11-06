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
// Nov 2026: the result cache is bounded by BYTES as well as by entries, identical searches share one fetch, and only a few provider
// fan-outs run at once (the old Map had no byte limit: it held up to 500 whole result sets, which ended in a heap-out-of-memory crash of
// the web process on 5 Nov; the evidence is written at the top of search-cache.js).
import { createSearchCache, createSingleFlight, createLimiter, resolveSearchCacheConfig, estimateJobsBytes } from './search-cache.js'
// Nov 2026: only India, Australia, the UK and the UAE for now (job-region-policy.js). Live-board roles go through the same test as stored ones.
import { resolveRegionConfig, keepJobsInRegions, countryCodeAllowed, regionNotice } from './sources/job-region-policy.js'

// v3.1.0 — Enterprise search engine.
// Server-side pagination, sort, filter, relevance, badges, dedup, LRU+TTL cache,
// response envelope with performance metrics.

// The cache keeps the same one-hour life as before (JOB_SEARCH_CACHE_TTL_MS changes it); what changed is that it is also limited in bytes.
const searchCacheConfig = resolveSearchCacheConfig()
const searchCache = createSearchCache(searchCacheConfig) // key -> { at, jobs, hits, skipped, directSourceCount, providersFailed }
const searchFlights = createSingleFlight() // one fetch per identical search at a time
const fanOutLimit = createLimiter(searchCacheConfig.concurrency) // at most a few provider fan-outs at a time
let _cacheHits = 0, _cacheMiss = 0

function cacheKey({ query, location, country, scope }) {
  // ROUND 8: `scope` is included so 'global' (no country, no location text)
  // never collides with, say, a 'country' search that also happens to have
  // no location text — they must hit providers completely differently
  // (global skips country-locked providers entirely; see fetchProviders).
  return `${(query || '').toLowerCase().trim()}::${(location || '').toLowerCase().trim()}::${(country || '').toLowerCase().trim()}::${scope || 'country'}`
}

// The numbers shown in each response's _meta.cache_stats (hits, misses and size keep their old meaning).
function cacheStats() {
  const s = searchCache.stats()
  return {
    hits: _cacheHits, misses: _cacheMiss, size: s.entries,
    bytes: s.bytes, max_bytes: s.maxBytes,
    evictions: s.evictedBySize + s.evictedByCount, flushes: s.flushes, refused: s.refusedTooBig + s.refusedPressure,
  }
}

// _meta.region: which countries are offered right now, and a sentence for the one case where it explains an empty answer.
// Nov 2026: a search for a country that is not offered yet (an old saved search, a typed link) asks nobody: every role it could return would be dropped by
// the region rule anyway, and each live board costs a request. A country value that cannot be read at all (not a two- or three-letter code: "India", "zzz",
// "12") is treated the same way -- otherwise every distinct junk value would start a full fan-out of its own. No country (Worldwide, Remote), or a blank one,
// is not a country search and is never blocked; with the rule switched off nothing is.
function countryNotOffered(country, config) {
  const text = String(country ?? '').trim()
  return text !== '' && countryCodeAllowed(text, config) !== true
}

function regionMeta(blockedCountry) {
  const cfg = resolveRegionConfig()
  return { enabled: cfg.enabled, countries: cfg.enabled ? [...cfg.regions] : null, notice: blockedCountry ? regionNotice(cfg) : null }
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
    const regionConfig = resolveRegionConfig()
    // Ask providers for as many as they'll give (25 per is a reasonable ceiling
    // across Adzuna/Arbeitnow/Remotive free tiers).
    // ROUND 8: `country` is now either a real ISO code or undefined/null —
    // never a silently-injected default. providerRegistry.searchAll() skips
    // any country-locked provider (Adzuna, Reed) outright when country is
    // falsy, rather than the old behavior of always defaulting to 'in' and
    // quietly restricting every "worldwide" or country-less search to India.
    const [res, directJobs] = await Promise.all([
      providerRegistry.searchAll({ query, location, country, limit: 25, regionConfig }),
      fetchDirectSourceJobs({ query, location, country }),
    ])
    // Release 16: roles the provider itself dated before the 60-day window are dropped (what cannot be
    // judged is kept), and a role shows the provider's real posting date, never the "now" every provider
    // stamps when its source gave none. See keepAggregatorJobsInWindow() / withProviderPostedDate().
    const { kept: inWindow, dropped: tooOld } = keepAggregatorJobsInWindow(res.jobs || [])
    // Nov 2026: and only the roles of an allowed region stay (the stored roles were already judged when they were indexed).
    const { kept: inRegion, dropped: outOfRegion } = keepJobsInRegions(inWindow, regionConfig)
    const aggregatorJobs = inRegion.map(j => withProviderPostedDate(j))
    t.ok({ jobs_count: res.jobs?.length || 0, direct_source_count: directJobs.length, aggregator_too_old: tooOld, aggregator_out_of_region: outOfRegion, skipped: res.skipped_country_locked || [], skipped_region: res.skipped_region || [] })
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

    // A country that is not offered is answered right here: nobody is asked, nothing is cached (answering again costs nothing, and a made-up country
    // must not take a cache entry from a real search), and it does not wait for the limiter below.
    const regionBlocked = countryNotOffered(country, resolveRegionConfig())
    const key = cacheKey({ query, location, country, scope })
    const cached = regionBlocked || forceRefresh ? undefined : searchCache.get(key) // the cache applies its own one-hour life
    let cacheState = regionBlocked ? 'skip' : 'miss'
    let allJobs = []
    let skippedProviders = []
    let directSourceCount = 0
    let providersFailed = false

    if (regionBlocked) {
      // allJobs stays empty
    } else if (cached) {
      allJobs = cached.jobs; cached.hits = (cached.hits || 0) + 1; _cacheHits++; cacheState = 'hit'
      skippedProviders = cached.skipped || []
      directSourceCount = cached.directSourceCount || 0
      providersFailed = !!cached.providersFailed // an outage answer stays an outage answer for as long as the cache keeps it (an hour; unchanged)
    } else {
      // Nov 2026: identical searches that arrive together share ONE fetch, and at most a few fan-outs run at once (search-cache.js: a burst of
      // different searches used to hold every merged result set at the same time). The shared loader dedupes, files the result in the
      // byte-bounded cache and hands it back; a result that cannot be kept (over the budget, or the heap is under pressure) is still returned.
      const loaded = await searchFlights.run(key, () => fanOutLimit(async () => {
        const { jobs: raw, skipped, providersFailed: failed } = await fetchProviders({ query, location, country })
        const jobs = dedupeJobs(raw)
        const entry = {
          at: Date.now(), jobs, hits: 0, skipped,
          // Recount after dedup — some direct-source jobs may have been
          // superseded by nothing (they always win ties, see fetchProviders),
          // but an aggregator duplicate of a direct job is dropped either way,
          // so this stays an honest count of what's actually still in allJobs.
          directSourceCount: jobs.filter(j => typeof j.source === 'string' && j.source.startsWith('direct:')).length,
          providersFailed: !!failed,
        }
        searchCache.set(key, entry, estimateJobsBytes(jobs))
        return entry
      }))
      allJobs = loaded.jobs
      skippedProviders = loaded.skipped
      directSourceCount = loaded.directSourceCount
      providersFailed = loaded.providersFailed
      _cacheMiss++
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

    // Filter, then sort, then paginate. Release 23: the country the person picked goes along, so a place two of the offered countries share
    // (Perth, Newcastle) is read as the one they chose (see place-match.js).
    const filtered = applyFilters(enriched, effectiveFilters, { locationAliases: refined, country })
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
        // hits / misses / size are the old numbers; bytes, max_bytes, evictions, flushes and refused are new (search-cache.js).
        cache_stats: cacheStats(),
        // Nov 2026: the places offered for now. `notice` is only set when the search asked for a country that is not offered yet.
        region: regionMeta(regionBlocked),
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
    // work_done false = nothing was fetched or delivered (see services/gating/work-flag.js; not part of the JSON): every job board failed, or the
    // search asked for a country that is not offered yet (Nov 2026). In both cases the route hands the search back instead of taking a use for it.
    }, !providersFailed && !regionBlocked)
  }

  // ---- Similar Jobs ----
  async similar({ userId, externalId, limit = 10 }) {
    // Find the source job across all cached results; fall back to a fresh search.
    let source = null
    for (const { jobs } of searchCache.values()) {
      source = jobs.find(j => String(j.external_id) === String(externalId))
      if (source) break
    }
    if (!source) return { items: [], reason: 'source_not_cached' }
    const bag = []
    for (const { jobs } of searchCache.values()) bag.push(...jobs)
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
