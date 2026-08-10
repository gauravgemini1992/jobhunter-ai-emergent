import { repos } from '@/repositories'

export class ReportsService {
  async list(userId) {
    // A "report" is any resume analysis (we'll extend later with saved report snapshots)
    const items = await repos.resume.findByUser(userId, { limit: 30 })
    return items.map(r => ({
      id: r.id,
      title: `${r.file_name} — ${r.job_title || 'General'}`,
      ats_score: r.analysis?.ats_score ?? null,
      created_at: r.createdAt,
      kind: 'resume_ats',
    }))
  }
  async detail(userId, id) { return repos.resume.findById(id, userId) }
}
export const reportsService = new ReportsService()
