import { extractPdfText } from './parser.js'
import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'
import { ResumeAnalysisSchema } from '@/packages/types/schemas'

export class ResumeService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  /**
   * Analyze an uploaded PDF resume and persist to repo.
   * @param {{ userId:string, file:File, jobTitle?:string, jobDescription?:string }} args
   */
  async uploadAndAnalyze({ userId, file, jobTitle, jobDescription }) {
    if (!userId) throw new Error('userId required')
    if (!file) throw new Error('file required')

    const { text: resumeText, pages } = await extractPdfText(file)
    if (!resumeText || resumeText.length < 50) {
      const err = new Error('Could not extract enough text from PDF. Please upload a text-based PDF (not a scanned image).')
      err.code = 'PDF_TEXT_TOO_SHORT'
      throw err
    }

    const raw = await this.ai.analyzeResume({ resumeText, jobTitle, jobDescription })
    const analysis = ResumeAnalysisSchema.partial().parse(raw)

    const saved = await repos.resume.create({
      userId,
      file_name: file.name || 'resume.pdf',
      file_size: file.size || 0,
      pages,
      job_title: jobTitle || null,
      job_description: jobDescription || null,
      resume_text_preview: resumeText.slice(0, 800),
      analysis,
      provider: this.ai.provider().name,
    })

    // Log activity
    try {
      await repos.activity.create({
        userId,
        type: 'resume_uploaded',
        title: 'Resume analyzed',
        detail: `${saved.file_name} · ATS ${analysis.ats_score ?? '—'}%`,
        ref: saved.id,
      })
    } catch {}

    return saved
  }

  async list(userId, { limit = 20 } = {}) { return repos.resume.findByUser(userId, { limit }) }
  async get(id, userId) { return repos.resume.findById(id, userId) }
  async remove(id, userId) { return repos.resume.delete(id, userId) }

  /** AI rewrite a single bullet in context of the resume + target role. */
  async rewriteBullet({ userId, resumeId, original, tone = 'impact' }) {
    const resume = await repos.resume.findById(resumeId, userId)
    if (!resume) throw new Error('Resume not found')
    const p = this.ai.provider()
    const system = `You are JobHunter AI — an elite resume writer. Rewrite one resume bullet to be stronger, quantified, action-first. Return JSON: {"improved": string, "why": string}. Never invent metrics.`
    const user = `Target role: ${resume.job_title || 'the target role'}\n\nOriginal bullet:\n${original}\n\nTone preset: ${tone}. Keep to <35 words. Use strong verbs.`
    const json = await p.generateJSON({
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.4,
    })
    return json
  }
}

export const resumeService = new ResumeService()
