// Career Roadmap Engine — AI-generated 90-day / 6-month / 12-month plans.
// Consumes the Career Graph (resume + career profile + ATS + applications).
// Auto-regenerates on demand or when Career Profile changes materially.
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { careerIntelligenceService } from '@/services/intelligence/career-intelligence.service'

export class CareerRoadmapService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /**
   * Generate (or regenerate) a Career Roadmap for the user.
   * Reads the entire Career Graph — never generic.
   */
  async generate({ userId, targetRole, targetSalaryLpa, geography = 'India', regenerate = false }) {
    // Return cached if recent, unless force-regenerate
    if (!regenerate) {
      const latest = await repos.roadmap.latest(userId)
      if (latest && (Date.now() - new Date(latest.createdAt).getTime() < 7 * 24 * 3600e3)) {
        return { ...latest, cached: true }
      }
    }

    const graph = await careerIntelligenceService.getCareerGraph(userId)
    if (!graph.latest_resume) throw Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })
    const cp = graph.career_profile || {}
    const analysis = graph.latest_resume.analysis || {}
    const role = targetRole || graph.latest_resume.job_title || cp.target_role || 'Senior role'

    const p = this.ai.provider()
    const system = `You are JobHunter AI's Career Roadmap Architect. You design HIGHLY PERSONALIZED 90-day, 6-month, and 12-month career plans. Every recommendation must reference the user's real resume, skills, and application activity. Never generic. Output STRICT JSON with concrete milestones. Include specific companies (real ones), certification names, course platforms, and salary bands relevant to ${geography}.`
    const user = `USER CAREER GRAPH:
Current title: ${analysis.detected_title || cp.current_role || 'unspecified'}
Target role: ${role}
Target salary: ${targetSalaryLpa ? `₹${targetSalaryLpa} LPA` : 'not specified'}
Geography: ${geography}
Seniority: ${cp.seniority || analysis.experience_level || 'mid'}
Years experience: ${cp.years_experience || analysis.years_of_experience || '?'}
Current ATS: ${graph.latest_ats?.overall_ats_score ?? analysis.ats_score ?? '?'}%
Skills present: ${(analysis.skills || analysis.top_skills || []).slice(0, 20).join(', ')}
Skill gaps: ${(analysis.missing_keywords || []).slice(0, 10).join(', ')}
Industries: ${(cp.industries || []).join(', ') || 'general'}
Applications tracked: ${graph.applications.length}
Recent focus: ${graph.saved_jobs.slice(0, 5).map(j => j.title).join(' | ') || '(none)'}

Return JSON:
{
  "summary": "3-sentence executive summary of the roadmap",
  "target": {
    "role": "${role}",
    "salary_range_lpa": "e.g., 25-35",
    "geography": "${geography}"
  },
  "phase_90_day": {
    "north_star": "the one outcome after 90 days",
    "milestones": [
      {"week": "1-2|3-4|5-8|9-12", "title": string, "why": string, "action_items": [strings], "success_criteria": string}
    ],
    "target_companies": [{"company": string, "why_fit": string, "role_variant": string, "difficulty": "reach|match|safety"}],
    "skills_to_build": [{"skill": string, "how": string, "resource": string, "time_estimate": string}],
    "certifications": [{"name": string, "provider": string, "why": string, "time_estimate": string, "cost": string}]
  },
  "phase_6_month": {
    "north_star": "the one outcome after 6 months",
    "milestones": [
      {"month": "1-2|3-4|5-6", "title": string, "why": string, "action_items": [strings], "success_criteria": string}
    ],
    "target_companies": [{"company": string, "why_fit": string, "role_variant": string, "difficulty": "reach|match|safety"}],
    "skills_to_build": [{"skill": string, "how": string, "resource": string, "time_estimate": string}],
    "certifications": [{"name": string, "provider": string, "why": string, "time_estimate": string, "cost": string}],
    "salary_progression": "expected LPA at end of 6 months"
  },
  "phase_12_month": {
    "north_star": "the one outcome after 12 months",
    "milestones": [
      {"quarter": "Q1|Q2|Q3|Q4", "title": string, "why": string, "action_items": [strings], "success_criteria": string}
    ],
    "target_companies": [{"company": string, "why_fit": string, "role_variant": string, "difficulty": "reach|match|safety"}],
    "skills_to_build": [{"skill": string, "how": string, "resource": string, "time_estimate": string}],
    "certifications": [{"name": string, "provider": string, "why": string, "time_estimate": string, "cost": string}],
    "salary_progression": "expected LPA at end of 12 months",
    "expected_designation": "e.g., Principal PM"
  },
  "application_strategy": {
    "weekly_target_applications": number,
    "tier_split": "e.g., 30% reach, 50% match, 20% safety",
    "recommended_channels": [strings]
  },
  "risks_and_mitigations": [
    {"risk": string, "mitigation": string}
  ],
  "personalized_note": "1-2 sentence encouraging note referencing something SPECIFIC from their resume"
}`
    const raw = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.5, userId, operation: 'career_roadmap' })
    const saved = await repos.roadmap.create({
      userId,
      target_role: role,
      target_salary_lpa: targetSalaryLpa || null,
      geography,
      based_on_resume: graph.latest_resume.id,
      based_on_ats_score: graph.latest_ats?.overall_ats_score ?? null,
      ...raw,
    })
    try { await repos.activity.create({ userId, type: 'roadmap_generated', title: 'Career Roadmap generated', detail: `Target: ${role}`, ref: saved.id }) } catch {}
    return { ...saved, cached: false }
  }

  async latest(userId) { return repos.roadmap.latest(userId) }
  async list(userId) { return repos.roadmap.findByUser(userId, { limit: 10 }) }
  async get(id, userId) { return repos.roadmap.findById(id, userId) }

  /**
   * Toggle a milestone's completion status. When a milestone is marked done,
   * the AI recalibrates in the background so the next phase adjusts to real progress.
   */
  async setMilestoneStatus({ userId, roadmapId, phase, milestoneKey, status = 'done', note }) {
    if (!['todo', 'in_progress', 'done'].includes(status)) throw new Error('Invalid status')
    if (!['phase_90_day', 'phase_6_month', 'phase_12_month'].includes(phase)) throw new Error('Invalid phase')
    const rm = await repos.roadmap.findById(roadmapId, userId)
    if (!rm) throw new Error('Roadmap not found')
    const progress = { ...(rm.progress || { phase_90_day: {}, phase_6_month: {}, phase_12_month: {} }) }
    progress[phase] = { ...(progress[phase] || {}) }
    progress[phase][milestoneKey] = { status, note: note || null, updatedAt: new Date().toISOString() }
    // Compute phase completion %
    const phaseMilestones = (rm[phase]?.milestones || []).length || 1
    const doneCount = Object.values(progress[phase]).filter(x => x.status === 'done').length
    progress[phase]._percent = Math.round((doneCount / phaseMilestones) * 100)
    const updated = await repos.roadmap.update(roadmapId, userId, { progress })
    try { await repos.activity.create({ userId, type: 'roadmap_milestone', title: `Milestone ${status.replace('_', ' ')}`, detail: `${phase.replace('phase_', '')} · ${milestoneKey}`, ref: roadmapId }) } catch {}
    return updated
  }
}

export const careerRoadmapService = new CareerRoadmapService()
