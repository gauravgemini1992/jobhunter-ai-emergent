// Career Intelligence Layer — the unified brain of JobHunter AI.
// Every module reads from here; every user event contributes back.
// Renamed from 'Success Probability' → 'Career Intelligence' (analytical, not predictive).
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class CareerIntelligenceService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /** Assemble the user's full Career Graph — the single source of truth. */
  async getCareerGraph(userId) {
    const [resumes, cp, atsList, apps, saved, coach] = await Promise.all([
      repos.resume.findByUser(userId, { limit: 5 }),
      repos.careerProfile.getForUser(userId),
      repos.ats.findByUser(userId, { limit: 3 }),
      repos.application.findByUser(userId, { limit: 50 }),
      repos.job.findByUser(userId, { filter: { saved: true }, limit: 20 }),
      repos.coach.findByUser(userId, { limit: 5 }),
    ])
    return {
      user_id: userId,
      latest_resume: resumes[0] || null,
      resume_count: resumes.length,
      career_profile: cp?.profile || null,
      latest_ats: atsList[0] || null,
      applications: apps,
      saved_jobs: saved,
      recent_conversations: coach.length,
      updated_at: new Date().toISOString(),
    }
  }

  /** Compute Career Intelligence Score with 8 sub-metrics. */
  async computeScore({ userId, targetRole, jobDescription }) {
    const g = await this.getCareerGraph(userId)
    if (!g.latest_resume) throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })
    const a = g.latest_resume.analysis || {}
    const ats = g.latest_ats?.overall_ats_score ?? a.ats_score ?? 60
    const cp = g.career_profile || {}

    const p = this.ai.provider()
    const system = `You are JobHunter AI's Career Intelligence engine. Analyse the user's ENTIRE career graph — never just the resume. Output STRICT JSON. Every sub-score must include confidence + reasoning + top_factors. Never present as guarantee.`
    const user = `CAREER GRAPH:\nLatest ATS: ${ats}%\nResumes uploaded: ${g.resume_count}\nApplications: ${g.applications.length} (funnel: ${g.applications.map(x => x.status).join(', ') || 'none'})\nSaved jobs: ${g.saved_jobs.length}\nSeniority: ${cp.seniority || '?'} · Years: ${cp.years_experience || '?'}\nSkills: ${(cp.skills || []).slice(0, 25).join(', ')}\nIndustries: ${(cp.industries || []).join(', ')}\nStrengths: ${(a.top_strengths || []).slice(0, 4).join('; ')}\nGaps: ${(a.missing_keywords || []).slice(0, 12).join(', ')}\nTarget role: ${targetRole || g.latest_resume.job_title || 'unspecified'}\n${jobDescription ? `JD: ${jobDescription.slice(0, 1500)}` : ''}\n\nReturn JSON:\n{\n  "overall_score": 0-100,\n  "one_line_verdict": string,\n  "sub_scores": {\n    "resume_quality":       {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "ats_readiness":        {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "interview_readiness":  {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "market_fit":           {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "skill_readiness":      {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "career_growth":        {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "leadership":           {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "recruiter_appeal":     {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]}\n  },\n  "biggest_lever": "the ONE change that would most improve overall score",\n  "tag_line": "3-4 word branding tag e.g. 'Strong · Interview-ready'"\n}`
    const raw = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.25, userId, operation: 'career_intelligence' })
    return {
      ...raw,
      target_role: targetRole || g.latest_resume.job_title,
      _meta: { model: p.defaultModel, provider: p.name, generated_at: new Date().toISOString(), disclaimer: 'Analytical assessment, not a guarantee.', graph_summary: { resumes: g.resume_count, applications: g.applications.length, saved: g.saved_jobs.length } },
    }
  }

  /** Proactive Copilot recommendations — what to do NEXT based on the graph. */
  async copilotRecommendations(userId) {
    const g = await this.getCareerGraph(userId)
    if (!g.latest_resume) return { recommendations: [{ title: 'Upload your resume to unlock everything', action: 'upload_resume', priority: 'high' }] }
    const p = this.ai.provider()
    const a = g.latest_resume.analysis || {}
    const system = `You are JobHunter AI's proactive Career Copilot. You already know the user—don't ask questions. Produce actionable, personalized next-actions. Output STRICT JSON.`
    const user = `Career context: ATS ${g.latest_ats?.overall_ats_score ?? a.ats_score ?? '?'}%, target: ${g.latest_resume.job_title || '?'}, apps: ${g.applications.length}, saved: ${g.saved_jobs.length}, missing skills: ${(a.missing_keywords || []).slice(0, 8).join(', ')}, strengths: ${(a.top_strengths || []).slice(0, 3).join('; ')}.\n\nReturn JSON:\n{\n  "greeting": "personalized greeting mentioning something specific from their career",\n  "insight": "1-sentence observation about their current state",\n  "recommendations": [{\n    "title": string,\n    "reason": "why this specific action, right now",\n    "action": "update_resume|find_courses|search_jobs|generate_cover_letter|improve_ats|research_company|schedule_interview_prep|apply_to_similar",\n    "priority": "high|medium|low",\n    "expected_impact": string\n  }],\n  "weekly_focus": "the ONE thing to focus on this week"\n}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.4, userId, operation: 'copilot_recommendations' })
  }

  /** AI Job Strategy — which companies/roles to apply to this week. */
  async jobStrategy(userId) {
    const g = await this.getCareerGraph(userId)
    if (!g.latest_resume) throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })
    const p = this.ai.provider()
    const cp = g.career_profile || {}
    const system = `You are JobHunter AI's Job Strategist. Suggest concrete companies to apply to THIS WEEK based on the user's real profile. Group by ATS-probability tier. Output JSON.`
    const user = `Target role: ${g.latest_resume.job_title}\nIndustries: ${(cp.industries || []).join(', ') || '?'}\nSkills: ${(cp.skills || []).slice(0, 15).join(', ')}\nLocation preference: ${cp.location || 'India'}\nATS: ${g.latest_ats?.overall_ats_score ?? '?'}%\n\nReturn JSON:\n{\n  "this_week": {\n    "high_probability": [{"company": string, "role_variant": string, "why": string, "ats_probability": 0-100}],\n    "stretch":          [{"company": string, "role_variant": string, "why": string, "ats_probability": 0-100}],\n    "safety_net":       [{"company": string, "role_variant": string, "why": string, "ats_probability": 0-100}]\n  },\n  "strategy_summary": "2 sentences on the week's strategy",\n  "next_week_prep": ["3 actions to prep for next week"]\n}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.5, userId, operation: 'job_strategy' })
  }

  /** Weekly Career Report — the Monday morning briefing. */
  async weeklyReport(userId) {
    const g = await this.getCareerGraph(userId)
    const weekAgo = new Date(Date.now() - 7 * 24 * 3600e3).toISOString()
    const recentApps = g.applications.filter(a => a.createdAt >= weekAgo)
    const recentResumes = (await repos.resume.findByUser(userId, { limit: 10 })).filter(r => r.createdAt >= weekAgo)
    const atsChange = g.latest_ats && recentResumes.length ? (g.latest_ats.overall_ats_score - (recentResumes[recentResumes.length - 1]?.analysis?.ats_score || g.latest_ats.overall_ats_score)) : 0

    const p = this.ai.provider()
    const a = g.latest_resume?.analysis || {}
    const system = `You are JobHunter AI's Weekly Career Report author. Warm but data-driven. Output JSON.`
    const user = `Week signals: new applications ${recentApps.length}, new resumes ${recentResumes.length}, ATS change ${atsChange > 0 ? '+' : ''}${atsChange}, saved jobs ${g.saved_jobs.length}, target role ${g.latest_resume?.job_title || '?'}, missing skills ${(a.missing_keywords || []).slice(0, 6).join(', ')}\n\nReturn JSON:\n{\n  "greeting": "warm personalized greeting",\n  "headline_stats": [\n    {"label": "Applications this week", "value": string, "trend": "up|down|flat"},\n    {"label": "ATS change", "value": string, "trend": "up|down|flat"},\n    {"label": "Skills to add", "value": string, "trend": "flat"}\n  ],\n  "wins": [strings],\n  "gaps": [strings],\n  "suggested_goal": string,\n  "recommended_actions": [{"title": string, "why": string}],\n  "motivation": "1 sentence closer"\n}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.5, userId, operation: 'weekly_report' })
  }
}
export const careerIntelligenceService = new CareerIntelligenceService()
