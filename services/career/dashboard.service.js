// Career Dashboard — aggregates everything the frontend needs in one call.
// Never recomputes; pulls the latest artifacts (resume, ATS, roadmap, versions)
// and returns a composite view.
import { repos } from '@/repositories'
import { ENGINE_VERSION } from '@/services/ats/engine/version'

export const careerDashboardService = {
  async summary(userId) {
    const [resumes, ats, versions, activity] = await Promise.all([
      repos.resume.findByUser(userId, { limit: 3 }).catch(() => []),
      repos.ats.findByUser(userId, { limit: 5 }).catch(() => []),
      // Phase 6 added an 'edited' status (Preview/Accept/Edit/Reject's Edit
      // step) alongside 'accepted' -- both represent a version the user kept,
      // so both count here.
      repos.resumeVersion.col().then(c => c.find({ userId, status: { $in: ['accepted', 'edited'] } }).sort({ created_at: -1 }).limit(20).project({ _id: 0 }).toArray()).catch(() => []),
      repos.activity.findByUser?.(userId, { limit: 10 }).catch(() => []),
    ])
    const latestResume = resumes?.[0] || null
    const latestAts = ats?.[0] || null
    const acceptedRewrites = (versions || []).filter(v => v.kind === 'ai_rewrite').length
    const restores = (versions || []).filter(v => v.kind === 'restore').length
    const resumeHealth = latestAts?.overall_ats_score ?? null
    const readinessGuess = latestAts?.detailed_scores?.experience_match ?? null
    const skillProgress = latestAts?.skill_intelligence?.match_pct ?? null
    const recruiter = latestAts?.detailed_scores?.recruiter_readiness ?? null
    return {
      engine_version: ENGINE_VERSION,
      as_of: new Date().toISOString(),
      has_resume: !!latestResume,
      resume: latestResume ? { id: latestResume.id, filename: latestResume.filename, job_title: latestResume.job_title, updated_at: latestResume.updated_at || latestResume.updatedAt } : null,
      latest_ats: latestAts ? { id: latestAts.id, overall_ats_score: latestAts.overall_ats_score, engine_version: latestAts.engine_version || 'legacy', analyzed_at: latestAts.metadata?.analyzed_at || latestAts.createdAt } : null,
      ats_history: (ats || []).map(a => ({ id: a.id, score: a.overall_ats_score, at: a.metadata?.analyzed_at || a.createdAt })),
      resume_health: resumeHealth,
      career_readiness: readinessGuess,
      skill_progress: skillProgress,
      recruiter_readiness: recruiter,
      accepted_rewrites_count: acceptedRewrites,
      restores_count: restores,
      recent_activity: (activity || []).slice(0, 8),
    }
  },
}
