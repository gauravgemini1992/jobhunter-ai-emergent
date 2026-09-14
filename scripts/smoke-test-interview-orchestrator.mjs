#!/usr/bin/env node
// Standalone smoke test for Part C priorities F-I's interview turn
// orchestrator (services/interview/interview-orchestrator.js) — the module
// that actually wires answer-analysis + conversation-memory + the
// competency coverage tracker (priority E) + the turn state machine + the
// per-competency question generator (priority C/D) into ONE live pipeline.
// Per the governing directive: "DO NOT STOP AT THE SERVICE LAYER."
//
// Like answer-analysis.service.js and question-generation.service.js (both
// of which it composes), this module genuinely orchestrates AI calls, so it
// cannot run under plain `node`. Both AI-calling dependencies accept an
// injectable generateJSON, and this module passes injectable functions
// straight through (`generateAnalysisJSON`, `generateQuestionJSON`), so this
// file exercises the FULL pipeline — turn-state transitions, follow-up
// priority #1, drift-lint discard-and-fall-through, the "one follow-up max"
// guard, coverage-driven priorities #2-5, the #6 completion signal, and the
// optional question-budget ceiling — with fake, deterministic responses and
// zero network/API-key dependency. Run via:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-interview-orchestrator.mjs

import { startInterviewTurns, processAnswerTurn } from '../services/interview/interview-orchestrator.js'
import { getCompetency, lintQuestionTextForCategoryDrift, resolveCompetencyPlan } from '../services/interview/competency-matrix.js'
import { createConversationMemory } from '../services/interview/conversation-memory.js'
import { createCoverageTracker } from '../services/interview/competency-coverage.js'
import { resumeInterviewTurnState, createInterviewTurnState } from '../services/interview/interview-state-machine.js'
import { resolveRoleProfile } from '../services/interview/role-profile.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// A generateJSON fake that fails the test outright if it is ever called —
// used to prove a guard/short-circuit/early-return never reaches an AI call.
function neverCall() {
  return async () => { throw new Error('generateJSON should NEVER have been called for this case') }
}

// -------- Shared fixtures --------
// Deliberately built directly from competency-matrix.js's own library
// (getCompetency()) rather than through resolveRoleProfile()/
// resolveCompetencyPlan()'s role-family classification, so these sections
// are fully deterministic and decoupled from a module this file is not
// testing. Section 12 below separately exercises the real
// resolveRoleProfile()/resolveCompetencyPlan() integration for breadth.
const OWNERSHIP = getCompetency('ownership')
const COLLABORATION = getCompetency('collaboration')
const ADAPTABILITY = getCompetency('adaptability')

const ROLE_PROFILE = { role: 'Software Engineer', role_family: { label: 'Engineering' }, seniority: { label: 'Senior', source: 'explicit_hint' }, industry: { label: 'Software / SaaS', source: 'jd_role_company_terms' }, jd_skills: [] }
const PERSONA = { communicationStyle: 'warm and direct', followUpStyle: 'probing', interviewRound: 'hiring_manager', technicalDepth: 'moderate' }

function makePlan({ depthTier = 'senior', competencies = [OWNERSHIP, COLLABORATION, ADAPTABILITY] } = {}) {
  return { role_family: 'Engineering', type: 'behavioral', depth_tier: depthTier, used_fallback_family: false, competencies }
}

// ============================================================
// Section 1: startInterviewTurns() — happy path
// ============================================================
async function section1() {
  console.log('\n-- Section 1: startInterviewTurns() happy path --')
  const plan = makePlan()
  let capturedArgs = null
  const fakeQ = async (args) => { capturedArgs = args; return { question: 'Tell me about a real time you took ownership of something outside your formal role.' } }

  const result = await startInterviewTurns({
    competencyPlan: plan, roleProfile: ROLE_PROFILE, persona: PERSONA,
    companyBrief: { interview_style: 'Panel-style, multiple rounds back to back', culture_pillars: [], strengths_for_candidate: [] },
    userId: 'user-1', generateQuestionJSON: fakeQ,
  })

  assert(result.turnState.state === 'QUESTION_PRESENTED', 'turn state reaches QUESTION_PRESENTED after start+present_question')
  assert(result.turnState.history.map((h) => h.state).join(',') === 'INTRO,READY,QUESTION_PRESENTED', 'history records the exact INTRO->READY->QUESTION_PRESENTED sequence')
  assert(result.turnState.history[2].questionSource === 'primary', 'the opening question is stamped questionSource:"primary"')

  assert(result.coverage.order.length === 3, 'coverage tracker is initialized with all 3 plan competencies')
  assert(Object.values(result.coverage.items).every((it) => it.status === 'unanswered'), 'selecting the first competency does not itself mark anything as answered -- selectNextCompetency() is a pure read')

  assert(capturedArgs !== null, 'the injected generateQuestionJSON was actually invoked')
  assert(result.question.competency_id === 'ownership', 'with no JD/resume signal favoring any one competency, the FIRST plan-order competency (ownership) is asked about first')
  assert(capturedArgs.messages[1].content.includes('Takes personal responsibility for outcomes'), 'the FULL competency record (its real description) was resolved via findCompetencyInPlan(), not just a bare {id,label} stub')
  assert(capturedArgs.messages[1].content.includes('Panel-style, multiple rounds back to back'), 'a companyBrief passed into startInterviewTurns() reaches the opening question\'s generation call')
  assert(result.question.question === 'Tell me about a real time you took ownership of something outside your formal role.', 'the generated question text is returned')
  assert(result.question.is_follow_up === false, 'the opening question is never itself a follow-up')
  assert(result.question.interview_type === 'behavioral', 'interview_type is threaded through from the plan')
}

// ============================================================
// Section 2: startInterviewTurns() — empty competency plan
// ============================================================
async function section2() {
  console.log('\n-- Section 2: startInterviewTurns() with an empty competency plan --')
  const emptyPlan = makePlan({ competencies: [] })
  const result = await startInterviewTurns({ competencyPlan: emptyPlan, roleProfile: ROLE_PROFILE, persona: PERSONA, generateQuestionJSON: neverCall() })
  assert(result.turnState.state === 'QUESTION_PRESENTED', 'even with nothing to ask about, the turn state still reaches QUESTION_PRESENTED -- the candidate is never left stuck mid-INTRO')
  assert(result.coverage.order.length === 0, 'the coverage tracker faithfully reflects the empty plan')
  assert(result.question.generation_meta.method === 'template_fallback_missing_competency', 'a missing/null competency degrades to the deterministic template fallback WITHOUT ever calling the AI')
  assert(typeof result.question.question === 'string' && result.question.question.length > 0, 'a real, non-empty question is still returned')
}

// ============================================================
// Section 3: processAnswerTurn() — priority-1 follow-up (clean)
// ============================================================
async function section3() {
  console.log('\n-- Section 3: processAnswerTurn() priority-1 follow-up (clean) --')
  const plan = makePlan({ depthTier: 'manager' }) // deliberately DIFFERENT from currentQuestion.depth_tier below
  const coverage = createCoverageTracker({ competencies: plan.competencies })
  const turnState = resumeInterviewTurnState('QUESTION_PRESENTED')
  const currentQuestion = {
    id: 'q-ownership-1', question: 'Tell me about a real time you took ownership of something outside your formal role.',
    competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral',
    depth_tier: 'entry', // deliberately DIFFERENT from plan.depth_tier ('manager') -- the follow-up must use THIS
    is_follow_up: false,
  }
  const followUpText = 'What specifically caused the implementation delay, and what did you personally do to recover the relationship?'
  const preCheck = lintQuestionTextForCategoryDrift(followUpText, 'behavioral')
  assert(!preCheck.suspicious, 'sanity check: the crafted clean follow-up text does not itself trip the real drift lint for "behavioral"')

  const fakeAnalysis = async () => ({ evidence_quality: 'weak', should_follow_up: true, follow_up_question: followUpText, extracted: {} })

  const result = await processAnswerTurn({
    answer: 'The customer was threatening to leave because implementation was delayed.',
    currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage, turnState, competencyPlan: plan,
    generateAnalysisJSON: fakeAnalysis, generateQuestionJSON: neverCall(),
  })

  assert(result.source === 'follow_up', 'a genuine, clean, should-follow-up answer takes the priority-1 follow-up path')
  assert(result.is_complete === false, 'a follow-up turn never signals completion')
  assert(result.next_question.question === followUpText, 'the exact follow-up text from analyzeAnswer() is what is actually returned as the next question')
  assert(result.next_question.is_follow_up === true, 'the returned question is correctly flagged as a follow-up')
  assert(result.next_question.competency_id === 'ownership' && result.next_question.competency_label === 'Ownership', 'the follow-up stays tagged to the SAME competency as the question it follows up on')
  assert(result.next_question.generation_meta.method === 'answer_analysis_follow_up', 'provenance is tagged answer_analysis_follow_up, distinguishing it from a freshly generated competency question')
  assert(result.next_question.difficulty === 'easy', 'the follow-up\'s difficulty is derived from the ANSWERED QUESTION\'s own depth_tier ("entry"->easy), not the overall plan\'s depth_tier ("manager"->hard)')

  assert(result.turnState.state === 'QUESTION_PRESENTED', 'turn state returns to QUESTION_PRESENTED for the follow-up')
  assert(result.turnState.history[result.turnState.history.length - 1].questionSource === 'follow_up', 'the final history entry is stamped questionSource:"follow_up"')

  assert(result.coverage.items.ownership.status === 'weak', 'the just-answered competency\'s coverage status is updated from this turn\'s weak evidence')
  assert(result.coverage.items.ownership.turns.length === 1 && result.coverage.items.ownership.turns[0].isFollowUp === false, 'the coverage turn record correctly reflects this was NOT itself a follow-up turn')

  assert(result.memory.weaknesses.length === 1, 'weak evidence is filed as a weakness in the returned (post-turn) memory')
  assert(result.memory.follow_up_opportunities.length === 1, 'the follow-up opportunity is also recorded in conversation memory')

  assert(result.analysis.should_follow_up === true && result.analysis.evidence_quality === 'weak', 'the normalized analysis result itself is returned to the caller')
}

// ============================================================
// Section 4: processAnswerTurn() — "one follow-up max" guard
// ============================================================
async function section4() {
  console.log('\n-- Section 4: processAnswerTurn() "one follow-up max per primary question" guard --')
  const plan = makePlan()
  const coverage = createCoverageTracker({ competencies: plan.competencies })
  const turnState = resumeInterviewTurnState('QUESTION_PRESENTED')
  const currentQuestion = {
    id: 'q-ownership-followup-1', question: 'What specifically did you personally do?',
    competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral',
    depth_tier: 'senior', is_follow_up: true, // <-- ALREADY a follow-up
  }
  let questionArgs = null
  const fakeAnalysis = async () => ({ evidence_quality: 'adequate', should_follow_up: true, follow_up_question: 'Another perfectly clean, on-type behavioral follow-up.', extracted: {} })
  const fakeQuestion = async (args) => { questionArgs = args; return { question: 'Describe a real time you had to adapt when a plan changed on you.' } }

  const result = await processAnswerTurn({
    answer: 'I personally escalated it and coordinated the fix.',
    currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage, turnState, competencyPlan: plan,
    generateAnalysisJSON: fakeAnalysis, generateQuestionJSON: fakeQuestion,
  })

  assert(result.source === 'next_competency', 'even though analyzeAnswer() says should_follow_up:true with clean text, a question that is ITSELF already a follow-up never gets a follow-up of its own')
  assert(questionArgs !== null, 'the guard falls through to generating a fresh competency question instead')
  assert(result.next_question.competency_id === 'collaboration', 'the next question moves on to "collaboration" (next by plan order, since no JD/resume signal favors one candidate over another) rather than re-probing "ownership" a second time')
  assert(result.next_question.is_follow_up === false, 'the next question is a fresh primary question, not another follow-up')
}

// ============================================================
// Section 5: processAnswerTurn() — drift-flagged follow-up is
// discarded and the turn falls through
// ============================================================
async function section5() {
  console.log('\n-- Section 5: processAnswerTurn() discards a drift-flagged follow-up and falls through --')
  const plan = makePlan()
  const coverage = createCoverageTracker({ competencies: plan.competencies })
  const turnState = resumeInterviewTurnState('QUESTION_PRESENTED')
  const currentQuestion = {
    id: 'q-adaptability-1', question: 'Walk me through how you approach adaptability in practice.',
    competency_id: 'adaptability', competency_label: 'Adaptability', interview_type: 'technical', // declared TECHNICAL
    depth_tier: 'senior', is_follow_up: false,
  }
  const driftingFollowUp = 'Tell me about a time you had to adapt to a sudden change.' // a BEHAVIORAL opener, drifting out of the declared "technical" type
  const preCheck = lintQuestionTextForCategoryDrift(driftingFollowUp, 'technical')
  assert(preCheck.suspicious, 'sanity check: the crafted drifting follow-up text DOES trip the real drift lint against the declared "technical" type')

  const fakeAnalysis = async () => ({ evidence_quality: 'weak', should_follow_up: true, follow_up_question: driftingFollowUp, extracted: {} })
  let questionArgs = null
  const fakeQuestion = async (args) => { questionArgs = args; return { question: 'Walk me through a real system you designed under a tight performance constraint.' } }

  const originalWarn = console.warn
  const warnCalls = []
  console.warn = (...args) => warnCalls.push(args)
  const result = await processAnswerTurn({
    answer: 'I generally just try to stay flexible.',
    currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage, turnState, competencyPlan: plan,
    generateAnalysisJSON: fakeAnalysis, generateQuestionJSON: fakeQuestion,
  })
  console.warn = originalWarn

  assert(result.source === 'next_competency', 'a drift-flagged follow-up is discarded -- the turn falls through to the next-competency path rather than surfacing an out-of-bounds question')
  assert(result.next_question.question !== driftingFollowUp, 'the drifting follow-up text never reaches the candidate')
  assert(questionArgs !== null, 'a fresh, on-type competency question is generated instead')
  assert(warnCalls.some((c) => String(c[0]).includes('category-boundary drift')), 'the discard is logged server-side for observability')
}

// ============================================================
// Section 6: processAnswerTurn() — priority 2-5 next-competency
// selection (excludeIds, nextMemory, forwarding, depth tier source)
// ============================================================
async function section6() {
  console.log('\n-- Section 6: processAnswerTurn() priority 2-5 next-competency selection --')
  const plan = makePlan({ depthTier: 'manager' }) // deliberately DIFFERENT from currentQuestion.depth_tier below
  const coverage = createCoverageTracker({ competencies: plan.competencies })
  const turnState = resumeInterviewTurnState('QUESTION_PRESENTED')
  const currentQuestion = {
    id: 'q-collaboration-1', question: 'Tell me about a time you collaborated across teams.',
    competency_id: 'collaboration', competency_label: 'Collaboration', interview_type: 'behavioral',
    depth_tier: 'entry', is_follow_up: false,
  }
  // NOTE: selectNextCompetency()'s JD/resume relevance scoring runs against
  // the COVERAGE TRACKER's own stub item ({id, label, status, ...} -- see
  // competency-coverage.js's createCoverageTracker()), which carries only
  // `label`, never the full library record's `description`. So a JD/resume
  // only ever influences ranking via a competency's bare LABEL word(s). This
  // JD is written to exercise exactly that: it names "collaboration" (the
  // JUST-ANSWERED, excluded competency) but neither "ownership" nor
  // "adaptability", so both remaining candidates score 0 and the tie is
  // broken by plan order.
  const jobDescription = 'This role is fundamentally about collaboration across the organization.'

  let questionArgs = null
  const fakeAnalysis = async () => ({ evidence_quality: 'weak', should_follow_up: false, extracted: { claims: ['Coordinated a cross-team launch with UNIQUEMARKERCLAIM987'] } })
  const fakeQuestion = async (args) => { questionArgs = args; return { question: 'Describe a real time you had to adjust your plan when priorities changed.' } }

  const result = await processAnswerTurn({
    answer: 'We had to work with three other teams to ship on time.',
    currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA, jobDescription,
    companyBrief: { interview_style: 'Two 45-minute rounds, no take-home', culture_pillars: [], strengths_for_candidate: [] },
    memory: createConversationMemory(), coverage, turnState, competencyPlan: plan,
    priorQuestionTexts: ['UNIQUEMARKERPRIORQ: a question already asked earlier this interview'],
    allowHybridWith: ['scenario'],
    generateAnalysisJSON: fakeAnalysis, generateQuestionJSON: fakeQuestion,
  })

  assert(result.source === 'next_competency', 'should_follow_up:false takes the priority 2-5 path')
  assert(result.next_question.competency_id === 'ownership', 'excludeIds correctly excludes the JUST-ANSWERED competency ("collaboration") even though the JD text explicitly names it -- between the two remaining, JD-irrelevant candidates, plan order breaks the tie in favor of "ownership"')
  assert(questionArgs.messages[1].content.includes('UNIQUEMARKERCLAIM987'), 'generateCompetencyQuestion() is called with NEXT-turn memory (which already includes this turn\'s freshly extracted claim), not the stale pre-turn memory')
  assert(questionArgs.messages[1].content.includes('UNIQUEMARKERPRIORQ'), 'priorQuestionTexts is forwarded through to the question generator')
  assert(questionArgs.messages[0].content.includes('hybrid round, so overlap with scenario'), 'allowHybridWith is forwarded through to the question generator')
  assert(questionArgs.messages[1].content.includes('Two 45-minute rounds, no take-home'), 'a companyBrief passed into processAnswerTurn() reaches the priority 2-5 next-competency generation call')
  assert(result.next_question.difficulty === 'hard', 'the next competency question\'s difficulty is derived from the PLAN\'s depth_tier ("manager"->hard), not the just-answered question\'s own depth_tier ("entry"->easy)')

  assert(result.coverage.items.collaboration.status === 'weak', 'the just-answered competency\'s status is updated')
  assert(result.coverage.items.ownership.status === 'unanswered' && result.coverage.items.adaptability.status === 'unanswered', 'untouched competencies remain unanswered -- only being SELECTED as next does not mark anything answered yet')
}

// ============================================================
// Section 7: processAnswerTurn() — priority-6 completion via
// coverage exhaustion
// ============================================================
async function section7() {
  console.log('\n-- Section 7: processAnswerTurn() priority-6 completion via coverage exhaustion --')
  const singleCompetencyPlan = makePlan({ competencies: [OWNERSHIP] })
  const coverage = createCoverageTracker({ competencies: singleCompetencyPlan.competencies })
  const turnState = resumeInterviewTurnState('QUESTION_PRESENTED')
  const currentQuestion = { id: 'q-only-1', question: 'Tell me about a time you took ownership.', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', depth_tier: 'senior', is_follow_up: false }
  const fakeAnalysis = async () => ({ evidence_quality: 'strong', should_follow_up: false, extracted: {} })

  const result = await processAnswerTurn({
    answer: 'I personally drove this end to end without being asked.',
    currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage, turnState, competencyPlan: singleCompetencyPlan,
    generateAnalysisJSON: fakeAnalysis, generateQuestionJSON: neverCall(),
  })

  assert(result.is_complete === true, 'with nothing left to cover, the turn signals completion')
  assert(result.next_question === null, 'no next question is generated once complete')
  assert(result.source === 'complete', 'source is tagged "complete"')
  assert(result.turnState.state === 'COMPLETION', 'turn state reaches COMPLETION')
  assert(result.turnState.history[result.turnState.history.length - 1].reason === 'coverage_complete', 'the completion reason is tagged "coverage_complete"')
  assert(result.coverage.items.ownership.status === 'covered', 'strong evidence marks the (only) competency covered')
}

// ============================================================
// Section 8: processAnswerTurn() — question-budget ceiling
// ============================================================
async function section8() {
  console.log('\n-- Section 8: processAnswerTurn() question-budget ceiling --')
  const plan = makePlan() // 3 competencies, so coverage alone would NOT signal completion
  const currentQuestion = { id: 'q-ownership-1', question: 'Q', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', depth_tier: 'senior', is_follow_up: false }

  // 8a) budget exhausted + no follow-up warranted -> completes even though 2 competencies remain uncovered.
  const fakeAnalysisNoFollowUp = async () => ({ evidence_quality: 'adequate', should_follow_up: false, extracted: {} })
  const exhausted = await processAnswerTurn({
    answer: 'A reasonable answer.', currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage: createCoverageTracker({ competencies: plan.competencies }), turnState: resumeInterviewTurnState('QUESTION_PRESENTED'), competencyPlan: plan,
    maxPrimaryQuestions: 3, askedPrimaryCount: 3,
    generateAnalysisJSON: fakeAnalysisNoFollowUp, generateQuestionJSON: neverCall(),
  })
  assert(exhausted.is_complete === true, 'askedPrimaryCount >= maxPrimaryQuestions forces completion even though coverage is not actually exhausted')
  assert(exhausted.source === 'complete', 'source is tagged "complete"')
  assert(exhausted.turnState.history[exhausted.turnState.history.length - 1].reason === 'question_budget_reached', 'the completion reason distinguishes a budget-forced close from a genuine coverage-complete close')

  // 8b) budget exhausted BUT a genuine, clean follow-up is still warranted -> the follow-up still fires.
  // A follow-up is not a new PRIMARY question, so it is deliberately exempt from this ceiling.
  const followUpText = 'What specifically made that approach work, and would you do anything differently now?'
  const preCheck = lintQuestionTextForCategoryDrift(followUpText, 'behavioral')
  assert(!preCheck.suspicious, 'sanity check: the crafted follow-up text is clean for "behavioral"')
  const fakeAnalysisWithFollowUp = async () => ({ evidence_quality: 'adequate', should_follow_up: true, follow_up_question: followUpText, extracted: {} })
  const stillFollowsUp = await processAnswerTurn({
    answer: 'A reasonable answer.', currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage: createCoverageTracker({ competencies: plan.competencies }), turnState: resumeInterviewTurnState('QUESTION_PRESENTED'), competencyPlan: plan,
    maxPrimaryQuestions: 2, askedPrimaryCount: 2,
    generateAnalysisJSON: fakeAnalysisWithFollowUp, generateQuestionJSON: neverCall(),
  })
  assert(stillFollowsUp.source === 'follow_up', 'an exhausted PRIMARY-question budget does not suppress a genuine follow-up -- a follow-up is not a new primary question')
  assert(stillFollowsUp.is_complete === false, 'the interview is not marked complete while a warranted follow-up is still being asked')
}

// ============================================================
// Section 9: full simulated mini-interview
// (start -> answer -> answer -> complete)
// ============================================================
async function section9() {
  console.log('\n-- Section 9: full simulated mini-interview (start -> answer -> answer -> complete) --')
  const plan = makePlan({ competencies: [OWNERSHIP, COLLABORATION] })

  const start = await startInterviewTurns({
    competencyPlan: plan, roleProfile: ROLE_PROFILE, persona: PERSONA,
    generateQuestionJSON: async () => ({ question: 'Tell me about a real time you took ownership of something outside your formal role.' }),
  })
  assert(start.question.competency_id === 'ownership', 'turn 1 asks about the first plan-order competency')
  assert(start.turnState.state === 'QUESTION_PRESENTED', 'turn 1: state is QUESTION_PRESENTED')

  const turn1 = await processAnswerTurn({
    answer: 'I drove the migration myself even though it was not formally assigned to me.',
    currentQuestion: start.question, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage: start.coverage, turnState: start.turnState, competencyPlan: plan,
    // 'strong' evidence (not just 'adequate') so "ownership" reaches COVERED
    // status on this single turn -- otherwise it would stay eligible
    // (status 'partial') and get re-selected after turn 2, since only the
    // CURRENT turn's own competency is ever excludeId'd, not every
    // previously-asked one. That re-probing behavior is real and correct
    // (see competency-coverage.js's own header/tests) but is not what this
    // section is illustrating -- this section is about the orchestrator
    // reaching a clean, deterministic completion.
    generateAnalysisJSON: async () => ({ evidence_quality: 'strong', should_follow_up: false, extracted: {} }),
    generateQuestionJSON: async () => ({ question: 'Tell me about a time you collaborated across teams to get something done.' }),
  })
  assert(turn1.is_complete === false, 'turn 1 -> turn 2: not complete yet, one competency remains')
  assert(turn1.source === 'next_competency', 'turn 1 -> turn 2: moves to the next competency')
  assert(turn1.next_question.competency_id === 'collaboration', 'turn 1 -> turn 2: asks about the remaining competency')
  assert(turn1.turnState.state === 'QUESTION_PRESENTED', 'turn 1 -> turn 2: state returns to QUESTION_PRESENTED')

  const turn2 = await processAnswerTurn({
    answer: 'I coordinated closely with design and sales to land the launch on time.',
    currentQuestion: turn1.next_question, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: turn1.memory, coverage: turn1.coverage, turnState: turn1.turnState, competencyPlan: plan,
    generateAnalysisJSON: async () => ({ evidence_quality: 'strong', should_follow_up: false, extracted: {} }),
    generateQuestionJSON: neverCall(),
  })
  assert(turn2.is_complete === true, 'turn 2: both competencies now have real evidence -- the interview completes')
  assert(turn2.source === 'complete', 'turn 2: source is "complete"')
  assert(turn2.next_question === null, 'turn 2: no next question once complete')
  assert(turn2.turnState.state === 'COMPLETION', 'turn 2: state reaches COMPLETION')
  assert(turn2.coverage.items.ownership.status === 'covered' && turn2.coverage.items.collaboration.status === 'covered', 'coverage correctly reflects each turn\'s strong evidence (covered) across the whole simulated interview')
}

// ============================================================
// Section 10: safeTransition() never blocks the interview even
// when the turn state is out of sync
// ============================================================
async function section10() {
  console.log('\n-- Section 10: safeTransition() never blocks the interview even when the turn state is out of sync --')
  const plan = makePlan()
  const coverage = createCoverageTracker({ competencies: plan.competencies })
  const outOfSyncTurnState = createInterviewTurnState() // state: INTRO -- never actually advanced to QUESTION_PRESENTED
  const currentQuestion = { id: 'q-x', question: 'Q', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', depth_tier: 'senior', is_follow_up: false }

  const originalWarn = console.warn
  const warnCalls = []
  console.warn = (...args) => warnCalls.push(args)
  let threw = null
  let result = null
  try {
    result = await processAnswerTurn({
      answer: 'A real answer.', currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
      memory: createConversationMemory(), coverage, turnState: outOfSyncTurnState, competencyPlan: plan,
      generateAnalysisJSON: async () => ({ evidence_quality: 'adequate', should_follow_up: false, extracted: {} }),
      generateQuestionJSON: async () => ({ question: 'Tell me about a time you collaborated across teams.' }),
    })
  } catch (e) { threw = e }
  console.warn = originalWarn

  assert(threw === null, 'processAnswerTurn() never throws even when every single turn-state transition it attempts is illegal')
  assert(result !== null && result.next_question !== null, 'the candidate still gets a real next question despite the turn-state machine being completely out of sync')
  assert(result.turnState.state === 'INTRO', 'every transition attempt failed, so the turn-state is carried forward unchanged rather than silently forced ahead')
  assert(warnCalls.length === 6, 'exactly the 6 attempted transitions (begin_answering, capture_answer, start_processing, analysis_complete, decide_follow_up, ask_next_question) are each individually logged')
  assert(warnCalls.every((c) => String(c[0]).includes('failed') && String(c[0]).includes('continuing with the prior state')), 'every logged warning explains the transition failed and that the prior state was preserved')
}

// ============================================================
// Section 11: findCompetencyInPlan() fallback when competencyPlan
// is unavailable
// ============================================================
async function section11() {
  console.log('\n-- Section 11: findCompetencyInPlan() fallback when competencyPlan is unavailable --')
  const plan = makePlan()
  const coverage = createCoverageTracker({ competencies: plan.competencies }) // built from the real plan...
  const currentQuestion = { id: 'q-ownership-1', question: 'Q', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', depth_tier: 'senior', is_follow_up: false }

  let questionArgs = null
  const result = await processAnswerTurn({
    answer: 'A real answer.', currentQuestion, roleProfile: ROLE_PROFILE, persona: PERSONA,
    memory: createConversationMemory(), coverage, turnState: resumeInterviewTurnState('QUESTION_PRESENTED'),
    competencyPlan: undefined, // ...but NOT passed back in here, simulating a caller that lost/omitted it
    generateAnalysisJSON: async () => ({ evidence_quality: 'adequate', should_follow_up: false, extracted: {} }),
    generateQuestionJSON: async (args) => { questionArgs = args; return { question: 'A generated question about the next competency.' } },
  })

  assert(questionArgs !== null, 'question generation still proceeds without throwing when competencyPlan is missing')
  assert(result.next_question.competency_id === 'collaboration', 'the next competency is still correctly selected from the coverage tracker alone')
  assert(typeof result.next_question.competency_label === 'string' && result.next_question.competency_label.length > 0, 'falling back to the coverage tracker\'s own bare {id,label} stub (via `findCompetencyInPlan(...) || nextItem`) still produces a usable, labeled question rather than throwing')
}

// ============================================================
// Section 12: light multi-role/multi-type integration with the
// real resolveRoleProfile()/resolveCompetencyPlan()
// ============================================================
async function section12() {
  console.log('\n-- Section 12: light multi-role/multi-type integration with real resolveRoleProfile()/resolveCompetencyPlan() --')
  const roles = ['Customer Success Manager', 'Data Analyst', 'Enterprise Sales Manager']
  const types = ['behavioral', 'technical', 'scenario', 'hr']
  for (const role of roles) {
    const roleProfile = resolveRoleProfile({ role })
    for (const type of types) {
      const plan = resolveCompetencyPlan({ roleProfile, type, count: 2 })
      const start = await startInterviewTurns({
        competencyPlan: plan, roleProfile, persona: PERSONA,
        generateQuestionJSON: async () => ({ question: `A genuinely on-type, specific ${type} opening question for a ${role}.` }),
      })
      assert(start.turnState.state === 'QUESTION_PRESENTED', `"${role}"/${type}: startInterviewTurns() reaches QUESTION_PRESENTED`)
      assert(start.question.interview_type === type, `"${role}"/${type}: the opening question carries the correct interview_type`)

      let threw = null
      let turn = null
      try {
        turn = await processAnswerTurn({
          answer: 'A substantive, on-topic answer to the opening question.',
          currentQuestion: start.question, roleProfile, persona: PERSONA,
          memory: createConversationMemory(), coverage: start.coverage, turnState: start.turnState, competencyPlan: plan,
          generateAnalysisJSON: async () => ({ evidence_quality: 'adequate', should_follow_up: false, extracted: {} }),
          generateQuestionJSON: async () => ({ question: `A genuinely on-type, specific ${type} follow-on question for a ${role}.` }),
        })
      } catch (e) { threw = e }
      assert(threw === null, `"${role}"/${type}: processAnswerTurn() never throws`, threw?.message)
      if (turn) {
        assert(typeof turn.is_complete === 'boolean', `"${role}"/${type}: returns a well-formed is_complete boolean`)
        if (turn.next_question) assert(turn.next_question.interview_type === type, `"${role}"/${type}: any generated next question stays within the declared type`)
      }
    }
  }
}

async function run() {
  await section1()
  await section2()
  await section3()
  await section4()
  await section5()
  await section6()
  await section7()
  await section8()
  await section9()
  await section10()
  await section11()
  await section12()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll interview-orchestrator assertions passed.')
}

process.on('unhandledRejection', (err) => {
  failures++
  console.error(`FAIL: unhandled promise rejection — processAnswerTurn()/startInterviewTurns() must always catch their own AI-call failures: ${err?.message || err}`)
})

run()
