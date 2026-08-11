import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { semanticAtsService } from './semantic.service'

export class AtsService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /** Deep ATS analysis — combines rule-based checks + AI reasoning + semantic understanding. */
  async analyze({ userId, resumeId, jobDescription }) {
    const resume = await repos.resume.findById(resumeId, userId)
    if (!resume) throw new Error('Resume not found')
    const resumeText = resume.resume_text || ''
    const resumeAnalysis = resume.analysis || {}
    const currentTitle = resumeAnalysis.detected_title || resumeAnalysis.current_role || null
    const resumeSkills = resumeAnalysis.skills || resumeAnalysis.top_skills || []

    // Rule-based signals
    const rule = this._ruleBasedSignals(resumeText)

    // Semantic analysis — role equivalency + skill similarity
    const semantic = await semanticAtsService.analyze({
      resumeText,
      resumeSkills,
      jobTitle: resume.job_title || '',
      jobDescription: jobDescription || '',
      currentTitle,
    }).catch(e => ({ error: e.message, semantic_ats_score: null }))

    // AI deep analysis
    const p = this.ai.provider()
    const system = `You are JobHunter AI's ATS Intelligence Engine — the most advanced resume analyzer on the market. You now have SEMANTIC UNDERSTANDING built in via embedding-powered role equivalency and skill similarity. Combine rule-based analysis, AI reasoning, semantic role/skill matching, resume structure analysis, and recruiter perspective. Return STRICT JSON. Every recommendation must include why it matters, its impact on ATS, how to improve it, and a suggested rewrite when applicable. Never fabricate. When the semantic layer says a skill is 'related but not equivalent', explain the transferable value.`
    const user = `RESUME TEXT:\n${resumeText.slice(0, 14000)}\n\nTARGET ROLE: ${resume.job_title || 'not specified'}\n${jobDescription ? `\nJOB DESCRIPTION:\n${jobDescription.slice(0, 4000)}` : ''}\n\nRULE-BASED SIGNALS (raw):\n${JSON.stringify(rule)}\n\nSEMANTIC LAYER (embedding-based):\n${JSON.stringify(semantic).slice(0, 3000)}\n\nUse the semantic layer to identify TRANSFERABLE experience, ROLE EQUIVALENCE (even when titles differ), and TRUE skill gaps (not just missing keywords).\n\nReturn JSON EXACTLY:\n{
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
      semantic,
      ...ai,
      // Blend AI ats score with semantic score (70/30) for a more contextual composite
      overall_ats_score: semantic?.semantic_ats_score
        ? Math.round((ai.overall_ats_score || 0) * 0.7 + semantic.semantic_ats_score * 0.3)
        : ai.overall_ats_score,
      provider: this.ai.provider().name,
    }
    const saved = await repos.ats.create(report)
    try { await repos.activity.create({ userId, type: 'ats_report_generated', title: 'ATS report generated', detail: `Score ${ai.overall_ats_score}%`, ref: saved.id }) } catch {}
    try {
      const { notificationsService } = await import('@/services/notifications/notifications.service')
      await notificationsService.push({
        userId,
        type: 'ats_ready',
        title: 'ATS report ready',
        body: `Your resume scored ${report.overall_ats_score}% against ${resume.job_title || 'your target role'}. Tap to review.`,
        url: `/ats?report=${saved.id}`,
        dedupeKey: `ats:${saved.id}`,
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
