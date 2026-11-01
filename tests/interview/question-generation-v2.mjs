// Engine v2 additions to question generation (services/interview/question-generation.service.js).
// Part 1 (this file, so far): reliability. A reply whose side fields have the wrong shape used to throw, and the
// generator silently replaced a specific question with a generic template (seen live: the outline came back as an
// array). Now the schema is lenient, the normaliser repairs the shape, and a provider rejection is salvaged from the
// reply it attaches (`rawOutput`). Needs the "@" alias loader:
//   node --import ./scripts/lib/register-at-alias.mjs tests/interview/question-generation-v2.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  GeneratedQuestionSchema, normalizeGeneratedQuestion, generateCompetencyQuestion, buildTemplateFallbackQuestion,
} from '../../services/interview/question-generation.service.js'

const t = createSuite('question-generation-v2')
const COMPETENCY = { id: 'system_design', label: 'System design', description: 'Designs systems under real constraints.', goodEvidence: 'Names the constraints and trade-offs.', questionTypes: ['technical'] }
const QUESTION = 'Your settlement service has to survive a Kafka broker outage mid-batch: how would you keep the ledger consistent while consumers retry?'

t.section('the schema accepts any object; the normaliser repairs the shape')
{
  // exactly what production returned at 18:09:38Z
  const live = { question: QUESTION, why_asked: 'w', what_theyre_evaluating: 'System design', answer_framework: 'technical_walkthrough', hints: 'think about idempotency; ordering', green_flags: ['idempotent consumers'], red_flags: 'ignores duplicates', sample_strong_answer_outline: ['name the constraints', 'idempotency keys', 'outbox pattern'], expected_duration_sec: '90' }
  t.ok(GeneratedQuestionSchema.safeParse(live).success, 'the exact reply that used to be rejected is accepted')
  const n = normalizeGeneratedQuestion(live, { competency: COMPETENCY, type: 'technical', depthTier: 'senior' })
  t.eq(n.question, QUESTION, 'the question text is kept')
  t.eq(n.sample_strong_answer_outline, '- name the constraints\n- idempotency keys\n- outbox pattern', 'an outline given as an array is joined')
  t.eq(n.hints, ['think about idempotency', 'ordering'], 'hints given as one string become a list')
  t.eq(n.red_flags, ['ignores duplicates'], 'red flags given as one string become a list')
  t.eq(n.expected_duration_sec, 90, 'a duration given as a string is read')
  t.eq(normalizeGeneratedQuestion({ question: 'Q?', expected_duration_sec: '60-120' }).expected_duration_sec, 60, 'a duration range uses its first number')
  t.eq(normalizeGeneratedQuestion({ question: 'Q?', expected_duration_sec: 5 }).expected_duration_sec, 30, 'and is clamped to 30..600')
  t.eq(normalizeGeneratedQuestion({ question: 'Q?', expected_duration_sec: 9999 }).expected_duration_sec, 600, 'upper clamp')
  t.eq(normalizeGeneratedQuestion([{ question: 'Wrapped in an array?' }]).question, 'Wrapped in an array?', 'a reply wrapped in an array is unwrapped')
  t.eq(normalizeGeneratedQuestion({ questions: [{ question: 'Wrapped in questions?' }] }).question, 'Wrapped in questions?', 'a {"questions":[...]} wrapper is unwrapped')
  t.eq(normalizeGeneratedQuestion({ question: { text: 'Object form?' } }).question, 'Object form?', 'question given as {text} is read')
  t.eq(normalizeGeneratedQuestion({ text: 'Only text?' }).question, 'Only text?', 'a "text" field is accepted when "question" is missing')
  t.eq(normalizeGeneratedQuestion({ question: ['First?', 'Second?'] }).question, '- First?\n- Second?', 'several questions in an array are kept as written (the validator rejects stacked questions later)')
  for (const bad of [null, undefined, 'str', 4, [], {}]) {
    t.eq(normalizeGeneratedQuestion(bad, { competency: COMPETENCY, type: 'technical' }).question, '', `degraded input ${JSON.stringify(bad)} gives an empty question, never a throw`)
  }
}

t.section('generateCompetencyQuestion: a shape slip is salvaged, not replaced by a template')
{
  const origWarn = console.warn
  const warns = []
  console.warn = (...a) => warns.push(a)
  const slip = Object.assign(new Error('openai returned JSON that failed schema validation for interview_competency_question: Expected string, received array'), {
    rawOutput: { question: QUESTION, sample_strong_answer_outline: ['a', 'b'] },
  })
  const r = await generateCompetencyQuestion({ competency: COMPETENCY, type: 'technical', depthTier: 'senior', generateJSON: async () => { throw slip } })
  t.eq(r.question, QUESTION, 'the model\'s own specific question is what the candidate gets')
  t.eq(r.generation_meta.method, 'ai_salvaged', 'and the method says it was salvaged')
  t.eq(r.generation_meta.salvaged, true, 'with the flag set')
  t.eq(r.sample_strong_answer_outline, '- a\n- b', 'the odd field is repaired')
  t.ok(warns.length === 1, 'the salvage is logged once')

  warns.length = 0
  const hard = await generateCompetencyQuestion({ competency: COMPETENCY, type: 'technical', depthTier: 'senior', generateJSON: async () => { throw new Error('rate limited') } })
  t.eq(hard.generation_meta.method, 'template_fallback_after_drift', 'a hard failure still degrades to the template')
  t.ok(hard.question.length > 10, 'with a usable question')

  const noQuestion = Object.assign(new Error('failed schema validation'), { rawOutput: { why_asked: 'no question here' } })
  const unusable = await generateCompetencyQuestion({ competency: COMPETENCY, type: 'technical', depthTier: 'senior', generateJSON: async () => { throw noQuestion } })
  t.eq(unusable.generation_meta.method, 'template_fallback_after_drift', 'a rejected reply with no question text in it cannot be salvaged')

  let calls = 0
  const retry = await generateCompetencyQuestion({
    competency: COMPETENCY, type: 'technical', depthTier: 'senior',
    generateJSON: async () => { calls++; if (calls === 1) return { question: 'Tell me about a time you led a team through conflict and what you learned about yourself.' }; return { question: QUESTION, hints: 'x' } },
  })
  t.eq(calls, 2, 'a drifting first attempt still gets exactly one corrective retry')
  t.eq(retry.generation_meta.method, 'ai_retry_after_drift', 'and the retry is labelled')
  t.eq(retry.question, QUESTION, 'with the better question')

  const clean = await generateCompetencyQuestion({ competency: COMPETENCY, type: 'technical', depthTier: 'senior', generateJSON: async () => ({ question: QUESTION }) })
  t.eq(clean.generation_meta.method, 'ai', 'an ordinary success is labelled ai')
  t.eq(clean.generation_meta.salvaged, false, 'not salvaged')
  console.warn = origWarn
}

t.section('the template fallback is still type-correct')
{
  for (const type of ['technical', 'behavioral', 'hr', 'scenario']) {
    const f = buildTemplateFallbackQuestion({ competency: COMPETENCY, type, depthTier: 'mid' })
    t.ok(f.question.length > 20, `${type}: has a question`)
  }
}

t.finish()
