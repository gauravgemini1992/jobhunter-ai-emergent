import { aiService, AIService } from '@/services/ai/ai.service'
import { repos } from '@/repositories'

export class CoachService {
  constructor(providerName) { this.ai = providerName ? new AIService(providerName) : aiService }

  async listConversations(userId) { return repos.coach.findByUser(userId, { limit: 30 }) }
  async getConversation(id, userId) { return repos.coach.findById(id, userId) }

  /**
   * Build long-term memory context for the Coach — reads from the entire Career Graph
   * plus prior conversation summaries so the coach feels continuous across sessions.
   */
  async _buildMemoryContext(userId, currentConversationId = null) {
    const [latestResume, cp, latestAts, savedJobs, apps, latestRoadmap, latestInterview, priorConvos] = await Promise.all([
      repos.resume.findByUser(userId, { limit: 1 }).then(r => r[0] || null),
      repos.careerProfile.getForUser(userId),
      repos.ats.findByUser(userId, { limit: 1 }).then(r => r[0] || null),
      repos.job.findByUser(userId, { filter: { saved: true }, limit: 10 }),
      repos.application.findByUser(userId, { limit: 20 }),
      repos.roadmap.latest(userId).catch(() => null),
      repos.interview.findByUser(userId, { limit: 1 }).then(r => r[0] || null).catch(() => null),
      repos.coach.findByUser(userId, { limit: 5 }),
    ])

    const a = latestResume?.analysis || {}
    const cpProfile = cp?.profile || {}
    const priorSummaries = priorConvos
      .filter(c => c.id !== currentConversationId && c.summary)
      .slice(0, 3)
      .map(c => `- ${c.title || 'past chat'}: ${c.summary}`)
      .join('\n')

    return `# COACH MEMORY (do not repeat verbatim — use to personalise)

## User profile
Name: ${cpProfile.full_name || '(not set)'}
Target role: ${latestResume?.job_title || cpProfile.target_role || '(not set)'}
Seniority: ${cpProfile.seniority || a.experience_level || '?'}
Years exp: ${cpProfile.years_experience || a.years_of_experience || '?'}
Industries: ${(cpProfile.industries || []).join(', ') || 'general'}
Location: ${cpProfile.location || 'not set'}

## Resume signals
ATS score: ${latestAts?.overall_ats_score ?? a.ats_score ?? 'n/a'}
Strengths: ${(a.top_strengths || []).slice(0, 3).join('; ') || 'n/a'}
Critical issues: ${(a.critical_issues || []).slice(0, 3).join('; ') || 'n/a'}
Missing skills/keywords: ${(a.missing_keywords || []).slice(0, 8).join(', ') || 'n/a'}

## Application activity
Applications tracked: ${apps.length}
Recent statuses: ${apps.slice(0, 8).map(x => x.status).join(', ') || 'none'}
Saved jobs: ${savedJobs.length}
Recent saves: ${savedJobs.slice(0, 3).map(j => `${j.title} @ ${j.company}`).join(' | ') || 'none'}

## Roadmap
${latestRoadmap ? `Active — target ${latestRoadmap.target_role}, geography ${latestRoadmap.geography || 'India'}` : 'No roadmap yet'}

## Interview practice
${latestInterview ? `Last: ${latestInterview.type} on ${latestInterview.target_role} (readiness ${latestInterview.readiness_score ?? '—'})` : 'No sessions yet'}

## Prior chat context
${priorSummaries || '(this is your first meaningful chat)'}`
  }

  async chat({ userId, conversationId, messages, provider }) {
    const ai = provider ? new AIService(provider) : this.ai
    const memory = await this._buildMemoryContext(userId, conversationId)

    // Trim message history to last 12 turns to keep token cost bounded
    const trimmed = (messages || []).slice(-12)
    const { reply } = await ai.coachChat({ messages: trimmed, userContext: memory, userId })

    // Persist conversation with running message log
    let doc
    const updated = [...trimmed, { role: 'assistant', content: reply }]
    if (conversationId) doc = await repos.coach.update(conversationId, userId, { messages: updated })
    else doc = await repos.coach.create({ userId, title: (trimmed[0]?.content || 'New chat').slice(0, 60), messages: updated, provider: ai.provider().name })

    // Update rolling summary every 4 turns so memory stays fresh without re-summarising every call
    if (doc && updated.length && updated.length % 4 === 0) {
      this._updateSummary(doc.id, userId, updated, ai).catch(() => {})
    }

    return { reply, conversation: doc, provider: ai.provider().name, memory_used: true }
  }

  async _updateSummary(conversationId, userId, messages, ai) {
    try {
      const p = ai.provider()
      const summary = await p.generate({
        messages: [
          { role: 'system', content: 'Summarise this career-coaching conversation into 2 sentences. Focus on: user goal, decisions made, next actions. No filler.' },
          { role: 'user', content: messages.slice(-12).map(m => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n').slice(0, 5000) },
        ],
        temperature: 0.2,
        userId,
        operation: 'coach_summary',
      })
      await repos.coach.update(conversationId, userId, { summary: summary?.slice(0, 400) })
    } catch { /* summary is best-effort */ }
  }
}
export const coachService = new CoachService()
