// Task-based AI model/provider routing.
//
// Before this file: every AI call in the product used whichever provider's
// hard-coded default model (openai -> gpt-4o-mini, gemini -> gemini-2.0-flash)
// regardless of task — there was no way to route a harder-reasoning task
// (interview evaluation, ATS reasoning, career intelligence) to a stronger
// model, or a caller-facing choice to a specific model, without editing the
// provider registry directly. This module is the single place that decides
// "which provider + model for this named operation", so it stays cheap by
// default and only escalates model strength for operations that plausibly
// need it — fully overridable per-operation via env vars without code
// changes.
//
// This does NOT replace services/ai/providers/index.js's getProvider() —
// it decides *which* provider/model to ask for; getProvider() still builds
// and caches the actual client.

export const AI_OPERATIONS = Object.freeze({
  RESUME_EXTRACTION: 'resume_extraction',
  RESUME_INTELLIGENCE: 'resume_intelligence',
  JD_INTELLIGENCE: 'jd_intelligence',
  ATS_REASONING: 'ats_reasoning',
  RESUME_TAILORING: 'resume_tailoring',
  INTERVIEW_BLUEPRINT: 'interview_blueprint',
  INTERVIEW_ADAPTIVE_QUESTION: 'interview_adaptive_question',
  INTERVIEW_COMPETENCY_QUESTION: 'interview_competency_question',
  INTERVIEW_EVALUATION: 'interview_evaluation',
  CAREER_INTELLIGENCE: 'career_intelligence',
  NOVA_CHAT: 'nova_chat',
  COACH_CHAT: 'coach_chat',
  COMPANY_INTELLIGENCE: 'company_intelligence',
  COVER_LETTER: 'cover_letter',
  CHAT: 'chat', // generic/unclassified — always stays on the cheap default
})

// Operations judged to plausibly benefit from a stronger model by default.
// This is a starting point, not a permanent verdict — revisit per-operation
// as real usage/quality data comes in via the AI usage dashboard, and any
// entry can be overridden per-environment via AI_MODEL_<OPERATION> below
// without touching this list.
const HEAVY_OPERATIONS = new Set([
  AI_OPERATIONS.ATS_REASONING,
  AI_OPERATIONS.INTERVIEW_EVALUATION,
  AI_OPERATIONS.CAREER_INTELLIGENCE,
  AI_OPERATIONS.RESUME_TAILORING,
  // Interview Intelligence Rebuild (Part C, Sept 2026): genuine per-answer
  // understanding + a specific, non-generic follow-up question grounded in
  // what the candidate actually said (services/interview/answer-analysis.service.js)
  // is exactly the kind of nuanced-reasoning task this escalation exists
  // for — the cheap default model is what produced the generic "tell me
  // more" style follow-ups this rebuild is explicitly replacing.
  AI_OPERATIONS.INTERVIEW_ADAPTIVE_QUESTION,
  // Part C, priority C: a single, competency-targeted, type-bounded
  // question (services/interview/question-generation.service.js) is the
  // SAME caliber of nuanced-reasoning task as the adaptive follow-up above
  // -- arguably more structurally constrained, since it must respect a
  // strict interview-type boundary (directive Section 2) and an explicit
  // seniority depth calibration (Section 4) at once. Kept as its own
  // operation (distinct from INTERVIEW_ADAPTIVE_QUESTION) rather than
  // reusing that one, because they are genuinely different generation
  // steps -- "ask something new about this competency" vs. "understand
  // this answer and maybe follow up on it" -- and this codebase's AI usage
  // dashboard is meant to tell them apart (directive Section 5:
  // explainable provenance).
  AI_OPERATIONS.INTERVIEW_COMPETENCY_QUESTION,
])

// Only used when an operation is in HEAVY_OPERATIONS and no explicit
// AI_MODEL_<OPERATION> override is set.
const HEAVY_MODEL_BY_PROVIDER = {
  openai: process.env.AI_HEAVY_MODEL_OPENAI || 'gpt-4o',
  gemini: process.env.AI_HEAVY_MODEL_GEMINI || 'gemini-2.0-pro',
}

/**
 * Resolve which provider name + model to use for a given named operation.
 *
 * Precedence:
 *   1. AI_MODEL_<OPERATION> env override (exact model, any provider)
 *   2. AI_PROVIDER_<OPERATION> env override (provider only; model falls
 *      through to steps 3/4 for that provider)
 *   3. defaultProviderName passed by the caller (e.g. an AIService instance
 *      explicitly constructed with a provider) — an explicit caller choice
 *      always outranks the global DEFAULT_AI_PROVIDER
 *   4. DEFAULT_AI_PROVIDER env var, else 'openai'
 *
 * Model resolution (once provider is known):
 *   - AI_MODEL_<OPERATION> override, if set
 *   - else, if operation is "heavy", that provider's heavy-model default
 *   - else undefined, meaning "use the provider's own configured default
 *     model" (unchanged pre-existing behavior for anything not opted in)
 *
 * @returns {{ providerName: string, model: string|undefined }}
 */
export function resolveRouting(operation, { defaultProviderName } = {}) {
  const opKey = String(operation || AI_OPERATIONS.CHAT).toUpperCase()
  const providerOverride = process.env[`AI_PROVIDER_${opKey}`]
  const modelOverride = process.env[`AI_MODEL_${opKey}`]

  const providerName = (providerOverride || defaultProviderName || process.env.DEFAULT_AI_PROVIDER || 'openai').toLowerCase()

  if (modelOverride) return { providerName, model: modelOverride }
  if (HEAVY_OPERATIONS.has(operation)) {
    return { providerName, model: HEAVY_MODEL_BY_PROVIDER[providerName] }
  }
  return { providerName, model: undefined }
}

export function isHeavyOperation(operation) { return HEAVY_OPERATIONS.has(operation) }
