// v4.1.0 — Nova Career-Coach text service.
// Works TODAY via existing aiService (Emergent LLM key). Voice mode will
// reuse the same conversation memory when the OpenAI key lands.

import { aiService } from '@/services/ai/ai.service.js'
import { nova } from '@/packages/config/nova.js'
import { contextEngine } from './context.engine.js'

export const novaCoach = {
  async chat({ userId, message, page, history = [] }) {
    const ctx = await contextEngine.gather(userId, { page })
    const system = [
      `You are ${nova.name}, an AI Career Coach for NotCookedJobs.`,
      ...nova.personality.map((p) => `- ${p}`),
      '',
      'RULES:',
      '- Speak like a senior recruiter + career mentor combined.',
      '- Never say "As an AI". Never sound robotic.',
      '- Use the user\'s ACTUAL profile whenever possible. Never invent numbers.',
      '- Keep answers short (2-4 sentences) unless the user asks for a deep dive.',
      '- If the user asks something you can\'t answer from profile + context, ask ONE clarifying question.',
      '',
      `USER CONTEXT: ${contextEngine.summarize(ctx)}`,
    ].join('\n')

    const messages = [
      { role: 'system', content: system },
      ...history.slice(-6),
      { role: 'user', content: message },
    ]

    const p = aiService.provider()
    let reply = ''
    try {
      const out = await p.generate({ messages, temperature: 0.5, userId, operation: 'nova_coach_chat' })
      reply = (out?.content || out?.text || String(out)).trim()
    } catch (e) {
      reply = `I hit a temporary snag reaching my brain. Please try again in a moment. (${e.message})`
    }
    return { reply, context_summary: contextEngine.summarize(ctx) }
  },
}
