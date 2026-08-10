import { repos } from '@/repositories'

export const FEEDBACK_FEATURES = [
  'career_intelligence_score',
  'career_copilot',
  'daily_brief',
  'ats_analysis',
  'ats_semantic',
  'resume_optimize',
  'resume_rewrite',
  'opportunity_intelligence',
  'interview_question',
  'interview_evaluation',
  'interview_readiness',
  'career_roadmap',
  'coach_reply',
  'company_summary',
]

export class FeedbackService {
  async submit({ userId, feature, rating, ref_id, note }) {
    if (!feature || !FEEDBACK_FEATURES.includes(feature)) throw new Error('Invalid feature')
    if (!['up', 'down'].includes(rating)) throw new Error('Rating must be up or down')
    const safeNote = typeof note === 'string' ? note.slice(0, 800) : null
    const saved = await repos.feedback.create({
      userId,
      feature,
      rating,
      ref_id: ref_id ? String(ref_id).slice(0, 120) : null,
      note: safeNote,
    })
    try { await repos.activity.create({ userId, type: 'ai_feedback', title: `Rated ${feature} ${rating === 'up' ? '👍' : '👎'}`, detail: safeNote ? safeNote.slice(0, 80) : '', ref: saved.id }) } catch {}
    return saved
  }

  async listForUser(userId, { limit = 100, feature } = {}) {
    const filter = feature ? { feature } : {}
    return repos.feedback.findByUser(userId, { limit, filter })
  }

  async summary({ since, feature } = {}) {
    return repos.feedback.summary({ since, feature })
  }
}

export const feedbackService = new FeedbackService()
