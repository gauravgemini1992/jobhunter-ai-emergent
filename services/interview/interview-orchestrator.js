// Interview Intelligence Rebuild (Part C, Sept 2026) — Interview Turn
// Orchestrator. Governing directive, priorities F-I: this is the module
// that actually wires answer-analysis (801429d) + conversation-memory +
// the competency coverage tracker (priority E) + the turn state machine +
// the per-competency question generator (priority C/D) into ONE live
// pipeline, so none of them stay "disconnected modules." Every other file
// in services/interview/ this rebuild has touched is a component; this is
// the wire harness.
//
// THE FLOW (directive Section 3), one call per submitted answer:
//   Candidate Answer -> Answer Analysis -> Conversation Memory Update ->
//   Evidence/Competency Update -> Follow-up Decision -> Question Generator
//   -> Next Question -> Candidate
//
// QUESTION SELECTION PRIORITY (directive Section 2), exactly as specified:
//   1. A valuable follow-up from the candidate's actual answer
//   2-5. An important, still-insufficiently-covered competency (urgency,
//        then JD relevance, then resume relevance, then plan order --
//        see competency-coverage.js's selectNextCompetency() header for why
//        "still-open" is ranked unanswered > partial > weak)
//   6. Nothing left worth asking -> signal completion
// Priority 1 is decided HERE, inline, from THIS turn's own analysis --
// competency-coverage.js is deliberately never consulted for it (see that
// module's header). Priorities 2-6 delegate directly to
// selectNextCompetency()/isCoverageComplete() plus an optional hard
// question-count ceiling this module also enforces (maxPrimaryQuestions).
//
// STRICT TYPE BOUNDARY (directive Section 5, this addendum): "this rule
// must apply not only to the first question, but also to follow-ups,
// corrective retries, fallback questions, and dynamically generated
// questions." generateCompetencyQuestion() already lints+retries+falls back
// for the priority 2-6 path (see that file). The ONE path that was not
// already covered is the priority-1 follow-up, whose text comes bundled,
// already-written, inside analyzeAnswer()'s own single JSON response, with
// no retry mechanism of its own (re-calling analyzeAnswer() to reword just
// the follow-up would also redo the whole understanding/extraction pass,
// which must not change just to fix a follow-up's phrasing). So a
// drift-flagged follow-up here is not retried -- it is DISCARDED, and the
// turn falls straight through to priority 2, never surfacing an
// out-of-bounds question to the candidate.
//
// "ONE FOLLOW-UP MAX PER PRIMARY QUESTION" (preserving existing, shipped
// product behavior -- directive Section 12): the live app/(dashboard)/
// interview/page.jsx already enforces this client-side today
// (`if (!followUp && weak && hasFollowUp && !alreadyAsked)`). This module
// preserves the same invariant server-side: a question whose own
// `is_follow_up` is already true is never offered a follow-up of its own,
// regardless of what analyzeAnswer() returns for it.
//
// TWO ENGINES, ONE ENTRY POINT. The functions exported at the bottom of this file choose the engine per call:
//   engine: 'v2'  -> turn-engine.js (the continuity engine: topics with named break points, follow-ups built on the
//                    candidate's own words, every question passed through the question checker). If it ever throws,
//                    the answer is processed by the classic engine below instead and the turn is tagged
//                    `recovered_from_error`, so a bug in the new engine can never leave a candidate stuck.
//   anything else -> the classic engine in this file, byte-for-byte what shipped before (the kill switch
//                    INTERVIEW_QUESTION_ENGINE=classic selects it for every new turn).
//
// TESTABILITY: like answer-analysis.service.js and
// question-generation.service.js, this genuinely orchestrates AI calls (via
// both of those), so it is not plain-node-smoke-testable. Both AI-calling
// dependencies accept an injectable generateJSON, and this module passes
// injectable functions straight through (`generateAnalysisJSON`,
// `generateQuestionJSON`), so scripts/smoke-test-interview-orchestrator.mjs
// exercises the FULL pipeline with fake, deterministic responses and zero
// network/API-key dependency. Run via:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-interview-orchestrator.mjs
import { analyzeAnswer, applyAnalysisToMemory } from './answer-analysis.service.js'
import { generateCompetencyQuestion, normalizeGeneratedQuestion } from './question-generation.service.js'
import { createCoverageTracker, recordCoverageTurn, selectNextCompetency } from './competency-coverage.js'
import { createInterviewTurnState, transition } from './interview-state-machine.js'
import { lintQuestionTextForCategoryDrift } from './competency-matrix.js'
import { startTurnsV2, processTurnV2, generateQuestionId } from './turn-engine.js'
import { createThread, normalizeThread, recordAnswerInThread, recordFollowUpInThread, buildTurnLogEntry, appendTurnLog } from './continuity-engine.js'

function findCompetencyInPlan(competencyPlan, id) {
  return (competencyPlan?.competencies || []).find((c) => c && c.id === id) || null
}

// transition() itself never throws (see interview-state-machine.js), but an
// illegal/unexpected transition (e.g. a client race, or turn-state that
// drifted out of sync) must still never BLOCK the interview -- the turn
// state machine is the observability/lifecycle layer here, not a hard gate
// on whether the candidate gets their next question. A failed transition is
// logged and the PRIOR state is carried forward unchanged so the caller
// always has a valid, resumable turn-state to persist.
function safeTransition(turnState, event, meta) {
  const result = transition(turnState, event, meta)
  if (!result.ok) {
    console.warn(`[interview/orchestrator] turn-state transition "${event}" from "${turnState?.state}" failed (${result.error}) — continuing with the prior state so the interview is never blocked.`)
    return turnState
  }
  return result.state
}

/**
 * Session-start orchestration: initializes the coverage tracker and turn
 * state, and generates the FIRST question (the highest-priority competency
 * per selectNextCompetency() — there is no "follow-up" possible yet, since
 * nothing has been answered). This is the priority-C/D generator and
 * priority-E tracker's first real use, and priority-H's INTRO->READY->
 * QUESTION_PRESENTED opening sequence.
 *
 * @param {object} input
 * @param {object} input.competencyPlan - competency-matrix.js's resolveCompetencyPlan() output
 * @param {object} [input.roleProfile]
 * @param {object} [input.persona]
 * @param {string} [input.jobDescription]
 * @param {object} [input.companyBrief] - companies.service.js's summarize() output, forwarded to generateCompetencyQuestion()
 * @param {string} [input.resumeText]
 * @param {string} [input.userId]
 * @param {Function} [input.generateQuestionJSON] - injectable, forwarded to generateCompetencyQuestion()
 */
async function startClassicTurns({ competencyPlan, roleProfile, persona, jobDescription, companyBrief, resumeText, userId, generateQuestionJSON } = {}) {
  let turnState = createInterviewTurnState()
  turnState = safeTransition(turnState, 'start')

  const coverage = createCoverageTracker({ competencies: competencyPlan?.competencies })
  const firstItem = selectNextCompetency({ tracker: coverage, jobDescription, resumeText })
  const firstCompetency = firstItem ? findCompetencyInPlan(competencyPlan, firstItem.id) : null

  const question = await generateCompetencyQuestion({
    competency: firstCompetency,
    type: competencyPlan?.type,
    roleProfile,
    persona,
    jobDescription,
    companyBrief,
    depthTier: competencyPlan?.depth_tier,
    userId,
    generateJSON: generateQuestionJSON,
  })

  turnState = safeTransition(turnState, 'present_question', { competencyId: firstCompetency?.id })

  return { turnState, coverage, question }
}

/**
 * The repeating per-turn cycle: given a just-submitted answer to
 * `currentQuestion`, runs analysis -> memory -> coverage -> follow-up
 * decision -> next question, and returns everything the caller needs to
 * persist and to send back to the candidate. Never throws: every AI-calling
 * step it depends on already degrades safely on its own (see
 * answer-analysis.service.js / question-generation.service.js), and this
 * module adds no new AI call of its own.
 *
 * @param {object} input
 * @param {string} input.answer
 * @param {object} input.currentQuestion - the question object the candidate just answered (question-generation.service.js's shape, or this module's own follow-up shape)
 * @param {object} [input.roleProfile]
 * @param {object} [input.persona]
 * @param {string} [input.jobDescription]
 * @param {object} [input.companyBrief] - companies.service.js's summarize() output, forwarded to generateCompetencyQuestion() on the priority 2-5 (next-competency) path only — the priority-1 follow-up path never calls the generator at all (see this file's header)
 * @param {string} [input.resumeText]
 * @param {object} [input.memory] - a conversation-memory.js memory object
 * @param {object} [input.coverage] - a competency-coverage.js tracker
 * @param {object} [input.turnState] - an interview-state-machine.js turn state
 * @param {object} [input.competencyPlan] - competency-matrix.js's resolveCompetencyPlan() output (for type/depth_tier and to resolve a selected competency id back to its full record)
 * @param {string[]} [input.priorQuestionTexts]
 * @param {string[]} [input.allowHybridWith]
 * @param {number} [input.maxPrimaryQuestions] - optional hard ceiling on primary (non-follow-up) questions; omit to let coverage alone decide when to close
 * @param {number} [input.askedPrimaryCount] - primary questions asked so far, INCLUDING this turn's — required together with maxPrimaryQuestions for the ceiling to apply
 * @param {string} [input.userId]
 * @param {Function} [input.generateAnalysisJSON] - injectable, forwarded to analyzeAnswer()
 * @param {Function} [input.generateQuestionJSON] - injectable, forwarded to generateCompetencyQuestion()
 */
async function processClassicTurn({
  answer, currentQuestion, roleProfile, persona, jobDescription, companyBrief, resumeText,
  memory, coverage, turnState, competencyPlan, priorQuestionTexts, allowHybridWith = [],
  maxPrimaryQuestions, askedPrimaryCount, userId, generateAnalysisJSON, generateQuestionJSON,
} = {}) {
  let nextTurnState = turnState || createInterviewTurnState()
  nextTurnState = safeTransition(nextTurnState, 'begin_answering')
  nextTurnState = safeTransition(nextTurnState, 'capture_answer', { questionId: currentQuestion?.id ?? null })
  nextTurnState = safeTransition(nextTurnState, 'start_processing')

  const competencyId = currentQuestion?.competency_id || null
  const competencyLabel = currentQuestion?.competency_label || null
  const type = currentQuestion?.interview_type || competencyPlan?.type || null

  // Deliberately does NOT pass remainingQuestions through to analyzeAnswer()
  // — that param short-circuits its WHOLE analysis (no real understanding/
  // evidence extraction at all), which would silently lose the coverage
  // signal for a candidate's final answer just because the session is
  // wrapping up. This module's own maxPrimaryQuestions check below decides
  // whether to keep going; analyzeAnswer() always does real analysis here.
  const analysis = await analyzeAnswer({
    question: currentQuestion?.question,
    answer,
    memory,
    roleProfile,
    persona,
    competency: competencyLabel,
    userId,
    generateJSON: generateAnalysisJSON,
  })

  nextTurnState = safeTransition(nextTurnState, 'analysis_complete')

  const nextMemory = applyAnalysisToMemory(memory, analysis, { questionId: currentQuestion?.id, competency: competencyLabel })
  const nextCoverage = recordCoverageTurn(coverage, {
    competencyId, questionId: currentQuestion?.id, evidenceQuality: analysis.evidence_quality,
    isFollowUp: !!currentQuestion?.is_follow_up,
  })

  nextTurnState = safeTransition(nextTurnState, 'decide_follow_up')

  // Priority #1 — never offered twice in a row ("one follow-up max per
  // primary question", preserving the existing shipped product behavior;
  // see this file's header).
  const alreadyOnFollowUp = !!currentQuestion?.is_follow_up
  let followUpLint = null
  let useFollowUp = false
  if (!alreadyOnFollowUp && analysis.should_follow_up && analysis.follow_up_question && type) {
    followUpLint = lintQuestionTextForCategoryDrift(analysis.follow_up_question, type, { allowHybridWith })
    useFollowUp = !followUpLint.suspicious
  }

  if (useFollowUp) {
    nextTurnState = safeTransition(nextTurnState, 'ask_follow_up', { competencyId })
    const followUpQuestion = {
      ...normalizeGeneratedQuestion(
        { question: analysis.follow_up_question, what_theyre_evaluating: competencyLabel },
        { competency: { id: competencyId, label: competencyLabel }, type, depthTier: currentQuestion?.depth_tier },
      ),
      is_follow_up: true,
      generation_meta: { method: 'answer_analysis_follow_up' },
    }
    return { analysis, memory: nextMemory, coverage: nextCoverage, turnState: nextTurnState, next_question: followUpQuestion, is_complete: false, source: 'follow_up' }
  }
  if (followUpLint?.suspicious) {
    console.warn('[interview/orchestrator] analyzeAnswer()\'s follow-up was flagged for category-boundary drift — discarding it and moving to the next competency instead:', followUpLint.reasons)
  }

  // Priorities #2-5, with an optional hard ceiling checked first so a
  // session that already hit its nominal question count closes even if
  // coverage alone would technically recommend continuing.
  const budgetExhausted = Number.isFinite(maxPrimaryQuestions) && Number.isFinite(askedPrimaryCount) && askedPrimaryCount >= maxPrimaryQuestions
  const nextItem = budgetExhausted ? null : selectNextCompetency({
    tracker: nextCoverage, excludeIds: competencyId ? [competencyId] : [], jobDescription, resumeText,
  })

  // Priority #6 — nothing left worth asking (or the budget is spent).
  if (!nextItem) {
    nextTurnState = safeTransition(nextTurnState, 'complete', { reason: budgetExhausted ? 'question_budget_reached' : 'coverage_complete' })
    return { analysis, memory: nextMemory, coverage: nextCoverage, turnState: nextTurnState, next_question: null, is_complete: true, source: 'complete' }
  }

  const fullCompetency = findCompetencyInPlan(competencyPlan, nextItem.id) || nextItem
  const nextQuestion = await generateCompetencyQuestion({
    competency: fullCompetency, type, roleProfile, persona, jobDescription, companyBrief,
    memory: nextMemory, priorQuestionTexts, allowHybridWith,
    depthTier: competencyPlan?.depth_tier, userId, generateJSON: generateQuestionJSON,
  })
  nextTurnState = safeTransition(nextTurnState, 'ask_next_question', { competencyId: fullCompetency?.id })

  return { analysis, memory: nextMemory, coverage: nextCoverage, turnState: nextTurnState, next_question: nextQuestion, is_complete: false, source: 'next_competency' }
}

// ---------------------------------------------------------------------------------------------------------------
// Engine selection and recovery
// ---------------------------------------------------------------------------------------------------------------

const lastHistoryEntry = (turnState) => {
  const h = turnState && Array.isArray(turnState.history) ? turnState.history : []
  return h.length ? h[h.length - 1] : null
}

/** The classic engine reads the question text; in a v2 interview that is the core question, without the spoken lead-in. */
function forClassic(question) {
  if (!question || typeof question !== 'object') return question
  return { ...question, question: question.core_question || question.question }
}

/**
 * Session start. `engine: 'v2'` opens the interview with the continuity engine (and returns the first topic, the turn
 * log and the follow-up count along with the usual `{turnState, coverage, question}`); anything else is the classic
 * engine, unchanged. If the v2 engine throws, the classic engine opens the interview and the result carries the same
 * extra fields, so the caller persists one shape either way.
 *
 * @param {object} input  the classic inputs (see startClassicTurns), plus for v2: engine, dossier, calibration, seed, newId
 */
export async function startInterviewTurns(input = {}) {
  if (input.engine !== 'v2') return startClassicTurns(input)
  try {
    return await startTurnsV2(input)
  } catch (e) {
    console.error('[interview/orchestrator] the v2 engine failed to open the interview; opening it with the classic engine:', e?.message || e)
    const classic = await startClassicTurns(input)
    const newId = typeof input.newId === 'function' ? input.newId : generateQuestionId
    const id = newId()
    const question = {
      ...classic.question, id, thread_id: id, core_question: classic.question?.question || '', bridge: '', bridge_id: null, bridge_kind: null,
      generation_meta: { ...(classic.question?.generation_meta || {}), engine: 'classic_recovery' },
    }
    const thread = createThread({ questionId: id, competencyId: question.competency_id, competencyLabel: question.competency_label })
    const turnLog = appendTurnLog([], buildTurnLogEntry({
      n: 0, questionId: id, competencyId: question.competency_id, kind: 'primary', decision: { action: 'start', reason: 'opening_question' },
      method: question.generation_meta.method, issues: 'engine_error',
    }))
    return { turnState: classic.turnState, coverage: classic.coverage, question, thread, turnLog, followUpsUsed: 0 }
  }
}

/** The classic engine's result for an answer, dressed in the fields the v2 engine returns (topic, log, decision). */
function tagRecovered(classic, input) {
  const newId = typeof input.newId === 'function' ? input.newId : generateQuestionId
  const current = input.currentQuestion || {}
  const log = Array.isArray(input.turnLog) ? input.turnLog : []
  const turnNo = (Number(log[log.length - 1]?.n) || 0) + 1
  const before = normalizeThread(input.thread)
  let used = Math.max(0, Math.round(Number(input.followUpsUsed)) || 0)
  let nextQuestion = null
  let thread = recordAnswerInThread(before, classic.analysis)
  const asked = classic.next_question
  if (asked) {
    const id = newId()
    const deeper = classic.source === 'follow_up'
    nextQuestion = {
      ...asked, id, thread_id: deeper ? (before.id ?? current.thread_id ?? current.id ?? id) : id, core_question: asked.question || '', bridge: '', bridge_id: null, bridge_kind: null,
      generation_meta: { ...(asked.generation_meta || {}), engine: 'classic_recovery' },
    }
    if (deeper) { thread = recordFollowUpInThread(thread, { action: 'follow_up', move: 'drill_down' }); used += 1 }
    else thread = createThread({ questionId: id, competencyId: asked.competency_id, competencyLabel: asked.competency_label })
  }
  const action = classic.source === 'follow_up' ? 'follow_up' : classic.source === 'complete' ? 'complete' : 'next_question'
  const finished = lastHistoryEntry(classic.turnState)?.reason
  const decision = {
    action,
    reason: action === 'complete' && typeof finished === 'string' && finished ? finished : 'recovered_from_error',
    thread_break_reason: action === 'follow_up' ? null : 'recovered_from_error',
    move: action === 'follow_up' ? 'drill_down' : null, anchor: null, source: null, needs_text: false, hook: null, counts_toward_pool: action === 'follow_up',
    bridge_kind: null, limit: null, pool_left: null,
  }
  // The classic engine made this decision after the v2 engine failed: say so in the log, whatever the decision was.
  const entry = buildTurnLogEntry({
    n: turnNo, questionId: current.id, competencyId: current.competency_id, kind: current.is_follow_up ? 'follow_up' : 'primary',
    answerKind: classic.analysis?.answer_kind, evidence: classic.analysis?.evidence_quality,
    decision: action === 'complete' ? decision : { ...decision, reason: 'recovered_from_error' },
    method: nextQuestion?.generation_meta?.method, issues: 'engine_error', analysisMethod: classic.analysis?.analysis_meta?.method,
  })
  return { ...classic, next_question: nextQuestion, thread, turn_log: appendTurnLog(log, entry), follow_ups_used: used, decision: action === 'complete' ? decision : { ...decision, reason: 'recovered_from_error' }, entry }
}

/**
 * One answer. `engine: 'v2'` runs the continuity engine and returns, besides the classic fields, `thread`, `turn_log`,
 * `follow_ups_used`, `decision` and `entry`; anything else is the classic engine, unchanged. A v2 failure is caught
 * here and the classic engine processes the answer instead (the decision's reason is `recovered_from_error`).
 *
 * @param {object} input  the classic inputs (see processClassicTurn), plus for v2: engine, dossier, calibration, thread,
 *   turnLog, followUpsUsed, generateFollowUpJSON, seed, newId
 */
export async function processAnswerTurn(input = {}) {
  if (input.engine !== 'v2') return processClassicTurn(input)
  try {
    return await processTurnV2(input)
  } catch (e) {
    console.error('[interview/orchestrator] the v2 engine failed on this answer; the classic engine processes it so the interview carries on:', e?.message || e)
    const classic = await processClassicTurn({ ...input, currentQuestion: forClassic(input.currentQuestion) })
    return tagRecovered(classic, input)
  }
}
