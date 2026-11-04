// Company Match Engine — the flagship differentiator.
// Computes per-user match against a company with 14 dimensions.
// Cached per (userId, companySlug). Auto-invalidates on resume/profile change.
import { aiService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { CompanyMatchMongoRepository } from '@/repositories/mongo/company-match.mongo.repo'
import { findCompany } from '@/services/seo/taxonomy'

function toStr(v) { if (v == null) return ''; if (typeof v === 'string') return v; if (Array.isArray(v)) return v.map(toStr).join(', '); if (typeof v === 'object') return v.text || JSON.stringify(v); return String(v) }
function toNum(v, def = 0) { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : def }
function arrOfStr(v, n = 12) { if (!Array.isArray(v)) return []; return v.slice(0, n).map(toStr).filter(Boolean) }

class CompanyMatchService {
  repo = new CompanyMatchMongoRepository()

  // `computeAllowed: false` is the "show me what is already stored" question: a match worked out before for the same resume and profile is
  // returned, and otherwise `{ needs_compute: true }` comes back WITHOUT any AI call (the caller decides whether a new match may be made,
  // see the plan check on GET /company/:slug/match).
  async getOrCompute({ userId, companySlug, force = false, computeAllowed = true }) {
    if (!userId || !companySlug) return null
    const company = findCompany(companySlug); if (!company) return null
    const [latestResume, careerProfile] = await Promise.all([
      repos.resume.findByUser(userId, { limit: 1 }),
      repos.careerProfile.getForUser(userId),
    ])
    const resume = latestResume?.[0]
    if (!resume) return { needs_resume: true, company }

    const resumeVersion = resume.updatedAt || resume.createdAt
    const profileVersion = careerProfile?.updatedAt || careerProfile?.createdAt || null
    if (!force) {
      const cached = await this.repo.findMatch(userId, companySlug)
      if (cached && cached.resumeVersion === resumeVersion && cached.profileVersion === profileVersion) {
        return { ...cached.match, company, cache: 'hit', calculatedAt: cached.calculatedAt }
      }
    }
    if (!computeAllowed) return { needs_compute: true, company }

    const match = await this._compute({ company, resume, careerProfile })
    await this.repo.saveMatch({ userId, companySlug, resumeVersion, profileVersion, match })
    return { ...match, company, cache: 'miss', calculatedAt: new Date().toISOString() }
  }

  async _compute({ company, resume, careerProfile }) {
    const p = aiService.provider()
    const analysis = resume.analysis || {}
    const cp = careerProfile?.profile || {}
    const system = `You are Not Cooked Jobs' Company Match Engine. Analyse how well a candidate matches a specific company across 14 dimensions. Return STRICT JSON with numeric scores 0-100 for the score fields. Never invent confidential company data. Always cite that this is an AI estimate. Focus on actionable output.`
    const user = `COMPANY: ${company.name} (${company.hq}, ${company.industry})

CANDIDATE RESUME EXTRACT:
title: ${analysis.detected_title || cp.target_role || 'unknown'}
years_experience: ${cp.years_experience || 'unknown'}
skills: ${(analysis.skills || cp.skills || []).slice(0, 30).join(', ')}
industries: ${(cp.industries || []).join(', ')}
recommended_roles: ${(analysis.recommended_roles || []).slice(0, 5).join(', ')}
ats_score: ${analysis.ats_score || 'unknown'}
resume_health: ${analysis.resume_health_score || 'unknown'}

Return JSON EXACTLY:
{
  "overall_match": 0-100,
  "scores": {
    "ats_compatibility": 0-100,
    "skills_match": 0-100,
    "experience_match": 0-100,
    "industry_match": 0-100,
    "culture_fit": 0-100,
    "growth_potential": 0-100,
    "interview_readiness": 0-100
  },
  "confidence": 0-100,
  "opportunity": {
    "expected_interview_chance": 0-100,
    "expected_offer_chance": 0-100,
    "competition_level": "low|medium|high|very_high",
    "estimated_salary_range": "e.g. ₹20-30 LPA or $150k-200k",
    "recommended_next_action": "1-sentence action",
    "top_3_improvements": [three concrete actions with 1-line each]
  },
  "missing_skills": [6-10 skills the candidate should add],
  "resume_improvements": [6-8 specific edits the candidate should make on their resume for ${company.name}],
  "certifications_recommended": [4-6 items — {"name":"...","why":"..."}],
  "why_this_fits": "3-4 sentence summary of why this candidate could win at ${company.name}",
  "ai_reasoning": "4-6 sentence explanation of how the score was computed",
  "disclaimer": "1-sentence AI disclaimer"
}`
    const raw = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.2, userId: 'match-engine', operation: 'company_match' })

    return {
      overall_match: toNum(raw.overall_match, 50),
      scores: {
        ats_compatibility: toNum(raw.scores?.ats_compatibility),
        skills_match: toNum(raw.scores?.skills_match),
        experience_match: toNum(raw.scores?.experience_match),
        industry_match: toNum(raw.scores?.industry_match),
        culture_fit: toNum(raw.scores?.culture_fit),
        growth_potential: toNum(raw.scores?.growth_potential),
        interview_readiness: toNum(raw.scores?.interview_readiness),
      },
      confidence: toNum(raw.confidence, 70),
      opportunity: {
        expected_interview_chance: toNum(raw.opportunity?.expected_interview_chance),
        expected_offer_chance: toNum(raw.opportunity?.expected_offer_chance),
        competition_level: ['low','medium','high','very_high'].includes(raw.opportunity?.competition_level) ? raw.opportunity.competition_level : 'medium',
        estimated_salary_range: toStr(raw.opportunity?.estimated_salary_range),
        recommended_next_action: toStr(raw.opportunity?.recommended_next_action),
        top_3_improvements: arrOfStr(raw.opportunity?.top_3_improvements, 3),
      },
      missing_skills: arrOfStr(raw.missing_skills, 12),
      resume_improvements: arrOfStr(raw.resume_improvements, 12),
      certifications_recommended: (Array.isArray(raw.certifications_recommended) ? raw.certifications_recommended : []).slice(0, 8).map(c => ({ name: toStr(c.name), why: toStr(c.why) })),
      why_this_fits: toStr(raw.why_this_fits),
      ai_reasoning: toStr(raw.ai_reasoning),
      disclaimer: toStr(raw.disclaimer) || 'This is an AI-generated estimate based on your resume and public information. Verify before making career decisions.',
    }
  }

  async invalidateForUser(userId) { return this.repo.invalidateForUser(userId) }
}

export const companyMatchService = new CompanyMatchService()
