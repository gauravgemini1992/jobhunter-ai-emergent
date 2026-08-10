import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class CoverLetterService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  async generate({ userId, resumeId, jobDescription, company, geography = 'India', industry, tone = 'professional' }) {
    const resume = await repos.resume.findById(resumeId, userId); if (!resume) throw new Error('Resume not found')
    const cp = await repos.careerProfile.getForUser(userId)
    const p = this.ai.provider()
    const system = `You are JobHunter AI's Cover Letter Writer. Write personalized, unique, non-generic cover letters. NEVER fabricate experience, skills or metrics not present in the resume. Match tone to geography and industry conventions. Return JSON.`
    const user = `Resume Summary: ${(resume.analysis?.summary || '').slice(0, 400)}\nCandidate skills: ${(cp?.profile?.skills || []).slice(0, 20).join(', ')}\nYears: ${cp?.profile?.years_experience || '?'}\nCompany: ${company || 'the company'}\nGeography: ${geography}\nIndustry: ${industry || 'not specified'}\nJob Description: ${(jobDescription || '').slice(0, 2500)}\nTone: ${tone}\n\nReturn JSON:\n{\n  "subject": "email subject line",\n  "greeting": "Dear ...",\n  "opening": "1 paragraph, hooks the reader",\n  "body_paragraphs": ["paragraph 1", "paragraph 2"],\n  "closing": "1 sentence + sign-off",\n  "full_text": "complete letter as one string",\n  "word_count": number,\n  "tone_applied": string,\n  "why_this_works": ["3 bullets explaining the letter's strategic choices"]\n}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.5, userId, operation: 'cover_letter' })
  }
}
export const coverLetterService = new CoverLetterService()
