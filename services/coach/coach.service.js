import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class CoachService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  async listConversations(userId) { return repos.coach.findByUser(userId, { limit: 30 }) }
  async getConversation(id, userId) { return repos.coach.findById(id, userId) }

  async chat({ userId, conversationId, messages, provider }) {
    const ai = provider ? new AIService(provider) : this.ai
    const latest = (await repos.resume.findByUser(userId, { limit: 1 }))[0]
    const a = latest?.analysis || {}
    const ctx = latest
      ? `Latest resume ATS ${a.ats_score ?? '?'}%, target role ${latest.job_title || 'unspecified'}. Top strengths: ${(a.top_strengths || []).slice(0, 2).join('; ')}. Critical issues: ${(a.critical_issues || []).slice(0, 2).join('; ')}. Missing keywords: ${(a.missing_keywords || []).slice(0, 6).join(', ')}.`
      : 'No resume uploaded yet.'
    const { reply } = await ai.coachChat({ messages, userContext: ctx })

    // Persist conversation
    let doc
    const updated = [...messages, { role: 'assistant', content: reply }]
    if (conversationId) doc = await repos.coach.update(conversationId, userId, { messages: updated })
    else doc = await repos.coach.create({ userId, title: (messages[0]?.content || 'New chat').slice(0, 60), messages: updated, provider: ai.provider().name })

    return { reply, conversation: doc, provider: ai.provider().name }
  }
}
export const coachService = new CoachService()
