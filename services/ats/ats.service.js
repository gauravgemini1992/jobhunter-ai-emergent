import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class AtsService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /** Deep ATS analysis — combines rule-based checks + AI reasoning. */
  async analyze({ userId, resumeId, jobDescription }) {
    const resume = await repos.resume.findById(resumeId, userId)
    if (!resume) throw new Error('Resume not found')
    const resumeText = resume.resume_text || ''

    // Rule-based signals
    const rule = this._ruleBasedSignals(resumeText)

    // AI deep analysis
    const p = this.ai.provider()
    const system = `You are JobHunter AI's ATS Intelligence Engine — the most advanced resume analyzer on the market. Combine rule-based analysis, AI reasoning, semantic understanding, resume structure analysis, and recruiter perspective. Return STRICT JSON. Every recommendation must include why it matters, its impact on ATS, how to improve it, and a suggested rewrite when applicable. Never fabricate.`
    const user = `RESUME TEXT:\n${resumeText.slice(0, 14000)}\n\nTARGET ROLE: ${resume.job_title || 'not specified'}\n${jobDescription ? `\nJOB DESCRIPTION:\n${jobDescription.slice(0, 4000)}` : ''}\n\nRULE-BASED SIGNALS (raw):\n${JSON.stringify(rule)}\n\nReturn JSON EXACTLY:\n{
  "overall_ats_score": 0-100,
  "scores": {
    "formatting": 0-100,
    "keyword_match": 0-100,
    "grammar": 0-100,
    "readability": 0-100,
    "section_completeness": 0-100,
    "achievements": 0-100,
    "action_verbs": 0-100,
    "keyword_density": 0-100,
    "recruiter_readability": 0-100,
    "industry_match": 0-100,
    "experience_relevance": 0-100
  },
  "matched_keywords": [strings],
  "missing_keywords": [strings],
  "missing_skills": [{"item":string,"why_matters":string,"impact":"high|medium|low"}],
  "missing_certifications": [{"item":string,"why_matters":string,"impact":"high|medium|low"}],
  "missing_tools": [{"item":string,"why_matters":string,"impact":"high|medium|low"}],
  "missing_technologies": [{"item":string,"why_matters":string,"impact":"high|medium|low"}],
  "strengths": [strings],
  "weaknesses": [strings],
  "career_risks": [strings],
  "immediate_improvements": [{"title":string,"why_matters":string,"impact":string,"how_to_improve":string,"example_rewrite":string|null,"section":string|null,"priority":"high|medium|low"}],
  "long_term_improvements": [{"title":string,"why_matters":string,"impact":string,"how_to_improve":string,"priority":"high|medium|low"}],
  "recruiter_perspective": "3-4 sentence honest recruiter take",
  "executive_summary": "2-3 sentence overall verdict"
}`
    const ai = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.25 })

    const report = {
      userId, resumeId,
      job_description: jobDescription || null,
      rule_signals: rule,
      ...ai,
      provider: this.ai.provider().name,
    }
    const saved = await repos.ats.create(report)
    try { await repos.activity.create({ userId, type: 'ats_report_generated', title: 'ATS report generated', detail: `Score ${ai.overall_ats_score}%`, ref: saved.id }) } catch {}
    return saved
  }

  async list(userId) { return repos.ats.findByUser(userId, { limit: 30 }) }
  async get(id, userId) { return repos.ats.findById(id, userId) }

  _ruleBasedSignals(text) {
    const lower = text.toLowerCase()
    const words = text.split(/\s+/).filter(Boolean)
    const wordCount = words.length
    const bulletMarkers = (text.match(/[\u2022\-\*]\s/g) || []).length
    const hasEmail = /[\w.-]+@[\w-]+\.[\w.-]+/.test(text)
    const hasPhone = /\+?\d[\d\s\-().]{7,}/.test(text)
    const hasLinkedIn = /linkedin\.com/i.test(text)
    const actionVerbs = ['led','built','designed','implemented','architected','launched','delivered','optimized','automated','shipped','owned','drove','scaled','improved','reduced','increased','managed','mentored','created','developed']
    const actionVerbCount = actionVerbs.reduce((sum, v) => sum + (lower.match(new RegExp(`\\b${v}\\b`, 'g'))?.length || 0), 0)
    const numbers = (text.match(/\b\d+([.,]\d+)?%?\b/g) || []).length
    const sections = { experience: /experience|employment|work history/i.test(text), education: /education|academic/i.test(text), skills: /skills|technical proficien/i.test(text), summary: /summary|profile|objective/i.test(text), projects: /projects/i.test(text), certifications: /certifications?/i.test(text) }
    return { word_count: wordCount, bullet_count: bulletMarkers, has_email: hasEmail, has_phone: hasPhone, has_linkedin: hasLinkedIn, action_verb_count: actionVerbCount, quantified_count: numbers, sections_detected: sections }
  }
}
export const atsService = new AtsService()
