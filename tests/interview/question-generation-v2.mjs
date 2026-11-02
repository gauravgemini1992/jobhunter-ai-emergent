// Engine v2 additions to question generation (services/interview/question-generation.service.js).
// Part 1: reliability. A reply whose side fields have the wrong shape used to throw, and the generator silently
// replaced a specific question with a generic template (seen live: the outline came back as an array). Now the
// schema is lenient, the normaliser repairs the shape, and a provider rejection is salvaged from the reply it
// attaches (`rawOutput`).
// Part 2: quality. With `engine: 'v2'` the writer is told who the candidate is (résumé background, field notes, the
// depth to pitch at), every question it returns is checked by the question checker, a rejected question gets ONE
// rewrite that says what was wrong, and a second rejection (or an unavailable model) falls back to a question built
// from the candidate's own résumé. A topic change can carry a short lead-in sentence so the thread is rebuilt.
// Needs the "@" alias loader:
//   node --import ./scripts/lib/register-at-alias.mjs tests/interview/question-generation-v2.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  GeneratedQuestionSchema, normalizeGeneratedQuestion, generateCompetencyQuestion, buildTemplateFallbackQuestion,
  buildCompetencyQuestionPrompt,
} from '../../services/interview/question-generation.service.js'
import { buildCandidateDossier, describeDossier } from '../../services/interview/candidate-dossier.js'
import { fieldNotesFor, describeFieldNotes } from '../../services/interview/field-knowledge.js'
import { validateQuestion } from '../../services/interview/question-validator.js'
import { FALLBACK_BASES } from '../../services/interview/question-fallbacks.js'
import { pickBridge, BRIDGES } from '../../services/interview/continuity-engine.js'
import { createConversationMemory } from '../../services/interview/conversation-memory.js'
import { INTERVIEW_QUESTION_TYPES, lintQuestionTextForCategoryDrift, foreignTypePhrases } from '../../services/interview/competency-matrix.js'
import { CLASSIC_PROMPT_CASES, promptDigest } from './classic-question-prompt-cases.mjs'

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

// =================================================================================================================
// Part 2: engine v2
// =================================================================================================================
const NOW = new Date('2026-11-15T00:00:00Z')
const PROFILE = {
  full_name: 'Priya Nair', seniority: 'senior', years_experience: 9,
  industries: ['Fintech'],
  technologies: ['Java', 'Kafka', 'PostgreSQL', 'Kubernetes'],
  experience: [
    { company: 'ShopKart', title: 'Software Engineer', start: 'Jul 2017', end: 'Feb 2021', bullets: ['Built the order-tracking service used by 2M customers'] },
    { company: 'Finlytics', title: 'Senior Backend Engineer', start: 'Mar 2021', end: 'Present', bullets: ['Cut settlement API p99 latency from 1.8s to 420ms using async batching on Kafka', 'Led the migration of 14 services from VMs to Kubernetes'] },
  ],
}
const DOSSIER = buildCandidateDossier({ careerProfile: PROFILE, resumeText: '', targetRole: 'Senior Backend Engineer', roleFamilyLabel: 'Engineering', now: NOW })
const ROLE = 'Senior Backend Engineer'
const V2 = {
  engine: 'v2', competency: COMPETENCY, type: 'technical', depthTier: 'senior', dossier: DOSSIER, family: 'Engineering', role: ROLE,
  dossierBlock: describeDossier(DOSSIER),
  fieldNotesBlock: describeFieldNotes(fieldNotesFor({ family: 'Engineering', tier: 'senior', competencyLabel: COMPETENCY.label, type: 'technical' }), { type: 'technical' }),
  depthNote: 'Depth calibration: the role is senior and 9.0 years fit it: senior depth.',
  seed: 'S1',
}
const GOOD = 'You cut settlement API p99 latency from 1.8s to 420ms with async batching on Kafka. Walk me through how you made sure a retry after a broker failure could not post the same settlement twice.'
const STOCK = 'Tell me about yourself and why you want to work here.'
const CLOSED = 'Do you like working with Kafka?'
const quiet = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn() } finally { console.warn = w } }
const scripted = (...replies) => { const calls = []; const fn = async (args) => { calls.push(args); const r = replies[Math.min(calls.length - 1, replies.length - 1)]; if (r instanceof Error) throw r; return typeof r === 'function' ? r(args) : r }; fn.calls = calls; return fn }
const userPrompt = (call) => call.messages[1].content

// The engine v1 prompt must stay exactly what it was, because the classic path (and its recorded behaviour) still runs it.
// "Equal to itself" proves nothing, so these are the digests of what the ORIGINAL code (git 6a7b9d8, the last commit before
// engine v2; 7754606, the production baseline, gives the same ones) built for the same fixed inputs. How they were made is
// written in classic-question-prompt-cases.mjs. If one of them has to change, recompute it from the original code, never from
// the new code. The digest is "<sha256 of system + NUL + user> <number of characters>".
const ORIGINAL_PROMPT_DIGESTS = {
  'bare technical': '82ce597b858d578f9a470ac7e93f06480c64f7b295ecf6cc75741d2d642643c9 1855',
  'bare behavioral': '0fb6aaf54a02fbc6fa547e78b45b6932a127a4c2cd75a065610051f976a3d20f 1850',
  'bare hr': '0b65ebe4ef5ad9e81cc62e71b7277422627c8a9939f12c713dd21faac76a846b 1790',
  'bare scenario': 'b8a867f643ff63adc242fdbf43a2dd26fa2e392605f6e32ab30c2c9b58712e49 1875',
  'type the prompt does not know': '705980adc9c4708e04408fb1a0f1401be50dedc4dd14af40b2f5fde0239e31c8 1703',
  'no competency at all': '5365ff5cddc3a0a48a98b373b49e4341c85fc787278b50b9fbd23f6e2cc1cfa7 1785',
  'nothing at all': 'a674b4c9511d4ee76b4e94e0ea6eebb1ea05e8f92ac49bec23e221c6956687e7 1633',
  'persona': 'a9b3f2855a57db81992a551fee0a94b13946ae191293dce8ac36f31b388fa73d 1845',
  'role profile': '01c0da389988518fa2385cd951a33d840304257138f7ce4981ed4017a5b15938 2062',
  'depth guidance': 'a6639c7857d8c857fc40a109e0ca48274aa9e7a5c2139dd577517c3170c752a3 2042',
  'long job description': 'aae6fe84de88a0f78297805cc6f90125b57aabdfa29e34449eedcf28482d4a59 3473',
  'company brief': 'c188ec43da99e70f176be478c38d8134b1b62b74fb7015337b1668b458fdd483 2060',
  'company brief that failed': '82ce597b858d578f9a470ac7e93f06480c64f7b295ecf6cc75741d2d642643c9 1855',
  'company brief with gaps': '7349f44d37e60a55e4c7d9b2199ce1b36d74d5f1fbcfd78435324142cd78f5a6 1997',
  'memory of earlier answers': 'a91c2714018c519f583f8746c00b3c4cb72de9ae67f81825822be65c5b0d0018 2605',
  'ten earlier questions': '2de2f4f1ceced2edfa3b6861edbe854a52179dfed68cc4c8748977dbd99e972e 2377',
  'hybrid round': 'd254bac98d7f1e1f4c45c0fd12a88df4cb44dfe5643ce8a9eef401dd20a70d94 1970',
  'everything at once': 'a99810aa78f0feebe01eb73d1ede75ea0470cadf039a541c6d0fb4523622fc30 5456',
  'engine v2 inputs present but empty': '82ce597b858d578f9a470ac7e93f06480c64f7b295ecf6cc75741d2d642643c9 1855',
  'engine v2 inputs absent, everything else given': '1c4d2b2e338d4fb1b19747e75de9f07d4e2a3b17511c611f36d1b809a75153e5 2984',
}

t.section('the classic question prompt is byte-for-byte what the original code built (digests recorded from git)')
{
  t.eq(CLASSIC_PROMPT_CASES.map((c) => c.name).sort(), Object.keys(ORIGINAL_PROMPT_DIGESTS).sort(), 'every input has a recorded digest and every digest has an input')
  for (const c of CLASSIC_PROMPT_CASES) {
    const now = promptDigest(buildCompetencyQuestionPrompt(c.args))
    t.eq(now, ORIGINAL_PROMPT_DIGESTS[c.name], `${c.name}: the prompt is exactly what the original code built`)
  }
  // The digests really tell the inputs apart (a digest that never changed would make this whole section vacuous).
  const distinct = new Set(Object.values(ORIGINAL_PROMPT_DIGESTS))
  t.eq(distinct.size, CLASSIC_PROMPT_CASES.length - 2, 'only the two inputs that are meant to give the plain prompt share a digest')
  t.eq(ORIGINAL_PROMPT_DIGESTS['engine v2 inputs present but empty'], ORIGINAL_PROMPT_DIGESTS['bare technical'], 'empty engine v2 inputs are the plain prompt')
  t.eq(ORIGINAL_PROMPT_DIGESTS['company brief that failed'], ORIGINAL_PROMPT_DIGESTS['bare technical'], 'a company brief that failed adds nothing (as it always did)')
  // And a v2 prompt is NOT the classic one (the digest check would catch a leak in the other direction).
  const v2 = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'technical', dossierBlock: 'CANDIDATE BACKGROUND\nx', depthNote: 'senior' })
  t.ok(promptDigest(v2) !== ORIGINAL_PROMPT_DIGESTS['bare technical'], 'a prompt built with engine v2 inputs is different from the plain one')
}

t.section('v2 prompt: background, field notes and depth reach the writer; the classic prompt is untouched')
{
  const classic = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'technical' })
  const withoutNew = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'technical', dossierBlock: '', fieldNotesBlock: '', depthNote: '', bridgeRequest: null })
  t.eq(withoutNew, classic, 'empty v2 inputs give byte-for-byte the classic prompt')
  t.ok(!classic.user.includes('CANDIDATE BACKGROUND') && !classic.user.includes('FIELD NOTES') && !classic.user.includes('"bridge"'), 'the classic prompt mentions none of the v2 sections')
  const p = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'technical', dossierBlock: V2.dossierBlock, fieldNotesBlock: V2.fieldNotesBlock, depthNote: V2.depthNote })
  t.ok(p.user.includes('CANDIDATE BACKGROUND') && p.user.includes('Finlytics'), 'the résumé background is in the prompt')
  t.ok(p.user.includes('FIELD NOTES'), 'the field notes are in the prompt')
  t.ok(p.user.includes(V2.depthNote), 'the depth calibration is in the prompt')
  t.ok(p.user.includes('never reading the résumé back') || p.user.includes('never read'), 'the writer is told not to read the résumé back')
  t.ok(!p.user.includes('"bridge"'), 'no lead-in is requested unless asked for')
  const b = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'technical', bridgeRequest: { summary: 'They described cutting retries during an outage.' } })
  t.ok(b.user.includes('"bridge"'), 'a lead-in is requested when asked for')
  t.ok(b.user.includes('They described cutting retries during an outage.'), 'with what the candidate just said')
  t.ok(b.user.lastIndexOf('"bridge"') > b.user.indexOf('"expected_duration_sec"'), 'as an extra field after the usual ones')
}

// Measured live: on every turn that needed a new topic the first question the writer produced was rejected by the type
// check ("category_drift:block"), and the second write cost another 2.6 s. The writer reached for "Suppose...", "Imagine...",
// "Tell me about a time..." out of habit. Now the v2 prompt names the stock phrasings that belong to the OTHER types.
t.section('v2 prompt: the writer is told which stock phrasings belong to other interview types')
{
  const AVOID_MARK = 'belong to other interview types'
  const classic = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'technical' })
  t.ok(!classic.user.includes(AVOID_MARK), 'the classic prompt does not carry the list (it stays byte-for-byte what it was)')

  for (const type of INTERVIEW_QUESTION_TYPES) {
    const list = foreignTypePhrases(type)
    t.ok(list.length >= 9, `${type}: a real list of foreign phrasings (${list.length})`)
    t.ok(list.every((p) => p.foreignType !== type), `${type}: none of its own phrasings are listed`)
    t.ok(new Set(list.map((p) => p.say)).size === list.length, `${type}: no phrase is listed twice`)
    const uncaught = list.filter((p) => !lintQuestionTextForCategoryDrift(p.say, type).reasons.some((r) => r.foreignType === p.foreignType))
    t.eq(uncaught.map((p) => p.say), [], `${type}: every listed phrase is one the checker really rejects (list and checker cannot drift apart)`)
    const p = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type, dossierBlock: V2.dossierBlock, fieldNotesBlock: V2.fieldNotesBlock, depthNote: V2.depthNote })
    t.ok(p.user.includes(AVOID_MARK), `${type}: the v2 prompt carries the list`)
    t.ok(list.every((x) => p.user.includes(`"${x.say}"`)), `${type}: every foreign phrase is quoted in it`)
    const note = p.user.slice(p.user.indexOf('Stock phrasings'), p.user.indexOf('Ask the question directly'))
    const ownPhrases = INTERVIEW_QUESTION_TYPES.flatMap((o) => foreignTypePhrases(o)).filter((x) => x.foreignType === type)
    t.ok(note.length > 0 && ownPhrases.length > 0 && ownPhrases.every((x) => !note.includes(`"${x.say}"`)), `${type}: its own phrasings are not in the "never use" sentence`)
  }

  // the two phrasings the writer reached for most often, by declared type
  const tech = foreignTypePhrases('technical').map((x) => x.say)
  t.ok(tech.includes('suppose') && tech.includes('imagine that') && tech.includes('tell me about a time'), 'a technical round is told off "suppose", "imagine that" and "tell me about a time"')
  const hr = foreignTypePhrases('hr').map((x) => x.say)
  t.ok(hr.includes('tell me about a time') && !hr.includes('tell me about yourself'), 'an HR round may say "tell me about yourself" but not "tell me about a time"')
  const beh = foreignTypePhrases('behavioral').map((x) => x.say)
  t.ok(beh.includes('time complexity') && !beh.includes('tell me about a time'), 'a behavioral round may say "tell me about a time" but not "time complexity"')

  // an explicit hybrid round may borrow the other type's phrasing, as the checker allows
  const hybrid = foreignTypePhrases('behavioral', { allowHybridWith: ['scenario'] })
  t.ok(!hybrid.some((x) => x.foreignType === 'scenario') && hybrid.some((x) => x.foreignType === 'technical'), 'a behavioral+scenario round may use scenario phrasing, still not technical')
  const hp = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'behavioral', allowHybridWith: ['scenario'], dossierBlock: V2.dossierBlock, depthNote: V2.depthNote })
  t.ok(!hp.user.includes('"imagine that"') && hp.user.includes('"time complexity"'), 'and the prompt for it leaves scenario phrasing out of the list')

  // a lead-in request alone is already a v2 prompt; an unknown type gets no list and no crash
  const bridged = buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'technical', bridgeRequest: { summary: 'They described a retry storm.' } })
  t.ok(bridged.user.includes(AVOID_MARK), 'a prompt that asks for a lead-in carries the list too')
  t.eq(foreignTypePhrases('astrology'), [], 'an unknown type has nothing to avoid')
  t.eq(foreignTypePhrases(undefined), [], 'no type, nothing to avoid')
  t.ok(!buildCompetencyQuestionPrompt({ competency: COMPETENCY, type: 'astrology', dossierBlock: V2.dossierBlock }).user.includes(AVOID_MARK), 'and an unknown type does not get an empty "never use" sentence')
}

t.section('v2: a good question is asked as written, with one call')
{
  const gen = scripted({ question: GOOD, why_asked: 'w', hints: ['h'] })
  const r = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: gen }))
  t.eq(gen.calls.length, 1, 'one model call')
  t.eq(r.question, GOOD, 'the model\'s question is what is asked')
  t.eq(r.core_question, GOOD, 'and it is the core question')
  t.eq(r.bridge, '', 'no lead-in for an opening question')
  t.eq(r.bridge_id, null, 'no lead-in id')
  t.eq(r.bridge_kind, null, 'no lead-in kind')
  t.eq(r.generation_meta.method, 'ai', 'method ai')
  t.eq(r.generation_meta.engine, 'v2', 'the meta says which engine wrote it')
  t.eq(r.generation_meta.attempts, 1, 'one attempt')
  t.eq(r.depth_tier, 'senior', 'the depth tier is kept')
  t.eq(r.competency_id, 'system_design', 'the competency is kept')
  t.eq(r.interview_type, 'technical', 'the type is kept')
  t.eq(r.is_follow_up, false, 'a first question is not a follow-up')
  t.ok(userPrompt(gen.calls[0]).includes('CANDIDATE BACKGROUND'), 'the model was shown the candidate\'s background')
  t.ok(userPrompt(gen.calls[0]).includes('FIELD NOTES'), 'and the field notes')
  t.ok(userPrompt(gen.calls[0]).includes(V2.depthNote), 'and the depth to pitch at')
  t.eq(gen.calls[0].operation, 'interview_competency_question', 'the usual model operation is used')
  t.ok(validateQuestion({ text: r.question, kind: 'primary', type: 'technical', tier: 'senior', family: 'Engineering', dossier: DOSSIER, allowTerms: [ROLE] }).ok, 'the question really passes the checker')
}

t.section('v2: the text is cleaned before it is asked')
{
  const labelled = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: scripted({ question: `Question: "${GOOD}"` }) }))
  t.eq(labelled.question, GOOD, 'a label and wrapping quotes are removed')
  t.eq(labelled.core_question, GOOD, 'in the core question too')
}

t.section('v2: a rejected question gets ONE rewrite that says what was wrong')
{
  const gen = scripted({ question: STOCK }, { question: GOOD })
  const r = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: gen }))
  t.eq(gen.calls.length, 2, 'two model calls')
  t.eq(r.question, GOOD, 'the better question is asked')
  t.eq(r.generation_meta.method, 'ai_retry_after_check', 'the method says it was rewritten after the check')
  t.eq(r.generation_meta.attempts, 2, 'two attempts')
  t.ok(/stock_question/.test(r.generation_meta.first_issues), 'the first problem is recorded')
  const second = userPrompt(gen.calls[1])
  t.ok(second.includes('REJECTED'), 'the rewrite prompt says the first one was rejected')
  t.ok(/stock interview question/i.test(second), 'and says why')
  t.ok(second.includes(STOCK), 'and shows what was rejected')
  t.ok(second.includes('CANDIDATE BACKGROUND'), 'and still carries the background')
}

t.section('v2: two rejections, or no model, fall back to a question built from the résumé')
{
  const gen = scripted({ question: STOCK }, { question: CLOSED })
  const r = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: gen }))
  t.eq(gen.calls.length, 2, 'only one rewrite is tried')
  t.eq(r.generation_meta.method, 'grounded_fallback', 'the method is grounded_fallback')
  t.ok(FALLBACK_BASES.includes(r.generation_meta.basis), 'with the kind of résumé fact it used')
  t.ok(r.question.length > 30, 'a real question')
  t.eq(r.core_question, r.question, 'which is the core question')
  t.ok(/Kafka|Finlytics|ShopKart|Kubernetes|settlement|order-tracking|migration|latency|Senior Backend Engineer/i.test(r.question), 'and it mentions something from the résumé')
  t.ok(validateQuestion({ text: r.question, kind: 'primary', type: 'technical', tier: 'senior', family: 'Engineering', dossier: DOSSIER, allowTerms: [ROLE] }).ok, 'and passes the same checker')

  const down = scripted(new Error('rate limited'))
  const d = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: down }))
  t.eq(down.calls.length, 1, 'a model that is down is not asked twice')
  t.eq(d.generation_meta.method, 'grounded_fallback', 'it falls back at once')
  t.ok(d.question.length > 30, 'with a real question')

  const garbage = scripted(null, [], 'text')
  const g = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: garbage }))
  t.eq(garbage.calls.length, 2, 'unusable replies get the one rewrite')
  t.eq(g.generation_meta.method, 'grounded_fallback', 'then the fallback')
  t.ok(/empty/.test(g.generation_meta.first_issues), 'the empty reply is what was recorded')

  const noData = await quiet(() => generateCompetencyQuestion({ ...V2, dossier: buildCandidateDossier({}), dossierBlock: '', generateJSON: scripted({ question: STOCK }, { question: STOCK }) }))
  t.ok(noData.question.length > 20, 'with no résumé at all there is still a question')
  t.ok(['grounded_fallback', 'template_fallback_after_check'].includes(noData.generation_meta.method), 'built by a fallback')
}

t.section('v2: a shape slip is still salvaged')
{
  const slip = Object.assign(new Error('failed schema validation'), { rawOutput: { question: GOOD, sample_strong_answer_outline: ['a', 'b'] } })
  const r = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: scripted(slip) }))
  t.eq(r.generation_meta.method, 'ai_salvaged', 'salvaged')
  t.eq(r.question, GOOD, 'the question survives')
  t.eq(r.sample_strong_answer_outline, '- a\n- b', 'and the odd field is repaired')
}

t.section('v2: warnings are recorded but never cost a rewrite')
{
  const twoAsks = 'You cut settlement API p99 latency from 1.8s to 420ms with async batching on Kafka. How did you keep retries idempotent? What did you give up for it?'
  const gen = scripted({ question: twoAsks })
  const r = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: gen }))
  t.eq(gen.calls.length, 1, 'no rewrite for a warning')
  t.eq(r.generation_meta.method, 'ai', 'asked as written')
  t.ok(r.generation_meta.warnings.includes('two_questions'), 'the warning is recorded')
}

t.section('v2: a round configured as a hybrid may borrow the other type\'s phrasing')
{
  const hybridQ = 'Imagine your settlement service loses a Kafka broker in the middle of a batch. Tell me about a time you faced something similar and what you did.'
  const strict = scripted({ question: hybridQ }, { question: hybridQ })
  const s = await quiet(() => generateCompetencyQuestion({ ...V2, type: 'scenario', generateJSON: strict }))
  t.eq(strict.calls.length, 2, 'a plain scenario round rejects "tell me about a time"')
  t.ok(s.question !== hybridQ, 'and does not ask it')
  const loose = scripted({ question: hybridQ })
  const h = await quiet(() => generateCompetencyQuestion({ ...V2, type: 'scenario', allowHybridWith: ['behavioral'], generateJSON: loose }))
  t.eq(loose.calls.length, 1, 'a scenario+behavioral hybrid accepts it')
  t.eq(h.question, hybridQ, 'as written')
}

t.section('v2: a lead-in sentence rebuilds the thread when the topic changes')
{
  const lead = 'The incident handling is clear to me; let me turn to how you design for failure.'
  const base = { ...V2, lastAnswer: 'We rolled back, then replayed the dead-letter queue and fixed the consumer.', lastAnswerSummary: 'They described rolling back and replaying a dead-letter queue.', previousQuestion: 'How did you handle the outage?' }

  const gen = scripted({ question: GOOD, bridge: lead })
  const r = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', generateJSON: gen }))
  t.ok(userPrompt(gen.calls[0]).includes('"bridge"'), 'the writer is asked for a lead-in')
  t.eq(r.bridge, lead, 'a good lead-in from the writer is used')
  t.eq(r.bridge_kind, 'transition', 'its kind is recorded')
  t.eq(r.question, `${lead} ${GOOD}`, 'the spoken question is the lead-in followed by the question')
  t.eq(r.core_question, GOOD, 'the core question stays separate')
  t.eq(r.generation_meta.bridge.source, 'ai', 'the meta says the writer wrote it')

  const praise = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', generateJSON: scripted({ question: GOOD, bridge: 'Great answer! Let us move to system design.' }) }))
  const pool = pickBridge({ kind: 'transition', seed: 'S1|bridge' })
  t.eq(praise.bridge, pool.text, 'a lead-in that praises the answer is replaced by a neutral one')
  t.eq(praise.bridge_id, pool.id, 'with its id')
  t.eq(praise.generation_meta.bridge.source, 'pool', 'the meta says it came from the pool')
  t.eq(praise.question, `${pool.text} ${GOOD}`, 'and the spoken question uses it')

  const asks = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', generateJSON: scripted({ question: GOOD, bridge: 'Can you tell me more about that?' }) }))
  t.eq(asks.generation_meta.bridge.source, 'pool', 'a lead-in that is itself a question is replaced too')

  const none = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', generateJSON: scripted({ question: GOOD }) }))
  t.eq(none.bridge, pool.text, 'no lead-in from the writer: the pool one is used')

  const noSummary = scripted({ question: GOOD })
  const ns = await quiet(() => generateCompetencyQuestion({ ...V2, bridgeKind: 'transition', generateJSON: noSummary }))
  t.ok(!userPrompt(noSummary.calls[0]).includes('"bridge"'), 'with nothing known about the last answer the writer is not asked for one')
  t.eq(ns.bridge, pool.text, 'the pool lead-in is used')

  for (const kind of ['declined', 'struggling', 'refocus']) {
    const g = scripted({ question: GOOD, bridge: 'The writer should not be asked.' })
    const k = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: kind, generateJSON: g }))
    const expected = pickBridge({ kind, seed: 'S1|bridge' })
    t.ok(!userPrompt(g.calls[0]).includes('"bridge"'), `${kind}: the writer is not asked for a lead-in`)
    t.eq(k.bridge, expected.text, `${kind}: the pool lead-in for this kind is used`)
    t.eq(k.bridge_kind, kind, `${kind}: the kind is recorded`)
    t.ok(BRIDGES[kind].some((b) => b.id === k.bridge_id), `${kind}: its id is from the right pool`)
  }

  const avoid = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', avoidBridgeId: pool.id, generateJSON: scripted({ question: GOOD }) }))
  t.ok(avoid.bridge_id !== pool.id, 'the lead-in used last turn is not used again')
  const usedSoFar = BRIDGES.transition.slice(0, 5).map((b) => b.id)
  const fresh = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', avoidBridgeId: usedSoFar[4], avoidBridgeIds: usedSoFar, generateJSON: scripted({ question: GOOD }) }))
  t.eq(fresh.bridge_id, BRIDGES.transition[5].id, 'with five of the six wordings already used in the interview, the unused one is chosen')
  const ignored = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', avoidBridgeIds: 'nonsense', generateJSON: scripted({ question: GOOD }) }))
  t.ok(BRIDGES.transition.some((b) => b.id === ignored.bridge_id), 'a malformed list of used lead-ins is ignored')

  const unknown = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'nonsense', generateJSON: scripted({ question: GOOD }) }))
  t.eq(unknown.bridge, '', 'an unknown kind means no lead-in')
  t.eq(unknown.question, GOOD, 'and the plain question')

  const rewritten = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', generateJSON: scripted({ question: STOCK, bridge: lead }, { question: GOOD }) }))
  t.eq(rewritten.bridge, pool.text, 'a lead-in that came with a rejected question is not trusted')

  const fallbackBridge = await quiet(() => generateCompetencyQuestion({ ...base, bridgeKind: 'transition', generateJSON: scripted(new Error('down')) }))
  t.eq(fallbackBridge.generation_meta.method, 'grounded_fallback', 'with the model down the question is the fallback')
  t.eq(fallbackBridge.bridge, pool.text, 'and the lead-in is still spoken')
  t.eq(fallbackBridge.question, `${pool.text} ${fallbackBridge.core_question}`, 'composed')
}

t.section('v2: guards and determinism')
{
  const noComp = await generateCompetencyQuestion({ ...V2, competency: null, generateJSON: scripted({ question: GOOD }) })
  t.eq(noComp.generation_meta.method, 'template_fallback_missing_competency', 'a missing competency is guarded exactly as before')
  const badType = await generateCompetencyQuestion({ ...V2, type: 'nonsense', generateJSON: scripted({ question: GOOD }) })
  t.eq(badType.generation_meta.method, 'error_invalid_type', 'an invalid type is guarded exactly as before')

  const a = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: scripted(new Error('down')) }))
  const b = await quiet(() => generateCompetencyQuestion({ ...V2, generateJSON: scripted(new Error('down')) }))
  t.eq(a.question, b.question, 'the same seed gives the same fallback question')
  const seeds = new Set()
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    const r = await quiet(() => generateCompetencyQuestion({ ...V2, seed, generateJSON: scripted(new Error('down')) }))
    seeds.add(r.question)
  }
  t.ok(seeds.size >= 2, 'different seeds give different fallback questions')

  const prior = await quiet(() => generateCompetencyQuestion({ ...V2, priorQuestionTexts: [GOOD], generateJSON: scripted({ question: GOOD }, { question: GOOD }) }))
  t.ok(prior.question !== GOOD, 'a question that repeats an earlier one is not asked again')
  t.eq(prior.generation_meta.method, 'grounded_fallback', 'it is replaced by a fallback after the rewrite')

  const frozen = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) frozen(v) } return o }
  const memory = frozen(createConversationMemory())
  const withMemory = await quiet(() => generateCompetencyQuestion({ ...V2, memory, dossier: frozen(JSON.parse(JSON.stringify(DOSSIER))), priorQuestionTexts: frozen(['One?']), generateJSON: scripted({ question: GOOD }) }))
  t.eq(withMemory.question, GOOD, 'frozen inputs are never mutated')
}

t.section('classic behaviour is unchanged when engine is not v2')
{
  const gen = scripted({ question: CLOSED })
  const r = await quiet(() => generateCompetencyQuestion({ competency: COMPETENCY, type: 'technical', depthTier: 'senior', dossier: DOSSIER, generateJSON: gen }))
  t.eq(r.question, CLOSED, 'no checker in the classic path: a yes/no question is still asked')
  t.eq(r.generation_meta.method, 'ai', 'method ai')
  t.eq(r.core_question, undefined, 'no v2 fields in the result')
  t.eq(gen.calls.length, 1, 'one call')
}

t.finish()
