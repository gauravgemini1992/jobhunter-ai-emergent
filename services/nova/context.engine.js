// v4.1.0 — Context Engine.
// Server-side aggregator that gathers everything Nova needs to answer
// without asking the user redundant questions. Read-only, user-scoped.

import { repos } from '@/repositories'

export const contextEngine = {
  async gather(userId, { page } = {}) {
    const [resumes, atsList] = await Promise.all([
      repos.resume.findByUser?.(userId, { limit: 1 }).catch(() => []) || [],
      repos.ats.findByUser?.(userId, { limit: 1 }).catch(() => []) || [],
    ])
    const dash = null
    const careerHealth = null
    const resume = Array.isArray(resumes) ? resumes[0] : null
    const ats = Array.isArray(atsList) ? atsList[0] : null
    return {
      page: page || null,
      user: dash ? { name: dash.name, plan: dash.plan } : null,
      resume: resume ? { id: resume.id, name: resume.file_name || resume.name, job_title: resume.job_title, updatedAt: resume.updatedAt } : null,
      ats: ats ? { id: ats.id, score: ats.overall_ats_score, updatedAt: ats.createdAt } : null,
      careerHealth: careerHealth ? { overall: careerHealth.overall_score } : null,
    }
  },

  // Short human-readable summary the LLM can be primed with.
  summarize(ctx) {
    const bits = []
    if (ctx?.user?.name) bits.push(`User: ${ctx.user.name}`)
    if (ctx?.resume?.job_title) bits.push(`Target role: ${ctx.resume.job_title}`)
    if (ctx?.ats?.score != null) bits.push(`ATS score: ${ctx.ats.score}`)
    if (ctx?.careerHealth?.overall != null) bits.push(`Career Health: ${ctx.careerHealth.overall}`)
    if (ctx?.page) bits.push(`Currently on: ${ctx.page}`)
    return bits.length ? bits.join(' · ') : 'No context available yet.'
  },
}
