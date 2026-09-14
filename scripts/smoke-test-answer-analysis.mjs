#!/usr/bin/env node
// Standalone smoke test for Part C's answer-analysis / adaptive follow-up
// engine (services/interview/answer-analysis.service.js) — Gaurav's own
// words, "the critical upgrade": ACTUAL ANSWER -> UNDERSTANDING -> MEMORY
// UPDATE -> COMPETENCY/EVIDENCE ANALYSIS -> FOLLOW-UP DECISION -> NEW
// QUESTION GENERATED FROM THE ACTUAL ANSWER.
//
// Unlike interviewer-persona.js / conversation-memory.js /
// interview-state-machine.js, this module genuinely calls an LLM, so it
// cannot run under plain `node`. Every AI-calling function accepts an
// injectable `generateJSON`, so this file exercises the FULL orchestration —
// prompt building, defensive normalization, memory application — with a
// fake, deterministic response and zero network/API-key dependency. The
// module still imports `@/services/ai/ai.service` at load time (for its
// real-provider default path, which these tests never actually invoke), so
// this must run with the `@` alias resolver active:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-answer-analysis.mjs

import {
  buildAnswerAnalysisPrompt, AnswerAnalysisSchema, normalizeAnalysisResponse,
  analyzeAnswer, applyAnalysisToMemory, EVIDENCE_QUALITY_LEVELS,
} from '../services/interview/answer-analysis.service.js'
import { createConversationMemory, recordMetric } from '../services/interview/conversation-memory.js'
import { AI_OPERATIONS } from '../services/ai/task-routing.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// A generateJSON fake that fails the test outright if it is ever called —
// used to prove the deterministic short-circuits in analyzeAnswer() never
// reach the AI call at all.
function neverCall() {
  return async () => { throw new Error('generateJSON should NEVER have been called for this case') }
}

// ============================================================
// Section 1: buildAnswerAnalysisPrompt() — pure prompt construction
// ============================================================
function section1() {
  console.log('\n-- Section 1: buildAnswerAnalysisPrompt() --')

  const basic = buildAnswerAnalysisPrompt({
    question: 'Tell me about a difficult enterprise customer.',
    answer: 'The customer was threatening to leave because implementation was delayed.',
    memory: null,
    roleProfile: null,
    persona: null,
    competency: 'customer_management',
  })
  assert(typeof basic.system === 'string' && basic.system.length > 0, 'returns a non-empty system prompt')
  assert(typeof basic.user === 'string' && basic.user.length > 0, 'returns a non-empty user prompt')
  assert(basic.user.includes('Tell me about a difficult enterprise customer.'), 'user prompt includes the exact question asked')
  assert(basic.user.includes('The customer was threatening to leave because implementation was delayed.'), 'user prompt includes the exact candidate answer')
  assert(basic.user.includes('customer_management'), 'user prompt includes the competency being probed')
  assert(basic.system.includes('Never invent a fact'), 'system prompt explicitly forbids fabricating candidate facts')
  assert(basic.system.includes('tell me more'), 'system prompt explicitly forbids generic "tell me more"-style follow-ups')
  assert(basic.user.includes('professional and fair') && basic.user.includes('balanced'), 'a missing persona falls back to sane default style descriptors')
  assert(!basic.user.includes('CANDIDATE / ROLE CONTEXT'), 'a missing roleProfile omits the role-context section entirely')
  assert(!basic.user.includes('WHAT WE ALREADY KNOW'), 'an empty/missing memory omits the memory-recap section entirely')

  const withPersonaAndRole = buildAnswerAnalysisPrompt({
    question: 'Q', answer: 'A',
    memory: null,
    roleProfile: { role: 'Customer Success Manager', company: 'Acme', role_family: { label: 'Customer Success / Support' }, seniority: { label: 'Senior', source: 'explicit_hint' }, industry: { label: 'SaaS', source: 'jd_role_company_terms' }, jd_skills: ['Salesforce'] },
    persona: { communicationStyle: 'warm and conversational', followUpStyle: 'probing' },
    competency: 'ownership',
  })
  assert(withPersonaAndRole.user.includes('warm and conversational') && withPersonaAndRole.user.includes('probing'), 'a supplied persona\'s style descriptors are used verbatim')
  assert(withPersonaAndRole.user.includes('CANDIDATE / ROLE CONTEXT') && withPersonaAndRole.user.includes('Customer Success Manager'), 'a supplied roleProfile is rendered into the prompt via describeRoleProfile()')

  let mem = createConversationMemory()
  mem = recordMetric(mem, { label: 'team_size', value: 6, unit: 'people', context: 'leading the checkout redesign' })
  const withMemory = buildAnswerAnalysisPrompt({ question: 'Q', answer: 'A', memory: mem, roleProfile: null, persona: null, competency: null })
  assert(withMemory.user.includes('WHAT WE ALREADY KNOW'), 'a non-empty memory includes the memory-recap section')
  assert(withMemory.user.includes('team_size=6people'), 'the memory recap renders the actual recorded metric')
  assert(withMemory.user.includes('do not re-ask anything already covered'), 'the memory recap explicitly instructs against re-asking covered ground')

  const longAnswer = 'x'.repeat(5000)
  const truncated = buildAnswerAnalysisPrompt({ question: 'Q', answer: longAnswer, memory: null, roleProfile: null, persona: null, competency: null })
  assert(truncated.user.includes('x'.repeat(4000)) && !truncated.user.includes('x'.repeat(4001)), 'an oversized answer is truncated to 4000 characters before being placed in the prompt')
}

// ============================================================
// Section 2: normalizeAnalysisResponse() — pure defensive coercion
// ============================================================
function section2() {
  console.log('\n-- Section 2: normalizeAnalysisResponse() --')

  // 2a) Well-formed full response is preserved faithfully.
  const wellFormed = {
    understanding: 'They resolved a delayed implementation by personally escalating it.',
    extracted: {
      claims: ['Implementation was delayed', 'Customer threatened to leave'],
      achievements: ['Saved the account'],
      metrics: [{ label: 'delay_days', value: 14, unit: 'days', context: 'implementation delay' }],
      projects: ['Enterprise Rollout'],
      companies: ['Acme Corp'],
      responsibilities: ['Owned the escalation'],
      leadership_examples: ['Coordinated engineering and support'],
    },
    evidence_quality: 'strong',
    evidence_notes: 'Specific, concrete detail with a personal action.',
    gaps: ['Did not mention long-term account health follow-up'],
    candidate_question_detected: null,
    should_follow_up: true,
    follow_up_reason: 'A specific cause and personal action are worth probing',
    follow_up_question: 'What specifically caused the implementation delay, and what did you personally do to recover the relationship?',
  }
  const normWellFormed = normalizeAnalysisResponse(wellFormed)
  assert(normWellFormed.extracted.claims.length === 2, 'well-formed: claims array is preserved')
  assert(normWellFormed.extracted.metrics[0].value === 14, 'well-formed: a numeric metric value is preserved as a number')
  assert(normWellFormed.evidence_quality === 'strong', 'well-formed: evidence_quality is preserved when valid')
  assert(normWellFormed.should_follow_up === true, 'well-formed: should_follow_up true + a real question stays true')
  assert(normWellFormed.follow_up_question === wellFormed.follow_up_question, 'well-formed: follow_up_question text is preserved verbatim')

  // 2b) Missing/undefined raw response degrades to a complete, safe shape.
  for (const bad of [undefined, null, {}]) {
    const norm = normalizeAnalysisResponse(bad)
    assert(Array.isArray(norm.extracted.claims) && norm.extracted.claims.length === 0, `degraded (${JSON.stringify(bad)}): claims defaults to an empty array`)
    assert(EVIDENCE_QUALITY_LEVELS.includes(norm.evidence_quality), `degraded (${JSON.stringify(bad)}): evidence_quality always lands on a valid level`)
    assert(norm.evidence_quality === 'adequate', `degraded (${JSON.stringify(bad)}): evidence_quality defaults specifically to "adequate", never a false "strong" or "absent"`)
    assert(norm.should_follow_up === false, `degraded (${JSON.stringify(bad)}): should_follow_up defaults to false`)
    assert(norm.follow_up_question === null, `degraded (${JSON.stringify(bad)}): follow_up_question defaults to null`)
    assert(norm.candidate_question_detected === null, `degraded (${JSON.stringify(bad)}): candidate_question_detected defaults to null`)
  }

  // 2c) should_follow_up is never trusted true without an actual question —
  // this is the module's specific defense against a model that says "yes,
  // follow up" but forgot to write one.
  const trueButNoQuestion = normalizeAnalysisResponse({ should_follow_up: true, follow_up_question: null })
  assert(trueButNoQuestion.should_follow_up === false, 'should_follow_up:true with a null follow_up_question is forced to false')
  const trueButBlankQuestion = normalizeAnalysisResponse({ should_follow_up: true, follow_up_question: '   ' })
  assert(trueButBlankQuestion.should_follow_up === false, 'should_follow_up:true with a whitespace-only follow_up_question is forced to false')
  assert(trueButBlankQuestion.follow_up_question === null, 'a whitespace-only follow_up_question itself normalizes to null, not a blank string')

  // 2d) The model explicitly declines to follow up but still left question
  // text in the field — the model's should_follow_up:false decision is
  // respected even though follow_up_question text is technically present.
  const declinedButTextPresent = normalizeAnalysisResponse({ should_follow_up: false, follow_up_question: 'Some question the model wrote anyway' })
  assert(declinedButTextPresent.should_follow_up === false, 'should_follow_up:false is respected even when follow_up_question text is present')
  assert(declinedButTextPresent.follow_up_question === 'Some question the model wrote anyway', 'the stray follow_up_question text is still returned (informational), even though should_follow_up stays false')

  // 2e) Malformed entries inside arrays are filtered out, never crash, never
  // silently become "undefined"/NaN entries.
  const malformed = normalizeAnalysisResponse({
    extracted: {
      claims: ['a real claim', 42, null, '   ', 'another real claim'],
      metrics: [
        { label: 'good_metric', value: 5 },
        { label: 'bad_metric', value: 'not-a-number' },
        { label: '', value: 3 },
        { value: 9 }, // no label at all
      ],
    },
    evidence_quality: 'not-a-real-level',
    gaps: ['real gap', 7, undefined],
  })
  assert(malformed.extracted.claims.length === 2, 'malformed: non-string/empty entries in claims are filtered out, leaving only the two real ones')
  assert(malformed.extracted.metrics.length === 1 && malformed.extracted.metrics[0].label === 'good_metric', 'malformed: metrics with a non-numeric value or missing label are filtered out')
  assert(malformed.evidence_quality === 'adequate', 'malformed: an unrecognized evidence_quality string degrades to "adequate" rather than being passed through')
  assert(malformed.gaps.length === 1 && malformed.gaps[0] === 'real gap', 'malformed: non-string entries in gaps are filtered out')

  // 2f) A raw response that is itself not an object (e.g. a string, from a
  // provider that failed JSON extraction) never crashes.
  assert(normalizeAnalysisResponse('not an object').evidence_quality === 'adequate', 'a non-object raw response never throws and still degrades safely')
}

// ============================================================
// Section 3: analyzeAnswer() — deterministic short-circuits (no AI call)
// ============================================================
async function section3() {
  console.log('\n-- Section 3: analyzeAnswer() deterministic short-circuits --')

  for (const blankAnswer of ['', '   ', null, undefined]) {
    const result = await analyzeAnswer({ question: 'Q', answer: blankAnswer, generateJSON: neverCall() })
    assert(result.evidence_quality === 'absent', `blank answer (${JSON.stringify(blankAnswer)}): evidence_quality is "absent" without ever calling the AI`)
    assert(result.should_follow_up === false, `blank answer (${JSON.stringify(blankAnswer)}): should_follow_up is false`)
  }

  const budgetExhausted = await analyzeAnswer({ question: 'Q', answer: 'A real answer', remainingQuestions: 0, generateJSON: neverCall() })
  assert(budgetExhausted.should_follow_up === false, 'remainingQuestions=0 short-circuits to should_follow_up:false without calling the AI')
  assert(budgetExhausted.follow_up_reason === 'no-remaining-time-or-question-budget', 'remainingQuestions=0 reports the specific budget-ceiling reason')

  const budgetNegative = await analyzeAnswer({ question: 'Q', answer: 'A real answer', remainingQuestions: -1, generateJSON: neverCall() })
  assert(budgetNegative.should_follow_up === false, 'a negative remainingQuestions also short-circuits (not just exactly 0)')

  // remainingQuestions being ABSENT or non-finite must NOT be treated as
  // "budget exhausted" — only an explicit <=0 value should short-circuit.
  // Both of these fall through to a real (faked) AI call.
  let calledForUndefined = false
  await analyzeAnswer({
    question: 'Q', answer: 'A real answer', remainingQuestions: undefined,
    generateJSON: async () => { calledForUndefined = true; return { should_follow_up: false } },
  })
  assert(calledForUndefined === true, 'remainingQuestions:undefined does NOT short-circuit — the AI call still proceeds')

  let calledForNaN = false
  await analyzeAnswer({
    question: 'Q', answer: 'A real answer', remainingQuestions: NaN,
    generateJSON: async () => { calledForNaN = true; return { should_follow_up: false } },
  })
  assert(calledForNaN === true, 'remainingQuestions:NaN does NOT short-circuit either (Number.isFinite guards this correctly)')
}

// ============================================================
// Section 4: analyzeAnswer() — full happy path (Gaurav's worked example)
// ============================================================
async function section4() {
  console.log('\n-- Section 4: analyzeAnswer() full path — the governing directive\'s worked example --')

  const cannedResponse = {
    understanding: 'They handled a delayed implementation that nearly caused churn.',
    extracted: {
      claims: ['Implementation was delayed', 'Customer threatened to leave'],
      achievements: [],
      metrics: [],
      projects: [],
      companies: [],
      responsibilities: [],
      leadership_examples: [],
    },
    evidence_quality: 'weak',
    evidence_notes: 'States the situation but not their specific personal action.',
    gaps: ['What specifically they did to recover the relationship'],
    candidate_question_detected: null,
    should_follow_up: true,
    follow_up_reason: 'Answer names the problem but not the candidate\'s specific personal contribution',
    follow_up_question: 'What specifically caused the implementation delay, and what did you personally do to recover the relationship?',
  }

  let capturedArgs = null
  const fakeGenerateJSON = async (args) => { capturedArgs = args; return cannedResponse }

  let mem = createConversationMemory()
  const result = await analyzeAnswer({
    question: 'Tell me about a difficult enterprise customer.',
    answer: 'The customer was threatening to leave because implementation was delayed.',
    memory: mem,
    roleProfile: { role: 'Customer Success Manager', role_family: { label: 'Customer Success / Support' }, seniority: { label: 'Mid-Level', source: 'default_mid_no_signal' }, industry: { label: 'General / Unclassified', source: 'no_strong_signal' }, jd_skills: [] },
    persona: { communicationStyle: 'warm and direct', followUpStyle: 'probing' },
    competency: 'customer_management',
    remainingQuestions: 3,
    userId: 'user-test-1',
    generateJSON: fakeGenerateJSON,
  })

  assert(capturedArgs !== null, 'analyzeAnswer() actually invoked the injected generateJSON')
  assert(Array.isArray(capturedArgs.messages) && capturedArgs.messages.length === 2, 'the AI call is built as a system+user message pair')
  assert(capturedArgs.messages[0].role === 'system' && capturedArgs.messages[1].role === 'user', 'messages are in system-then-user order')
  assert(capturedArgs.messages[1].content.includes('difficult enterprise customer'), 'the actual question reaches the AI call')
  assert(capturedArgs.messages[1].content.includes('implementation was delayed'), 'the actual candidate answer reaches the AI call')
  assert(capturedArgs.operation === AI_OPERATIONS.INTERVIEW_ADAPTIVE_QUESTION, 'the call is tagged with the (now dormant-no-more) INTERVIEW_ADAPTIVE_QUESTION operation')
  assert(capturedArgs.schema === AnswerAnalysisSchema, 'the call passes the real AnswerAnalysisSchema for provider-side zod validation')
  assert(capturedArgs.userId === 'user-test-1', 'userId is forwarded to the AI call')
  assert(typeof capturedArgs.temperature === 'number', 'a temperature is set for the call')

  assert(result.should_follow_up === true, 'the worked example produces should_follow_up:true')
  assert(result.follow_up_question === 'What specifically caused the implementation delay, and what did you personally do to recover the relationship?', 'the exact follow-up question from the governing directive\'s worked example is preserved end-to-end')
  assert(result.evidence_quality === 'weak', 'the evidence_quality verdict is preserved (a narrative signal, never a numeric score)')
  assert(typeof result.evidence_quality === 'string' && !/^\d+$/.test(result.evidence_quality), 'evidence_quality is never a bare number — this module must never assign a score')
}

// ============================================================
// Section 5: analyzeAnswer() — graceful degradation on AI failure
// ============================================================
async function section5() {
  console.log('\n-- Section 5: analyzeAnswer() graceful degradation --')

  const originalWarn = console.warn
  const warnCalls = []
  console.warn = (...args) => { warnCalls.push(args) }
  let threw = null
  let result = null
  try {
    result = await analyzeAnswer({
      question: 'Q',
      answer: 'A real, substantive answer that should trigger a real AI call.',
      generateJSON: async () => { throw new Error('simulated provider outage') },
    })
  } catch (e) { threw = e }
  console.warn = originalWarn

  assert(threw === null, 'analyzeAnswer() never throws even when the injected AI call rejects')
  assert(result !== null && result.should_follow_up === false, 'a failed AI call degrades to should_follow_up:false')
  assert(result.follow_up_reason === 'analysis-call-failed', 'the degraded result is tagged with the specific analysis-call-failed reason')
  assert(result.evidence_quality === 'adequate', 'the degraded result uses the safe neutral "adequate" evidence_quality, never a false verdict')
  assert(warnCalls.length === 1, 'the failure is logged server-side (console.warn) exactly once so it stays observable despite the safe user-facing degradation')
  assert(String(warnCalls[0][0]).includes('[interview/answer-analysis]'), 'the warning is tagged with the module\'s own prefix, matching this codebase\'s established soft-failure logging style')
}

// ============================================================
// Section 6: applyAnalysisToMemory() — pure integration with conversation-memory.js
// ============================================================
function section6() {
  console.log('\n-- Section 6: applyAnalysisToMemory() --')

  const analysis = normalizeAnalysisResponse({
    understanding: 'They led a checkout redesign with a 6-person team.',
    extracted: {
      claims: ['Led a team of 6 engineers'],
      achievements: ['Shipped the redesign two weeks early'],
      metrics: [{ label: 'team_size', value: 6, unit: 'people', context: 'leading the checkout redesign' }],
      projects: ['Checkout Redesign'],
      companies: ['Acme Corp'],
      responsibilities: ['Owned the technical architecture'],
      leadership_examples: ['Mentored two junior engineers on the team'],
    },
    evidence_quality: 'strong',
    evidence_notes: 'Concrete team size, timeline, and outcome.',
    gaps: ['Did not describe how conflicts within the team were handled'],
    candidate_question_detected: 'What does the on-call rotation look like for this team?',
    should_follow_up: true,
    follow_up_reason: 'Worth probing how they handled team conflict',
    follow_up_question: 'You mentioned mentoring two engineers — was there ever a disagreement on technical direction, and how did you resolve it?',
  })

  let mem = createConversationMemory()
  mem = applyAnalysisToMemory(mem, analysis, { questionId: 'q1', competency: 'leadership' })

  assert(mem.claims.length === 1 && mem.claims[0].text === 'Led a team of 6 engineers', 'a claim from extracted.claims lands in memory.claims')
  assert(mem.achievements.length === 1, 'an achievement from extracted.achievements lands in memory.achievements')
  assert(mem.metrics.length === 1 && mem.metrics[0].value === 6, 'a metric from extracted.metrics lands in memory.metrics')
  assert(mem.projects.length === 1 && mem.projects[0].name === 'Checkout Redesign', 'a project lands in memory.projects')
  assert(mem.companies.length === 1 && mem.companies[0].name === 'Acme Corp', 'a company lands in memory.companies')
  assert(mem.responsibilities.length === 1, 'a responsibility lands in memory.responsibilities')
  assert(mem.leadership_examples.length === 1, 'a leadership example lands in memory.leadership_examples')
  assert(mem.strengths.length === 1 && mem.strengths[0].competency === 'leadership', 'evidence_quality:"strong" files a strength tagged with the passed-in competency')
  assert(mem.weaknesses.length === 0, 'a "strong" verdict does NOT also file a weakness')
  assert(mem.unanswered_items.length === 1 && mem.unanswered_items[0].topic.includes('conflicts'), 'a gap from extracted analysis lands in memory.unanswered_items')
  assert(mem.candidate_questions.length === 1 && mem.candidate_questions[0].questionText.includes('on-call rotation'), 'a detected candidate question lands in memory.candidate_questions')
  assert(mem.follow_up_opportunities.length === 1 && mem.follow_up_opportunities[0].reason === analysis.follow_up_question, 'a real follow-up question files a follow_up_opportunity carrying that exact question text')
  assert(mem.follow_up_opportunities[0].sourceQuestionId === 'q1', 'the follow-up opportunity is tagged with the source questionId')

  // A weak/absent verdict files a weakness, never a strength.
  const weakAnalysis = normalizeAnalysisResponse({ evidence_quality: 'weak', evidence_notes: 'Vague on specifics.' })
  let mem2 = applyAnalysisToMemory(createConversationMemory(), weakAnalysis, { questionId: 'q2', competency: 'communication' })
  assert(mem2.weaknesses.length === 1 && mem2.weaknesses[0].competency === 'communication', 'evidence_quality:"weak" files a weakness, not a strength')
  assert(mem2.strengths.length === 0, 'a "weak" verdict does NOT also file a strength')

  const absentAnalysis = normalizeAnalysisResponse({ evidence_quality: 'absent' })
  let mem3 = applyAnalysisToMemory(createConversationMemory(), absentAnalysis, { questionId: 'q3', competency: 'ownership' })
  assert(mem3.weaknesses.length === 1, 'evidence_quality:"absent" also files a weakness')

  // No follow-up question -> no follow_up_opportunity is ever filed, even
  // if should_follow_up came back true from a malformed raw response (2c
  // above already proves it gets forced to false, but this proves the
  // memory-application step ALSO independently guards on the question text
  // being present, not just the boolean).
  const noQuestionAnalysis = normalizeAnalysisResponse({ should_follow_up: true, follow_up_question: null })
  let mem4 = applyAnalysisToMemory(createConversationMemory(), noQuestionAnalysis, { questionId: 'q4' })
  assert(mem4.follow_up_opportunities.length === 0, 'no follow_up_opportunity is filed when there is no real follow-up question text')

  // An off_topic/adequate verdict files neither a strength nor a weakness —
  // only strong/weak/absent are treated as evaluative signals worth noting.
  const adequateAnalysis = normalizeAnalysisResponse({ evidence_quality: 'adequate' })
  let mem5 = applyAnalysisToMemory(createConversationMemory(), adequateAnalysis, { questionId: 'q5' })
  assert(mem5.strengths.length === 0 && mem5.weaknesses.length === 0, 'an "adequate" verdict files neither a strength nor a weakness')

  // Applying a SECOND analysis whose metric conflicts with the first (same
  // context, different value) must still trigger conversation-memory.js's
  // own automatic contradiction detection — proving this module's metric
  // pass-through preserves that downstream behavior rather than bypassing it.
  let mem6 = createConversationMemory()
  mem6 = applyAnalysisToMemory(mem6, normalizeAnalysisResponse({
    extracted: { metrics: [{ label: 'team_size', value: 6, context: 'leading the checkout redesign' }] },
    evidence_quality: 'adequate',
  }), { questionId: 'q1' })
  assert(mem6.contradictions.length === 0, 'a single metric application files no contradiction yet')
  mem6 = applyAnalysisToMemory(mem6, normalizeAnalysisResponse({
    extracted: { metrics: [{ label: 'team_size', value: 12, context: 'leading the checkout redesign' }] },
    evidence_quality: 'adequate',
  }), { questionId: 'q6' })
  assert(mem6.contradictions.length === 1, 'a later analysis restating the same metric context with a different value STILL triggers conversation-memory.js\'s own auto-contradiction detection through this module\'s pass-through')
  assert(mem6.contradictions[0].source === 'auto_metric_conflict', 'the auto-filed contradiction carries its usual source tag, unchanged by going through applyAnalysisToMemory()')

  // Never mutates the input memory object.
  const before = createConversationMemory()
  const after = applyAnalysisToMemory(before, analysis, { questionId: 'q1' })
  assert(after !== before, 'applyAnalysisToMemory() returns a new memory object')
  assert(before.claims.length === 0, 'applyAnalysisToMemory() never mutates the memory object passed in')
}

async function run() {
  section1()
  section2()
  await section3()
  await section4()
  await section5()
  section6()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll answer-analysis assertions passed.')
}

process.on('unhandledRejection', (err) => {
  failures++
  console.error(`FAIL: unhandled promise rejection — analyzeAnswer() must always catch its own AI-call failures: ${err?.message || err}`)
})

run()
