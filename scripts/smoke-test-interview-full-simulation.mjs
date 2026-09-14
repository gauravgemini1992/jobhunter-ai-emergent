#!/usr/bin/env node
// Standalone smoke test for Part C, priority K: "Multi-role, multi-type,
// edge-case end-to-end tests." Simulated FULL interviews (start -> many
// answer turns -> genuine completion) through the actual orchestrator
// pipeline (services/interview/interview-orchestrator.js), for the 5 roles
// named in the governing directive (CSM, SWE, Enterprise Sales, PM, Data
// Analyst) across all 4 interview types and a spread of seniority/depth
// tiers, plus the 11 named conversational edge cases, plus an independent
// category-drift-never-crosses-boundary check on every single question
// generated across every simulated conversation.
//
// RELATIONSHIP TO scripts/smoke-test-interview-orchestrator.mjs: that file
// is the WIRING-CORRECTNESS suite -- each of its 12 sections isolates ONE
// specific branch/guard/priority of processAnswerTurn()/startInterviewTurns()
// with hand-built, minimal fixtures (Sections 1-11), plus one light
// multi-role/multi-type integration pass (Section 12: 3 roles x 4 types,
// ONE turn deep). This file is the BREADTH + NARRATIVE-REALISM suite: full
// multi-turn conversations, all 5 governing-directive roles (not 3), real
// resolveRoleProfile()/resolveDepthTier() classification (not hand-built
// profiles), and the 11 specific conversational edge cases the directive
// names by name. Nothing here re-tests a branch already isolated over
// there; this exercises the SAME real, un-mocked orchestrator + real
// answer-analysis-to-memory application + real coverage tracker, only the
// underlying AI calls are faked (same methodology as every other Part C
// smoke test in this repo) -- across realistic, full-length conversations.
//
// Run via:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-interview-full-simulation.mjs
import { startInterviewTurns, processAnswerTurn } from '../services/interview/interview-orchestrator.js'
import { resolveCompetencyPlan, lintQuestionTextForCategoryDrift, resolveDepthTier } from '../services/interview/competency-matrix.js'
import { createConversationMemory, recordClaim } from '../services/interview/conversation-memory.js'
import { resolveRoleProfile } from '../services/interview/role-profile.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

const TYPES = ['behavioral', 'technical', 'hr', 'scenario']
const PERSONA = { communicationStyle: 'warm and direct', followUpStyle: 'probing', interviewRound: 'hiring_manager', technicalDepth: 'moderate' }

// -------- shared helpers --------

// Independent, black-box category-drift check: re-lints whatever question
// text the orchestrator actually handed back (never trusts that the
// internal generation path already checked it), against the DECLARED type
// of the conversation, exactly as directive Section 5 demands ("must apply
// not only to the first question, but also to follow-ups, corrective
// retries, fallback questions, and dynamically generated questions").
function assertNeverDrifts(question, type, label) {
  if (!question) return
  assert(question.interview_type === type, `${label}: question.interview_type matches the declared type "${type}"`)
  const lint = lintQuestionTextForCategoryDrift(question.question, type)
  assert(!lint.suspicious, `${label}: question text independently passes the category-drift lint against "${type}"`, JSON.stringify({ text: question.question, reasons: lint.reasons }))
}

// A clean, deterministic, on-type question-generator fake. Not testing
// question-generation.service.js's own prompt/retry/fallback logic here
// (see smoke-test-question-generation.mjs) -- this exists purely so full
// conversations can run without a network dependency while still producing
// genuinely on-type text for the drift check above to mean something.
function fakeQuestionGenerator(type) {
  let n = 0
  return async ({ messages }) => {
    n += 1
    // Pull the competency label out of the real prompt (built by the real,
    // un-mocked question-generation.service.js) so generated text varies
    // per-competency instead of being suspiciously identical every turn.
    const m = /Competency:\s*(.+)/i.exec(messages?.[1]?.content || '')
    const competencyLabel = m ? m[1].split('\n')[0].trim() : 'this competency'
    return { question: `A genuinely on-type, specific ${type} question (#${n}) probing ${competencyLabel} in real detail.` }
  }
}

// Drives ONE full simulated interview through the REAL orchestrator, start
// to genuine completion, given a function that decides each turn's
// (faked) analysis response. Mirrors interview.service.js's own real
// production usage: a maxPrimaryQuestions ceiling IS passed (matching
// startSession()/evaluateAnswer()'s real askedPrimaryCount bookkeeping),
// so this is not just "trust coverage will terminate" -- it is the same
// double-protected termination the real product relies on. A hard maxTurns
// loop cap additionally guarantees this TEST can never hang even if a
// scenario's own inputs were miswritten.
async function runFullSimulatedInterview({ label, roleProfile, type, competencyCount = 3, chooseAnalysis, maxTurns = 10 }) {
  const plan = resolveCompetencyPlan({ roleProfile, type, count: competencyCount })
  assert(Array.isArray(plan.competencies) && plan.competencies.length > 0, `${label}: resolveCompetencyPlan() produced a non-empty competency plan`, JSON.stringify(plan))

  const start = await startInterviewTurns({
    competencyPlan: plan, roleProfile, persona: PERSONA,
    generateQuestionJSON: fakeQuestionGenerator(type),
  })
  assertNeverDrifts(start.question, type, `${label} [open]`)

  let turnState = start.turnState, coverage = start.coverage, memory = createConversationMemory()
  let currentQuestion = start.question
  let askedPrimaryCount = 1 // the opening question is always primary
  const maxPrimaryQuestions = competencyCount + 2 // generous real ceiling, matching production's questionCount-derived budget; not expected to actually bind given chooseAnalysis's design below
  let turns = 0
  let last = null

  while (turns < maxTurns) {
    turns += 1
    const { answer, analysis } = chooseAnalysis({ turnIndex: turns, currentQuestion, coverage })
    const result = await processAnswerTurn({
      answer, currentQuestion, roleProfile, persona: PERSONA,
      memory, coverage, turnState, competencyPlan: plan,
      maxPrimaryQuestions, askedPrimaryCount,
      generateAnalysisJSON: async () => analysis,
      generateQuestionJSON: fakeQuestionGenerator(type),
    })
    memory = result.memory; coverage = result.coverage; turnState = result.turnState; last = result
    if (result.next_question) {
      assertNeverDrifts(result.next_question, type, `${label} [turn ${turns}]`)
      if (result.source === 'next_competency') askedPrimaryCount += 1
    }
    if (result.is_complete) break
    currentQuestion = result.next_question
  }

  assert(last?.is_complete === true, `${label}: reaches genuine completion within ${maxTurns} turns (no infinite loop)`, `stopped at turn ${turns}, last source=${last?.source}`)
  assert(turns < maxTurns, `${label}: completion was reached before the safety cap, not because of it`)
  return { plan, coverage, memory, turns }
}

// ============================================================
// Section 1: full interviews for all 5 governing-directive roles
// across all 4 interview types (20 full simulated conversations)
// ============================================================
// Role titles chosen so resolveRoleProfile()'s real keyword classifier
// lands on the intended role_family unambiguously (verified against
// role-profile.js's ROLE_FAMILIES list) -- e.g. plain "Software Engineer"
// (bare 'engineer'), "Data Analyst" / "Product Manager" / "Customer Success
// Manager" (exact multi-word family phrases), "Enterprise Account
// Executive" ('account executive').
const FIVE_ROLES = [
  { label: 'CSM', title: 'Customer Success Manager' },
  { label: 'SWE', title: 'Software Engineer' },
  { label: 'Enterprise Sales', title: 'Enterprise Account Executive' },
  { label: 'PM', title: 'Product Manager' },
  { label: 'Data Analyst', title: 'Data Analyst' },
]

// A realistic, mixed answer-quality pattern rather than all-strong: every
// PRIMARY question alternates weak (earns exactly one follow-up, since the
// follow-up itself always resolves strong below) and strong (closes
// immediately) -- so every simulated interview genuinely exercises both the
// priority-1 follow-up path AND the priority 2-5 next-competency path, and
// still reaches genuine coverage-complete termination deterministically.
function mixedQualityChooser() {
  return ({ currentQuestion }) => {
    if (currentQuestion?.is_follow_up) {
      return { answer: 'To directly answer that: I personally drove the specific fix myself, end to end.', analysis: { evidence_quality: 'strong', should_follow_up: false, extracted: { claims: ['Personally drove the fix end to end'] } } }
    }
    // Alternate by competency_id so it is deterministic regardless of turn count.
    const hash = String(currentQuestion?.competency_id || '').split('').reduce((s, c) => s + c.charCodeAt(0), 0)
    if (hash % 2 === 0) {
      return { answer: 'A strong, specific, first-hand answer with concrete detail.', analysis: { evidence_quality: 'strong', should_follow_up: false, extracted: { claims: ['A concrete, first-hand claim'] } } }
    }
    return {
      answer: 'A thinner answer that does not fully demonstrate the competency yet.',
      analysis: { evidence_quality: 'weak', should_follow_up: true, follow_up_question: 'What specifically did YOU personally do, step by step?', extracted: {} },
    }
  }
}

async function section1() {
  console.log('\n-- Section 1: full simulated interviews, 5 roles x 4 types --')
  for (const role of FIVE_ROLES) {
    const roleProfile = resolveRoleProfile({ role: role.title })
    assert(roleProfile.role_family.label !== 'General / Specialist', `"${role.label}" (${role.title}): resolves to a real, specific role family, not the generic fallback`, roleProfile.role_family.label)
    for (const type of TYPES) {
      const label = `"${role.label}"/${type}`
      const { plan, coverage } = await runFullSimulatedInterview({
        label, roleProfile, type, competencyCount: 3, chooseAnalysis: mixedQualityChooser(),
      })
      assert(plan.type === type, `${label}: the resolved competency plan is tagged with the requested type`)
      assert(Object.values(coverage.items).every((it) => it.status === 'covered'), `${label}: every planned competency reaches "covered" by genuine strong evidence (not just budget-forced closure)`, JSON.stringify(coverage.items))
    }
  }
}

// ============================================================
// Section 2: seniority / depth-tier spread
// ============================================================
// Titles chosen and hand-verified against competency-matrix.js's own
// DEPTH_TIERS keyword table (rank-highest-wins) so each lands on a SPECIFIC
// intended tier without an accidental higher-rank collision (e.g. a bare
// "manager" substring silently outranking a lower "junior"/"senior" prefix
// elsewhere in the same title). resolveDepthTier() is called directly so
// this section fails loudly (rather than silently mis-asserting) if that
// hand-verification was ever wrong for a real title.
const SENIORITY_SPREAD = [
  { tier: 'entry', title: 'Data Analyst Intern', family: 'Data / ML' },
  { tier: 'junior', title: 'Junior Software Engineer', family: 'Engineering' },
  { tier: 'mid', title: 'Associate Product Owner', family: 'Product' },
  { tier: 'senior', title: 'Senior Data Analyst', family: 'Data / ML' },
  { tier: 'lead', title: 'Lead Sales Development Representative', family: 'Sales' },
  { tier: 'manager', title: 'Customer Success Manager', family: 'Customer Success / Support' },
  { tier: 'director', title: 'Director of Customer Success', family: 'Customer Success / Support' },
  { tier: 'vp_executive', title: 'VP of Sales', family: 'Sales' },
]
const TIER_TO_DIFFICULTY = { entry: 'easy', junior: 'easy', mid: 'medium', senior: 'medium', lead: 'hard', manager: 'hard', director: 'hard', vp_executive: 'hard' }

async function section2() {
  console.log('\n-- Section 2: seniority / depth-tier spread threads correctly end-to-end --')
  for (const spec of SENIORITY_SPREAD) {
    const roleProfile = resolveRoleProfile({ role: spec.title })
    const resolvedTier = resolveDepthTier(roleProfile)
    assert(resolvedTier === spec.tier, `"${spec.title}": resolveDepthTier() lands on the intended "${spec.tier}" tier`, `got "${resolvedTier}"`)
    assert(roleProfile.role_family.label === spec.family, `"${spec.title}": resolves to the intended "${spec.family}" role family`, `got "${roleProfile.role_family.label}"`)

    const type = 'behavioral'
    const plan = resolveCompetencyPlan({ roleProfile, type, count: 2 })
    assert(plan.depth_tier === spec.tier, `"${spec.title}": the resolved competency plan carries the same "${spec.tier}" depth tier`)

    const start = await startInterviewTurns({ competencyPlan: plan, roleProfile, persona: PERSONA, generateQuestionJSON: fakeQuestionGenerator(type) })
    const expectedDifficulty = TIER_TO_DIFFICULTY[spec.tier]
    assert(start.question.difficulty === expectedDifficulty, `"${spec.title}" (${spec.tier}): opening question difficulty is "${expectedDifficulty}", matching depthTierToDifficulty()'s real rank mapping`, `got "${start.question.difficulty}"`)
    assertNeverDrifts(start.question, type, `"${spec.title}" (${spec.tier}) [open]`)
  }
}

// ============================================================
// Section 3: the 11 named conversational edge cases
// ============================================================
// Fixed role/type (Software Engineer / behavioral) so each case isolates
// ONE dimension of variation (the candidate's answer), matching Section
// 12's own precedent in smoke-test-interview-orchestrator.mjs. Every case
// runs through the REAL, un-mocked processAnswerTurn() -- only the AI
// analysis response is faked, modeling what a real model would plausibly
// return for that kind of answer (same methodology as every fake in this
// repo's other Part C smoke tests).
const EDGE_ROLE_PROFILE = { role: 'Software Engineer', role_family: { label: 'Engineering' }, seniority: { label: 'Senior', source: 'explicit_hint' }, industry: { label: 'Software / SaaS', source: 'jd_role_company_terms' }, jd_skills: [] }
const EDGE_TYPE = 'behavioral'
function makeEdgePlan() { return resolveCompetencyPlan({ roleProfile: EDGE_ROLE_PROFILE, type: EDGE_TYPE, count: 3 }) }
function makeEdgeQuestion(plan, overrides = {}) {
  const c = plan.competencies[0]
  return { id: 'q-edge-1', question: `Tell me about a time you demonstrated ${c.label.toLowerCase()}.`, competency_id: c.id, competency_label: c.label, interview_type: EDGE_TYPE, depth_tier: plan.depth_tier, is_follow_up: false, ...overrides }
}
async function runEdgeCase({ name, answer, analysis, plan, currentQuestion, memory }) {
  const usedPlan = plan || makeEdgePlan()
  const usedQuestion = currentQuestion || makeEdgeQuestion(usedPlan)
  // Capture the REAL turnState startInterviewTurns() produces (it leaves the
  // machine at QUESTION_PRESENTED — start->READY->present_question-
  // >QUESTION_PRESENTED) and thread it into processAnswerTurn() below, the
  // same way Sections 1-2's multi-turn loops do. Discarding it and passing
  // turnState: undefined would make processAnswerTurn() fabricate a fresh
  // INTRO state and then legitimately fail every one of its own internal
  // transitions (begin_answering etc. are illegal from INTRO) — the
  // orchestrator's designed never-throw resilience would swallow that
  // silently, so this was a real test-fidelity bug, not a defect in the
  // orchestrator itself.
  const start = await startInterviewTurns({ competencyPlan: usedPlan, roleProfile: EDGE_ROLE_PROFILE, persona: PERSONA, generateQuestionJSON: fakeQuestionGenerator(EDGE_TYPE) })
  const coverage = start.coverage
  let threw = null
  let result = null
  try {
    result = await processAnswerTurn({
      answer, currentQuestion: usedQuestion, roleProfile: EDGE_ROLE_PROFILE, persona: PERSONA,
      memory: memory || createConversationMemory(), coverage, turnState: start.turnState, competencyPlan: usedPlan,
      generateAnalysisJSON: async (args) => { result_args = args; return analysis }, generateQuestionJSON: fakeQuestionGenerator(EDGE_TYPE),
    })
  } catch (e) { threw = e }
  assert(threw === null, `edge case "${name}": processAnswerTurn() never throws`, threw?.stack || threw)
  if (result) {
    // Guards against the exact turnState-threading bug this file's own
    // history had (turnState: undefined silently fabricating a fresh INTRO
    // state, so every real transition below it failed "illegal-transition"
    // and the machine stayed wedged at INTRO -- invisible to every OTHER
    // assertion here, since none of them inspect turnState, which is why it
    // slipped through on first write). A genuinely threaded, successful turn
    // always leaves the machine at QUESTION_PRESENTED (follow_up /
    // next_competency) or COMPLETION (complete) -- never still at INTRO.
    const expectedState = result.source === 'complete' ? 'COMPLETION' : 'QUESTION_PRESENTED'
    assert(result.turnState?.state === expectedState, `edge case "${name}": turn-state machine actually advanced to "${expectedState}" (source: "${result.source}")`, `got "${result.turnState?.state}"`)
  }
  if (result?.next_question) assertNeverDrifts(result.next_question, EDGE_TYPE, `edge case "${name}"`)
  return result
}
let result_args = null // captured by the generateAnalysisJSON fake above, for the "long answer" case's prompt-truncation check

async function section3() {
  console.log('\n-- Section 3: the 11 named conversational edge cases --')

  // 1. strong
  {
    const r = await runEdgeCase({
      name: 'strong', answer: 'I personally redesigned the retry logic, cut the incident rate by 80%, and documented the runbook for the whole team.',
      analysis: { evidence_quality: 'strong', should_follow_up: false, extracted: { achievements: ['Cut incident rate by 80%'] } },
    })
    assert(r.coverage.items[Object.keys(r.coverage.items)[0]].status === 'covered', 'strong: coverage reaches "covered" on a single strong answer')
    assert(r.memory.strengths.length === 1, 'strong: a strength is filed in memory')
  }

  // 2. weak
  {
    const r = await runEdgeCase({
      name: 'weak', answer: 'We kind of just figured it out as a team, I guess.',
      analysis: { evidence_quality: 'weak', should_follow_up: true, follow_up_question: 'What specifically did you, personally, contribute to figuring it out?', extracted: {} },
    })
    assert(r.source === 'follow_up', 'weak: a genuinely thin answer with a clean follow-up takes the priority-1 follow-up path')
    assert(r.coverage.items[Object.keys(r.coverage.items)[0]].status === 'weak', 'weak: coverage reflects weak evidence pending the follow-up')
    assert(r.memory.weaknesses.length === 1, 'weak: a weakness is filed in memory')
  }

  // 3. partial
  {
    const r = await runEdgeCase({
      name: 'partial', answer: 'I was involved in the project and helped where I could, mostly with testing.',
      analysis: { evidence_quality: 'adequate', should_follow_up: false, gaps: ['Did not describe their own specific decisions'], extracted: {} },
    })
    assert(r.coverage.items[Object.keys(r.coverage.items)[0]].status === 'partial', 'partial: adequate evidence lands coverage on "partial", matching Gaurav\'s own "vague one-liner" worked example — never silently promoted to covered')
  }

  // 4. long — a genuinely long answer must never throw, and the analysis
  // prompt must truncate it (buildAnswerAnalysisPrompt's own .slice(0,4000))
  // rather than sending unbounded text to the model.
  {
    const longAnswer = 'I worked on a large distributed system migration. '.repeat(200) // ~10,000 chars
    assert(longAnswer.length > 8000, 'sanity check: the crafted long answer is genuinely long')
    result_args = null
    await runEdgeCase({
      name: 'long', answer: longAnswer,
      analysis: { evidence_quality: 'strong', should_follow_up: false, extracted: {} },
    })
    assert(result_args !== null, 'long: the AI call was actually made (no early-return short-circuit for a long, real answer)')
    const sentUserContent = result_args.messages[1].content
    const quoted = /"""([\s\S]*?)"""/.exec(sentUserContent)?.[1] || ''
    assert(quoted.length <= 4000, 'long: the answer text sent to the model is truncated to at most 4000 chars, never sent unbounded', `sent ${quoted.length} chars`)
  }

  // 5. short — terse but real (non-empty), so this takes the FULL AI-call
  // path, unlike a genuinely empty answer (analyzeAnswer()'s own dedicated
  // empty-answer short-circuit, which this case deliberately does NOT hit).
  {
    result_args = null
    const r = await runEdgeCase({
      name: 'short', answer: 'Fixed it.',
      analysis: { evidence_quality: 'weak', should_follow_up: true, follow_up_question: 'Can you walk through exactly what you did to fix it?', extracted: {} },
    })
    assert(result_args !== null, 'short: a terse but non-empty answer still goes through the real AI-call path, not the empty-answer short-circuit')
    assert(r.source === 'follow_up', 'short: a terse answer correctly earns a clarifying follow-up rather than being silently accepted')
  }

  // 6. off-topic — a coherent answer that does not address the competency
  // asked about at all.
  {
    const r = await runEdgeCase({
      name: 'off-topic', answer: 'Honestly our whole team really likes the new office coffee machine we got last month.',
      analysis: { evidence_quality: 'off_topic', should_follow_up: true, follow_up_question: 'Let\'s come back to the actual question — can you walk me through a time you took ownership of something?', extracted: {} },
    })
    assert(r.coverage.items[Object.keys(r.coverage.items)[0]].status === 'weak', 'off-topic: off_topic evidence maps to coverage status "weak" (EVIDENCE_TO_STATUS), never silently "covered"')
  }

  // 7. unrelated — distinct from off-topic: not a tangent, but content from
  // a completely different domain than anything asked, with zero attempt to
  // connect it to the question.
  {
    const r = await runEdgeCase({
      name: 'unrelated', answer: 'My favorite movie this year was a sci-fi thriller with a great twist ending.',
      analysis: { evidence_quality: 'off_topic', evidence_notes: 'Answer is entirely unrelated to the question asked.', should_follow_up: true, follow_up_question: 'I\'d love to hear about your work experience instead — can you describe a time you took ownership of something at work?', extracted: {} },
    })
    assert(r.coverage.items[Object.keys(r.coverage.items)[0]].status === 'weak', 'unrelated: also maps to coverage status "weak", same as off-topic — both are real evidence_quality:"off_topic" cases, never crash or get misfiled')
  }

  // 8. I-dont-know — an explicit non-empty "I don't know", NOT the same
  // code path as a truly empty answer.
  {
    const r = await runEdgeCase({
      name: 'I-dont-know', answer: 'I honestly don\'t know, I\'ve never dealt with a situation like that.',
      analysis: { evidence_quality: 'absent', evidence_notes: 'Candidate stated they have no relevant experience.', should_follow_up: true, follow_up_question: 'That\'s okay — is there a related situation, even a smaller one, where something similar came up?', extracted: {} },
    })
    assert(r.coverage.items[Object.keys(r.coverage.items)[0]].status === 'weak', 'I-dont-know: absent evidence maps to coverage status "weak" (EVIDENCE_TO_STATUS), and the turn completes cleanly rather than stalling')
  }

  // 9. clarification — the candidate asks the INTERVIEWER to clarify the
  // question itself, offering no answer content yet.
  {
    const r = await runEdgeCase({
      name: 'clarification', answer: 'Sorry, what do you mean specifically by "a hard problem" — technical, or more like an interpersonal thing?',
      analysis: { evidence_quality: 'absent', candidate_question_detected: 'What do you mean specifically by "a hard problem" — technical, or interpersonal?', should_follow_up: true, follow_up_question: 'Good question — either kind is fine. Can you walk me through either one, from start to finish?', extracted: {} },
    })
    assert(r.analysis.candidate_question_detected != null, 'clarification: the clarifying question is captured in the analysis result')
    assert(r.memory.candidate_questions.length === 1, 'clarification: the clarifying question is recorded in conversation memory')
  }

  // 10. contradiction — the current answer conflicts with something the
  // SAME candidate stated earlier this interview. Contradiction-noticing in
  // this architecture surfaces AS a targeted follow-up grown from memory
  // context (buildAnswerAnalysisPrompt explicitly feeds prior memory back
  // in and instructs the model to "use it to spot a genuine contradiction")
  // -- there is no separate structured "contradiction" field to fake.
  {
    const priorMemory = recordClaim(createConversationMemory(), { text: 'I have never directly managed a team — I have always been an individual contributor.', questionId: 'q-prior', competency: 'Leadership' })
    const r = await runEdgeCase({
      name: 'contradiction', answer: 'I managed a team of eight engineers for about two years at my last company.',
      memory: priorMemory,
      analysis: { evidence_quality: 'adequate', should_follow_up: true, follow_up_question: 'Earlier you mentioned always being an individual contributor — can you help me understand how that squares with managing a team of eight?', extracted: {} },
    })
    assert(r.source === 'follow_up', 'contradiction: a follow-up that calls out an earlier-stated contradiction still takes the normal priority-1 follow-up path')
    assert(r.next_question.question.toLowerCase().includes('individual contributor'), 'contradiction: the actual contradiction-referencing follow-up text reaches the candidate')
  }

  // 11. candidate-question — DISTINCT from "clarification": a substantive,
  // on-topic answer that ALSO embeds a genuine question to the interviewer,
  // not asked instead of answering.
  {
    const r = await runEdgeCase({
      name: 'candidate-question', answer: 'I led the migration myself end to end and it went smoothly. Out of curiosity, what does the on-call rotation look like for this team?',
      analysis: { evidence_quality: 'strong', should_follow_up: false, candidate_question_detected: 'What does the on-call rotation look like for this team?', extracted: { claims: ['Led the migration end to end'] } },
    })
    assert(r.coverage.items[Object.keys(r.coverage.items)[0]].status === 'covered', 'candidate-question: real embedded evidence is still fully credited (covered), not lost because a question was also asked')
    assert(r.memory.candidate_questions.length === 1, 'candidate-question: the embedded question is ALSO captured in memory, not dropped just because the answer was substantive')
  }
}

async function run() {
  await section1()
  await section2()
  await section3()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll interview-full-simulation assertions passed.')
}

process.on('unhandledRejection', (err) => {
  failures++
  console.error(`FAIL: unhandled promise rejection during a full simulated interview: ${err?.message || err}`)
})

run()
