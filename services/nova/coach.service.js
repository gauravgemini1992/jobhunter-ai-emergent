// v4.1.0 — Nova Career-Coach chat (Phase 4 upgrade).
// Adds: coaching tone, quick actions, action cards deep-linked to modules,
// unauth-safe marketing mode, and durable per-user conversation memory.

import { aiService } from '@/services/ai/ai.service.js'
import { nova } from '@/packages/config/nova.js'
import { contextEngine } from './context.engine.js'
import { coachingEngine } from './coaching.engine.js'
import { NovaConversationMongoRepository } from '@/repositories/mongo/nova.mongo.repo.js'

const memoryRepo = new NovaConversationMongoRepository()

const QUICK_ACTIONS = [
  { id: 'improve_resume',  label: 'Improve resume',    href: '/resume' },
  { id: 'improve_ats',     label: 'Improve ATS',       href: '/ats' },
  { id: 'upload_jd',       label: 'Upload JD',         href: '/ats' },
  { id: 'practice',        label: 'Practice interview',href: '/mock-interview' },
  { id: 'career_advice',   label: 'Career advice',     href: '/coach' },
  { id: 'skill_gap',       label: 'Skill gap',         href: '/roadmap' },
  { id: 'readiness',       label: 'Career readiness',  href: '/dashboard' },
  { id: 'feedback',        label: 'Interview feedback',href: '/interview' },
]

function inferActions(ctx) {
  const out = []
  if (!ctx?.resume?.id)                          out.push({ label: 'Upload your resume', href: '/resume' })
  else if (!ctx?.ats?.id)                        out.push({ label: 'Run ATS analysis',   href: '/ats' })
  else if ((ctx?.ats?.score ?? 0) < 80)          out.push({ label: `Lift ATS from ${ctx.ats.score}→ 90`, href: '/ats' })
  else                                           out.push({ label: 'Start a mock interview', href: '/mock-interview' })
  out.push({ label: 'Open Career Readiness', href: '/dashboard' })
  return out.slice(0, 4)
}

export const novaCoach = {
  quickActions() { return QUICK_ACTIONS },

  async chat({ userId, message, page, history = [] }) {
    const authed = !!userId
    const ctx = authed ? await contextEngine.gather(userId, { page }) : { page, anonymous: true }
    const coaching = coachingEngine.pick(ctx, { atsGain: ctx?.atsGain })
    const tone = coaching.style
    const memory = authed ? await memoryRepo.recent(userId, { limit: 6 }).catch(() => []) : []

    const system = [
      `You are ${nova.name}, an AI Career Coach for NotCookedJobs.`,
      ...nova.personality.map((p) => `- ${p}`),
      '',
      'RULES:',
      '- Speak like a senior recruiter + career mentor combined.',
      '- Never say "As an AI" and never mention emotions or feelings.',
      '- Never invent numbers. Use the user profile below when available.',
      '- Keep replies to 2-4 sentences unless asked for a deep dive.',
      '- If the user just visited (no profile yet), stay warm and product-aware; nudge them to upload a resume.',
      `- Coaching style: ${tone}. ${coaching.guidance}`,
      '',
      `USER CONTEXT: ${contextEngine.summarize(ctx)}`,
      memory.length ? `PRIOR MEMORY: ${memory.map((m) => `${m.role}: ${String(m.content).slice(0, 140)}`).join(' | ').slice(0, 900)}` : '',
    ].filter(Boolean).join('\n')

    const messages = [
      { role: 'system', content: system },
      ...memory.map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content })).slice(-6),
      ...history.slice(-6),
      { role: 'user', content: message },
    ]

    let reply = ''
    try {
      const p = aiService.provider()
      const out = await p.generate({ messages, temperature: coaching.temperature ?? 0.55, userId: userId || 'anonymous', operation: 'nova_coach_chat' })
      reply = (out?.content || out?.text || String(out)).trim()
    } catch (e) {
      reply = `I hit a temporary snag reaching my brain. Please try again in a moment.`
    }

    const actions = inferActions(ctx)

    // Durable memory (only when authenticated).
    if (authed) {
      try {
        await memoryRepo.appendTurn(userId, { role: 'user',      content: message, page })
        await memoryRepo.appendTurn(userId, { role: 'assistant', content: reply,   page, actions })
      } catch (e) { /* memory is best-effort */ }
    }

    return { reply, tone, coaching_signals: coaching.signals, actions, quick_actions: QUICK_ACTIONS, context_summary: contextEngine.summarize(ctx) }
  },

  async recentMemory(userId) {
    if (!userId) return []
    return memoryRepo.recent(userId, { limit: 20 }).catch(() => [])
  },
}
