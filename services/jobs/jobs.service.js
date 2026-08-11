import { adzunaProvider } from './providers/adzuna.provider.js'
import { arbeitnowProvider } from './providers/arbeitnow.provider.js'
import { remoteokProvider } from './providers/remoteok.provider.js'
import { repos } from '@/repositories'

// 1-hour in-memory cache for job search results. Prevents hammering Adzuna
// on every keystroke and gives us stable fresh-hourly semantics.
const CACHE_TTL_MS = 60 * 60 * 1000
const _jobsCache = new Map() // key -> { at: number, jobs: Job[] }
function cacheKey({ query, location, country }) {
  return `${(query || '').toLowerCase().trim()}::${(location || '').toLowerCase().trim()}::${(country || '').toLowerCase().trim()}`
}
async function fetchProviders({ query, location, country }) {
  const [adz, arbeit, remote] = await Promise.allSettled([
    adzunaProvider.search({ query, location, country, limit: 25 }),
    arbeitnowProvider.search({ query, location, limit: 15 }),
    remoteokProvider.search({ query, location, limit: 15 }),
  ])
  const jobs = [
    ...(adz.status === 'fulfilled' ? adz.value : []),
    ...(arbeit.status === 'fulfilled' ? arbeit.value : []),
    ...(remote.status === 'fulfilled' ? remote.value : []),
  ]
  const seen = new Set(); const deduped = []
  for (const j of jobs) { const k = `${j.source}:${j.external_id || j.title}`; if (!seen.has(k)) { seen.add(k); deduped.push(j) } }
  return deduped
}

function matchScore(job, resumeAnalysis, careerProfile) {
  const cp = careerProfile?.profile || {}
  const matched = (resumeAnalysis?.matched_keywords || []).map(s => s.toLowerCase())
  const missing = (resumeAnalysis?.missing_keywords || []).map(s => s.toLowerCase())
  const cpSkills = (cp.skills || []).map(s => s.toLowerCase())
  const cpTech = (cp.technologies || []).map(s => s.toLowerCase())
  const cpIndustries = (cp.industries || []).map(s => s.toLowerCase())
  const resumeSkills = (resumeAnalysis?.skills || resumeAnalysis?.top_skills || []).map(s => String(s).toLowerCase())
  const detectedTitle = String(resumeAnalysis?.detected_title || cp.target_role || cp.current_role || '').toLowerCase()

  // Aggregate skill signals. Use a Set for accurate coverage math.
  const allSignals = new Set([...matched, ...cpSkills, ...cpTech, ...resumeSkills].filter(Boolean))
  const hay = `${job.title || ''} ${job.description_text || job.description || ''} ${(job.tags || []).join(' ')}`.toLowerCase()
  if (!allSignals.size) return { score: 55, signals: {} }

  // 1. Skill coverage — how many of the user's skills the JD names
  let hits = 0
  for (const kw of allSignals) if (kw && hay.includes(kw)) hits++
  const skillCoverage = Math.min(60, (hits / Math.max(allSignals.size, 6)) * 60)

  // 2. Title alignment — huge signal
  let titleHits = 0
  for (const kw of matched) if (kw && (job.title || '').toLowerCase().includes(kw)) titleHits++
  const detectedRoleTokens = detectedTitle.split(/\s+/).filter(t => t.length > 3)
  const detectedTitleHit = detectedRoleTokens.some(t => (job.title || '').toLowerCase().includes(t))
  const titleAlignment = Math.min(20, (titleHits * 4) + (detectedTitleHit ? 12 : 0))

  // 3. Industry fit
  const industryHit = cpIndustries.some(ind => hay.includes(ind)) ? 8 : 0

  // 4. Growth signals — presence of missing keywords in this JD signals a stretch opportunity worth surfacing
  const missingBonus = Math.min(10, (missing.filter(k => hay.includes(k)).length) * 2)

  // 5. Location + remote bonus
  const location = String(job.location || '').toLowerCase()
  const cpLocation = String(cp.location || '').toLowerCase()
  const locationBonus = cpLocation && location.includes(cpLocation.split(',')[0]?.trim()) ? 5 : 0
  const remoteBonus = /remote|work from home|hybrid/i.test(hay) ? 3 : 0

  const raw = skillCoverage + titleAlignment + industryHit + missingBonus + locationBonus + remoteBonus
  return {
    score: Math.min(99, Math.max(20, Math.round(raw))),
    signals: {
      skill_hits: hits, skill_total: allSignals.size,
      title_hits: titleHits, detected_title_hit: detectedTitleHit,
      industry_hit: !!industryHit, missing_bonus: missingBonus,
      location_bonus: locationBonus, remote_bonus: remoteBonus,
    },
  }
}

export class JobsService {
  async search({ userId, query, location, country = 'in', limit = 40, forceRefresh = false }) {
    const key = cacheKey({ query, location, country })
    const cached = _jobsCache.get(key)
    let deduped, cached_at, source
    if (!forceRefresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
      deduped = cached.jobs; cached_at = cached.at; source = 'cache'
    } else {
      deduped = await fetchProviders({ query, location, country })
      cached_at = Date.now(); source = 'fresh'
      _jobsCache.set(key, { at: cached_at, jobs: deduped })
      // Prune old entries to keep memory bounded
      if (_jobsCache.size > 200) {
        for (const [k, v] of _jobsCache) if (Date.now() - v.at > CACHE_TTL_MS * 2) _jobsCache.delete(k)
      }
    }

    const latest = (await repos.resume.findByUser(userId, { limit: 1 }))[0]
    const cp = await repos.careerProfile.getForUser(userId)
    const savedIds = new Set((await repos.job.findByUser(userId, { limit: 200, filter: { saved: true } })).map(j => j.external_id))
    const results = deduped.slice(0, limit).map(j => {
      const scored = matchScore(j, latest?.analysis, cp)
      return { ...j, match: scored.score, match_signals: scored.signals, saved: savedIds.has(j.external_id) }
    }).sort((a, b) => b.match - a.match)
    return {
      items: results,
      _meta: {
        cache: source,
        cached_at: new Date(cached_at).toISOString(),
        next_refresh: new Date(cached_at + CACHE_TTL_MS).toISOString(),
        cache_age_min: Math.round((Date.now() - cached_at) / 60000),
      },
    }
  }
  async savedList(userId) { return repos.job.findByUser(userId, { filter: { saved: true }, limit: 100 }) }
  async save(userId, job) {
    // SEC-002: coerce external_id to string to prevent Mongo operator injection
    const external_id = String(job?.external_id || '')
    if (!external_id) return { ok: false, error: 'external_id required' }
    const safeJob = { ...job, external_id, saved: true }
    const e = (await repos.job.findByUser(userId, { filter: { external_id }, limit: 1 }))[0]
    return e ? repos.job.update(e.id, userId, safeJob) : repos.job.create({ userId, ...safeJob })
  }
  async unsave(userId, external_id) {
    const eid = String(external_id || '')
    if (!eid) return { ok: false }
    const e = (await repos.job.findByUser(userId, { filter: { external_id: eid }, limit: 1 }))[0]
    if (e) await repos.job.update(e.id, userId, { saved: false })
    return { ok: true }
  }
}
export const jobsService = new JobsService()
