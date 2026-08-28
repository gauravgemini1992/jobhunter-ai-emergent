import { repos } from '@/repositories'
export class AnalyticsService {
  async summary(userId) {
    const [resumes, applications, savedJobs, coachConvos] = await Promise.all([
      repos.resume.findByUser(userId, { limit: 30 }),
      repos.application.findByUser(userId, { limit: 200 }),
      repos.job.findByUser(userId, { filter: { saved: true }, limit: 100 }),
      repos.coach.findByUser(userId, { limit: 20 }),
    ])
    // ATS trend from resume history
    const ats_trend = resumes.slice().reverse().map((r, i) => ({ i: i + 1, score: r.analysis?.ats_score ?? 0, at: r.createdAt }))
    // Application funnel
    const funnel = { wishlist: 0, applied: 0, interview: 0, offer: 0, rejected: 0 }
    for (const a of applications) funnel[a.status] = (funnel[a.status] || 0) + 1
    // Skill progress: aggregate missing skills across resumes (top 8)
    const skillCounts = {}
    for (const r of resumes) for (const s of (r.analysis?.missing_skills || [])) skillCounts[s.skill] = (skillCounts[s.skill] || 0) + 1
    const top_skills_gap = Object.entries(skillCounts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([skill, count]) => ({ skill, count }))
    return {
      totals: { resumes: resumes.length, applications: applications.length, saved_jobs: savedJobs.length, coach_chats: coachConvos.length },
      ats_trend,
      funnel,
      top_skills_gap,
      latest_ats: resumes[0]?.analysis?.ats_score ?? null,
      latest_health: resumes[0]?.analysis?.resume_health_score ?? null,
    }
  }
}
export const analyticsService = new AnalyticsService()
