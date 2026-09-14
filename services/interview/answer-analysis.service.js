// Interview Intelligence Rebuild (Part C, Sept 2026) — Answer Analysis /
// Adaptive Follow-Up Engine. Governing spec + Gaurav's explicit follow-up
// directive: this is "the critical upgrade" — today's
// services/interview/adaptive-engine.js only REORDERS a fixed,
// pre-generated question list by recent score trend; it never asks a new
// question grown from what the candidate actually just said. This file is
// the missing layer:
//
//   ACTUAL ANSWER -> UNDERSTANDING -> MEMORY UPDATE -> COMPETENCY/EVIDENCE
//   ANALYSIS -> FOLLOW-UP DECISION -> NEW QUESTION GENERATED FROM THE
//   ACTUAL ANSWER
//
// Worked example from the governing directive, which this module must be
// able to reproduce: candidate says "The customer was threatening to leave
// because implementation was delayed" and the generated follow-up should be
// something like "What specifically caused the implementation delay, and
// what did you personally do to recover the relationship?" — grounded in
// the SPECIFIC content of that answer, never a generic "tell me more."
//
// ARCHITECTURE BOUNDARY (governing spec: "strict separation between the
// conversation engine and the evaluation engine"): this file is the
// CONVERSATION engine's answer-understanding step. It never assigns a final
// numeric score — `evidence_quality` here is a coarse narrative signal used
// ONLY to decide whether/what to follow up on. Structured, explainable
// scoring stays with services/interview/rubrics.js and
// interview.service.js's evaluateAnswer(), unchanged.
//
// TESTABILITY: unlike interviewer-persona.js / conversation-memory.js /
// interview-state-machine.js, this file genuinely needs an LLM call (real
// "understanding" of freeform answer text is exactly the narrative-
// synthesis work this codebase reserves AI calls for — see rubrics.js's own
// header). So it is NOT plain-node-smoke-testable the way those three are.
// Every function that calls the AI accepts an injectable `generateJSON`
// (defaulting to the real provider), so scripts/smoke-test-answer-analysis.mjs
// can exercise the FULL orchestration — prompt building, schema validation,
// defensive normalization, memory application — with a fake, deterministic
// response and zero network/API-key dependency. Run via:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-answer-analysis.mjs
import { z } from 'zod'
import { aiService } from '@/services/ai/ai.service'
import { AI_OPERATIONS } from '@/services/ai/task-routing'
import { describeRoleProfile } from './role-profile.js'
import { summarizeMemory } from './conversation-memory.js'
import {
  recordClaim, recordAchievement, recordMetric, recordProject, recordCompany,
  recordResponsibility, recordLeadershipExample, recordStrength, recordWeakness,
  recordUnansweredItem, recordFollowUpOpportunity, recordCandidateQuestion,
} from './conversation-memory.js'

export const EVIDENCE_QUALITY_LEVELS = ['strong', 'adequate', 'weak', 'absent', 'off_topic']

// -------- Prompt construction (pure) --------
//
// Deliberately grounds the model in the REAL running memory (so it can spot
// a genuine follow-up-worthy thread rather than re-asking something already
// covered) and the interviewer persona's communicationStyle/followUpStyle
// (so a generated follow-up sounds like the assigned interviewer, not a
// generic bot). Never fabricates candidate facts — the prompt explicitly
// forbids it, matching the governing spec's fairness/accuracy requirements.
export function buildAnswerAnalysisPrompt({ question, answer, memory, roleProfile, persona, competency }) {
  const memorySummary = summarizeMemory(memory)
  const system = `You are the understanding layer of an AI interview conversation engine. Your job is to understand what a candidate ACTUALLY said, extract only facts they actually stated, judge how well their answer evidenced the competency being probed, and — only when genuinely warranted — write ONE specific follow-up question grown directly from their answer's own content. Never invent a fact the candidate did not state. Never write a generic follow-up like "tell me more" or "can you elaborate" — a real follow-up names the SPECIFIC detail worth probing. Output STRICT JSON only.`
  const user = `INTERVIEWER STYLE: ${persona?.communicationStyle || 'professional and fair'} (follow-up style: ${persona?.followUpStyle || 'balanced'})
${roleProfile ? `\nCANDIDATE / ROLE CONTEXT:\n${describeRoleProfile(roleProfile)}` : ''}
COMPETENCY BEING PROBED: ${competency || 'general fit'}

QUESTION ASKED: ${question}

CANDIDATE'S ANSWER:
"""${(answer || '').slice(0, 4000)}"""
${memorySummary ? `\nWHAT WE ALREADY KNOW FROM EARLIER IN THIS INTERVIEW (do not re-ask anything already covered here; DO use it to spot a genuine contradiction):\n${memorySummary}` : ''}

Return JSON:
{
  "understanding": "1-2 sentence plain-language summary of what they actually said",
  "extracted": {
    "claims": ["short factual claims the candidate explicitly made"],
    "achievements": ["explicit achievements/results they stated"],
    "metrics": [{"label": "short_snake_case_label", "value": number, "unit": "string or null", "context": "what this number is about"}],
    "projects": ["named projects mentioned"],
    "companies": ["named companies/orgs mentioned"],
    "responsibilities": ["responsibilities they described owning"],
    "leadership_examples": ["specific leadership moments described"]
  },
  "evidence_quality": "strong|adequate|weak|absent|off_topic",
  "evidence_notes": "1 sentence on why — never a numeric score",
  "gaps": ["specific aspects of the competency the answer left unaddressed, if any"],
  "candidate_question_detected": "the exact question the candidate asked the interviewer, if they asked one mid-answer, else null",
  "should_follow_up": true or false,
  "follow_up_reason": "1 short phrase — why probe further (or why not)",
  "follow_up_question": "ONE specific follow-up question grown from the answer's own content, grounded in a detail they actually mentioned — null if should_follow_up is false"
}`
  return { system, user }
}

// -------- Response schema + defensive normalization --------

const MetricSchema = z.object({
  label: z.string().min(1),
  value: z.number(),
  unit: z.string().nullable().optional(),
  context: z.string().nullable().optional(),
})

export const AnswerAnalysisSchema = z.object({
  understanding: z.string().optional(),
  extracted: z.object({
    claims: z.array(z.string()).optional(),
    achievements: z.array(z.string()).optional(),
    metrics: z.array(MetricSchema).optional(),
    projects: z.array(z.string()).optional(),
    companies: z.array(z.string()).optional(),
    responsibilities: z.array(z.string()).optional(),
    leadership_examples: z.array(z.string()).optional(),
  }).optional(),
  evidence_quality: z.enum(EVIDENCE_QUALITY_LEVELS).optional(),
  evidence_notes: z.string().optional(),
  gaps: z.array(z.string()).optional(),
  candidate_question_detected: z.string().nullable().optional(),
  should_follow_up: z.boolean().optional(),
  follow_up_reason: z.string().optional(),
  follow_up_question: z.string().nullable().optional(),
})

// Coerces WHATEVER comes back (a schema-validated object, a raw
// not-yet-validated object, or something partially malformed) into a
// complete, safe shape with sensible defaults for every field. This is the
// module's real defense against a flaky/malformed LLM response — it NEVER
// throws, so a bad response degrades to "no follow-up, move on" rather than
// derailing the interview. Pure, synchronous, independently testable with
// zero AI call.
export function normalizeAnalysisResponse(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const ext = r.extracted && typeof r.extracted === 'object' ? r.extracted : {}
  const strArray = (v) => Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []
  const metricsArray = Array.isArray(ext.metrics)
    ? ext.metrics
      .filter((m) => m && typeof m.label === 'string' && m.label.trim() && Number.isFinite(Number(m.value)))
      .map((m) => ({ label: m.label.trim(), value: Number(m.value), unit: m.unit ?? null, context: m.context ?? null }))
    : []
  const evidenceQuality = EVIDENCE_QUALITY_LEVELS.includes(r.evidence_quality) ? r.evidence_quality : 'adequate'
  const followUpQuestion = typeof r.follow_up_question === 'string' && r.follow_up_question.trim() ? r.follow_up_question.trim() : null
  return {
    understanding: typeof r.understanding === 'string' ? r.understanding : '',
    extracted: {
      claims: strArray(ext.claims),
      achievements: strArray(ext.achievements),
      metrics: metricsArray,
      projects: strArray(ext.projects),
      companies: strArray(ext.companies),
      responsibilities: strArray(ext.responsibilities),
      leadership_examples: strArray(ext.leadership_examples),
    },
    evidence_quality: evidenceQuality,
    evidence_notes: typeof r.evidence_notes === 'string' ? r.evidence_notes : '',
    gaps: strArray(r.gaps),
    candidate_question_detected: typeof r.candidate_question_detected === 'string' && r.candidate_question_detected.trim() ? r.candidate_question_detected.trim() : null,
    // should_follow_up is never trusted as true without an actual question
    // to ask — a model that says "yes, follow up" but forgot to write one
    // degrades to false rather than leaving the caller with nothing to ask.
    should_follow_up: !!r.should_follow_up && !!followUpQuestion,
    follow_up_reason: typeof r.follow_up_reason === 'string' ? r.follow_up_reason : '',
    follow_up_question: followUpQuestion,
  }
}

async function defaultGenerateJSON(args) {
  const { provider, model } = aiService.providerFor(AI_OPERATIONS.INTERVIEW_ADAPTIVE_QUESTION)
  return provider.generateJSON({ ...args, model })
}

/**
 * The full ACTUAL ANSWER -> UNDERSTANDING -> ... -> FOLLOW-UP DECISION step.
 * Never throws: an AI failure (rate limit, provider outage, malformed
 * response) degrades to a safe "no follow-up, move to the next question"
 * result rather than blocking the interview — matching this codebase's
 * established soft-failure discipline for anything on the AI-call boundary.
 *
 * @param {object} input
 * @param {string} input.question
 * @param {string} input.answer
 * @param {object} [input.memory] - a conversation-memory.js memory object (see createConversationMemory())
 * @param {object} [input.roleProfile] - role-profile.js's resolveRoleProfile() output
 * @param {object} [input.persona] - interviewer-persona.js's generateInterviewerPersona() output
 * @param {string} [input.competency] - the competency this question targets
 * @param {number} [input.remainingQuestions] - questions/time left; <=0 skips the AI call entirely (deterministic budget ceiling)
 * @param {string} [input.userId]
 * @param {Function} [input.generateJSON] - injectable for tests; defaults to the real AI provider
 */
export async function analyzeAnswer({ question, answer, memory, roleProfile, persona, competency, remainingQuestions, userId, generateJSON } = {}) {
  if (!answer || !String(answer).trim()) {
    return normalizeAnalysisResponse({ evidence_quality: 'absent', evidence_notes: 'No answer was provided.', should_follow_up: false })
  }
  if (Number.isFinite(remainingQuestions) && remainingQuestions <= 0) {
    return normalizeAnalysisResponse({ should_follow_up: false, follow_up_reason: 'no-remaining-time-or-question-budget' })
  }

  const { system, user } = buildAnswerAnalysisPrompt({ question, answer, memory, roleProfile, persona, competency })
  const call = generateJSON || defaultGenerateJSON
  try {
    const raw = await call({
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.4,
      userId,
      operation: AI_OPERATIONS.INTERVIEW_ADAPTIVE_QUESTION,
      schema: AnswerAnalysisSchema,
    })
    return normalizeAnalysisResponse(raw)
  } catch (e) {
    // normalizeAnalysisResponse() only carries forward its known fields, so
    // the failure reason would otherwise vanish entirely once this degrades
    // to a safe result — log it server-side (matching
    // services/studio/studio.service.js's own "LLM fallback engaged" pattern)
    // so a real outage is still observable, even though the candidate never
    // sees anything but a normal "no follow-up this turn."
    console.warn('[interview/answer-analysis] analysis call failed, degrading to no-follow-up:', e?.message || e)
    return normalizeAnalysisResponse({
      evidence_quality: 'adequate',
      evidence_notes: 'Answer analysis was unavailable this turn.',
      should_follow_up: false,
      follow_up_reason: 'analysis-call-failed',
    })
  }
}

/**
 * Applies a normalized analysis result to a conversation-memory.js memory
 * object in one shot: every extracted fact, the evidence-quality verdict (as
 * a strength or weakness note — never a score), any gap, any candidate
 * question, and the follow-up opportunity itself (only when one was
 * genuinely generated). Pure — no AI call, fully deterministic, and exactly
 * what scripts/smoke-test-answer-analysis.mjs exercises without a network
 * dependency.
 */
export function applyAnalysisToMemory(memory, analysis, { questionId, competency } = {}) {
  let next = memory
  const a = analysis || {}
  const ext = a.extracted || {}
  for (const text of ext.claims || []) next = recordClaim(next, { text, questionId, competency })
  for (const text of ext.achievements || []) next = recordAchievement(next, { text, questionId, competency })
  for (const m of ext.metrics || []) next = recordMetric(next, { ...m, questionId })
  for (const name of ext.projects || []) next = recordProject(next, { name, questionId })
  for (const name of ext.companies || []) next = recordCompany(next, { name, questionId })
  for (const text of ext.responsibilities || []) next = recordResponsibility(next, { text, questionId })
  for (const text of ext.leadership_examples || []) next = recordLeadershipExample(next, { text, questionId })
  if (a.evidence_quality === 'strong') next = recordStrength(next, { text: a.evidence_notes || `Strong evidence for ${competency || 'this competency'}`, competency, questionId })
  if (a.evidence_quality === 'weak' || a.evidence_quality === 'absent') next = recordWeakness(next, { text: a.evidence_notes || `Limited evidence for ${competency || 'this competency'}`, competency, questionId })
  for (const gap of a.gaps || []) next = recordUnansweredItem(next, { topic: gap, questionId })
  if (a.candidate_question_detected) next = recordCandidateQuestion(next, { questionText: a.candidate_question_detected, questionId })
  if (a.should_follow_up && a.follow_up_question) {
    next = recordFollowUpOpportunity(next, { reason: a.follow_up_question, sourceQuestionId: questionId, competency })
  }
  return next
}
