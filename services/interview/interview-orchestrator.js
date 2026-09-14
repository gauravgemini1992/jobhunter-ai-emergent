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
export async function startInterviewTurns({ competencyPlan, roleProfile, persona, jobDescription, companyBrief, resumeText, userId, generateQuestionJSON } = {}) {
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
export async function processAnswerTurn({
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
