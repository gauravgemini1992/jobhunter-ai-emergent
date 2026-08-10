// FLAGSHIP: Career Success Probability Engine
// Combines resume analysis + ATS scores + career profile + role fit into 6 probabilistic predictions.
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class SuccessProbabilityService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  async compute({ userId, resumeId, targetRole, jobDescription }) {
    const resume = await repos.resume.findById(resumeId, userId); if (!resume) throw new Error('Resume not found')
    const cp = await repos.careerProfile.getForUser(userId)
    const [latestAts] = await repos.ats.findByUser(userId, { limit: 1 })

    // ---- Rule-based signals ----
    const a = resume.analysis || {}; const ats = latestAts?.overall_ats_score ?? a.ats_score ?? 60
    const resumeStrength = Math.round((a.resume_health_score ?? 60) * 0.4 + ats * 0.6)
    const skillReadiness = this._skillReadiness(cp?.profile, targetRole, jobDescription)
    const marketComp = ats >= 85 && (cp?.profile?.years_experience || 0) >= 3 ? 'high' : ats >= 70 ? 'medium' : 'low'

    // ---- AI reasoning: probabilistic assessments with justification ----
    const p = this.ai.provider()
    const system = `You are JobHunter AI's Success Probability Engine. Output STRICT JSON. Every prediction is PROBABILISTIC — never present as certainty. Include confidence + reasoning + top 3 factors that influenced each estimate. Base estimates on data provided; be conservative when data is missing.`
    const user = `RESUME SUMMARY: ATS ${ats}%, health ${a.resume_health_score ?? '?'}%, years ${cp?.profile?.years_experience ?? '?'}, seniority ${cp?.profile?.seniority || '?'}.\nSTRENGTHS: ${(a.top_strengths || []).slice(0, 4).join('; ')}\nISSUES: ${(a.critical_issues || []).slice(0, 4).join('; ')}\nMATCHED: ${(a.matched_keywords || []).slice(0, 15).join(', ')}\nMISSING: ${(a.missing_keywords || []).slice(0, 15).join(', ')}\nSKILLS: ${(cp?.profile?.skills || []).slice(0, 20).join(', ')}\nTARGET ROLE: ${targetRole || resume.job_title || 'unspecified'}\n${jobDescription ? `JD: ${jobDescription.slice(0, 2000)}` : ''}\n\nReturn JSON:\n{\n  "predictions": {\n    "resume_strength":       {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "ats_probability":       {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "interview_probability": {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "offer_probability":     {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]},\n    "skill_readiness":       {"value": 0-100, "confidence": 0-1, "reasoning": string, "top_factors": [strings]}\n  },\n  "market_competitiveness": "high|medium|low",\n  "market_reasoning": string,\n  "biggest_lever": "the ONE thing that would most improve their probability",\n  "disclaimer": "These are probabilistic estimates, not guarantees."
}`
    const ai = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.25, userId, operation: 'success_probability' })

    // Blend rule-based & AI: use AI's structured output but sanity-clamp with rules
    const preds = ai.predictions || {}
    if (preds.resume_strength) preds.resume_strength.value = Math.round((preds.resume_strength.value * 0.5) + (resumeStrength * 0.5))
    if (preds.skill_readiness) preds.skill_readiness.value = Math.round((preds.skill_readiness.value * 0.4) + (skillReadiness * 0.6))

    return {
      resumeId, userId,
      target_role: targetRole || resume.job_title,
      predictions: preds,
      market_competitiveness: ai.market_competitiveness || marketComp,
      market_reasoning: ai.market_reasoning,
      biggest_lever: ai.biggest_lever,
      disclaimer: ai.disclaimer || 'These are probabilistic estimates, not guarantees.',
      _meta: { model: p.defaultModel, provider: p.name, generated_at: new Date().toISOString(), rule_signals: { resume_strength_raw: resumeStrength, skill_readiness_raw: skillReadiness, market_raw: marketComp } },
    }
  }

  _skillReadiness(profile, targetRole, jd) {
    if (!profile) return 50
    const skills = (profile.skills || []).map(s => s.toLowerCase())
    const tech = (profile.technologies || []).map(s => s.toLowerCase())
    const all = new Set([...skills, ...tech])
    const hay = `${targetRole || ''} ${jd || ''}`.toLowerCase()
    if (!hay.trim() || !all.size) return 60
    let hits = 0; for (const s of all) if (s && hay.includes(s)) hits++
    return Math.min(98, Math.round(40 + (hits / Math.max(all.size / 3, 1)) * 55))
  }
}
export const successProbabilityService = new SuccessProbabilityService()
