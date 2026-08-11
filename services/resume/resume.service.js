import { extractResumeText } from './parser.js'
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { encryptText, decryptText } from '@/services/security/encryption'

export class ResumeService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  async uploadAndAnalyze({ userId, file, jobTitle, jobDescription }) {
    if (!userId) throw new Error('userId required')
    if (!file) throw new Error('file required')

    const { text: resumeText, pages, format } = await extractResumeText(file)
    if (!resumeText || resumeText.length < 50) {
      const err = new Error('Could not extract enough text. Please upload a text-based PDF/DOCX (not a scanned image).')
      err.code = 'PDF_TEXT_TOO_SHORT'
      throw err
    }

    const raw = await this.ai.analyzeResume({ resumeText, jobTitle, jobDescription })

    const saved = await repos.resume.create({
      userId,
      file_name: file.name || 'resume',
      file_size: file.size || 0,
      file_format: format,
      pages,
      job_title: jobTitle || null,
      job_description: jobDescription || null,
      resume_text: encryptText(resumeText), // AES-256-GCM at rest when RESUME_ENCRYPTION_KEY set
      analysis: raw,
      provider: this.ai.provider().name,
    })

    // Extract Career Profile in parallel (fire-and-forget for speed)
    this._extractCareerProfileAsync(userId, resumeText).catch(() => {})

    try { await repos.activity.create({ userId, type: 'resume_uploaded', title: 'Resume analyzed', detail: `${saved.file_name} · ATS ${raw.ats_score ?? '—'}%`, ref: saved.id }) } catch {}
    // Invalidate any cached company match scores \u2014 resume changed.
    try {
      const { companyMatchService } = await import('@/services/company/company-match.service')
      await companyMatchService.invalidateForUser(userId)
    } catch {}
    try {
      const { notificationsService } = await import('@/services/notifications/notifications.service')
      await notificationsService.push({
        userId,
        type: 'resume_optimized',
        title: 'Resume analysis is ready',
        body: `${saved.file_name} · ATS score ${raw.ats_score ?? '—'}%. Open your resume dashboard for improvements.`,
        url: '/resume',
        dedupeKey: `resume:${saved.id}`,
      })
    } catch {}
    return saved
  }

  async _extractCareerProfileAsync(userId, resumeText) {
    const p = this.ai.provider()
    const system = `Extract a STRUCTURED career profile from the resume. Return STRICT JSON. Do NOT invent facts. If a field is missing, use null or [].`
    const user = `RESUME:\n${resumeText.slice(0, 14000)}\n\nReturn JSON:\n{
  "full_name": string|null, "headline": string|null, "email": string|null, "phone": string|null, "location": string|null, "linkedin": string|null, "website": string|null,
  "summary": string|null,
  "seniority": "junior|mid|senior|lead|principal|executive"|null,
  "years_experience": number|null,
  "industries": [strings],
  "skills": [strings],
  "technologies": [strings],
  "tools": [strings],
  "languages": [strings],
  "experience": [{"company":string,"title":string,"start":string,"end":string,"location":string|null,"bullets":[strings]}],
  "education": [{"school":string,"degree":string,"field":string|null,"start":string|null,"end":string|null}],
  "certifications": [{"name":string,"issuer":string|null,"year":string|null}],
  "projects": [{"name":string,"description":string|null,"tech":[strings]}],
  "achievements": [strings],
  "keywords": [strings]
}`
    const profile = await p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.1 })
    const existing = await repos.careerProfile.getForUser(userId)
    if (existing) await repos.careerProfile.update(existing.id, userId, { profile, updated_from_resume_at: new Date().toISOString() })
    else await repos.careerProfile.create({ userId, profile, updated_from_resume_at: new Date().toISOString() })
  }

  async list(userId, opt) { const items = await repos.resume.findByUser(userId, opt); return items.map(r => ({ ...r, resume_text: decryptText(r.resume_text) })) }
  async get(id, userId) { const r = await repos.resume.findById(id, userId); if (!r) return null; return { ...r, resume_text: decryptText(r.resume_text) } }
  async remove(id, userId) { return repos.resume.delete(id, userId) }

  async rewriteBullet({ userId, resumeId, original, tone = 'impact' }) {
    const resume = await this.get(resumeId, userId); if (!resume) throw new Error('Resume not found')
    const p = this.ai.provider()
    const system = `You are JobHunter AI's Resume Optimizer. Rewrite bullets to be stronger, action-first, quantified WHEN THE RESUME PROVIDES THE NUMBERS. NEVER invent metrics, tools, companies, dates, or achievements not present in the original. Return JSON: {"improved": string, "why": string}. Keep under 35 words.`
    const user = `Target role: ${resume.job_title || 'the target role'}\nTone: ${tone}\n\nOriginal: ${original}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.4 })
  }

  async optimizeFull({ userId, resumeId, target, geo }) {
    const resume = await this.get(resumeId, userId); if (!resume) throw new Error('Resume not found')
    const p = this.ai.provider()
    const geoHint = { in: 'India', ae: 'UAE', us: 'US', uk: 'UK', eu: 'Europe', au: 'Australia' }[geo] || 'Global'
    const system = `You are JobHunter AI's Resume Optimizer. Rewrite the entire resume preserving 100% factual accuracy. NEVER fabricate experience, skills, tools, dates, or metrics. Improve wording, tone, action verbs, structure, and ATS keyword coverage aligned to the target role.`
    const user = `Optimize this resume for role: ${target || resume.job_title || 'the current role'} in region: ${geoHint}.\n\nRESUME:\n${(resume.resume_text || '').slice(0, 14000)}\n\nReturn JSON: {"headline": string, "summary": string, "experience_bullets": [{"role": string, "company": string, "bullets":[strings]}], "skills": [strings], "notes_for_user": [strings]}`
    return p.generateJSON({ messages: [{ role: 'system', content: system }, { role: 'user', content: user }], temperature: 0.3 })
  }
}
export const resumeService = new ResumeService()
