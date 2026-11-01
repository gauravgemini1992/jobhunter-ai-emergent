// End-to-end simulation of the v2 question engine (services/interview/turn-engine.js), driven the way the live
// interview service drives it: a first question, then one call per submitted answer. The model is replaced by scripted
// replies, so every run is deterministic and needs no network or API key.
//
// What this pins, scenario by scenario:
//   - a senior candidate is probed deeper, up to the follow-up limit for the level, and the topic then BREAKS with a
//     named reason and a short lead-in that rebuilds continuity
//   - an entry-level candidate gets one follow-up per topic, not more
//   - a declined answer, a request to clarify, an off-topic answer and a struggling candidate are each handled kindly
//     and each leaves a named reason in the turn log
//   - a follow-up that fails the question checker is rewritten once, then built from the candidate's own words, and
//     if even that is impossible the topic ends cleanly (`follow_up_invalid`) -- the candidate is never stuck
//   - a model that is down never stops the interview, and an unexpected error recovers to the classic engine
//   - the interview ends by itself, for a named reason, and never runs past its follow-up allowance
// Needs the "@" alias loader:
//   node --import ./scripts/lib/register-at-alias.mjs tests/interview/interview-continuity-simulation.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { startInterviewTurns, processAnswerTurn } from '../../services/interview/interview-orchestrator.js'
import { startTurnsV2, processTurnV2 } from '../../services/interview/turn-engine.js'
import { createConversationMemory } from '../../services/interview/conversation-memory.js'
import { resolveCompetencyPlan } from '../../services/interview/competency-matrix.js'
import { resolveRoleProfile } from '../../services/interview/role-profile.js'
import { buildCandidateDossier, calibrateDepth } from '../../services/interview/candidate-dossier.js'
import { validateQuestion } from '../../services/interview/question-validator.js'
import { BRIDGES, BREAK_REASONS, CONTINUE_REASONS, maxTotalTurnsFor, summarizeFlow, normalizeThread } from '../../services/interview/continuity-engine.js'

const t = createSuite('interview-continuity-simulation')

// ---- the candidate ---------------------------------------------------------------------------------------------
const NOW = new Date('2026-11-15T00:00:00Z')
const PROFILE = {
  full_name: 'Priya Nair', seniority: 'senior', years_experience: 9, industries: ['Fintech'], technologies: ['Java', 'Kafka', 'PostgreSQL', 'Kubernetes'],
  experience: [
    { company: 'ShopKart', title: 'Software Engineer', start: 'Jul 2017', end: 'Feb 2021', bullets: ['Built the order-tracking service used by 2M customers'] },
    { company: 'Finlytics', title: 'Senior Backend Engineer', start: 'Mar 2021', end: 'Present', bullets: ['Cut settlement API p99 latency from 1.8s to 420ms using async batching on Kafka', 'Led the migration of 14 services from VMs to Kubernetes', 'Mentored 4 engineers'] },
  ],
}
const ROLE = 'Senior Backend Engineer'
const roleProfile = resolveRoleProfile({ role: ROLE, company: 'Acme', jobDescription: 'Build payment systems on Kafka and PostgreSQL.', resumeText: 'Backend engineer with Kafka experience', seniorityHint: 'senior' })
const DOSSIER = buildCandidateDossier({ careerProfile: PROFILE, resumeText: '', targetRole: ROLE, roleFamilyLabel: 'Engineering', now: NOW })
const plan = resolveCompetencyPlan({ roleProfile, type: 'technical', count: 5 })
const CALIBRATION = calibrateDepth({ roleTier: plan.depth_tier, dossier: DOSSIER, type: 'technical' })
const PERSONA = { communicationStyle: 'warm and direct', followUpStyle: 'probing', interviewRound: 'hiring_manager', technicalDepth: 'deep' }
t.eq([plan.competencies.length, plan.depth_tier, CALIBRATION.tier], [5, 'senior', 'senior'], 'fixture: five technical topics at senior depth')

// ---- scripted model ---------------------------------------------------------------------------------------------
const QUESTIONS = [
  'You cut settlement API p99 latency from 1.8s to 420ms with async batching on Kafka. Walk me through how you made sure a retry after a broker failure could not post the same settlement twice.',
  'You led the migration of 14 services from VMs to Kubernetes. Which service did you move last, and what made it the hardest to move safely?',
  'The order-tracking service you built served 2M customers. Where did its data model start to strain as traffic grew, and what did you change first?',
  'When a PostgreSQL primary fails over in the middle of a settlement batch, what would you check before you let the consumers resume?',
  'How do you decide when a Kafka consumer group should be split instead of scaled out, and what has that cost you in practice?',
  'Think about the last on-call incident you owned on the payments path. How did you work out what had actually broken before you changed anything?',
  'What does a good rollback plan look like for a Kubernetes migration of a service that holds long-lived connections?',
  'Which part of your settlement service would you redesign first if volume grew tenfold, and what would you leave alone?',
  'How would you structure alerting for a batching pipeline so the team is paged on customer impact rather than on queue depth?',
  'You mentored engineers on the backend team. How do you review a design that you think is wrong but cannot yet prove?',
  'What trade-offs did you weigh when choosing PostgreSQL over a dedicated ledger store for settlement records?',
  'How do you test a consumer that must be idempotent when the broker can redeliver messages at any point?',
]
const ANSWER = 'We added an idempotency key per settlement and a dedupe table in PostgreSQL. I chose the table over a cache because a restart must not forget a key, and I pushed back on using Redis for it.'
const ANSWER_2 = 'If the cache evicted a key under memory pressure we could double-post, and Redis persistence would have meant running another stateful system for one table. I measured it: the dedupe lookups were under 3ms at p99.'
const ANSWER_3 = 'We replayed a day of production traffic against a staging copy and compared the ledger totals to the penny, and the batch finished the same hour every time.'
const FU_1 = 'You chose the table over a cache. What would have had to be true for you to choose the cache instead?'
const FU_2 = 'You measured the dedupe lookups at under 3ms at p99. How did you test that against a replay of production traffic?'

const analysisReply = (o = {}) => ({
  understanding: 'They explained how duplicate settlements are prevented.',
  extracted: { claims: [], achievements: [], metrics: [], projects: [], companies: [], responsibilities: [], leadership_examples: [] },
  evidence_quality: 'adequate', evidence_notes: 'A concrete mechanism.', gaps: [], candidate_question_detected: null,
  answer_kind: 'substantive', hooks: [], should_follow_up: false, follow_up_reason: '', follow_up_move: 'none', follow_up_anchor: null, follow_up_question: null, ...o,
})
const wantsFollowUp = (move, anchor, text, o = {}) => analysisReply({
  hooks: [{ anchor, kind: move === 'challenge' ? 'decision' : 'claim', why: 'worth probing' }],
  should_follow_up: true, follow_up_reason: 'worth probing', follow_up_move: move, follow_up_anchor: anchor, follow_up_question: text, ...o,
})
const ANCHOR_1 = 'a dedupe table in PostgreSQL'
const ANCHOR_2 = 'the dedupe lookups were under 3ms at p99'

/** A scripted model: replies are taken in order; when they run out, `after` is used (default: a plain valid reply). */
function scripted(replies = [], after) {
  const queue = [...replies]
  const calls = []
  const fn = async (args) => {
    calls.push(args)
    const next = queue.length ? queue.shift() : (typeof after === 'function' ? after(args, calls.length) : after)
    if (next instanceof Error) throw next
    return typeof next === 'function' ? next(args) : next
  }
  fn.calls = calls
  return fn
}
const questionFake = (replies = []) => {
  let n = 0
  return scripted(replies, () => ({ question: QUESTIONS[(n++) % QUESTIONS.length] }))
}
const quiet = async (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return await fn() } finally { console.warn = w; console.error = e } }

/** What the live service does around the engine: keeps the session state between calls. */
async function openInterview({ fakes = {}, dossier = DOSSIER, calibration = CALIBRATION, planOverride = plan, target = 5, followUpsUsed = 0, seed = 'sim' } = {}) {
  const f = {
    analysis: fakes.analysis || scripted([], analysisReply()),
    question: fakes.question || questionFake(),
    followUp: fakes.followUp || scripted([], { follow_up_question: FU_1 }),
  }
  let n = 0
  const ids = () => `id-${++n}`
  const started = await quiet(() => startTurnsV2({ competencyPlan: planOverride, roleProfile, persona: PERSONA, jobDescription: 'Build payment systems on Kafka and PostgreSQL.', resumeText: 'Backend engineer with Kafka experience', userId: 'u1', generateQuestionJSON: f.question, dossier, calibration, seed, newId: ids }))
  const s = {
    memory: createConversationMemory(), coverage: started.coverage, turnState: started.turnState, thread: started.thread, turnLog: started.turnLog, followUpsUsed: started.followUpsUsed + followUpsUsed,
    current: started.question, asked: [started.question.core_question || started.question.question], primaryAsked: 1, history: [],
  }
  const api = {
    f, s, started,
    async answer(text, extra = {}) {
      const turn = await quiet(() => processTurnV2({
        answer: text, currentQuestion: s.current, roleProfile, persona: PERSONA, jobDescription: 'Build payment systems on Kafka and PostgreSQL.', resumeText: 'Backend engineer with Kafka experience',
        memory: s.memory, coverage: s.coverage, turnState: s.turnState, competencyPlan: planOverride, priorQuestionTexts: s.asked,
        maxPrimaryQuestions: target, askedPrimaryCount: s.primaryAsked, userId: 'u1',
        generateAnalysisJSON: f.analysis, generateQuestionJSON: f.question, generateFollowUpJSON: f.followUp,
        dossier, calibration, thread: s.thread, turnLog: s.turnLog, followUpsUsed: s.followUpsUsed, seed, newId: ids, ...extra,
      }))
      s.memory = turn.memory; s.coverage = turn.coverage; s.turnState = turn.turnState; s.thread = turn.thread; s.turnLog = turn.turn_log; s.followUpsUsed = turn.follow_ups_used
      if (turn.next_question) {
        s.current = turn.next_question
        s.asked = [...s.asked, turn.next_question.core_question || turn.next_question.question]
        if (turn.source === 'next_competency') s.primaryAsked += 1
      }
      s.history.push(turn)
      return turn
    },
    get last() { return s.turnLog[s.turnLog.length - 1] },
    get reasons() { return s.turnLog.filter((e) => e.action && e.action !== 'start').map((e) => e.reason) },
  }
  return api
}

// =================================================================================================================
t.section('the opening question')
{
  const sim = await openInterview()
  const q = sim.started.question
  t.eq(q.id, 'id-1', 'the question has an id')
  t.eq(q.thread_id, 'id-1', 'a first question opens its own topic')
  t.eq(q.is_follow_up, false, 'it is not a follow-up')
  t.eq(q.bridge, '', 'no lead-in on the opening question')
  t.eq(q.question, q.core_question, 'spoken text is the question')
  t.eq(q.generation_meta.engine, 'v2', 'written by the v2 engine')
  t.eq(q.depth_tier, 'senior', 'at the calibrated depth')
  t.eq(sim.started.thread.id, 'id-1', 'the topic is open')
  t.eq(sim.started.thread.competency_id, q.competency_id, 'on the question\'s competency')
  t.eq([sim.started.thread.depth, sim.started.thread.turns], [0, 0], 'with no follow-ups yet')
  t.eq(sim.started.followUpsUsed, 0, 'no follow-ups spent')
  t.eq(sim.started.turnState.state, 'QUESTION_PRESENTED', 'the turn state is ready for the answer')
  t.eq(sim.started.turnLog.length, 1, 'the log starts with the opening')
  t.eq([sim.started.turnLog[0].action, sim.started.turnLog[0].reason], ['start', 'opening_question'], 'which says it is the opening question')
  const prompt = sim.f.question.calls[0].messages[1].content
  t.ok(prompt.includes('CANDIDATE BACKGROUND') && prompt.includes('Finlytics'), 'the writer was shown the candidate\'s background')
  t.ok(prompt.includes('FIELD NOTES'), 'and the field notes')
  t.ok(prompt.includes(CALIBRATION.note), 'and the depth to pitch at')
  t.ok(validateQuestion({ text: q.question, kind: 'primary', type: 'technical', tier: 'senior', family: 'Engineering', dossier: DOSSIER, allowTerms: [ROLE] }).ok, 'and the question passes the checker')

  const empty = await quiet(() => startTurnsV2({ competencyPlan: { ...plan, competencies: [] }, roleProfile, persona: PERSONA, generateQuestionJSON: scripted([], null), dossier: DOSSIER, calibration: CALIBRATION, newId: () => 'x1' }))
  t.eq(empty.question.generation_meta.method, 'template_fallback_missing_competency', 'a plan with nothing in it still gives a question')
  t.eq(empty.turnState.state, 'QUESTION_PRESENTED', 'and never leaves the candidate stuck')
}

t.section('a senior candidate is probed deeper, up to the limit, then the topic breaks with a lead-in')
{
  const sim = await openInterview({
    fakes: {
      analysis: scripted([
        wantsFollowUp('challenge', ANCHOR_1, FU_1),
        wantsFollowUp('drill_down', ANCHOR_2, FU_2),
        analysisReply({ evidence_quality: 'strong', hooks: [{ anchor: 'compared the ledger totals to the penny', kind: 'result', why: 'a result' }], should_follow_up: true, follow_up_move: 'drill_down', follow_up_anchor: 'compared the ledger totals to the penny', follow_up_question: 'You compared the ledger totals to the penny. What did you do when they did not match?' }),
      ]),
      question: questionFake([{ question: QUESTIONS[0] }, { question: QUESTIONS[1], bridge: 'The idempotency design is clear to me; let me turn to how you run migrations.' }]),
    },
  })
  const t1 = await sim.answer(ANSWER)
  t.eq([t1.source, t1.is_complete, t1.decision.action, t1.decision.reason], ['follow_up', false, 'follow_up', 'follow_up_challenge'], 'turn 1: a challenge follow-up')
  t.eq(t1.next_question.question, FU_1, 'the analysis\' own follow-up is asked as written when it passes the checker')
  t.eq(t1.next_question.is_follow_up, true, 'flagged as a follow-up')
  t.eq(t1.next_question.thread_id, 'id-1', 'on the same topic')
  t.eq(t1.next_question.competency_id, sim.started.question.competency_id, 'and the same competency')
  t.eq(t1.next_question.generation_meta.method, 'answer_analysis_follow_up', 'provenance: the analysis wrote it')
  t.eq(t1.next_question.follow_up_move, 'challenge', 'the move is recorded on the question')
  t.eq(t1.thread.depth, 1, 'the topic is one level deeper')
  t.eq(t1.follow_ups_used, 1, 'one follow-up spent')
  t.eq(t1.turnState.history.at(-1).questionSource, 'follow_up', 'the state machine knows it is a follow-up')
  t.eq(sim.f.followUp.calls.length, 0, 'no second model call was needed')
  t.ok(t1.next_question.id && t1.next_question.id !== sim.started.question.id, 'the follow-up has its own id')

  const t2 = await sim.answer(ANSWER_2)
  t.eq([t2.source, t2.decision.reason], ['follow_up', 'follow_up_drill_down'], 'turn 2: a second follow-up (the limit for senior is two)')
  t.eq(t2.thread.depth, 2, 'two levels deep')
  t.eq(t2.follow_ups_used, 2, 'two follow-ups spent')

  const t3 = await sim.answer(ANSWER_3)
  t.eq([t3.source, t3.decision.action, t3.decision.reason], ['next_competency', 'next_question', 'thread_limit'], 'turn 3: the limit is reached, so the topic BREAKS with a named reason')
  t.eq(t3.decision.thread_break_reason, 'thread_limit', 'the break reason is recorded')
  t.eq(t3.decision.bridge_kind, 'transition', 'with an ordinary lead-in')
  t.eq(t3.next_question.is_follow_up, false, 'the next question is a first question')
  t.eq(t3.next_question.bridge, 'The idempotency design is clear to me; let me turn to how you run migrations.', 'the writer\'s own lead-in is used when it passes the lead-in check')
  t.eq(t3.next_question.question, `${t3.next_question.bridge} ${QUESTIONS[1]}`, 'the spoken question is the lead-in followed by the question')
  t.eq(t3.next_question.core_question, QUESTIONS[1], 'the core question stays separate')
  t.eq(t3.next_question.thread_id, t3.next_question.id, 'a new topic is opened')
  t.ok(t3.next_question.competency_id !== sim.started.question.competency_id, 'on a different competency')
  t.eq([t3.thread.depth, t3.thread.turns, t3.thread.id], [0, 0, t3.next_question.id], 'the new topic starts fresh')
  t.eq(t3.follow_ups_used, 2, 'the break spends no follow-up')
  t.eq(t3.turnState.history.at(-1).questionSource, 'primary', 'the state machine knows it is a new topic')
  t.eq(sim.reasons, ['follow_up_challenge', 'follow_up_drill_down', 'thread_limit'], 'the log tells the whole story in order')
  t.eq(sim.last.bridge, 'ai', 'and says the lead-in was written by the model')
  t.eq(sim.last.kind, 'follow_up', 'the answered question was a follow-up')
  t.eq(sim.s.turnLog.filter((e) => e.action === 'start').length, 1, 'one opening entry')
  t.eq(sim.s.primaryAsked, 2, 'two topics have been opened')
}

t.section('proactive probing: a senior answer with a strong hook is dug into even if the model offered no follow-up')
{
  const sim = await openInterview({
    fakes: {
      analysis: scripted([analysisReply({ hooks: [{ anchor: ANCHOR_1, kind: 'tradeoff', why: 'a trade-off' }] })]),
      followUp: scripted([{ follow_up_question: FU_1 }]),
    },
  })
  const turn = await sim.answer(ANSWER)
  t.eq([turn.source, turn.decision.reason, turn.decision.source], ['follow_up', 'follow_up_challenge', 'hook'], 'a trade-off hook becomes a challenge follow-up')
  t.eq(turn.next_question.question, FU_1, 'written by the follow-up writer')
  t.eq(turn.next_question.generation_meta.method, 'follow_up_writer', 'provenance: the follow-up writer')
  t.eq(sim.f.followUp.calls.length, 1, 'one writer call')
  const prompt = sim.f.followUp.calls[0].messages[1].content
  t.ok(prompt.includes(`"${ANCHOR_1}"`), 'told the exact words to build on')
  t.ok(prompt.includes('challenge'), 'and the move to make')
  t.ok(prompt.includes('CANDIDATE BACKGROUND'), 'with the candidate\'s background')
  t.ok(prompt.includes(QUESTIONS[0]), 'and the core question just asked')
  t.eq(turn.follow_ups_used, 1, 'it counts toward the interview\'s allowance')
}

t.section('an entry-level candidate gets one follow-up per topic')
{
  const entry = { tier: 'entry', note: 'Entry level.' }
  const sim = await openInterview({
    calibration: entry, planOverride: { ...plan, depth_tier: 'entry' },
    fakes: { analysis: scripted([wantsFollowUp('challenge', ANCHOR_1, FU_1), wantsFollowUp('drill_down', ANCHOR_2, FU_2)]) },
  })
  const t1 = await sim.answer(ANSWER)
  t.eq(t1.source, 'follow_up', 'one follow-up')
  const t2 = await sim.answer(ANSWER_2)
  t.eq([t2.source, t2.decision.reason], ['next_competency', 'thread_limit'], 'then the topic breaks')
  t.eq(t2.next_question.depth_tier, 'entry', 'and the next question is pitched at entry level')
}

t.section('a declined answer is never pressed')
{
  const sim = await openInterview({ fakes: { analysis: scripted([analysisReply({ answer_kind: 'declined', evidence_quality: 'absent', evidence_notes: 'Chose not to answer.' })]) } })
  const turn = await sim.answer('I would rather not go into that one, sorry.')
  t.eq([turn.source, turn.decision.reason, turn.decision.bridge_kind], ['next_competency', 'declined_to_answer', 'declined'], 'the topic ends kindly')
  t.eq(sim.f.followUp.calls.length, 0, 'no follow-up writer call')
  t.ok(BRIDGES.declined.some((b) => turn.next_question.question.startsWith(b.text)), 'the question begins with a kind lead-in for a declined answer')
  t.eq(turn.next_question.bridge_kind, 'declined', 'the lead-in kind is recorded on the question')
  t.eq(turn.follow_ups_used, 0, 'no follow-up spent')
  t.eq(sim.last.reason, 'declined_to_answer', 'the log says why')
  t.ok(BRIDGES.declined.some((b) => b.id === sim.last.bridge), 'and which lead-in was used')
}

t.section('a request to clarify is answered by saying the question another way, at no cost to the allowance')
{
  const sim = await openInterview({ fakes: { analysis: scripted([analysisReply({ answer_kind: 'clarification_request', evidence_quality: 'absent', evidence_notes: 'Asked what was meant.' })]) } })
  const turn = await sim.answer('Sorry, what do you mean by posting the same settlement twice?')
  t.eq([turn.source, turn.decision.reason], ['follow_up', 'follow_up_clarify_request'], 'the question is restated')
  t.eq(turn.next_question.generation_meta.method, 'follow_up_grounded', 'built exactly from the question, with no model call')
  t.eq(sim.f.followUp.calls.length, 0, 'the writer was not used')
  t.ok(/settlement/i.test(turn.next_question.question), 'the restatement is about the same thing')
  t.eq(turn.follow_ups_used, 0, 'a clarification does not use the allowance')
  t.eq(turn.thread.clarifications, 1, 'it is counted on the topic')
  t.eq(turn.thread.depth, 0, 'and does not make the topic deeper')
  t.eq(turn.next_question.is_follow_up, true, 'it is a follow-up question')
  const next = await sim.answer(ANSWER)
  t.ok(['follow_up', 'next_competency'].includes(next.source), 'the interview carries on after the answer')
}

t.section('an off-topic answer is steered back once, then the topic ends')
{
  const sim = await openInterview({ fakes: { analysis: scripted([analysisReply({ answer_kind: 'off_topic', evidence_quality: 'off_topic' }), analysisReply({ answer_kind: 'off_topic', evidence_quality: 'off_topic' })]) } })
  const t1 = await sim.answer('Honestly I think the whole industry is changing, lots of exciting stuff happening these days.')
  t.eq([t1.source, t1.decision.reason], ['follow_up', 'follow_up_redirect'], 'the first time the candidate is brought back to the question')
  t.eq(t1.follow_ups_used, 0, 'at no cost to the allowance')
  const t2 = await sim.answer('Yes and the tooling keeps changing too, so hard to keep up with everything.')
  t.eq([t2.source, t2.decision.reason, t2.decision.bridge_kind], ['next_competency', 'off_topic_repeat', 'refocus'], 'the second time the topic ends, with a refocusing lead-in')
}

t.section('a struggling candidate (two thin answers in a row) is not ground down')
{
  const thin = analysisReply({ evidence_quality: 'weak', answer_kind: 'partial', should_follow_up: true, follow_up_move: 'probe_gap', follow_up_anchor: 'a dedupe table in PostgreSQL', follow_up_question: 'You said a dedupe table in PostgreSQL. How did you handle the part about restarts?', hooks: [{ anchor: ANCHOR_1, kind: 'gap', why: 'thin' }] })
  const sim = await openInterview({ fakes: { analysis: scripted([thin, thin, thin]) } })
  const t1 = await sim.answer(ANSWER)
  t.eq(t1.source, 'follow_up', 'the first thin answer gets a follow-up')
  const t2 = await sim.answer('I do not remember the details of that part, to be honest, it was a while ago and a team effort.')
  t.eq([t2.source, t2.decision.reason, t2.decision.bridge_kind], ['next_competency', 'candidate_struggling', 'struggling'], 'the second thin answer ends the topic gently')
}

t.section('a follow-up that fails the checker is rewritten once, then built from the candidate\'s own words')
{
  const generic = wantsFollowUp('challenge', ANCHOR_1, 'Tell me more.')
  const rewrite = await openInterview({ fakes: { analysis: scripted([generic]), followUp: scripted([{ follow_up_question: FU_1 }]) } })
  const r = await rewrite.answer(ANSWER)
  t.eq(r.next_question.question, FU_1, 'the writer\'s rewrite is asked')
  t.eq(r.next_question.generation_meta.method, 'follow_up_rewrite', 'provenance: a rewrite')
  t.eq(rewrite.f.followUp.calls.length, 1, 'one writer call')
  const p = rewrite.f.followUp.calls[0].messages[1].content
  t.ok(p.includes('REJECTED FOLLOW-UP: "Tell me more."'), 'which was told what was rejected')
  t.ok(/generic/i.test(p), 'and why')
  t.ok(/generic_follow_up/.test(rewrite.last.issues || ''), 'the first problem is in the log')

  const grounded = await openInterview({ fakes: { analysis: scripted([generic]), followUp: scripted([{ follow_up_question: 'Tell me more.' }]) } })
  const g = await grounded.answer(ANSWER)
  t.eq(g.next_question.generation_meta.method, 'follow_up_grounded', 'a second failure falls back to the candidate\'s own words')
  t.ok(/dedupe table in PostgreSQL/i.test(g.next_question.question), 'and the question names what the candidate said')
  t.eq(g.source, 'follow_up', 'it is still a follow-up')
  t.eq(grounded.f.followUp.calls.length, 1, 'only one rewrite is tried')
  t.ok(validateQuestion({ text: g.next_question.question, kind: 'follow_up', move: g.decision.move, anchor: ANCHOR_1, type: 'technical', tier: 'senior', family: 'Engineering', dossier: DOSSIER, answerText: ANSWER, previousQuestion: QUESTIONS[0], priorQuestions: [QUESTIONS[0]] }).ok, 'and it passes the checker')

  const down = await openInterview({ fakes: { analysis: scripted([generic]), followUp: scripted([new Error('rate limited')]) } })
  const d = await down.answer(ANSWER)
  t.eq(d.next_question.generation_meta.method, 'follow_up_grounded', 'a writer that is down falls back at once')
  t.eq(d.source, 'follow_up', 'the interview carries on')
  t.ok(/writer_unavailable/.test(down.last.issues || '') || /generic_follow_up/.test(down.last.issues || ''), 'the log keeps the first problem')

  const noWords = await openInterview({ fakes: { analysis: scripted([analysisReply({ should_follow_up: true, follow_up_move: 'drill_down', follow_up_anchor: 'something never said', follow_up_question: 'Tell me more.' })]), followUp: scripted([{ follow_up_question: 'Tell me more.' }]) } })
  const n = await noWords.answer(ANSWER)
  t.eq([n.source, n.decision.reason, n.decision.thread_break_reason], ['next_competency', 'follow_up_invalid', 'follow_up_invalid'], 'with nothing to build on the topic ends cleanly: follow_up_invalid')
  t.eq(n.decision.bridge_kind, 'transition', 'with an ordinary lead-in')
  t.eq(n.follow_ups_used, 0, 'no follow-up was spent on a follow-up that was never asked')
  t.ok(n.next_question && n.next_question.question.length > 20, 'and the candidate still gets a question')
}

t.section('a model that is down never stops the interview')
{
  const analysisDown = await openInterview({ fakes: { analysis: scripted([new Error('analysis down')]) } })
  const a = await analysisDown.answer(ANSWER)
  t.eq(a.source, 'next_competency', 'the analysis failing still gives the candidate a next step')
  t.eq([a.decision.reason, a.decision.bridge_kind], ['analysis_unavailable', 'transition'], 'the topic ends with its own named reason, not a guess about the answer')
  t.eq(analysisDown.last.analysis, 'failed', 'and the log says the analysis failed')
  t.eq(analysisDown.last.reason, 'analysis_unavailable', 'with the same reason')

  const writerDown = await openInterview({ fakes: { analysis: scripted([analysisReply({ answer_kind: 'declined', evidence_quality: 'absent' })]), question: scripted([], new Error('writer down')) } })
  const w = await writerDown.answer('Prefer not to answer.')
  t.eq(w.next_question.generation_meta.method, 'grounded_fallback', 'the question writer failing gives a question built from the résumé')
  t.ok(w.next_question.question.length > 40, 'a real question')

  const allDown = await openInterview({ fakes: { analysis: scripted([], new Error('down')), question: scripted([], new Error('down')), followUp: scripted([], new Error('down')) } })
  let guard = 0
  let turn
  do { turn = await allDown.answer(ANSWER); guard += 1 } while (!turn.is_complete && guard < 30)
  t.ok(turn.is_complete, 'with every model down the interview still reaches its end')
  t.ok(guard <= 10, `in a handful of turns (${guard})`)
}

t.section('the follow-up allowance for the whole interview is respected')
{
  const sim = await openInterview({ followUpsUsed: 4, fakes: { analysis: scripted([wantsFollowUp('challenge', ANCHOR_1, FU_1)]) } })
  const turn = await sim.answer(ANSWER)
  t.eq([turn.source, turn.decision.reason], ['next_competency', 'total_budget'], 'with the allowance spent the topic ends: total_budget')
  t.eq(turn.follow_ups_used, 4, 'nothing more is spent')
}

t.section('the interview ends by itself, for a named reason')
{
  const last = await openInterview({ target: 1, fakes: { analysis: scripted([analysisReply()]) } })
  const done = await last.answer(ANSWER)
  t.eq([done.source, done.is_complete, done.next_question], ['complete', true, null], 'all planned questions asked: the interview is complete')
  t.eq([done.decision.reason, done.decision.thread_break_reason], ['question_budget_reached', 'competency_satisfied'], 'ended by the budget, remembering how the last topic ended')
  t.eq(done.turnState.state, 'COMPLETION', 'the state machine is at completion')
  t.eq(last.last.action, 'complete', 'the log records the end')
  t.eq(last.last.thread_break, 'competency_satisfied', 'and how the last topic ended')

  const oneTopic = { ...plan, competencies: plan.competencies.slice(0, 1) }
  const covered = await openInterview({ target: undefined, planOverride: oneTopic, fakes: { analysis: scripted([analysisReply({ evidence_quality: 'strong' })]) } })
  const c = await covered.answer(ANSWER)
  t.eq([c.is_complete, c.decision.reason], [true, 'coverage_complete'], 'nothing left to cover: the interview is complete')
}

t.section('a whole interview, start to finish')
{
  const script = [
    wantsFollowUp('challenge', ANCHOR_1, FU_1), wantsFollowUp('drill_down', ANCHOR_2, FU_2), analysisReply({ evidence_quality: 'strong' }),
    analysisReply({ answer_kind: 'declined', evidence_quality: 'absent' }),
    analysisReply({ answer_kind: 'clarification_request', evidence_quality: 'absent' }), analysisReply(),
    analysisReply({ evidence_quality: 'weak', answer_kind: 'vague' }), analysisReply({ evidence_quality: 'weak', answer_kind: 'vague' }),
    analysisReply(), analysisReply(),
  ]
  const sim = await openInterview({ fakes: { analysis: scripted(script, analysisReply()) } })
  const answers = [ANSWER, ANSWER_2, ANSWER_3, 'Prefer not to say.', 'What do you mean?', ANSWER, 'Not sure.', 'Not sure either.', ANSWER_3, ANSWER_2]
  let turn
  let i = 0
  do { turn = await sim.answer(answers[i % answers.length]); i += 1 } while (!turn.is_complete && i < 25)
  t.ok(turn.is_complete, 'the interview completes')
  t.ok(i <= maxTotalTurnsFor(5) + 3, `within the turn allowance (${i} answers, at most ${maxTotalTurnsFor(5) + 3})`)
  t.eq(sim.s.primaryAsked, 5, 'exactly the five planned topics were opened')
  const entries = sim.s.turnLog.filter((e) => e.action !== 'start')
  t.ok(entries.every((e) => [...BREAK_REASONS, ...CONTINUE_REASONS].includes(e.reason)), 'every turn has a reason from the published vocabulary')
  t.ok(entries.every((e) => ['follow_up', 'next_question', 'complete'].includes(e.action)), 'and a known action')
  t.eq(entries.filter((e) => e.action === 'complete').length, 1, 'one completion')
  t.eq(entries.map((e) => e.n), entries.map((_, k) => k + 1), 'turns are numbered in order')
  const flow = summarizeFlow(sim.s.turnLog)
  t.eq(flow.turns, entries.length, 'the flow summary counts the turns')
  t.eq(flow.ended_by, turn.decision.reason, 'and says what ended the interview')
  t.ok(flow.follow_ups >= 2, 'with the follow-ups that were asked')
  t.ok(sim.s.followUpsUsed <= 4, 'the allowance for the interview was not exceeded')
  t.ok(flow.breaks.declined_to_answer >= 1, 'the declined answer is a named break')
  const asked = sim.s.asked
  t.eq(new Set(asked.map((q) => q.toLowerCase())).size, asked.length, 'no question was asked twice')
  for (const h of sim.s.history) {
    if (h.next_question && !h.next_question.is_follow_up) {
      const v = validateQuestion({ text: h.next_question.core_question, kind: 'primary', type: 'technical', tier: 'senior', family: 'Engineering', dossier: DOSSIER, allowTerms: [ROLE] })
      t.ok(v.ok, `topic question passes the checker: ${h.next_question.core_question.slice(0, 50)}`)
    }
  }
  t.ok(sim.s.history.every((h) => !h.next_question || h.next_question.id), 'every question has an id')
  t.eq(new Set(sim.s.history.filter((h) => h.next_question).map((h) => h.next_question.id)).size, sim.s.history.filter((h) => h.next_question).length, 'and the ids are unique')
  const threads = new Set([sim.started.question.thread_id, ...sim.s.history.filter((h) => h.next_question).map((h) => h.next_question.thread_id)])
  t.eq(threads.size, 5, 'five topics in all: the opening one and four more')
}

t.section('an unexpected error recovers to the classic engine instead of failing the answer')
{
  const boom = new Proxy({}, { get() { throw new Error('boom') } })
  const planned = plan
  const started = await quiet(() => startInterviewTurns({ competencyPlan: planned, roleProfile, persona: PERSONA, generateQuestionJSON: questionFake(), engine: 'v2', dossier: DOSSIER, calibration: CALIBRATION, newId: () => 'r1' }))
  t.eq(started.question.generation_meta.engine, 'v2', 'the orchestrator starts a v2 interview when asked to')
  const turn = await quiet(() => processAnswerTurn({
    engine: 'v2', answer: ANSWER, currentQuestion: started.question, roleProfile, persona: PERSONA, memory: createConversationMemory(), coverage: started.coverage, turnState: started.turnState,
    competencyPlan: planned, priorQuestionTexts: [started.question.question], maxPrimaryQuestions: 5, askedPrimaryCount: 1, dossier: boom, calibration: CALIBRATION,
    thread: started.thread, turnLog: started.turnLog, followUpsUsed: 0, newId: () => 'r2',
    generateAnalysisJSON: scripted([analysisReply()]), generateQuestionJSON: questionFake([{ question: QUESTIONS[2] }]),
  }))
  t.ok(['next_competency', 'follow_up', 'complete'].includes(turn.source), 'the answer is still processed')
  t.eq(turn.decision.reason, 'recovered_from_error', 'and the log names the recovery')
  t.ok(Array.isArray(turn.turn_log) && turn.turn_log.at(-1).reason === 'recovered_from_error', 'in the turn log too')
  t.ok(turn.thread && typeof turn.thread === 'object', 'the topic state is still returned')
  t.ok(turn.next_question && turn.next_question.id, 'the next question has an id')
  t.eq(turn.next_question.thread_id, turn.thread.id, 'tied to the returned topic')

  const classic = await quiet(() => processAnswerTurn({
    answer: ANSWER, currentQuestion: { ...started.question, question: started.question.question }, roleProfile, persona: PERSONA, memory: createConversationMemory(), coverage: started.coverage, turnState: started.turnState,
    competencyPlan: planned, generateAnalysisJSON: scripted([analysisReply()]), generateQuestionJSON: questionFake([{ question: QUESTIONS[2] }]),
  }))
  t.eq(classic.thread, undefined, 'without engine v2 the classic engine returns exactly what it always did')
  t.eq(classic.decision, undefined, 'no decision object')
}

t.section('the candidate never hears the same lead-in twice in one interview')
{
  // every answer is adequate and ends its topic, so every topic change uses a lead-in from the pool
  const sim = await openInterview({ fakes: { analysis: scripted([], analysisReply({ evidence_quality: 'adequate' })) } })
  const leadIns = []
  let turn
  let guard = 0
  do {
    turn = await sim.answer(ANSWER)
    if (turn.next_question) leadIns.push(turn.next_question.bridge)
    guard += 1
  } while (!turn.is_complete && guard < 10)
  t.eq(leadIns.length, 4, 'four topic changes in a five-topic interview')
  t.ok(leadIns.every((b) => b.length > 10), 'each has a lead-in')
  t.eq(new Set(leadIns).size, 4, 'and all four are different')
  const ids = sim.s.turnLog.map((e) => e.bridge).filter(Boolean)
  t.eq(new Set(ids).size, ids.length, 'the log shows four different wordings')
}

t.section('inputs are never mutated, and the same inputs give the same outputs')
{
  const frozen = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) frozen(v) } return o }
  const run = async () => {
    const sim = await openInterview({ fakes: { analysis: scripted([wantsFollowUp('challenge', ANCHOR_1, FU_1)]) } })
    frozen(sim.s.memory); frozen(sim.s.coverage); frozen(sim.s.thread); frozen(sim.s.turnLog); frozen(sim.s.current); frozen(sim.s.asked)
    const turn = await sim.answer(ANSWER)
    return { turn, sim }
  }
  const a = await run()
  const b = await run()
  const strip = (turn) => JSON.stringify({ q: turn.next_question.question, m: turn.next_question.generation_meta.method, d: turn.decision.reason, th: turn.thread, used: turn.follow_ups_used })
  t.eq(strip(a.turn), strip(b.turn), 'repeatable')
  t.eq(a.sim.s.thread.depth, 1, 'frozen inputs worked through')
}

t.section('the stored topic and log stay small and free of what was said')
{
  const sim = await openInterview({ fakes: { analysis: scripted([wantsFollowUp('challenge', ANCHOR_1, FU_1), wantsFollowUp('drill_down', ANCHOR_2, FU_2)]) } })
  await sim.answer(ANSWER); await sim.answer(ANSWER_2)
  const stored = JSON.stringify({ thread: sim.s.thread, log: sim.s.turnLog })
  t.ok(stored.length < 4000, `thread and log are compact (${stored.length} bytes)`)
  t.ok(!stored.includes('idempotency key per settlement'), 'the log holds no part of the candidate\'s answers')
  t.ok(!stored.includes('Walk me through'), 'and no question text')
  const th = normalizeThread(sim.s.thread)
  t.eq(th.anchors.length, 2, 'the thread remembers the two points already probed')
}

t.finish()
