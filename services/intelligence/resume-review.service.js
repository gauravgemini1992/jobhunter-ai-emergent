// Enhance resume analysis to full 12-dimension review.
import { aiService, AIService } from '@/services/ai/ai.service'

export class ResumeReviewService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  async fullReview({ userId, resumeText, jobTitle }) {
    const p = this.ai.provider()
    const system = `You are JobHunter AI's Resume Reviewer — a Fortune-100 recruiter with 20+ years hiring experience. Provide a COMPLETE 12-dimension review, not just parsing. Every recommendation must include why, impact, suggested_rewrite (when applicable), and expected_ats_improvement (0-15 points). Never fabricate facts.`
    const user = `Review this resume against target role: ${jobTitle || 'General'}.\n\nRESUME:\n${(resumeText || '').slice(0, 14000)}\n\nReturn STRICT JSON:\n{\n  "dimensions": {\n    "readability":            {"score": 0-100, "assessment": string, "issues": [strings]},\n    "flow":                   {"score": 0-100, "assessment": string, "issues": [strings]},\n    "career_progression":     {"score": 0-100, "assessment": string, "issues": [strings]},\n    "achievement_quality":    {"score": 0-100, "assessment": string, "issues": [strings]},\n    "leadership_indicators":  {"score": 0-100, "assessment": string, "examples_found": [strings]},\n    "quantification":         {"score": 0-100, "assessment": string, "quantified_count": number},\n    "technical_depth":        {"score": 0-100, "assessment": string, "strong_areas": [strings], "gaps": [strings]},\n    "business_impact":        {"score": 0-100, "assessment": string, "examples_found": [strings]},\n    "industry_alignment":     {"score": 0-100, "assessment": string},\n    "seniority":              {"level": "junior|mid|senior|lead|principal|executive", "consistency_score": 0-100, "assessment": string},\n    "uniqueness":             {"score": 0-100, "assessment": string, "differentiators": [strings]},\n    "recruiter_readability":  {"score": 0-100, "assessment": string, "6_second_verdict": string}\n  },\n  "overall_review_score": 0-100,\n  "top_5_recommendations": [{\n    "title": string, "why": string, "impact": string,\n    "suggested_rewrite": string|null,\n    "expected_ats_improvement": 0-15,\n    "priority": "high|medium|low",\n    "section": string|null\n  }],\n  "one_line_verdict": string\n}`
    const raw = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.3, userId, operation: 'resume_review' })
    return {
      ...raw,
      _meta: { model: p.defaultModel, provider: p.name, generated_at: new Date().toISOString(), disclaimer: 'AI-generated review. Judgement combines heuristics with recruiter-persona reasoning.' },
    }
  }
}
export const resumeReviewService = new ResumeReviewService()
