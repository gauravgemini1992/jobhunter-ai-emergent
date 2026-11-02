// Interview Intelligence Rebuild (Part C, Sept 2026) — Competency Question
// Generation. Governing directive priority C: "REAL, MULTI-ROLE QUESTION
// GENERATION." Generates ONE question at a time, targeted at a SPECIFIC
// competency (a single entry from competency-matrix.js's
// resolveCompetencyPlan().competencies), rather than
// interview.service.js's startSession(), which generates a batch of
// `questionCount` questions upfront from one freeform prompt. This is what
// lets a live interview move one competency at a time and slot a genuine
// follow-up (answer-analysis.service.js, commit 801429d) in between turns,
// instead of only ever working through a fixed pre-generated list -- the
// "disconnected modules" gap Gaurav's governing directive opens with.
//
// SCOPE (per the governing directive's explicit A-K priority order): this
// file is priority C, plus D (seniority-aware depth) via the competency's
// own `depth_guidance` (already resolved by the caller through
// resolveCompetencyPlan() in competency-matrix.js). It does NOT decide
// WHICH competency to ask about next, or when a competency counts as
// "covered" -- that is the coverage engine, priority E, not yet built. It
// does NOT wire itself into the live session route -- that is priority
// F-I. Given an already-resolved competency, it produces one real,
// type-bounded, depth-calibrated question for it. Composes with, never
// replaces:
//   - competency-matrix.js: supplies INTERVIEW_QUESTION_TYPES/DEPTH_TIERS
//     (imported directly, not re-declared, so there is exactly one source
//     of truth for both) and lintQuestionTextForCategoryDrift() to enforce
//     directive Section 2's "reject or regenerate a question if it crosses
//     the configured boundary."
//   - role-profile.js / interviewer-persona.js: role + voice context,
//     consumed the same way answer-analysis.service.js already does.
//   - conversation-memory.js: avoid repeating already-covered ground.
//
// QUESTION SHAPE deliberately matches (a superset of)
// interview.service.js's existing startSession() batch-question shape --
// question / why_asked / what_theyre_evaluating / answer_framework / hints
// / green_flags / red_flags / sample_strong_answer_outline /
// expected_duration_sec / difficulty -- so evaluateAnswer() and the
// existing UI can consume a question produced here with zero further
// adaptation once priority I wires this in. Per Section 12: extend rather
// than replace.
//
// NEVER LEAVES THE CANDIDATE STUCK (directive Section 10): a generated
// question that keeps drifting across the type boundary after one
// corrective retry, or an AI call that fails outright, degrades to
// buildTemplateFallbackQuestion() -- a deterministic, structurally
// type-correct question built directly from the competency's own
// label/description/goodEvidence. Every returned question carries a
// `generation_meta.method` so the caller/telemetry can tell a real
// generation from a fallback (directive Section 5: explainable
// provenance) -- mirrors answer-analysis.service.js's own
// never-block-the-interview discipline.
//
// TESTABILITY: same discipline as answer-analysis.service.js -- this
// genuinely needs an LLM call for the real-generation path, so it is NOT
// plain-node-smoke-testable. Every AI-calling function accepts an
// injectable `generateJSON` (defaulting to the real provider), so
// scripts/smoke-test-question-generation.mjs exercises the FULL
// orchestration -- prompt building, schema validation, defensive
// normalization, drift-lint retry, template fallback -- with a fake,
// deterministic response and zero network/API-key dependency. Run via:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-question-generation.mjs
import { z } from 'zod'
import { aiService } from '@/services/ai/ai.service'
import { AI_OPERATIONS } from '@/services/ai/task-routing'
import { describeRoleProfile } from './role-profile.js'
import { summarizeMemory } from './conversation-memory.js'
import { INTERVIEW_QUESTION_TYPES, DEPTH_TIERS, lintQuestionTextForCategoryDrift, foreignTypePhrases } from './competency-matrix.js'
import { validateQuestion, validateBridge, buildRegenerationAddendum, summarizeIssues } from './question-validator.js'
import { buildGroundedPrimary } from './question-fallbacks.js'
import { BRIDGE_KINDS, pickBridge, composeSpokenQuestion } from './continuity-engine.js'

export const ANSWER_FRAMEWORKS = ['STAR', 'CARL', 'technical_walkthrough', 'first_principles']

// Mirrors interview.service.js's own "Question type semantics" comment
// verbatim (see that file's startSession()) so the batch generator and this
// per-question generator never drift into two different definitions of the
// same 4 types.
const TYPE_SEMANTICS = {
  technical: 'role-specific hands-on questions (code, systems, tools, domain concepts) -- probing actual professional/technical/domain knowledge, never a career/motivation question and never a hypothetical scenario',
  behavioral: 'a past-experience question requiring a real, specific STAR-format story about something that actually happened to this candidate -- never a bare technical-term definition, never a hypothetical',
  hr: 'culture-fit, motivation, compensation, notice-period, and other career/employment/HR topics -- never technical depth, never a system/architecture design ask',
  scenario: 'a hypothetical situation the candidate has not necessarily lived, framed as "if X happened, what would you do" -- never simply "tell me about a time" unless the round is explicitly configured as a behavioral+scenario hybrid',
}

function depthTierToDifficulty(tier) {
  const t = DEPTH_TIERS.find((d) => d.tier === tier)
  const rank = t ? t.rank : 2 // unrecognized/absent tier: treat as roughly 'mid', matching competency-matrix.js's own LEVEL_DEFAULT_TIER mid-default
  if (rank <= 1) return 'easy' // entry, junior
  if (rank <= 3) return 'medium' // mid, senior
  return 'hard' // lead, manager, director, vp_executive
}

// -------- Prompt construction (pure) --------

// Engine v2 only. One sentence that names the stock phrasings belonging to the OTHER interview types, grouped by the type each
// belongs to (for a technical round: `behavioral: "tell me about a time", ...; scenario: "suppose", ...`), because the question
// checker rejects them. Empty when the type is unknown or there is nothing to avoid.
function avoidPhrasingNote(type, allowHybridWith) {
  const byType = new Map()
  for (const { foreignType, say } of foreignTypePhrases(type, { allowHybridWith })) {
    if (!byType.has(foreignType)) byType.set(foreignType, [])
    byType.get(foreignType).push(`"${say}"`)
  }
  if (!byType.size) return ''
  const groups = [...byType].map(([foreignType, phrases]) => `${foreignType}: ${phrases.join(', ')}`).join('; ')
  return ` Stock phrasings that belong to other interview types are rejected by the question checker, so never use them or their framing (${groups}). Ask the question directly, in the voice of a ${type} question.`
}

// Deliberately grounds the model in the SAME structural boundary
// competency-matrix.js enforces mechanically (isCompetencyValidForType() at
// the caller's competency-selection step, lintQuestionTextForCategoryDrift()
// after generation here) -- the prompt is the first line of defense, the
// lint is the safety net, matching this module's own header.
// Engine v2 adds four optional inputs, all of which are plain text the caller has already prepared:
//   dossierBlock / fieldNotesBlock / depthNote  who the candidate is, what real work looks like in the field at this
//                                               depth, and how deep to pitch the question
//   bridgeRequest {summary}                     also write a one-sentence lead-in, because this question starts a new
//                                               topic right after the candidate's last answer
// With none of them the prompt is byte-for-byte what it was before (tests/interview/question-generation-v2.mjs compares it,
// for 19 fixed inputs, with digests of what the original code built).
export function buildCompetencyQuestionPrompt({ competency, type, roleProfile, persona, jobDescription, companyBrief, memory, priorQuestionTexts, allowHybridWith = [], dossierBlock, fieldNotesBlock, depthNote, bridgeRequest } = {}) {
  const memorySummary = summarizeMemory(memory)
  const semantics = TYPE_SEMANTICS[type] || 'stay strictly within the declared interview type'
  const hybridNote = allowHybridWith.length ? ` This round is explicitly configured as a ${[type, ...allowHybridWith].join('+')} hybrid round, so overlap with ${allowHybridWith.join(', ')} framing is allowed.` : ''
  const hasBackground = !!(dossierBlock || fieldNotesBlock || depthNote)
  const v2Context = [
    depthNote ? `\n\nQUESTION DEPTH FOR THIS CANDIDATE: ${depthNote}` : '',
    dossierBlock ? `\n\n${dossierBlock}` : '',
    fieldNotesBlock ? `\n\n${fieldNotesBlock}` : '',
    bridgeRequest ? `\n\nTHE CANDIDATE HAS JUST FINISHED ANSWERING ABOUT SOMETHING ELSE (summary: ${bridgeRequest.summary}). This question starts a new topic, so you also write a short lead-in (see "bridge" below).` : '',
  ].join('')
  const v2Task = hasBackground
    ? '\n\nHOW TO WRITE IT: say it the way a skilled human interviewer would say it aloud: one or two short, natural sentences that ask for ONE thing. When the candidate\'s background above gives something real that fits this competency (a role, a project, an achievement or a tool), build the question on that, in your own words -- never read the résumé back or list it. Otherwise ask a specific question about real work in this field at this candidate\'s level. Use present-day terminology for the field. Do not name an employer, tool or number that is not in the background above or the job description. No stock questions ("tell me about yourself"), no textbook definitions, no yes/no questions, no praise.'
    : ''
  // Engine v2 only (the classic prompt stays byte-for-byte as it was): name the stock phrasings that belong to the OTHER interview
  // types. The checker rejects them, and a rejected first write used to cost a second model call (about 2.6 s) on every turn
  // that needed a new topic. Grouped by the type they belong to so the writer sees why.
  const v2Avoid = (hasBackground || bridgeRequest) ? avoidPhrasingNote(type, allowHybridWith) : ''
  const bridgeField = bridgeRequest
    ? ',\n  "bridge": "ONE short sentence (at most 20 words) that closes the previous answer and leads into this question. Refer to something the candidate actually said. Stay neutral: no praise, no judgement, no question."'
    : ''
  const system = `You are an expert, fair interviewer conducting a real ${type} interview round. Your ONLY job right now is to write ONE excellent, specific interview question that probes the named competency -- nothing else. STRICT RULE: a ${type} question means ${semantics}.${hybridNote} Never cross into a different interview type's territory. Never fabricate or presuppose any fact about this specific candidate's background, employers, or projects that was not given to you -- ask an open question that lets them supply their own real experience. Never write a generic, low-effort question -- make it specific enough that a vague, rehearsed answer would be obviously inadequate. Output STRICT JSON only.`
  const user = `INTERVIEWER STYLE: ${persona?.communicationStyle || 'professional and fair'} (round: ${persona?.interviewRound || 'general'}, technical depth: ${persona?.technicalDepth || 'moderate'})
${roleProfile ? `\nCANDIDATE / ROLE CONTEXT:\n${describeRoleProfile(roleProfile)}` : ''}

COMPETENCY TO PROBE: ${competency?.label || 'General fit'}
Competency description: ${competency?.description || 'n/a'}
What good evidence looks like: ${competency?.goodEvidence || 'n/a'}
${competency?.depth_guidance ? `\nDEPTH CALIBRATION (shape the actual scope of reasoning/ownership/scale expected -- not just vocabulary):\n${competency.depth_guidance}` : ''}${v2Context}
${jobDescription ? `\nJOB DESCRIPTION (ground the question in this when it genuinely helps; never invent a requirement not implied by it):\n${jobDescription.slice(0, 1500)}` : ''}
${companyBrief && !companyBrief._error ? `\nCOMPANY CONTEXT (${companyBrief._disclaimer || 'best-effort, verify before relying on it'}):\nInterview style: ${companyBrief.interview_style || 'unknown'}\nCulture pillars: ${(companyBrief.culture_pillars || []).join(', ') || 'unknown'}\nWhat they likely value: ${(companyBrief.strengths_for_candidate || []).join(', ') || 'unknown'}` : ''}
${memorySummary ? `\nWHAT WE ALREADY KNOW FROM EARLIER IN THIS INTERVIEW (do not re-ask anything already covered here):\n${memorySummary}` : ''}
${Array.isArray(priorQuestionTexts) && priorQuestionTexts.length ? `\nQUESTIONS ALREADY ASKED THIS INTERVIEW (never repeat or closely rephrase any of these):\n${priorQuestionTexts.slice(-8).map((q) => `- ${q}`).join('\n')}` : ''}

TASK: Write ONE ${type} interview question that probes "${competency?.label || 'this competency'}" for this specific candidate.${v2Task}${v2Avoid}

Return JSON:
{
  "question": "the actual interview question -- one question, not several stacked together",
  "why_asked": "why an interviewer would ask THIS candidate THIS question right now",
  "what_theyre_evaluating": "the specific skill/trait being assessed (should map to the named competency)",
  "answer_framework": "STAR|CARL|technical_walkthrough|first_principles",
  "hints": ["2-3 hints for a good answer"],
  "green_flags": ["things a strong answer would include"],
  "red_flags": ["things to avoid"],
  "sample_strong_answer_outline": "3-5 bullet outline (not a script)",
  "expected_duration_sec": 60-300${bridgeField}
}`
  return { system, user }
}

// Appended to the user prompt on a corrective retry, naming the SPECIFIC
// drift reason(s) lintQuestionTextForCategoryDrift() found in the previous
// attempt -- a targeted correction, not a generic "try again."
function buildDriftCorrectionAddendum(reasons) {
  const why = (reasons || []).map((r) => `- crossed into ${r.foreignType} territory: ${r.why}`).join('\n')
  return `\n\nYOUR PREVIOUS ATTEMPT WAS REJECTED for crossing the configured interview-type boundary:\n${why || '- drifted outside the declared type'}\nRewrite the question so it stays strictly within the declared type this time, while still probing the same competency.`
}

// -------- Response schema + defensive normalization --------

// Deliberately LENIENT: the only thing this schema insists on is "a JSON object". Everything else -- an outline
// returned as an array instead of a string, hints as one string, a duration as "60-120" -- is repaired by
// normalizeGeneratedQuestion() below. A strict schema here used to throw on harmless shape slips (seen live:
// sample_strong_answer_outline returned as an array) and silently replace a good, specific question with a
// generic template. normalizeGeneratedQuestion() is the real gatekeeper: it requires usable question text.
export const GeneratedQuestionSchema = z.object({}).passthrough()

// ---- Tolerant coercion helpers (pure) ----
function asText(v) {
  if (typeof v === 'string') return v.trim()
  // A bare number is not text (the original contract: non-string list entries are dropped, never stringified).
  if (Array.isArray(v)) {
    const parts = v.map(asText).filter(Boolean)
    return parts.length > 1 ? parts.map((p) => `- ${p.replace(/^[-•*]\s*/, '')}`).join('\n') : (parts[0] || '')
  }
  if (v && typeof v === 'object') return asText(v.text ?? v.question ?? v.content ?? '')
  return ''
}
function asList(v) {
  if (Array.isArray(v)) return v.map(asText).filter(Boolean)
  if (typeof v === 'string') return v.split(/\n+|;\s+/).map((s) => s.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim()).filter(Boolean)
  return []
}
function asSeconds(v, fallback) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' ? Number((v.match(/\d+(?:\.\d+)?/) || [])[0]) : NaN)
  return Number.isFinite(n) ? Math.max(30, Math.min(600, Math.round(n))) : fallback
}
// Some models wrap the object: [{...}], {"questions":[{...}]}, {"question":{"text":"..."}}.
function unwrapGenerated(raw) {
  let r = raw
  if (Array.isArray(r)) r = r.find((x) => x && typeof x === 'object') || {}
  if (r && typeof r === 'object' && !asText(r.question) && Array.isArray(r.questions)) r = r.questions.find((x) => x && typeof x === 'object') || {}
  return r && typeof r === 'object' ? r : {}
}

// The complete, safe question shape every path through this module returns
// -- real generation, template fallback, or an outright guard/error. Having
// one shared shape-builder means every caller can rely on every field
// existing, always, regardless of which path produced the question.
function baseQuestionShape({ competency, type, depthTier } = {}) {
  return {
    question: '',
    why_asked: '',
    what_theyre_evaluating: competency?.label || '',
    answer_framework: 'STAR',
    hints: [],
    green_flags: [],
    red_flags: [],
    sample_strong_answer_outline: '',
    difficulty: depthTierToDifficulty(depthTier),
    expected_duration_sec: 120,
    interview_type: type ?? null,
    competency_id: competency?.id || null,
    competency_label: competency?.label || null,
    depth_tier: depthTier || null,
    // Distinguishes a fresh competency question from one generated as a
    // follow-up (answer-analysis.service.js's follow_up_question) once
    // priority F/I composes the two into one live turn sequence.
    is_follow_up: false,
  }
}

// Coerces WHATEVER comes back (schema-validated, raw, or partially
// malformed) into the complete safe shape above. Pure, synchronous, never
// throws -- matching answer-analysis.service.js's normalizeAnalysisResponse()
// discipline exactly.
export function normalizeGeneratedQuestion(raw, { competency, type, depthTier } = {}) {
  const r = unwrapGenerated(raw)
  const base = baseQuestionShape({ competency, type, depthTier })
  const question = asText(r.question) || asText(r.text) || asText(r.core_question)
  const framework = typeof r.answer_framework === 'string' ? r.answer_framework.trim() : ''
  return {
    ...base,
    question,
    why_asked: asText(r.why_asked) || base.why_asked,
    what_theyre_evaluating: asText(r.what_theyre_evaluating) || base.what_theyre_evaluating,
    answer_framework: ANSWER_FRAMEWORKS.includes(framework) ? framework : base.answer_framework,
    hints: asList(r.hints),
    green_flags: asList(r.green_flags),
    red_flags: asList(r.red_flags),
    sample_strong_answer_outline: asText(r.sample_strong_answer_outline) || base.sample_strong_answer_outline,
    expected_duration_sec: asSeconds(r.expected_duration_sec, base.expected_duration_sec),
  }
}

// Deterministic, zero-AI fallback built directly from the competency's own
// library entry -- structurally type-correct by construction (it is built
// from a competency already validated for this type by
// isCompetencyValidForType() at the caller's selection step), so it needs
// no drift-lint pass of its own. This is what guarantees directive Section
// 10's "the candidate must never become stuck between questions" even under
// a total AI outage.
const TEMPLATE_OPENERS = {
  technical: (label) => `Walk me through how you'd approach ${label.toLowerCase()} in practice -- talk through your actual reasoning, not just the end result.`,
  behavioral: (label) => `Tell me about a real time you had to demonstrate ${label.toLowerCase()}. What was the situation, what did you specifically do, and what happened as a result?`,
  hr: (label) => `Let's talk about ${label.toLowerCase()} -- what's genuinely driving this for you right now?`,
  scenario: (label) => `Imagine a situation where ${label.toLowerCase()} is suddenly at risk. What would your first few moves be, and why those specifically?`,
}

export function buildTemplateFallbackQuestion({ competency, type, depthTier } = {}) {
  const label = competency?.label || 'this area'
  const opener = (TEMPLATE_OPENERS[type] || TEMPLATE_OPENERS.behavioral)(label)
  return normalizeGeneratedQuestion({
    question: opener,
    why_asked: 'A direct, competency-grounded question, used because live generation was unavailable this turn.',
    what_theyre_evaluating: label,
    answer_framework: type === 'technical' ? 'technical_walkthrough' : 'STAR',
    hints: competency?.goodEvidence ? [competency.goodEvidence] : [],
    green_flags: competency?.goodEvidence ? [competency.goodEvidence] : [],
    red_flags: ['A vague, generic answer with no specific, concrete detail'],
    sample_strong_answer_outline: '',
    expected_duration_sec: 120,
  }, { competency, type, depthTier })
}

async function defaultGenerateJSON(args) {
  const { provider, model } = aiService.providerFor(AI_OPERATIONS.INTERVIEW_COMPETENCY_QUESTION)
  return provider.generateJSON({ ...args, model })
}

// ---------------------------------------------------------------------------------------------------------------
// Engine v2: the same writer, told who the candidate is, with every question it writes checked
// ---------------------------------------------------------------------------------------------------------------
//
//   1. the writer gets the candidate's background, the field notes and the depth to pitch at
//   2. its question goes through the question checker (question-validator.js); only a BLOCK issue matters, warnings
//      are recorded and the question is still asked
//   3. a rejected question gets ONE rewrite, told exactly what was wrong and shown what was rejected
//   4. a second rejection, or a model that is down, falls back to a question built from the candidate's own résumé
//      (question-fallbacks.js), and only if even that fails to the old competency template
//   5. when the topic changes, a one-sentence lead-in is put in front of the question: written by the model when it
//      passes the lead-in check, otherwise a neutral line from a fixed pool
//
// The result has the usual shape plus `core_question` (the question alone), `bridge`, `bridge_id` and `bridge_kind`;
// `question` is what is SPOKEN: the lead-in followed by the question.

const BRIDGE_SUMMARY_MAX = 300

function rewriteAddendum(rejected) {
  const shown = rejected?.text ? `\n\nREJECTED QUESTION: "${String(rejected.text).slice(0, 400)}"` : ''
  return `${shown}\n${buildRegenerationAddendum(rejected?.issues)}`
}

async function generateQuestionV2(input) {
  const {
    competency, type, roleProfile, persona, jobDescription, companyBrief, memory, priorQuestionTexts,
    allowHybridWith = [], depthTier, userId, generateJSON,
    dossier, dossierBlock, fieldNotesBlock, depthNote, family, role, bridgeKind, avoidBridgeId, avoidBridgeIds, lastAnswer, lastAnswerSummary, previousQuestion, seed,
  } = input
  const prior = Array.isArray(priorQuestionTexts) ? priorQuestionTexts : []
  const hybrid = Array.isArray(allowHybridWith) ? allowHybridWith : []
  const allowTerms = typeof role === 'string' && role.trim() ? [role.trim()] : []
  const kind = BRIDGE_KINDS.includes(bridgeKind) ? bridgeKind : null
  const summary = typeof lastAnswerSummary === 'string' ? lastAnswerSummary.replace(/\s+/g, ' ').trim().slice(0, BRIDGE_SUMMARY_MAX) : ''
  const asksForLeadIn = kind === 'transition' && !!summary
  const call = generateJSON || defaultGenerateJSON

  const { system, user } = buildCompetencyQuestionPrompt({
    competency, type, roleProfile, persona, jobDescription, companyBrief, memory, priorQuestionTexts: prior, allowHybridWith: hybrid,
    dossierBlock, fieldNotesBlock, depthNote, bridgeRequest: asksForLeadIn ? { summary } : null,
  })

  const check = (text) => {
    const verdict = validateQuestion({ kind: 'primary', text, type, tier: depthTier, family, dossier, memory, priorQuestions: prior, groundingText: jobDescription, allowTerms })
    let issues = verdict.issues
    if (hybrid.length) {
      // a hybrid round may borrow the other type's phrasing: judge the drift with that allowance instead
      issues = issues.filter((i) => i.code !== 'category_drift')
      const lint = lintQuestionTextForCategoryDrift(verdict.text, type, { allowHybridWith: hybrid })
      if (lint.suspicious) issues = [...issues, { code: 'category_drift', severity: 'block', message: `It reads like a ${lint.reasons[0].foreignType} question (${lint.reasons[0].why}) in a ${type} interview.` }]
    }
    return { ok: !issues.some((i) => i.severity === 'block'), text: verdict.text, issues }
  }

  const leadIn = (rawLeadIn) => {
    if (!kind) return { text: '', id: null, source: null }
    if (asksForLeadIn && typeof rawLeadIn === 'string' && rawLeadIn.trim()) {
      const v = validateBridge({ text: rawLeadIn, answerText: typeof lastAnswer === 'string' ? lastAnswer : '', previousQuestion, dossier, memory, groundingText: jobDescription, allowTerms })
      if (v.ok && v.text) return { text: v.text, id: 'ai', source: 'ai' }
    }
    const pick = pickBridge({ kind, seed: `${seed ?? ''}|bridge`, avoidId: avoidBridgeId, avoidIds: avoidBridgeIds })
    return pick ? { text: pick.text, id: pick.id, source: 'pool' } : { text: '', id: null, source: null }
  }

  const finish = (base, core, rawLeadIn, meta) => {
    const lead = leadIn(rawLeadIn)
    return {
      ...base,
      question: composeSpokenQuestion({ bridge: lead.text, core }),
      core_question: core,
      bridge: lead.text,
      bridge_id: lead.text ? lead.id : null,
      bridge_kind: lead.text ? kind : null,
      generation_meta: { engine: 'v2', ...meta, bridge: { source: lead.source, id: lead.text ? lead.id : null, kind: lead.text ? kind : null } },
    }
  }

  let rejected = null
  let firstIssues = ''
  let attempts = 0
  let callFailed = false
  for (let attempt = 0; attempt < 2; attempt += 1) {
    attempts = attempt + 1
    let raw
    let salvaged = false
    try {
      raw = await call({
        messages: [{ role: 'system', content: system }, { role: 'user', content: attempt === 0 ? user : user + rewriteAddendum(rejected) }],
        temperature: attempt === 0 ? 0.6 : 0.4,
        userId,
        operation: AI_OPERATIONS.INTERVIEW_COMPETENCY_QUESTION,
        schema: GeneratedQuestionSchema,
      })
    } catch (e) {
      const rescue = e && e.rawOutput !== undefined ? normalizeGeneratedQuestion(e.rawOutput, { competency, type, depthTier }) : null
      if (rescue && rescue.question) {
        raw = e.rawOutput
        salvaged = true
        console.warn('[interview/question-generation] reply had an unexpected shape; salvaged the question instead of falling back:', e?.message || e)
      } else {
        console.warn('[interview/question-generation] generation call failed, using a question built from the résumé:', e?.message || e)
        callFailed = true
        break
      }
    }

    const normalized = normalizeGeneratedQuestion(raw, { competency, type, depthTier })
    const verdict = check(normalized.question)
    if (verdict.ok) {
      const method = attempt === 0 ? (salvaged ? 'ai_salvaged' : 'ai') : (salvaged ? 'ai_retry_salvaged' : 'ai_retry_after_check')
      const warnings = verdict.issues.map((i) => i.code)
      return finish(normalized, verdict.text, unwrapGenerated(raw).bridge, { method, salvaged, attempts, first_issues: firstIssues, warnings })
    }
    rejected = { text: verdict.text || normalized.question, issues: verdict.issues }
    if (attempt === 0) firstIssues = summarizeIssues(verdict.issues)
    console.warn(`[interview/question-generation] question rejected by the checker (attempt ${attempt + 1}): ${summarizeIssues(verdict.issues)}`)
  }

  // Two rejections, or no model: a question built from the candidate's own résumé, checked the same way.
  const grounded = buildGroundedPrimary({
    competency, type, tier: depthTier, dossier, role, family, memory, priorQuestions: prior, groundingText: jobDescription, allowTerms, seed,
  })
  const fallbackBase = buildTemplateFallbackQuestion({ competency, type, depthTier })
  const failureMeta = { attempts, first_issues: callFailed && !firstIssues ? 'model_unavailable' : firstIssues, salvaged: false, warnings: [] }
  if (grounded.ok) {
    return finish(
      { ...fallbackBase, why_asked: 'A question built from the candidate\'s own background, used because the written question did not pass the quality check.' },
      grounded.text, null,
      { method: 'grounded_fallback', basis: grounded.basis, anchor: grounded.anchor, ...failureMeta },
    )
  }
  return finish(fallbackBase, fallbackBase.question, null, { method: 'template_fallback_after_check', ...failureMeta })
}

/**
 * Generate ONE question targeting a specific, already-resolved competency.
 * Never throws and never returns an unusable question: a drift-flagged
 * generation gets one corrective retry; a still-flagged retry, an outright
 * AI failure, or a missing/invalid competency/type all degrade to
 * buildTemplateFallbackQuestion() rather than blocking the interview.
 * `generation_meta.method` always says which path actually produced the
 * returned question.
 *
 * @param {object} input
 * @param {object} input.competency - one entry from resolveCompetencyPlan().competencies (competency-matrix.js) -- {id, label, description, goodEvidence, questionTypes, depth_guidance}
 * @param {string} input.type - one of competency-matrix.js's INTERVIEW_QUESTION_TYPES
 * @param {object} [input.roleProfile] - role-profile.js's resolveRoleProfile() output
 * @param {object} [input.persona] - interviewer-persona.js's generateInterviewerPersona() output
 * @param {string} [input.jobDescription]
 * @param {object} [input.companyBrief] - companies.service.js's summarize() output (best-effort; a failed/absent brief is silently omitted from the prompt)
 * @param {object} [input.memory] - a conversation-memory.js memory object
 * @param {string[]} [input.priorQuestionTexts] - question texts already asked this interview, to avoid repetition
 * @param {string[]} [input.allowHybridWith] - other types explicitly permitted to overlap for this round
 * @param {string} [input.depthTier] - one of competency-matrix.js's DEPTH_TIERS tier ids
 * @param {string} [input.userId]
 * @param {Function} [input.generateJSON] - injectable for tests; defaults to the real AI provider
 *
 * Engine v2 (only when `input.engine === 'v2'`; anything else is exactly the behaviour above):
 * @param {'v2'} [input.engine]
 * @param {object} [input.dossier] - candidate-dossier.js's buildCandidateDossier() output, for the checker and the résumé fallback
 * @param {string} [input.dossierBlock] - describeDossier() text for the prompt
 * @param {string} [input.fieldNotesBlock] - describeFieldNotes() text for the prompt
 * @param {string} [input.depthNote] - calibrateDepth().note for the prompt
 * @param {string} [input.family] - role-family label (terminology check)
 * @param {string} [input.role] - the job being applied for (it may be named in the question)
 * @param {string} [input.bridgeKind] - transition | declined | struggling | refocus: put a one-sentence lead-in in front of the question
 * @param {string} [input.avoidBridgeId] - the lead-in used on the previous turn, not to be used again
 * @param {string[]} [input.avoidBridgeIds] - every lead-in already used in this interview (avoided while an unused wording is left)
 * @param {string} [input.lastAnswer] - the answer just given (grounds the lead-in check)
 * @param {string} [input.lastAnswerSummary] - one or two sentences on it (lets the writer write the lead-in)
 * @param {string} [input.previousQuestion] - the question just answered
 * @param {string|number} [input.seed] - makes the choice of fallback wording and lead-in repeatable
 */
export async function generateCompetencyQuestion({ competency, type, roleProfile, persona, jobDescription, companyBrief, memory, priorQuestionTexts, allowHybridWith = [], depthTier, userId, generateJSON, ...v2 } = {}) {
  if (!competency || typeof competency.label !== 'string' || !competency.label.trim()) {
    return { ...buildTemplateFallbackQuestion({ competency, type, depthTier }), generation_meta: { method: 'template_fallback_missing_competency' } }
  }
  if (!INTERVIEW_QUESTION_TYPES.includes(type)) {
    return { ...baseQuestionShape({ competency, type, depthTier }), generation_meta: { method: 'error_invalid_type' } }
  }
  if (v2.engine === 'v2') {
    return generateQuestionV2({ competency, type, roleProfile, persona, jobDescription, companyBrief, memory, priorQuestionTexts, allowHybridWith, depthTier, userId, generateJSON, ...v2 })
  }

  const { system, user } = buildCompetencyQuestionPrompt({ competency, type, roleProfile, persona, jobDescription, companyBrief, memory, priorQuestionTexts, allowHybridWith })
  const call = generateJSON || defaultGenerateJSON

  let lastLint = null
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw
    let salvaged = false
    try {
      const promptUser = attempt === 0 ? user : user + buildDriftCorrectionAddendum(lastLint?.reasons)
      raw = await call({
        messages: [{ role: 'system', content: system }, { role: 'user', content: promptUser }],
        temperature: 0.6,
        userId,
        operation: AI_OPERATIONS.INTERVIEW_COMPETENCY_QUESTION,
        schema: GeneratedQuestionSchema,
      })
    } catch (e) {
      // The provider throws on a schema mismatch but attaches the parsed JSON it received (`rawOutput`). The
      // model usually DID write a good question and only slipped on the shape of a side field, so repair it
      // instead of throwing the question away for a generic template.
      const rescue = e && e.rawOutput !== undefined ? normalizeGeneratedQuestion(e.rawOutput, { competency, type, depthTier }) : null
      if (rescue && rescue.question) {
        raw = e.rawOutput
        salvaged = true
        console.warn('[interview/question-generation] reply had an unexpected shape; salvaged the question instead of falling back:', e?.message || e)
      } else {
        // A hard call failure (rate limit, provider outage, non-JSON reply) isn't a drift problem a corrective
        // retry could fix -- go straight to the template rather than burning a second attempt. Logged so a real
        // outage stays observable, matching answer-analysis.service.js's own soft-failure logging pattern.
        console.warn('[interview/question-generation] generation call failed, using template fallback:', e?.message || e)
        break
      }
    }

    const normalized = normalizeGeneratedQuestion(raw, { competency, type, depthTier })
    if (!normalized.question) {
      lastLint = { suspicious: true, reasons: [{ foreignType: type, why: 'model returned no usable question text' }] }
      console.warn(`[interview/question-generation] generation returned no usable question text (attempt ${attempt + 1})`)
      continue
    }
    const lint = lintQuestionTextForCategoryDrift(normalized.question, type, { allowHybridWith })
    if (!lint.suspicious) {
      const method = attempt === 0 ? (salvaged ? 'ai_salvaged' : 'ai') : (salvaged ? 'ai_retry_salvaged' : 'ai_retry_after_drift')
      return { ...normalized, generation_meta: { method, lint_flagged_first_pass: attempt > 0, salvaged } }
    }
    lastLint = lint
    console.warn(`[interview/question-generation] generated question flagged for category-boundary drift (attempt ${attempt + 1}):`, lint.reasons)
  }

  // Every attempt either failed outright or kept drifting across the
  // configured type boundary -- never leave the candidate stuck (directive
  // Section 10): fall back to a deterministic, structurally type-correct
  // question built directly from the competency itself.
  return {
    ...buildTemplateFallbackQuestion({ competency, type, depthTier }),
    generation_meta: { method: 'template_fallback_after_drift', last_drift_reasons: lastLint?.reasons || null },
  }
}
