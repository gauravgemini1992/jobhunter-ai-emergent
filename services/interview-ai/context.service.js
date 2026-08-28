// v4.1.0 — Interview Context Loader.
// Pulls the resume + JD (+ light ATS signal) for a user. Never returns another
// user's data — all repository calls scope by userId.

import { repos } from '@/repositories'

export const contextService = {
  async build({ userId, resumeId, jobDescriptionId }) {
    const [resume, jd] = await Promise.all([
      resumeId ? repos.resume.findById(resumeId, userId).catch(() => null) : null,
      jobDescriptionId ? (repos.jobDescription?.findById ? repos.jobDescription.findById(jobDescriptionId, userId).catch(() => null) : null) : null,
    ])
    const resumeText = resume?.resume_text || resume?.text || ''
    const jdText = jd?.text || jd?.content || jd?.job_description || ''
    let atsSignal = null
    try {
      if (resume?.id) {
        const reports = await repos.ats.listByResume?.(userId, resume.id, { limit: 1 })
        const latest = Array.isArray(reports) ? reports[0] : null
        if (latest) atsSignal = { score: latest.overall_ats_score, strengths: latest.strengths?.slice(0, 5), weaknesses: latest.weaknesses?.slice(0, 5) }
      }
    } catch {}
    return {
      resume: resumeText,
      jobDescription: jdText,
      atsSignal,
      summary_hint: resume?.job_title ? `Candidate targeting: ${resume.job_title}` : null,
    }
  },
}
