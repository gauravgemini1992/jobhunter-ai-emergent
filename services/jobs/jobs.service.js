import { arbeitnowProvider } from './providers/arbeitnow.provider.js'
import { repos } from '@/repositories'

// Score a job against a resume's keywords (simple TF overlap; upgradable to embeddings later).
function matchScore(job, resumeAnalysis) {
  if (!resumeAnalysis) return 50
  const matched = (resumeAnalysis.matched_keywords || []).map(s => s.toLowerCase())
  const missing = (resumeAnalysis.missing_keywords || []).map(s => s.toLowerCase())
  const kws = [...matched, ...missing]
  if (!kws.length) return 55
  const hay = `${job.title} ${job.description_text} ${(job.tags || []).join(' ')}`.toLowerCase()
  let hits = 0
  for (const kw of kws) if (kw && hay.includes(kw)) hits++
  const raw = (hits / Math.max(kws.length, 6)) * 100
  // Slight boost when title contains matched keywords
  const titleBoost = matched.some(k => k && job.title.toLowerCase().includes(k)) ? 8 : 0
  return Math.min(99, Math.round(raw + titleBoost))
}

export class JobsService {
  async search({ userId, query, location, limit = 30 }) {
    const jobs = await arbeitnowProvider.search({ query, location, limit })
    const latest = (await repos.resume.findByUser(userId, { limit: 1 }))[0]
    const ra = latest?.analysis
    // enrich with match %
    const savedIds = new Set((await repos.job.findByUser(userId, { limit: 200, filter: { saved: true } })).map(j => j.external_id))
    return jobs.map(j => ({
      ...j,
      match: matchScore(j, ra),
      saved: savedIds.has(j.external_id),
    }))
  }
  async savedList(userId) { return repos.job.findByUser(userId, { filter: { saved: true }, limit: 100 }) }
  async save(userId, job) {
    const existing = (await repos.job.findByUser(userId, { filter: { external_id: job.external_id }, limit: 1 }))[0]
    if (existing) return repos.job.update(existing.id, userId, { saved: true, ...job })
    return repos.job.create({ userId, ...job, saved: true })
  }
  async unsave(userId, external_id) {
    const existing = (await repos.job.findByUser(userId, { filter: { external_id }, limit: 1 }))[0]
    if (existing) await repos.job.update(existing.id, userId, { saved: false })
    return { ok: true }
  }
}
export const jobsService = new JobsService()
