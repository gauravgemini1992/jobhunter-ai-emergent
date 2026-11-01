// The v2 turn engine: the live interview loop of the new question engine, one call for the opening question and one
// call per submitted answer. It ties the parts together and owns the order they run in:
//
//   candidate's answer
//     -> answer analysis        (what was said, what kind of reply, which points are worth probing)
//     -> conversation memory + competency coverage
//     -> continuity decision    (continue the topic with a follow-up, or BREAK it -- always with a named reason)
//     -> the next question      (a follow-up built on the answer, or the next topic with a lead-in that rebuilds
//                                continuity), every one passed through the question checker
//
// Where a follow-up comes from, in order, and what happens when it is not good enough:
//   1. the follow-up the answer analysis wrote with its understanding of the answer ('answer_analysis_follow_up')
//   2. the follow-up writer, told the move and the candidate's own words ('follow_up_writer'), or -- when step 1 was
//      rejected by the checker -- told what was wrong with it ('follow_up_rewrite'); at most two model-written
//      follow-ups are tried per turn
//   3. a follow-up assembled from the candidate's own words ('follow_up_grounded'), which needs no model
//   4. nothing usable: the topic ENDS ('follow_up_invalid'); the candidate is never left without a next question
// A clarification ("what do you mean?") or a redirect is answered by restating the question, with no model call.
//
// Everything that can fail degrades instead of throwing: a model that is down gives a grounded question, a failed
// analysis gives "no follow-up, move on". Anything unexpected is for the caller to catch -- interview-orchestrator.js
// does, and recovers through the classic engine ('recovered_from_error').
//
// The engine keeps no state of its own: everything it needs comes in (memory, coverage, turn state, the topic
// "thread", the turn log, the follow-up count) and everything that changed comes back, as new objects. Inputs are
// never modified.
//
// Needs the "@" alias (the answer analysis and the question writer import the AI service). Tests inject the model
// calls: node --import ./scripts/lib/register-at-alias.mjs tests/interview/interview-continuity-simulation.mjs
import { analyzeAnswer, applyAnalysisToMemory } from './answer-analysis.service.js'
import { generateCompetencyQuestion, normalizeGeneratedQuestion, buildTemplateFallbackQuestion } from './question-generation.service.js'
import { writeFollowUp } from './follow-up.service.js'
import { createCoverageTracker, recordCoverageTurn, selectNextCompetency } from './competency-coverage.js'
import { createInterviewTurnState, transition } from './interview-state-machine.js'
import { lintQuestionTextForCategoryDrift } from './competency-matrix.js'
import { validateQuestion, summarizeIssues } from './question-validator.js'
import { buildGroundedFollowUp } from './question-fallbacks.js'
import { describeDossier } from './candidate-dossier.js'
import { fieldNotesFor, describeFieldNotes } from './field-knowledge.js'
import {
  createThread, normalizeThread, recordAnswerInThread, recordFollowUpInThread, summarizeThread, anchorWasUsed,
  decideNextStep, breakTopic, buildTurnLogEntry, appendTurnLog,
} from './continuity-engine.js'

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v) => (typeof v === 'string' ? v.trim() : '')
const REPAIR_MOVES = new Set(['clarify_request', 'redirect'])

/** A random id for a question, used when the caller gives no id generator of its own. */
export function generateQuestionId() {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

// transition() never throws, but a transition the state machine refuses must not block the interview either: the
// turn state is the lifecycle record here, not a gate on whether the candidate gets a next question.
function safeTransition(turnState, event, meta) {
  const result = transition(turnState, event, meta)
  if (!result.ok) {
    console.warn(`[interview/turn-engine] turn-state transition "${event}" from "${turnState?.state}" failed (${result.error}) -- continuing with the prior state so the interview is never blocked.`)
    return turnState
  }
  return result.state
}

function findCompetencyInPlan(competencyPlan, id) {
  return (competencyPlan?.competencies || []).find((c) => c && c.id === id) || null
}

/** The depth to pitch at, the field the candidate works in, and the background blocks every prompt of the turn gets. */
function backgroundFor({ dossier, calibration, competencyPlan, roleProfile, competencyLabel, type }) {
  const tier = text(calibration?.tier) || text(competencyPlan?.depth_tier) || 'mid'
  const family = text(roleProfile?.role_family?.label) || undefined
  const role = text(roleProfile?.role) || undefined
  return {
    tier,
    family,
    role,
    depthNote: text(calibration?.note),
    dossierBlock: describeDossier(dossier),
    fieldNotesBlock: describeFieldNotes(fieldNotesFor({ family, tier, competencyLabel, type }), { type }),
  }
}

/** A question as the rest of the system sees it: its own id, its topic, and the spoken text next to the core question. */
function shapeQuestion(q, { id, threadId, isFollowUp }) {
  const raw = isObj(q) ? q : {}
  const core = text(raw.core_question) || text(raw.question)
  return {
    ...raw,
    id,
    thread_id: threadId,
    is_follow_up: !!isFollowUp,
    question: text(raw.question) || core,
    core_question: core,
    bridge: typeof raw.bridge === 'string' ? raw.bridge : '',
    bridge_id: raw.bridge_id ?? null,
    bridge_kind: raw.bridge_kind ?? null,
    generation_meta: { engine: 'v2', ...(isObj(raw.generation_meta) ? raw.generation_meta : {}) },
  }
}

/** A first question for a topic is never empty: when the writer path produced nothing, the competency's own template. */
function nonEmptyFirstQuestion(generated, { competency, type, depthTier }) {
  if (isObj(generated) && text(generated.question)) return generated
  const fallback = buildTemplateFallbackQuestion({ competency, type: type || 'behavioral', depthTier })
  return { ...fallback, generation_meta: { method: 'template_fallback_empty_question' } }
}

// ---------------------------------------------------------------------------------------------------------------
// The opening question
// ---------------------------------------------------------------------------------------------------------------

/**
 * Session start: the coverage tracker, the turn state, the first topic and its first question.
 *
 * @param {object} input
 * @param {object} input.competencyPlan  competency-matrix.js's resolveCompetencyPlan() output
 * @param {object} [input.roleProfile] @param {object} [input.persona] @param {string} [input.jobDescription]
 * @param {object} [input.companyBrief] @param {string} [input.resumeText] @param {string} [input.userId]
 * @param {Function} [input.generateQuestionJSON]  injectable model call
 * @param {object} [input.dossier]      candidate-dossier.js's buildCandidateDossier() output
 * @param {{tier: string, note: string}} [input.calibration]  candidate-dossier.js's calibrateDepth() output
 * @param {string|number} [input.seed]  makes fallback wording repeatable
 * @param {Function} [input.newId]      id generator for the question
 * @returns {Promise<{turnState: object, coverage: object, question: object, thread: object, turnLog: object[], followUpsUsed: number}>}
 */
export async function startTurnsV2({
  competencyPlan, roleProfile, persona, jobDescription, companyBrief, resumeText, userId, generateQuestionJSON,
  dossier, calibration, seed, newId = generateQuestionId,
} = {}) {
  let turnState = createInterviewTurnState()
  turnState = safeTransition(turnState, 'start')

  const coverage = createCoverageTracker({ competencies: competencyPlan?.competencies })
  const firstItem = selectNextCompetency({ tracker: coverage, jobDescription, resumeText })
  const competency = firstItem ? (findCompetencyInPlan(competencyPlan, firstItem.id) || firstItem) : null
  const type = competencyPlan?.type
  const bg = backgroundFor({ dossier, calibration, competencyPlan, roleProfile, competencyLabel: competency?.label, type })

  const generated = nonEmptyFirstQuestion(await generateCompetencyQuestion({
    engine: 'v2', competency, type, roleProfile, persona, jobDescription, companyBrief, depthTier: bg.tier, userId, generateJSON: generateQuestionJSON,
    dossier, dossierBlock: bg.dossierBlock, fieldNotesBlock: bg.fieldNotesBlock, depthNote: bg.depthNote, family: bg.family, role: bg.role, seed: `${seed ?? ''}|open`,
  }), { competency, type, depthTier: bg.tier })

  const id = newId()
  const question = shapeQuestion(generated, { id, threadId: id, isFollowUp: false })
  turnState = safeTransition(turnState, 'present_question', { competencyId: competency?.id })
  const thread = createThread({ questionId: id, competencyId: competency?.id, competencyLabel: competency?.label })
  const turnLog = appendTurnLog([], buildTurnLogEntry({
    n: 0, questionId: id, competencyId: competency?.id, kind: 'primary', decision: { action: 'start', reason: 'opening_question' },
    method: question.generation_meta.method, bridgeId: null, issues: question.generation_meta.first_issues,
  }))
  return { turnState, coverage, question, thread, turnLog, followUpsUsed: 0 }
}

// ---------------------------------------------------------------------------------------------------------------
// Writing the follow-up
// ---------------------------------------------------------------------------------------------------------------

/**
 * The follow-up text for a decision to continue the topic, or nothing when no acceptable one can be made.
 * @returns {Promise<{ok: boolean, text: string, method: string|null, basis: string|null, issues: string, writerCalls: number}>}
 */
async function composeFollowUp(c) {
  const { decision, analysis, answer, coreQuestion, topic, ctx } = c
  const move = decision.move
  const repairing = REPAIR_MOVES.has(move)
  const hooks = (Array.isArray(analysis.hooks) ? analysis.hooks : []).filter((h) => isObj(h) && text(h.anchor))
  const firstUnused = hooks.find((h) => !anchorWasUsed(topic, h.anchor)) || null
  const anchor = repairing ? '' : (text(decision.anchor) || text(firstUnused?.anchor))
  const hook = decision.hook || (firstUnused && firstUnused.anchor === anchor ? firstUnused : null)
  const contextAnchor = move === 'probe_gap' ? text(hooks.find((h) => h.anchor !== anchor)?.anchor) : ''
  const out = { ok: false, text: '', method: null, basis: null, issues: '', writerCalls: 0 }

  const check = (candidate) => {
    const verdict = validateQuestion({
      kind: 'follow_up', text: candidate, move, anchor: anchor || undefined, type: ctx.type, tier: ctx.tier, family: ctx.family, dossier: ctx.dossier,
      memory: ctx.memory, priorQuestions: ctx.priorQuestionTexts, previousQuestion: coreQuestion, answerText: answer, groundingText: ctx.jobDescription,
      allowTerms: ctx.role ? [ctx.role] : [],
    })
    let issues = verdict.issues
    if (ctx.type) {
      // The question checker only warns about a follow-up that borrows another interview type's style; the type
      // boundary is strict for follow-ups too, so a drift is a block here (a hybrid round gets its allowance).
      const lint = lintQuestionTextForCategoryDrift(verdict.text, ctx.type, { allowHybridWith: ctx.allowHybridWith })
      issues = issues.filter((i) => i.code !== 'category_drift')
      if (lint.suspicious) issues = [...issues, { code: 'category_drift', severity: 'block', message: `It reads like a ${lint.reasons[0].foreignType} question (${lint.reasons[0].why}) in a ${ctx.type} interview.` }]
    }
    return { ok: !issues.some((i) => i.severity === 'block'), text: verdict.text, issues }
  }
  const accept = (verdict, method) => ({ ...out, ok: true, text: verdict.text, method })
  const noteFirst = (issues) => { if (!out.issues) out.issues = summarizeIssues(issues) }

  // 1. The follow-up the answer analysis wrote.
  let rejected = null
  const own = text(analysis.follow_up_question)
  if (own && !decision.needs_text) {
    const verdict = check(own)
    if (verdict.ok) return accept(verdict, 'answer_analysis_follow_up')
    noteFirst(verdict.issues)
    rejected = { text: verdict.text || own, issues: verdict.issues }
  }

  // 2. The follow-up writer: a first write (a hook the analysis wrote no question for), or the one rewrite.
  if (!repairing) {
    const maxWrites = rejected ? 1 : 2
    let writerDown = false
    for (let i = 0; i < maxWrites && !writerDown; i += 1) {
      out.writerCalls += 1
      const written = await writeFollowUp({
        userId: ctx.userId, generateJSON: ctx.generateFollowUpJSON, move, anchor, hook, question: coreQuestion, answer, competency: ctx.competencyLabel,
        memory: ctx.memory, roleProfile: ctx.roleProfile, persona: ctx.persona, dossierBlock: ctx.dossierBlock, fieldNotesBlock: ctx.fieldNotesBlock,
        threadSummary: ctx.threadSummary, depthNote: ctx.depthNote, rejected,
      })
      if (!written.text) {
        writerDown = true
        out.issues = out.issues ? `${out.issues},writer_unavailable` : 'writer_unavailable'
        break
      }
      const verdict = check(written.text)
      if (verdict.ok) return accept(verdict, rejected ? 'follow_up_rewrite' : 'follow_up_writer')
      noteFirst(verdict.issues)
      rejected = { text: verdict.text || written.text, issues: verdict.issues }
    }
  }

  // 3. A follow-up assembled from the candidate's own words.
  const grounded = buildGroundedFollowUp({
    move, anchor, hook, answerText: answer, contextAnchor, previousQuestion: coreQuestion, type: ctx.type, tier: ctx.tier, family: ctx.family, dossier: ctx.dossier,
    memory: ctx.memory, priorQuestions: ctx.priorQuestionTexts, groundingText: ctx.jobDescription, seed: ctx.seed,
  })
  if (grounded.ok) return { ...out, ok: true, text: grounded.text, method: 'follow_up_grounded', basis: grounded.basis }

  // 4. Nothing usable.
  out.issues = out.issues ? `${out.issues},no_grounded_follow_up` : 'no_grounded_follow_up'
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// One answer
// ---------------------------------------------------------------------------------------------------------------

/**
 * The repeating per-answer cycle. Returns everything the caller must persist and send back; never modifies its inputs.
 *
 * @param {object} input
 * @param {string} input.answer
 * @param {object} input.currentQuestion  the question just answered (this engine's shape: id, thread_id, core_question ...)
 * @param {object} [input.roleProfile] @param {object} [input.persona] @param {string} [input.jobDescription]
 * @param {object} [input.companyBrief] @param {string} [input.resumeText]
 * @param {object} [input.memory] @param {object} [input.coverage] @param {object} [input.turnState]
 * @param {object} [input.competencyPlan] @param {string[]} [input.priorQuestionTexts] @param {string[]} [input.allowHybridWith]
 * @param {number} [input.maxPrimaryQuestions]  the planned number of topics
 * @param {number} [input.askedPrimaryCount]    topics asked so far, including this one
 * @param {string} [input.userId]
 * @param {Function} [input.generateAnalysisJSON] @param {Function} [input.generateQuestionJSON] @param {Function} [input.generateFollowUpJSON]
 * @param {object} [input.dossier] @param {{tier: string, note: string}} [input.calibration]
 * @param {object} [input.thread] @param {object[]} [input.turnLog] @param {number} [input.followUpsUsed]
 * @param {string|number} [input.seed] @param {Function} [input.newId]
 * @returns {Promise<{analysis: object, memory: object, coverage: object, turnState: object, next_question: object|null,
 *   is_complete: boolean, source: 'follow_up'|'next_competency'|'complete', thread: object, turn_log: object[],
 *   follow_ups_used: number, decision: object, entry: object}>}
 */
export async function processTurnV2(input = {}) {
  const startedAt = Date.now()
  const {
    answer, currentQuestion, roleProfile, persona, jobDescription, companyBrief, resumeText, memory, coverage, turnState, competencyPlan,
    priorQuestionTexts, allowHybridWith = [], maxPrimaryQuestions, askedPrimaryCount, userId,
    generateAnalysisJSON, generateQuestionJSON, generateFollowUpJSON, dossier, calibration, seed, newId = generateQuestionId,
  } = input

  let state = turnState || createInterviewTurnState()
  state = safeTransition(state, 'begin_answering')
  state = safeTransition(state, 'capture_answer', { questionId: currentQuestion?.id ?? null })
  state = safeTransition(state, 'start_processing')

  const competencyId = currentQuestion?.competency_id || null
  const competencyLabel = currentQuestion?.competency_label || null
  const type = currentQuestion?.interview_type || competencyPlan?.type || null
  const answeredFollowUp = !!currentQuestion?.is_follow_up
  const coreQuestion = text(currentQuestion?.core_question) || text(currentQuestion?.question)
  const prior = Array.isArray(priorQuestionTexts) ? priorQuestionTexts : []
  const used = Math.max(0, Math.round(Number(input.followUpsUsed)) || 0)
  const log = Array.isArray(input.turnLog) ? input.turnLog : []
  const turnNo = (Number(log[log.length - 1]?.n) || 0) + 1
  const turnSeed = `${seed ?? ''}|${turnNo}`

  // The topic being answered. A missing or stale one (a session saved before the topic was tracked, or out of step)
  // is rebuilt from the question itself rather than trusted.
  const threadId = currentQuestion?.thread_id ?? currentQuestion?.id ?? null
  let topic = normalizeThread(input.thread)
  if (topic.id === null || (threadId !== null && topic.id !== threadId)) {
    topic = normalizeThread({ ...createThread({ questionId: threadId, competencyId, competencyLabel }), depth: answeredFollowUp ? 1 : 0 })
  }

  const bg = backgroundFor({ dossier, calibration, competencyPlan, roleProfile, competencyLabel, type })
  const threadSummary = summarizeThread(topic)

  // ---- understand the answer --------------------------------------------------------------------------------
  const analysis = await analyzeAnswer({
    question: coreQuestion, answer, memory, roleProfile, persona, competency: competencyLabel,
    dossierBlock: bg.dossierBlock, fieldNotesBlock: bg.fieldNotesBlock, threadSummary, depthNote: bg.depthNote,
    userId, generateJSON: generateAnalysisJSON,
  })
  state = safeTransition(state, 'analysis_complete')

  const nextMemory = applyAnalysisToMemory(memory, analysis, { questionId: currentQuestion?.id, competency: competencyLabel })
  const nextCoverage = recordCoverageTurn(coverage, {
    competencyId, questionId: currentQuestion?.id, evidenceQuality: analysis.evidence_quality, isFollowUp: answeredFollowUp,
  })
  state = safeTransition(state, 'decide_follow_up')

  // ---- decide: continue the topic, or break ----------------------------------------------------------------
  const nextItem = selectNextCompetency({ tracker: nextCoverage, excludeIds: competencyId ? [competencyId] : [], jobDescription, resumeText })
  const budgetKnown = Number.isFinite(maxPrimaryQuestions) && Number.isFinite(askedPrimaryCount)
  const answered = recordAnswerInThread(topic, analysis)
  const deciding = {
    analysis, thread: answered, tier: bg.tier, type, followUpsUsed: used,
    primaryTarget: budgetKnown ? maxPrimaryQuestions : undefined, primaryAsked: askedPrimaryCount, hasMoreCompetencies: !!nextItem,
  }
  let decision = decideNextStep(deciding)

  let followUp = null
  let issues = ''
  if (decision.action === 'follow_up') {
    const ctx = {
      type, tier: bg.tier, family: bg.family, role: bg.role, dossier, memory: nextMemory, priorQuestionTexts: prior, jobDescription, allowHybridWith,
      userId, generateFollowUpJSON, competencyLabel, roleProfile, persona, dossierBlock: bg.dossierBlock, fieldNotesBlock: bg.fieldNotesBlock,
      threadSummary, depthNote: bg.depthNote, seed: turnSeed,
    }
    const composed = await composeFollowUp({ decision, analysis, answer, coreQuestion, topic: answered, ctx })
    issues = composed.issues
    if (composed.ok) followUp = composed
    else {
      console.warn(`[interview/turn-engine] no acceptable follow-up could be made (${composed.issues}); ending the topic instead.`)
      decision = breakTopic(deciding, 'follow_up_invalid')
    }
  }
  if (decision.action === 'next_question' && !nextItem) decision = breakTopic({ ...deciding, hasMoreCompetencies: false }, decision.reason)

  // ---- the next step ---------------------------------------------------------------------------------------
  let nextQuestion = null
  let nextThread = answered
  let followUpsUsed = used
  let source

  if (decision.action === 'follow_up') {
    state = safeTransition(state, 'ask_follow_up', { competencyId })
    const base = normalizeGeneratedQuestion(
      { question: followUp.text, what_theyre_evaluating: competencyLabel },
      { competency: { id: competencyId, label: competencyLabel }, type, depthTier: currentQuestion?.depth_tier || bg.tier },
    )
    nextQuestion = shapeQuestion({
      ...base, follow_up_move: decision.move,
      generation_meta: {
        method: followUp.method, move: decision.move, source: decision.source, anchor: text(decision.anchor) || null,
        ...(followUp.basis ? { basis: followUp.basis } : {}), ...(followUp.writerCalls ? { writer_calls: followUp.writerCalls } : {}), ...(issues ? { first_issues: issues } : {}),
      },
    }, { id: newId(), threadId: topic.id, isFollowUp: true })
    nextThread = recordFollowUpInThread(answered, decision)
    if (decision.counts_toward_pool) followUpsUsed += 1
    source = 'follow_up'
  } else if (decision.action === 'next_question') {
    const competency = findCompetencyInPlan(competencyPlan, nextItem.id) || nextItem
    const nextBg = backgroundFor({ dossier, calibration, competencyPlan, roleProfile, competencyLabel: competency.label, type })
    const generated = nonEmptyFirstQuestion(await generateCompetencyQuestion({
      engine: 'v2', competency, type, roleProfile, persona, jobDescription, companyBrief, memory: nextMemory, priorQuestionTexts: prior, allowHybridWith,
      depthTier: bg.tier, userId, generateJSON: generateQuestionJSON,
      dossier, dossierBlock: nextBg.dossierBlock, fieldNotesBlock: nextBg.fieldNotesBlock, depthNote: bg.depthNote, family: bg.family, role: bg.role,
      bridgeKind: decision.bridge_kind, avoidBridgeId: log[log.length - 1]?.bridge || undefined, avoidBridgeIds: log.map((e) => e?.bridge).filter(Boolean),
      lastAnswer: answer, lastAnswerSummary: analysis.understanding, previousQuestion: coreQuestion, seed: turnSeed,
    }), { competency, type, depthTier: bg.tier })
    const id = newId()
    nextQuestion = shapeQuestion(generated, { id, threadId: id, isFollowUp: false })
    issues = text(nextQuestion.generation_meta.first_issues)
    state = safeTransition(state, 'ask_next_question', { competencyId: competency.id })
    nextThread = createThread({ questionId: id, competencyId: competency.id, competencyLabel: competency.label })
    source = 'next_competency'
  } else {
    state = safeTransition(state, 'complete', { reason: decision.reason })
    source = 'complete'
  }

  const entry = buildTurnLogEntry({
    n: turnNo, questionId: currentQuestion?.id, competencyId, kind: answeredFollowUp ? 'follow_up' : 'primary',
    answerKind: analysis.answer_kind, evidence: analysis.evidence_quality, decision,
    method: nextQuestion?.generation_meta?.method ?? null, bridgeId: nextQuestion?.bridge_id ?? null, issues,
    analysisMethod: analysis.analysis_meta?.method, ms: Date.now() - startedAt,
  })

  return {
    analysis, memory: nextMemory, coverage: nextCoverage, turnState: state,
    next_question: nextQuestion, is_complete: source === 'complete', source,
    thread: nextThread, turn_log: appendTurnLog(log, entry), follow_ups_used: followUpsUsed,
    decision, entry,
  }
}
