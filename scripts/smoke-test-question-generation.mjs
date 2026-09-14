#!/usr/bin/env node
// Standalone smoke test for Part C priority C/D's competency question
// generator (services/interview/question-generation.service.js): ONE
// question at a time, targeted at a specific competency from
// competency-matrix.js's resolveCompetencyPlan(), strictly bounded to the
// declared interview type, depth-calibrated by seniority, and guaranteed to
// never leave the candidate stuck even when generation fails or drifts.
//
// Like answer-analysis.service.js, this module genuinely calls an LLM, so
// it cannot run under plain `node`. Every AI-calling function accepts an
// injectable `generateJSON`, so this file exercises the FULL orchestration
// -- prompt building, defensive normalization, drift-lint retry, template
// fallback -- with fake, deterministic responses and zero network/API-key
// dependency. The module still imports `@/services/ai/ai.service` at load
// time (for its real-provider default path, which these tests never
// actually invoke), so this must run with the `@` alias resolver active:
//   node --import ./scripts/lib/register-at-alias.mjs scripts/smoke-test-question-generation.mjs

import {
  buildCompetencyQuestionPrompt, normalizeGeneratedQuestion, buildTemplateFallbackQuestion,
  generateCompetencyQuestion, ANSWER_FRAMEWORKS,
} from '../services/interview/question-generation.service.js'
import { resolveCompetencyPlan, INTERVIEW_QUESTION_TYPES, lintQuestionTextForCategoryDrift } from '../services/interview/competency-matrix.js'
import { resolveRoleProfile } from '../services/interview/role-profile.js'
import { createConversationMemory, recordMetric } from '../services/interview/conversation-memory.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// A generateJSON fake that fails the test outright if it is ever called --
// used to prove a guard short-circuits before any AI call.
function neverCall() {
  return async () => { throw new Error('generateJSON should NEVER have been called for this case') }
}

const SAMPLE_COMPETENCY = { id: 'ownership', label: 'Ownership', description: 'Takes personal responsibility for outcomes.', goodEvidence: 'A specific instance of driving something to completion unprompted.', questionTypes: ['behavioral', 'scenario'], depth_guidance: 'Senior depth for "Ownership": Assess whether they can design their own approach to an ambiguous problem.' }

// ============================================================
// Section 1: buildCompetencyQuestionPrompt() -- pure prompt construction
// ============================================================
function section1() {
  console.log('\n-- Section 1: buildCompetencyQuestionPrompt() --')

  const basic = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'behavioral', roleProfile: null, persona: null, memory: null })
  assert(typeof basic.system === 'string' && basic.system.length > 0, 'returns a non-empty system prompt')
  assert(typeof basic.user === 'string' && basic.user.length > 0, 'returns a non-empty user prompt')
  assert(basic.user.includes('Ownership'), 'user prompt includes the competency label')
  assert(basic.user.includes('driving something to completion unprompted'), 'user prompt includes the competency\'s goodEvidence')
  assert(basic.user.includes('Senior depth for "Ownership"'), 'user prompt includes the competency\'s own depth_guidance verbatim')
  assert(basic.system.includes('behavioral'), 'system prompt names the declared interview type')
  assert(basic.system.includes('Never fabricate'), 'system prompt explicitly forbids fabricating candidate facts')
  assert(basic.user.includes('professional and fair'), 'a missing persona falls back to a sane default style descriptor')
  assert(!basic.user.includes('CANDIDATE / ROLE CONTEXT'), 'a missing roleProfile omits the role-context section entirely')
  assert(!basic.user.includes('WHAT WE ALREADY KNOW'), 'an empty/missing memory omits the memory-recap section entirely')
  assert(!basic.user.includes('QUESTIONS ALREADY ASKED'), 'an empty priorQuestionTexts omits the already-asked section entirely')

  for (const type of INTERVIEW_QUESTION_TYPES) {
    const p = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type, roleProfile: null, persona: null, memory: null })
    assert(p.system.includes(type), `${type}: system prompt names its own declared type`)
  }
  // The 4 type semantics must actually differ from each other in substance
  // -- this is the textual half of directive Section 2's strict-boundary
  // requirement (the structural half is competency-matrix.js's
  // isCompetencyValidForType(); the post-hoc half is the drift lint).
  const systems = INTERVIEW_QUESTION_TYPES.map((type) => buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type }).system)
  assert(new Set(systems).size === INTERVIEW_QUESTION_TYPES.length, 'all 4 interview types produce genuinely distinct system prompts, not copy-pasted boilerplate')

  const withPersonaAndRole = buildCompetencyQuestionPrompt({
    competency: SAMPLE_COMPETENCY, type: 'behavioral',
    roleProfile: { role: 'Customer Success Manager', role_family: { label: 'Customer Success / Support' }, seniority: { label: 'Senior', source: 'explicit_hint' }, industry: { label: 'SaaS', source: 'jd_role_company_terms' }, jd_skills: ['Salesforce'] },
    persona: { communicationStyle: 'warm and conversational', interviewRound: 'hiring_manager', technicalDepth: 'moderate' },
  })
  assert(withPersonaAndRole.user.includes('warm and conversational'), 'a supplied persona\'s communication style is used verbatim')
  assert(withPersonaAndRole.user.includes('CANDIDATE / ROLE CONTEXT') && withPersonaAndRole.user.includes('Customer Success Manager'), 'a supplied roleProfile is rendered into the prompt via describeRoleProfile()')

  const jdPrompt = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'technical', jobDescription: 'Must have 5+ years of Kubernetes experience.' })
  assert(jdPrompt.user.includes('Kubernetes'), 'a supplied jobDescription is included in the prompt')

  // companyBrief threading (Part C, interview.service.js integration) --
  // mirrors the OLD batch-generation prompt's own company-context rendering
  // (interview.service.js's startSession(), pre-rebuild) field-for-field, so
  // a company brief already resolved by companies.service.js reaches the
  // per-competency generator exactly as it used to reach the batch one.
  const brief = { interview_style: 'Case-study heavy, expect a whiteboard exercise', culture_pillars: ['Customer obsession', 'Bias for action'], strengths_for_candidate: ['Ownership stories', 'Data-driven decisions'] }
  const withCompanyBrief = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'behavioral', companyBrief: brief })
  assert(withCompanyBrief.user.includes('COMPANY CONTEXT'), 'a supplied companyBrief includes the company-context section')
  assert(withCompanyBrief.user.includes('Case-study heavy, expect a whiteboard exercise'), 'the company brief\'s interview_style reaches the prompt')
  assert(withCompanyBrief.user.includes('Customer obsession, Bias for action'), 'the company brief\'s culture_pillars are joined into the prompt')
  assert(withCompanyBrief.user.includes('Ownership stories, Data-driven decisions'), 'the company brief\'s strengths_for_candidate are joined into the prompt')

  const noBriefPrompt = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'behavioral' })
  assert(!noBriefPrompt.user.includes('COMPANY CONTEXT'), 'a missing companyBrief omits the company-context section entirely')

  const erroredBrief = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'behavioral', companyBrief: { _error: true, interview_style: 'should never surface' } })
  assert(!erroredBrief.user.includes('COMPANY CONTEXT'), 'a companyBrief carrying _error is treated as absent, exactly like a failed companies.service.js lookup')

  let mem = createConversationMemory()
  mem = recordMetric(mem, { label: 'team_size', value: 6, unit: 'people', context: 'leading the checkout redesign' })
  const withMemory = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'behavioral', memory: mem })
  assert(withMemory.user.includes('WHAT WE ALREADY KNOW'), 'a non-empty memory includes the memory-recap section')
  assert(withMemory.user.includes('do not re-ask anything already covered'), 'the memory recap explicitly instructs against re-asking covered ground')

  const withPrior = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'behavioral', priorQuestionTexts: ['Tell me about a conflict you resolved.', 'Describe a time you missed a deadline.'] })
  assert(withPrior.user.includes('QUESTIONS ALREADY ASKED') && withPrior.user.includes('missed a deadline'), 'prior question texts are rendered so the model avoids repeating them')

  const hybrid = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'scenario', allowHybridWith: ['behavioral'] })
  assert(hybrid.system.includes('hybrid round, so overlap with'), 'an explicit allowHybridWith is surfaced in the system prompt as a permitted overlap')
  const noHybrid = buildCompetencyQuestionPrompt({ competency: SAMPLE_COMPETENCY, type: 'scenario' })
  // Note: the word "hybrid" itself still legitimately appears for 'scenario'
  // even with no allowHybridWith -- TYPE_SEMANTICS.scenario's own general
  // rule text mentions the hybrid-round exception in the abstract. What must
  // NOT appear without an explicit allowHybridWith is the dynamic, call-
  // specific "this round IS configured as a hybrid" addendum.
  assert(!noHybrid.system.includes('hybrid round, so overlap with'), 'omitting allowHybridWith never claims THIS round is actually configured as a hybrid')
}

// ============================================================
// Section 2: normalizeGeneratedQuestion() -- pure defensive coercion
// ============================================================
function section2() {
  console.log('\n-- Section 2: normalizeGeneratedQuestion() --')

  const wellFormed = {
    question: 'Tell me about a time you took ownership of something outside your formal remit.',
    why_asked: 'Probes real ownership beyond assigned duties.',
    what_theyre_evaluating: 'Ownership',
    answer_framework: 'STAR',
    hints: ['Be specific about what was NOT technically your job'],
    green_flags: ['Acted without being told to'],
    red_flags: ['Vague or hypothetical framing'],
    sample_strong_answer_outline: '- Situation\n- What they personally did\n- Result',
    expected_duration_sec: 180,
  }
  const norm = normalizeGeneratedQuestion(wellFormed, { competency: SAMPLE_COMPETENCY, type: 'behavioral', depthTier: 'senior' })
  assert(norm.question === wellFormed.question, 'well-formed: question text preserved verbatim')
  assert(norm.answer_framework === 'STAR', 'well-formed: a valid answer_framework is preserved')
  assert(norm.hints.length === 1 && norm.green_flags.length === 1 && norm.red_flags.length === 1, 'well-formed: hint/flag arrays preserved')
  assert(norm.expected_duration_sec === 180, 'well-formed: a valid expected_duration_sec is preserved')
  assert(norm.competency_id === 'ownership' && norm.competency_label === 'Ownership', 'well-formed: competency id/label threaded through from the input competency')
  assert(norm.interview_type === 'behavioral', 'well-formed: interview_type threaded through from the input type')
  assert(norm.depth_tier === 'senior', 'well-formed: depth_tier threaded through from the input')
  assert(norm.difficulty === 'medium', 'well-formed: a "senior" depth tier (rank 3) maps to "medium" difficulty')
  assert(norm.is_follow_up === false, 'well-formed: is_follow_up is always false for a freshly generated competency question')

  // Degraded/malformed input never throws and still yields a complete shape.
  for (const bad of [undefined, null, {}, 'not an object', 42]) {
    const d = normalizeGeneratedQuestion(bad, { competency: SAMPLE_COMPETENCY, type: 'technical', depthTier: 'entry' })
    assert(d.question === '', `degraded (${JSON.stringify(bad)}): question defaults to empty string, never throws`)
    assert(Array.isArray(d.hints) && d.hints.length === 0, `degraded (${JSON.stringify(bad)}): hints defaults to an empty array`)
    assert(ANSWER_FRAMEWORKS.includes(d.answer_framework), `degraded (${JSON.stringify(bad)}): answer_framework always lands on a valid value`)
    assert(d.what_theyre_evaluating === 'Ownership', `degraded (${JSON.stringify(bad)}): what_theyre_evaluating falls back to the competency's own label`)
    assert(d.difficulty === 'easy', `degraded (${JSON.stringify(bad)}): an "entry" depth tier (rank 0) maps to "easy" difficulty`)
  }

  // Malformed array entries and an out-of-range/non-numeric duration are
  // filtered/clamped, never crash.
  const malformed = normalizeGeneratedQuestion({
    question: '  Trimmed question?  ',
    hints: ['real hint', 42, null, '   '],
    answer_framework: 'not_a_real_framework',
    expected_duration_sec: 99999,
  }, { competency: SAMPLE_COMPETENCY, type: 'behavioral' })
  assert(malformed.question === 'Trimmed question?', 'malformed: question text is trimmed')
  assert(malformed.hints.length === 1 && malformed.hints[0] === 'real hint', 'malformed: non-string/empty hint entries are filtered out')
  assert(malformed.answer_framework === 'STAR', 'malformed: an unrecognized answer_framework degrades to STAR')
  assert(malformed.expected_duration_sec === 600, 'malformed: an oversized expected_duration_sec is clamped to the 600s ceiling')

  const tooShort = normalizeGeneratedQuestion({ question: 'Q', expected_duration_sec: 1 }, { competency: SAMPLE_COMPETENCY, type: 'behavioral' })
  assert(tooShort.expected_duration_sec === 30, 'an undersized expected_duration_sec is clamped to the 30s floor')

  // Difficulty mapping across the full depth-tier rank range.
  const difficultyByTier = { entry: 'easy', junior: 'easy', mid: 'medium', senior: 'medium', lead: 'hard', manager: 'hard', director: 'hard', vp_executive: 'hard' }
  for (const [tier, expected] of Object.entries(difficultyByTier)) {
    const d = normalizeGeneratedQuestion({ question: 'Q' }, { competency: SAMPLE_COMPETENCY, type: 'behavioral', depthTier: tier })
    assert(d.difficulty === expected, `depth tier "${tier}" maps to difficulty "${expected}"`)
  }
  const unknownTier = normalizeGeneratedQuestion({ question: 'Q' }, { competency: SAMPLE_COMPETENCY, type: 'behavioral', depthTier: 'not_a_real_tier' })
  assert(unknownTier.difficulty === 'medium', 'an unrecognized depth tier degrades to "medium" difficulty rather than throwing')
}

// ============================================================
// Section 3: buildTemplateFallbackQuestion() -- deterministic, zero-AI fallback
// ============================================================
function section3() {
  console.log('\n-- Section 3: buildTemplateFallbackQuestion() --')

  for (const type of INTERVIEW_QUESTION_TYPES) {
    const q = buildTemplateFallbackQuestion({ competency: SAMPLE_COMPETENCY, type, depthTier: 'mid' })
    assert(typeof q.question === 'string' && q.question.trim().length > 0, `${type}: template fallback always produces real, non-empty question text`)
    assert(q.question.toLowerCase().includes('ownership'), `${type}: template fallback grounds the question in the actual competency label`)
    assert(q.interview_type === type, `${type}: template fallback carries the correct interview_type`)
    assert(q.competency_id === 'ownership', `${type}: template fallback carries the correct competency_id`)
  }
  // Template questions must themselves respect each type's own semantics
  // closely enough to never trip the drift lint -- verified against the
  // REAL lint function, not just asserted by construction. This matters
  // because buildTemplateFallbackQuestion() is deliberately NOT re-linted
  // by generateCompetencyQuestion() itself (see that function's header) --
  // its safety comes from being built correctly in the first place, so this
  // is the one place that guarantee is actually checked.
  for (const type of INTERVIEW_QUESTION_TYPES) {
    const q = buildTemplateFallbackQuestion({ competency: SAMPLE_COMPETENCY, type, depthTier: 'mid' })
    const lint = lintQuestionTextForCategoryDrift(q.question, type)
    assert(!lint.suspicious, `${type}: the template fallback's own question text never trips the real drift lint`, JSON.stringify(lint.reasons))
  }
}

// ============================================================
// Section 4: generateCompetencyQuestion() -- guards (no AI call)
// ============================================================
async function section4() {
  console.log('\n-- Section 4: generateCompetencyQuestion() guards --')

  for (const badCompetency of [null, undefined, {}, { label: '' }, { label: '   ' }]) {
    const r = await generateCompetencyQuestion({ competency: badCompetency, type: 'behavioral', generateJSON: neverCall() })
    assert(r.generation_meta.method === 'template_fallback_missing_competency', `missing/empty competency (${JSON.stringify(badCompetency)}): degrades to template fallback without calling the AI`)
    assert(typeof r.question === 'string' && r.question.trim().length > 0, `missing/empty competency (${JSON.stringify(badCompetency)}): still returns real, non-empty question text`)
  }

  for (const badType of [null, undefined, '', 'not_a_real_type', 'TECHNICAL']) {
    const r = await generateCompetencyQuestion({ competency: SAMPLE_COMPETENCY, type: badType, generateJSON: neverCall() })
    assert(r.generation_meta.method === 'error_invalid_type', `invalid type (${JSON.stringify(badType)}): reports error_invalid_type without calling the AI`)
    assert(r.question === '', `invalid type (${JSON.stringify(badType)}): question is empty rather than fabricated for an invalid type`)
  }
}

// ============================================================
// Section 5: generateCompetencyQuestion() -- happy path
// ============================================================
async function section5() {
  console.log('\n-- Section 5: generateCompetencyQuestion() happy path --')

  const canned = {
    question: 'Tell me about a real time you drove something to completion that was not technically your responsibility.',
    why_asked: 'Probes genuine ownership beyond formal duties.',
    what_theyre_evaluating: 'Ownership',
    answer_framework: 'STAR',
    hints: ['Name the specific trigger'],
    green_flags: ['Acted unprompted'],
    red_flags: ['Hypothetical framing'],
    sample_strong_answer_outline: '- Situation\n- Action\n- Result',
    expected_duration_sec: 150,
  }
  let capturedArgs = null
  const fakeGenerateJSON = async (args) => { capturedArgs = args; return canned }

  const result = await generateCompetencyQuestion({
    competency: SAMPLE_COMPETENCY,
    type: 'behavioral',
    roleProfile: { role: 'Customer Success Manager', role_family: { label: 'Customer Success / Support' }, seniority: { label: 'Senior', source: 'explicit_hint' }, industry: { label: 'SaaS', source: 'jd_role_company_terms' }, jd_skills: [] },
    persona: { communicationStyle: 'warm and direct', interviewRound: 'hiring_manager', technicalDepth: 'low' },
    companyBrief: { interview_style: 'Fast-paced, expect rapid-fire follow-ups', culture_pillars: ['Move fast'], strengths_for_candidate: ['Scrappiness'] },
    depthTier: 'senior',
    userId: 'user-test-1',
    generateJSON: fakeGenerateJSON,
  })

  assert(capturedArgs !== null, 'generateCompetencyQuestion() actually invoked the injected generateJSON')
  assert(Array.isArray(capturedArgs.messages) && capturedArgs.messages.length === 2, 'the AI call is built as a system+user message pair')
  assert(capturedArgs.messages[0].role === 'system' && capturedArgs.messages[1].role === 'user', 'messages are in system-then-user order')
  assert(capturedArgs.operation === 'interview_competency_question', 'the call is tagged with the dedicated INTERVIEW_COMPETENCY_QUESTION operation')
  assert(capturedArgs.messages[1].content.includes('Fast-paced, expect rapid-fire follow-ups'), 'generateCompetencyQuestion() forwards a supplied companyBrief all the way into the actual AI call')
  assert(result.question === canned.question, 'the generated question text is returned verbatim (clean, non-drifting text)')
  assert(result.generation_meta.method === 'ai', 'a clean first-pass generation is tagged generation_meta.method:"ai"')
  assert(result.generation_meta.lint_flagged_first_pass === false, 'a clean first-pass generation reports lint_flagged_first_pass:false')
}

// ============================================================
// Section 6: generateCompetencyQuestion() -- drift retry recovers
// ============================================================
async function section6() {
  console.log('\n-- Section 6: generateCompetencyQuestion() drift-retry recovery --')

  let callCount = 0
  const fakeGenerateJSON = async () => {
    callCount++
    if (callCount === 1) {
      // Gaurav's own literal directive example: a behavioral question that
      // is actually a bare technical-term definition.
      return { question: 'What is REST API?' }
    }
    return { question: 'Describe a real time you personally drove an outcome you were not formally responsible for.' }
  }

  const result = await generateCompetencyQuestion({ competency: SAMPLE_COMPETENCY, type: 'behavioral', generateJSON: fakeGenerateJSON })
  assert(callCount === 2, 'a drift-flagged first attempt triggers exactly one corrective retry')
  assert(result.question.startsWith('Describe a real time'), 'the SECOND, clean attempt\'s text is what is actually returned')
  assert(result.generation_meta.method === 'ai_retry_after_drift', 'a recovered-on-retry generation is tagged generation_meta.method:"ai_retry_after_drift"')
  assert(result.generation_meta.lint_flagged_first_pass === true, 'a recovered-on-retry generation reports lint_flagged_first_pass:true')
}

// ============================================================
// Section 7: generateCompetencyQuestion() -- persistent drift falls back to template
// ============================================================
async function section7() {
  console.log('\n-- Section 7: generateCompetencyQuestion() persistent drift -> template fallback --')

  let callCount = 0
  const alwaysDrifting = async () => { callCount++; return { question: 'What is REST API?' } }
  const result = await generateCompetencyQuestion({ competency: SAMPLE_COMPETENCY, type: 'behavioral', generateJSON: alwaysDrifting })
  assert(callCount === 2, 'exactly 2 attempts are made (1 original + 1 retry), never an unbounded loop')
  assert(result.generation_meta.method === 'template_fallback_after_drift', 'persistent drift across both attempts degrades to the deterministic template')
  assert(Array.isArray(result.generation_meta.last_drift_reasons) && result.generation_meta.last_drift_reasons.length > 0, 'the template-fallback result still reports WHY it fell back, for observability')
  assert(result.question.toLowerCase().includes('ownership'), 'the template fallback question is still genuinely grounded in the competency')

  // An empty/unusable question text from the model is treated exactly like
  // a drift failure -- also recovers via retry, also falls back to template
  // if it never recovers.
  const emptyThenGood = async () => { callCount++; return callCount % 2 === 1 ? { question: '   ' } : { question: 'A perfectly fine, on-type behavioral question about a real past event.' } }
  callCount = 0
  const recoversFromEmpty = await generateCompetencyQuestion({ competency: SAMPLE_COMPETENCY, type: 'behavioral', generateJSON: emptyThenGood })
  assert(recoversFromEmpty.question.length > 0, 'an empty first-attempt question recovers via the same retry path')
}

// ============================================================
// Section 8: generateCompetencyQuestion() -- hard AI failure -> immediate template, no retry
// ============================================================
async function section8() {
  console.log('\n-- Section 8: generateCompetencyQuestion() hard AI failure --')

  let callCount = 0
  const throwing = async () => { callCount++; throw new Error('simulated provider outage') }
  const result = await generateCompetencyQuestion({ competency: SAMPLE_COMPETENCY, type: 'technical', generateJSON: throwing })
  assert(callCount === 1, 'a hard AI-call failure does NOT burn a second attempt -- it degrades to the template immediately')
  assert(result.generation_meta.method === 'template_fallback_after_drift', 'a hard failure is reported via the same template-fallback path')
  assert(typeof result.question === 'string' && result.question.trim().length > 0, 'the interview is never left stuck: a real question is still returned despite the AI outage')
}

// ============================================================
// Section 9: multi-role, multi-type integration (real competency-matrix.js
// + role-profile.js, matching Gaurav's own named roles)
// ============================================================
async function section9() {
  console.log('\n-- Section 9: multi-role/multi-type integration --')

  const roles = ['Customer Success Manager', 'Enterprise Sales Manager', 'Software Engineer', 'Product Manager', 'Data Analyst', 'HR Manager', 'Director of Customer Success']
  for (const role of roles) {
    const roleProfile = resolveRoleProfile({ role })
    for (const type of INTERVIEW_QUESTION_TYPES) {
      const plan = resolveCompetencyPlan({ roleProfile, type, count: 2 })
      for (const competency of plan.competencies) {
        const cleanText = `A genuinely on-type, specific ${type} question about "${competency.label}" for a ${role}, grounded in real detail rather than generic filler.`
        const fakeGenerateJSON = async () => ({ question: cleanText })
        const result = await generateCompetencyQuestion({ competency, type, roleProfile, depthTier: plan.depth_tier, generateJSON: fakeGenerateJSON })
        assert(result.question === cleanText, `"${role}"/${type}/"${competency.label}": a clean generation passes through untouched`)
        assert(result.competency_id === competency.id, `"${role}"/${type}/"${competency.label}": competency_id threaded through correctly`)
        assert(result.interview_type === type, `"${role}"/${type}/"${competency.label}": interview_type threaded through correctly`)
        assert(result.generation_meta.method === 'ai', `"${role}"/${type}/"${competency.label}": clean multi-role generation reports method:"ai"`)
      }
    }
  }
}

async function run() {
  section1()
  section2()
  section3()
  await section4()
  await section5()
  await section6()
  await section7()
  await section8()
  await section9()
  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll question-generation assertions passed.')
}

process.on('unhandledRejection', (err) => {
  failures++
  console.error(`FAIL: unhandled promise rejection — generateCompetencyQuestion() must always catch its own AI-call failures: ${err?.message || err}`)
})

run()
