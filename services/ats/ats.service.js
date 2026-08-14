// v3.1.2 — ATS orchestrator. Delegates to the modular Resume Intelligence
// Engine under services/ats/engine/*. The AI service is only used inside the
// engine's narrator; all numeric scores are deterministic.
//
// Backward compatibility: response payload keeps every legacy top-level field
// (overall_ats_score, scores.{...}, matched_keywords, missing_skills, strengths,
// weaknesses, immediate_improvements, executive_summary, recruiter_perspective,
// rule_signals, semantic, provider) so existing frontend code keeps rendering.
import { repos } from '@/repositories'
import { semanticAtsService } from './semantic.service'
import { analyzeResume } from './engine/engine.js'
import { ENGINE_VERSION, ENGINE_NAME } from './engine/version.js'
import { purgeCache } from './engine/cache.js'

export class AtsService {
  /** Full deterministic + narrative resume analysis. */
  async analyze({ userId, resumeId, jobDescription, useCache = true }) {
    const resume = await repos.resume.findById(resumeId, userId)
    if (!resume) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
    const resumeText = resume.resume_text || ''
    if (!resumeText.trim()) { const e = new Error('Resume text is empty'); e.code = 'RESUME_EMPTY'; throw e }
    const analysis = resume.analysis || {}
    const resumeMeta = {
      job_title: resume.job_title || null,
      detected_title: analysis.detected_title || analysis.current_role || null,
      skills: analysis.skills || analysis.top_skills || [],
    }

    // Optional semantic layer runs in parallel (never blocks the main engine).
    const semanticPromise = semanticAtsService.analyze({
      resumeText,
      resumeSkills: resumeMeta.skills,
      jobTitle: resume.job_title || '',
      jobDescription: jobDescription || '',
      currentTitle: resumeMeta.detected_title,
    }).catch(e => ({ error: e.message, semantic_ats_score: null }))

    const engineReport = await analyzeResume({ userId, resumeId, resumeText, jobDescription, resumeMeta, useCache })
    const semantic = await semanticPromise

    // Blend semantic score at 30% weight if we successfully computed one AND we have a JD.
    let overall = engineReport.overall_ats_score
    if (jobDescription && semantic?.semantic_ats_score) {
      overall = Math.round(overall * 0.7 + semantic.semantic_ats_score * 0.3)
    }

    const report = {
      ...engineReport,
      overall_ats_score: overall,
      semantic,
    }

    // Persist. Repos handle ObjectId → uuid mapping.
    const saved = await repos.ats.create(report)
    try { await repos.activity.create({ userId, type: 'ats_report_generated', title: 'ATS report generated', detail: `Score ${overall}%`, ref: saved.id }) } catch {}
    try {
      const { notificationsService } = await import('@/services/notifications/notifications.service')
      await notificationsService.push({
        userId, type: 'ats_ready', title: 'ATS report ready',
        body: `Your resume scored ${overall}% against ${resume.job_title || 'your target role'}. Tap to review.`,
        url: `/ats?report=${saved.id}`, dedupeKey: `ats:${saved.id}`,
      })
    } catch {}
    return saved
  }

  async list(userId) { return repos.ats.findByUser(userId, { limit: 30 }) }
  async get(id, userId) { return repos.ats.findById(id, userId) }

  /** Standalone semantic role match — for role equivalency lookups. */
  async semanticRoleMatch({ candidateTitle, targetTitle }) {
    return semanticAtsService.matchRole(candidateTitle, targetTitle)
  }

  /** Standalone semantic skill diff — used by the UI to explain match/gap. */
  async semanticSkillDiff({ userId, resumeId, jobDescription }) {
    const resume = await repos.resume.findById(resumeId, userId)
    if (!resume) throw new Error('Resume not found')
    const analysis = resume.analysis || {}
    return semanticAtsService.matchSkills({
      resumeSkills: analysis.skills || analysis.top_skills || [],
      resumeText: resume.resume_text || '',
      jdSkills: semanticAtsService._extractJdSkills(jobDescription || ''),
    })
  }

  /** Focused sub-reports (backed by the same engine output — never recomputed). */
  async keywordReport(id, userId) {
    const r = await this.get(id, userId); if (!r) return null
    return { engine_version: r.engine_version, keyword_intelligence: r.keyword_intelligence, matched_keywords: r.matched_keywords, missing_keywords: r.missing_keywords }
  }
  async skillReport(id, userId) {
    const r = await this.get(id, userId); if (!r) return null
    return { engine_version: r.engine_version, skill_intelligence: r.skill_intelligence, missing_skills: r.missing_skills }
  }
  async recruiterReport(id, userId) {
    const r = await this.get(id, userId); if (!r) return null
    return { engine_version: r.engine_version, recruiter_insights: r.recruiter_insights, executive_summary: r.executive_summary, recruiter_perspective: r.recruiter_perspective }
  }
  async formattingReport(id, userId) {
    const r = await this.get(id, userId); if (!r) return null
    return { engine_version: r.engine_version, formatting_analysis: r.formatting_analysis, grammar_analysis: r.grammar_analysis, readability_analysis: r.readability_analysis }
  }
  async detailedReport(id, userId) {
    const r = await this.get(id, userId); if (!r) return null
    return {
      engine_version: r.engine_version, detailed_scores: r.detailed_scores, score_map: r.score_map, score_breakdown: r.score_breakdown,
      sections: r.sections, priority_fixes: r.priority_fixes, visual_analytics: r.visual_analytics, metadata: r.metadata,
    }
  }

  // Admin: version/observability + cache invalidation.
  info() { return { engine_version: ENGINE_VERSION, engine_name: ENGINE_NAME } }
  async purgeStaleCache() { return purgeCache({ olderThanEngineVersion: ENGINE_VERSION }) }
}
export const atsService = new AtsService()
