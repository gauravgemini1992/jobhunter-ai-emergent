// v4.1.0 Phase 5 — Nova Daily Briefing Engine.
//
// Produces ONE personalised daily briefing that anchors the dashboard.
// Cached per (user, day, contextSignature) so repeated visits are free.
//
// Sections:
//   • today_focus              — one-sentence mission
//   • biggest_opportunity      — the highest-upside lever
//   • biggest_risk             — the biggest friction the user should defuse
//   • recommended_resume       — resume improvement
//   • recommended_interview    — interview practice
//   • recommended_skill        — skill to learn
//   • recommended_certification — certification to consider
//   • recommended_next_action  — single "do this next" CTA (from rec engine)
//   • career_readiness_summary — 2-sentence readable summary
//
// Deterministic scaffolding + LLM polish. If the LLM fails, we still return
// a fully-formed briefing built from templates.

import crypto from 'node:crypto'
import { aiService } from '@/services/ai/ai.service.js'
import { recommendationEngine } from './recommendation.engine.js'
import { NovaBriefingMongoRepository, NovaRecommendationStateMongoRepository } from '@/repositories/mongo/nova-state.mongo.repo.js'
import { summarizeReadiness } from './readiness-narrative.js'

export { profileOpening, summarizeReadiness } from './readiness-narrative.js'

const briefingRepo = new NovaBriefingMongoRepository()
const recStateRepo = new NovaRecommendationStateMongoRepository()

function todayKey() {
  return new Date().toISOString().slice(0, 10) // YYYY-MM-DD (UTC)
}

function ctxSignature(ctx) {
  const s = JSON.stringify({
    resumeId: ctx?.resume?.id || null,
    resumeUpdated: ctx?.resume?.updatedAt || null,
    atsScore: ctx?.ats?.score ?? null,
    resumeHealth: ctx?.resume?.health_score ?? null,
    interviewAvg: ctx?.interviews?.avgScore ?? null,
    interviewCount: ctx?.interviews?.count ?? 0,
    apps7: ctx?.applications?.last7 ?? 0,
    appsTotal: ctx?.applications?.total ?? 0,
    readiness: ctx?.readiness || null,
    skills: (ctx?.skills?.missing || []).slice(0, 5),
    // Profile changes (e.g. finishing onboarding) must bust the cache so the
    // very next dashboard load reflects the new target_role/seniority.
    profile: ctx?.profile ? { target_role: ctx.profile.target_role, seniority: ctx.profile.seniority } : null,
  })
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 16)
}

function templateBriefing(ctx, recs) {
  const top = recs[0] || null
  const secondary = recs.slice(1, 4)
  const findByKind = (kind) => recs.find((r) => r.kind === kind) || null
  return {
    today_focus: top?.title || 'Take one small step forward on your resume today.',
    biggest_opportunity: top ? { title: top.title, reason: top.reason, cta: top.cta } : null,
    biggest_risk: secondary.find((r) => r.kind === 'ats' || r.kind === 'skill') || null,
    recommended_resume: findByKind('resume') || null,
    recommended_interview: findByKind('interview') || null,
    recommended_skill: findByKind('skill') || null,
    recommended_certification: findByKind('cert') || null,
    recommended_next_action: top,
    career_readiness_summary: summarizeReadiness(ctx),
    generated_at: new Date().toISOString(),
    // Extra rec fields the UI can render if it wants to.
    all_recommendations: recs,
  }
}

async function polishWithLLM(ctx, base) {
  // Optional LLM copy polish. If it fails we return the base briefing.
  try {
    const p = aiService.provider()
    const summary = [
      ctx?.resume?.job_title ? `Target: ${ctx.resume.job_title}` : null,
      ctx?.ats?.score != null ? `ATS: ${ctx.ats.score}` : null,
      ctx?.readiness?.career != null ? `Career: ${ctx.readiness.career}%` : null,
      ctx?.readiness?.interview != null ? `Interview readiness: ${ctx.readiness.interview}%` : null,
      ctx?.applications?.total != null ? `Apps: ${ctx.applications.total}` : null,
    ].filter(Boolean).join(' · ')
    const sys = [
      'You are Nova, the AI Career Coach at NotCookedJobs.',
      'Rewrite the JSON "today_focus" field into one concise, warm, professional sentence (max 20 words).',
      'Never mention emotions or say "as an AI". Never invent metrics.',
      'Return ONLY the rewritten sentence as plain text — no JSON, no quotes, no prefix.',
    ].join('\n')
    const usr = `User signals: ${summary}\nCurrent focus text: ${base.today_focus}\nPersonalised rewrite:`
    const out = await p.generate({
      messages: [{ role: 'system', content: sys }, { role: 'user', content: usr }],
      temperature: 0.5,
      userId: 'nova-briefing',
      operation: 'nova_daily_briefing',
    })
    const text = (out?.content || out?.text || String(out || '')).trim()
    if (text && text.length < 240) {
      return { ...base, today_focus: text, polished: true }
    }
    return { ...base, polished: false }
  } catch (e) {
    return { ...base, polished: false, polish_error: e?.message }
  }
}

export const dailyBriefingEngine = {
  /**
   * Compose (or return cached) briefing for a user.
   * `polish: false` skips the one short language-model call that rewrites the "today's focus" sentence; the briefing is then the plain,
   * rule-built one. The API passes false for a person whose plan does not include the Career Coach (services/gating/feature-gate.js).
   */
  async forUser(userId, ctx, { polish = true } = {}) {
    if (!userId) throw new Error('userId required')
    const dayKey = todayKey()
    const sig = ctxSignature(ctx)
    const cached = await briefingRepo.findFresh(userId, dayKey, sig).catch(() => null)
    if (cached) return { ...cached.briefing, cached: true }

    const dismissed = await recStateRepo.listDismissed(userId).catch(() => [])
    const recs = recommendationEngine.rank(ctx, { dismissed, limit: 6 })
    const base = templateBriefing(ctx, recs)
    const polished = polish ? await polishWithLLM(ctx, base) : { ...base, polished: false }

    await briefingRepo.upsert(userId, dayKey, sig, polished).catch(() => null)
    return { ...polished, cached: false }
  },

  /** Force refresh — bypasses cache. Used after user completes a milestone. */
  async refreshForUser(userId, ctx, opts = {}) {
    await briefingRepo.invalidate(userId).catch(() => null)
    return this.forUser(userId, ctx, opts)
  },
}
