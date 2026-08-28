// v4.1.0 — Realtime session orchestration (lifecycle, not transport).
//
// The browser owns the WebRTC transport. This service owns:
//   - creating the mock_interview_sessions row before minting a token
//   - closing / finalizing a session
//   - enforcing rate limits (max 3/user/day, one active at a time)
//
// Transport-level events (SDP, tracks, transcript) flow browser <-> provider
// directly.

import { v4 as uuid } from 'uuid'
import { MockInterviewMongoRepository } from '@/repositories/mongo/mock-interview.mongo.repo.js'
import { voiceService } from './voice.service.js'
import { promptService } from '@/services/interview-ai/prompt.service.js'
import { plannerService } from '@/services/interview-ai/planner.service.js'
import { contextService } from '@/services/interview-ai/context.service.js'

const repo = new MockInterviewMongoRepository()

const LIMITS = {
  MAX_PER_DAY: Number(process.env.VOICE_INTERVIEW_MAX_PER_DAY || 3),
  MAX_SESSION_SECONDS: Number(process.env.VOICE_INTERVIEW_MAX_SESSION_SECONDS || 20 * 60),
}

export class RealtimeInterviewService {
  /**
   * Start a new mock-interview session:
   *   1. Enforce daily/concurrent limits.
   *   2. Load resume + JD context.
   *   3. Ask the planner for an interview plan.
   *   4. Ask the prompt builder to assemble the dynamic system prompt.
   *   5. Ask the voice provider for an ephemeral token.
   *   6. Persist the session (status="provisioned").
   */
  async start({ userId, resumeId, jobDescriptionId, interviewType, company, difficulty, roleFamily }) {
    if (!voiceService.isEnabled()) { const e = new Error('Voice interviews are not enabled yet'); e.code = 'VOICE_DISABLED'; throw e }

    // Concurrent + daily limits
    const active = await repo.findActive(userId)
    if (active) { const e = new Error('You already have an active interview'); e.code = 'ONE_ACTIVE_ONLY'; throw e }
    const usedToday = await repo.countToday(userId)
    if (usedToday >= LIMITS.MAX_PER_DAY) { const e = new Error(`Daily limit reached (${LIMITS.MAX_PER_DAY})`); e.code = 'RATE_LIMIT'; throw e }

    // Context
    const context = await contextService.build({ userId, resumeId, jobDescriptionId })
    const plan    = await plannerService.plan({ userId, interviewType, company, difficulty, roleFamily, context })
    const prompt  = promptService.build({ plan, context, interviewType, company, difficulty, roleFamily })

    // Mint
    const ephemeral = await voiceService.createEphemeralSession({
      userId,
      instructions: prompt,
      tools: plan.tools || [],
      maxSessionSeconds: LIMITS.MAX_SESSION_SECONDS,
    })

    // Persist row
    const session = await repo.create({
      userId,
      resumeId: resumeId || null,
      jobDescriptionId: jobDescriptionId || null,
      interviewType,
      company: company || null,
      difficulty: difficulty || 'balanced',
      roleFamily: roleFamily || null,
      plan,
      prompt,             // stored so we can audit / re-render report later
      transcript: [],
      memory: { asked: [], answered: [], competencies_touched: [], summary: '' },
      status: 'provisioned',
      provider: ephemeral.provider,
      model: ephemeral.model,
      max_session_seconds: LIMITS.MAX_SESSION_SECONDS,
      startedAt: null,
      endedAt: null,
      score: null,
      report: null,
    })
    return {
      session_id: session.id,
      ephemeral: { value: ephemeral.value, expires_at: ephemeral.expires_at, callUrl: ephemeral.callUrl, model: ephemeral.model, provider: ephemeral.provider },
      plan,
      limits: LIMITS,
    }
  }

  /** Mark session as live (browser is connected). */
  async markLive(userId, sessionId) {
    return repo.update(sessionId, userId, { status: 'live', startedAt: new Date().toISOString() })
  }

  /**
   * Append transcript items + memory updates. Called by the browser as events
   * arrive from the provider. All persistence is server-side so we can audit
   * later.
   */
  async appendTranscript(userId, sessionId, { turns = [], memoryPatch = {} }) {
    const session = await repo.findById(sessionId, userId)
    if (!session) throw new Error('Session not found')
    const transcript = [...(session.transcript || []), ...turns]
    const memory = { ...(session.memory || {}), ...memoryPatch }
    return repo.update(sessionId, userId, { transcript, memory, lastActivityAt: new Date().toISOString() })
  }

  async end(userId, sessionId, { reason = 'user' } = {}) {
    return repo.update(sessionId, userId, { status: 'ended', endedAt: new Date().toISOString(), endReason: reason })
  }

  async get(userId, sessionId) { return repo.findById(sessionId, userId) }

  async list(userId, { limit = 20 } = {}) { return repo.listByUser(userId, { limit }) }

  limits() { return LIMITS }
}

export const realtimeInterviewService = new RealtimeInterviewService()
