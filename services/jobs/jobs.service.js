import { adzunaProvider } from './providers/adzuna.provider.js'
import { arbeitnowProvider } from './providers/arbeitnow.provider.js'
import { remoteokProvider } from './providers/remoteok.provider.js'
import { repos } from '@/repositories'

function matchScore(job, resumeAnalysis, careerProfile) {
  const cp = careerProfile?.profile || {}
  const matched = (resumeAnalysis?.matched_keywords || []).map(s => s.toLowerCase())
  const missing = (resumeAnalysis?.missing_keywords || []).map(s => s.toLowerCase())
  const cpSkills = (cp.skills || []).map(s => s.toLowerCase())
  const cpTech = (cp.technologies || []).map(s => s.toLowerCase())
  const cpIndustries = (cp.industries || []).map(s => s.toLowerCase())
  const allSignals = new Set([...matched, ...cpSkills, ...cpTech])
  const hay = `${job.title} ${job.description_text} ${(job.tags || []).join(' ')}`.toLowerCase()
  if (!allSignals.size) return { score: 55, signals: {} }
  let hits = 0, titleHits = 0
  for (const kw of allSignals) if (kw && hay.includes(kw)) hits++
  for (const kw of matched) if (kw && job.title.toLowerCase().includes(kw)) titleHits++
  const industryHit = cpIndustries.some(ind => hay.includes(ind)) ? 8 : 0
  const missingBonus = Math.min(15, (missing.filter(k => hay.includes(k)).length) * 2)
  const raw = (hits / Math.max(allSignals.size, 8)) * 82 + titleHits * 4 + industryHit + missingBonus
  return { score: Math.min(99, Math.round(raw)), signals: { skill_hits: hits, title_hits: titleHits, industry_hit: !!industryHit } }
}

export class JobsService {
  async search({ userId, query, location, country = 'in', limit = 40 }) {
    // Adzuna primary, RemoteOK + Arbeitnow supplementary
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
    const latest = (await repos.resume.findByUser(userId, { limit: 1 }))[0]
    const cp = await repos.careerProfile.getForUser(userId)
    const savedIds = new Set((await repos.job.findByUser(userId, { limit: 200, filter: { saved: true } })).map(j => j.external_id))
    return deduped.slice(0, limit).map(j => {
      const scored = matchScore(j, latest?.analysis, cp)
      return { ...j, match: scored.score, match_signals: scored.signals, saved: savedIds.has(j.external_id) }
    }).sort((a, b) => b.match - a.match)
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
