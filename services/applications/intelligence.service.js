// v3.1.7 — Application Intelligence Service.
// Orchestrator that composes ATS + Career Gap + Interview Intelligence for a
// SINGLE application. Never duplicates business logic — delegates to existing
// services and only stores compact snapshots on the application document.
import { repos } from '@/repositories'
import { getDb } from '@/repositories/mongo/mongo.client'
import { atsService } from '@/services/ats/ats.service'
import { careerGapService } from '@/services/career/career.service'
import { interviewIntelService } from '@/services/interview/intelligence.service'
import { LEGACY_TO_STAGE } from './config'

async function _interviews(applicationId, userId) {
  try {
    const db = await getDb()
    return await db.collection('interview_sessions').find({ userId, applicationId }).sort({ updated_at: -1 }).limit(20).project({ _id: 0, id: 1, category: 1, difficulty: 1, target_role: 1, state: 1, started_at: 1, updated_at: 1, completed_at: 1, questions: 1, answers: 1 }).toArray()
  } catch { return [] }
}

export const applicationIntelligenceService = {
  // Compact intelligence bundle for an application. Reads existing engine
  // outputs where available; falls back to snapshots stored on the record.
  async summary({ userId, application }) {
    if (!application) return null
    const applicationId = application.id
    const stage = application.stage || LEGACY_TO_STAGE[application.status] || 'saved'

    const [ats, resume, roadmapLatest, interviews] = await Promise.all([
      application.links?.atsReportId ? repos.ats.findById(application.links.atsReportId, userId).catch(() => null) : null,
      application.links?.resumeId ? repos.resume.findById(application.links.resumeId, userId).catch(() => null) : null,
      repos.roadmap?.findLatestByUser ? repos.roadmap.findLatestByUser(userId).catch(() => null) : null,
      _interviews(applicationId, userId),
    ])

    // Career gap — only compute if we have a resume + a role/JD.
    let gap = null
    try {
      if (application.links?.resumeId && (application.role || application.job_description)) {
        gap = await careerGapService.analyze({
          userId,
          resumeId: application.links.resumeId,
          targetRole: application.role,
          targetJd: application.job_description,
          atsReportId: application.links?.atsReportId || null,
        })
      }
    } catch { gap = null }

    // Interview readiness — requires resume; fall back to null otherwise.
    let readiness = null
    try {
      if (application.links?.resumeId) {
        readiness = await interviewIntelService.readinessScore({
          userId,
          resumeId: application.links.resumeId,
          targetRole: application.role,
          targetJd: application.job_description,
          atsReportId: application.links?.atsReportId || null,
        })
      }
    } catch { readiness = null }

    const interviewsWithScores = interviews.map(s => ({
      id: s.id, category: s.category, difficulty: s.difficulty, state: s.state,
      target_role: s.target_role, started_at: s.started_at, updated_at: s.updated_at, completed_at: s.completed_at || null,
      total_questions: s.questions?.length || 0,
      answered: (s.answers || []).length,
      avg_score: (s.answers || []).length ? Math.round((s.answers || []).reduce((a, b) => a + (b?.evaluation?.overall_score || 0), 0) / (s.answers || []).length) : null,
    }))

    return {
      engine_version: 'v3.1.7',
      application: { id: applicationId, stage, company: application.company, role: application.role, url: application.url || null },
      resume_summary: resume ? { id: resume.id, job_title: resume.job_title || null, uploaded_at: resume.createdAt || null } : null,
      ats_summary: ats ? {
        report_id: ats.id, score: ats.overall_ats_score,
        matched: (ats.skill_intelligence?.matched || []).slice(0, 10),
        missing: (ats.skill_intelligence?.critical_missing || []).slice(0, 8),
        strengths: (ats.strengths || []).slice(0, 4),
        weaknesses: (ats.weaknesses || []).slice(0, 4),
      } : (application.snapshot?.ats_score ? { score: application.snapshot.ats_score, from_snapshot: true } : null),
      gap_summary: gap ? {
        readiness_pct: gap.readiness_pct,
        critical: (gap.critical_skills || []).slice(0, 8),
        missing: (gap.missing_skills || []).slice(0, 10),
        matched: (gap.matched_skills || []).slice(0, 10),
      } : null,
      readiness_summary: readiness ? { overall: readiness.overall, tier: readiness.readiness_tier, dimensions: Object.fromEntries(Object.entries(readiness.dimensions || {}).map(([k, v]) => [k, v.value])) } : (application.snapshot?.interview_readiness ? { overall: application.snapshot.interview_readiness, from_snapshot: true } : null),
      links: application.links || {},
      rewrite_improvements_applied: application.snapshot?.rewrite_improvements_applied ?? null,
      roadmap: roadmapLatest ? { id: roadmapLatest.id, updated_at: roadmapLatest.updatedAt || roadmapLatest.createdAt } : null,
      interviews: interviewsWithScores,
      generated_at: new Date().toISOString(),
    }
  },

  // Build a compact snapshot to persist ON the application record so
  // analytics can be computed even after upstream engines change.
  //
  // ROUND 7 FIX: summary()'s ats_summary/readiness_summary deliberately fall
  // back to the ALREADY-PERSISTED application.snapshot value (tagged
  // `from_snapshot: true`) when there's no live linked source -- a
  // reasonable "best effort" default for a read-only display call. But
  // buildSnapshot() used to persist that same fallback value right back
  // into the snapshot it's building, which is circular: once a score was
  // cached, removing its link could never clear it, because the very call
  // meant to refresh the snapshot after the removal re-read its own old
  // value as the fallback and wrote it straight back. Found live via an
  // existing application whose ats_score stayed stuck at a stale number
  // after unlinking its (mismatched) ATS report. Persist only values
  // computed from a live, currently-linked source; a `from_snapshot`
  // result means "nothing live to compute from" and must persist as null,
  // not as a copy of the number it's replacing.
  async buildSnapshot({ userId, application }) {
    const s = await this.summary({ userId, application })
    return {
      ats_score: (s?.ats_summary && !s.ats_summary.from_snapshot) ? (s.ats_summary.score ?? null) : null,
      interview_readiness: (s?.readiness_summary && !s.readiness_summary.from_snapshot) ? (s.readiness_summary.overall ?? null) : null,
      career_readiness_pct: s?.gap_summary?.readiness_pct ?? null,
      critical_gaps: s?.gap_summary?.critical || [],
      matched_skills: s?.gap_summary?.matched || [],
      rewrite_improvements_applied: application.snapshot?.rewrite_improvements_applied || 0,
      snapshot_at: new Date().toISOString(),
    }
  },
}
