// AI Feedback Service — dedicated ai_feedback collection.
// Every AI-generated section on the platform sends a feedback event here.
// Powers our prompt-optimization engine + admin dashboard.
import { v4 as uuidv4 } from 'uuid'
import { AiFeedbackMongoRepository } from '@/repositories/mongo/company-match.mongo.repo.js'
import { getDb } from '@/repositories/mongo/mongo.client.js'

function parseUA(ua = '') {
  const s = String(ua).toLowerCase()
  let device = 'desktop'
  if (/mobile|iphone|android(?!.*tablet)/.test(s)) device = 'mobile'
  else if (/ipad|tablet/.test(s)) device = 'tablet'
  let browser = 'other'
  if (/edg\//.test(s)) browser = 'Edge'
  else if (/chrome\//.test(s)) browser = 'Chrome'
  else if (/firefox\//.test(s)) browser = 'Firefox'
  else if (/safari\//.test(s) && !/chrome/.test(s)) browser = 'Safari'
  return { device, browser }
}

class AiFeedbackService {
  repo = new AiFeedbackMongoRepository()

  async record({ userId, page, feature, prompt_id, response_id, provider, model, rating, feedback, userAgent, country, resume_version, career_profile_version, latency_ms, tokens_used, cost_estimate, session_id }) {
    if (!userId || !feature || !['up', 'down'].includes(rating)) {
      return { ok: false, reason: 'invalid_input' }
    }
    const ua = parseUA(userAgent)
    const db = await getDb()
    const doc = {
      id: uuidv4(), userId,
      page: String(page || '').slice(0, 200),
      feature: String(feature).slice(0, 60),
      prompt_id: prompt_id || null, response_id: response_id || null,
      provider: provider || null, model: model || null,
      rating, feedback: String(feedback || '').slice(0, 2000),
      browser: ua.browser, device: ua.device, country: country || null,
      resume_version: resume_version || null, career_profile_version: career_profile_version || null,
      latency_ms: Number.isFinite(latency_ms) ? Number(latency_ms) : null,
      tokens_used: Number.isFinite(tokens_used) ? Number(tokens_used) : null,
      cost_estimate: Number.isFinite(cost_estimate) ? Number(cost_estimate) : null,
      session_id: session_id || null,
      createdAt: new Date().toISOString(),
    }
    await db.collection('ai_feedback').insertOne(doc)
    const { _id, ...clean } = doc
    return { ok: true, item: clean }
  }

  async list(opts) { return this.repo.listAll(opts) }
  async summary(opts) { return this.repo.summary(opts) }
}

export const aiFeedbackService = new AiFeedbackService()
