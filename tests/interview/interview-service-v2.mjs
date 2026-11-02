// The interview SERVICE on the v2 engine, end to end. This runs the real startSession / evaluateAnswer /
// completeSession / getSession code of services/interview/interview.service.js, with a fake database and a scripted
// model standing in for MongoDB and OpenAI. The engine modules have their own suites; this one pins the wiring
// between the service and the engine, which nothing else covers:
//   - what a new session saves (engine version, seed, dossier, calibration, topic, turn log, follow-up count)
//   - what each answer saves, and that it saves ONLY what the engine returned
//   - what the browser is shown (none of the engine's state)
//   - the `[interview/flow]` log line of every turn: the named reason, and no question or answer text
//   - the kill switch (INTERVIEW_QUESTION_ENGINE=classic), at the start and flipped in the middle of an interview
//   - a model that is down: the session still starts and the interview still moves on
//   - what a finished interview stores (flow_summary), and that completing the report keeps it
//   - a VIDEO interview's greeting and goodbye: composed by the server, kept next to (never inside) the question, the
//     candidate's first name kept off the browser and out of every model prompt, and what the avatar is asked to say
// The database is a JSON round trip on every read and write, so anything that could not survive MongoDB (functions,
// circular references, undefined) fails here rather than in production.
// Needs the "@" alias loader:
//   node --import ./scripts/lib/register-at-alias.mjs tests/interview/interview-service-v2.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { InterviewIntelligenceService } from '../../services/interview/interview.service.js'
import { repos } from '../../repositories/index.js'
import { aiService } from '../../services/ai/ai.service.js'
import { careerIntelligenceService } from '../../services/intelligence/career-intelligence.service.js'
import { notificationsService } from '../../services/notifications/notifications.service.js'
import { getAvatarProvider } from '../../services/interview/avatar/index.js'
import { splitSpeech } from '../../services/interview/avatar/speech-parts.js'
import { ACK_LINES } from '../../services/interview/opening.js'

const t = createSuite('interview-service-v2')
const USER = 'user-1'
const ROLE = 'Senior Backend Engineer'

// ---- the candidate (the career graph the service reads) -----------------------------------------------------------
const PROFILE = {
  full_name: 'Priya Nair', seniority: 'senior', years_experience: 9, industries: ['Fintech'], technologies: ['Java', 'Kafka', 'PostgreSQL', 'Kubernetes'],
  experience: [
    { company: 'ShopKart', title: 'Software Engineer', start: 'Jul 2017', end: 'Feb 2021', bullets: ['Built the order-tracking service used by 2M customers'] },
    { company: 'Finlytics', title: 'Senior Backend Engineer', start: 'Mar 2021', end: 'Present', bullets: ['Cut settlement API p99 latency from 1.8s to 420ms using async batching on Kafka', 'Led the migration of 14 services from VMs to Kubernetes', 'Mentored 4 engineers'] },
  ],
}
const RESUME_TEXT = `Priya Nair
Senior Backend Engineer, Finlytics (Mar 2021 - Present)
- Cut settlement API p99 latency from 1.8s to 420ms using async batching on Kafka
- Led the migration of 14 services from VMs to Kubernetes
- Mentored 4 engineers
Software Engineer, ShopKart (Jul 2017 - Feb 2021)
- Built the order-tracking service used by 2M customers`
careerIntelligenceService.getCareerGraph = async () => ({
  latest_resume: { job_title: ROLE, resume_text: RESUME_TEXT, analysis: {} },
  career_profile: PROFILE,
})

// ---- fake database: every read and write goes through JSON, as it would through BSON ------------------------------
const rows = new Map()
let ids = 0
const clone = (v) => JSON.parse(JSON.stringify(v))
repos.interview = {
  async count() { return 0 },
  async create({ userId, ...data }) {
    const doc = { ...clone(data), id: `sess-${++ids}`, userId, createdAt: 'then', updatedAt: 'then' }
    rows.set(doc.id, JSON.stringify(doc))
    return clone(doc)
  },
  async findById(id, userId) {
    const raw = rows.get(String(id))
    if (!raw) return null
    const doc = JSON.parse(raw)
    return doc.userId === userId ? doc : null
  },
  async update(id, userId, patch) {
    const doc = JSON.parse(rows.get(String(id)))
    if (doc.userId !== userId) throw new Error('not yours')
    const next = { ...doc, ...clone(patch), updatedAt: 'later' }
    rows.set(next.id, JSON.stringify(next))
    return clone(next)
  },
}
repos.activity = { create: async () => ({}) }
notificationsService.push = async () => null
const saved = (id) => repos.interview.findById(id, USER)

// ---- scripted model -----------------------------------------------------------------------------------------------
const QUESTIONS = [
  'You cut settlement API p99 latency from 1.8s to 420ms with async batching on Kafka. Walk me through how you made sure a retry after a broker failure could not post the same settlement twice.',
  'You led the migration of 14 services from VMs to Kubernetes. Which service did you move last, and what made it the hardest to move safely?',
  'The order-tracking service you built served 2M customers. Where did its data model start to strain as traffic grew, and what did you change first?',
  'When a PostgreSQL primary fails over in the middle of a settlement batch, what would you check before you let the consumers resume?',
  'How do you decide when a Kafka consumer group should be split instead of scaled out, and what has that cost you in practice?',
  'Think about the last on-call incident you owned on the payments path. How did you work out what had actually broken before you changed anything?',
]
const ANSWER = 'We added an idempotency key per settlement and a dedupe table in PostgreSQL. I chose the table over a cache because a restart must not forget a key, and I pushed back on using Redis for it.'
const ANSWER_2 = 'If the cache evicted a key under memory pressure we could double-post, and Redis persistence would have meant running another stateful system for one table. I measured it: the dedupe lookups were under 3ms at p99.'
const ANSWER_3 = 'We replayed a day of production traffic against a staging copy and compared the ledger totals to the penny, and the batch finished the same hour every time.'
const FU_1 = 'You chose the table over a cache. What would have had to be true for you to choose the cache instead?'
const ANCHOR_1 = 'a dedupe table in PostgreSQL'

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
const STAR = {
  overall_score: 72, verdict: 'strong',
  star_breakdown: { situation: { score: 70, comment: 'clear' }, task: { score: 70, comment: 'clear' }, action: { score: 75, comment: 'specific' }, result: { score: 65, comment: 'thin' } },
  dimensions: { clarity: { score: 72, comment: 'ok' }, specificity: { score: 75, comment: 'ok' }, impact: { score: 65, comment: 'ok' }, relevance: { score: 80, comment: 'ok' }, communication: { score: 70, comment: 'ok' } },
  strengths: ['specific mechanism'], improvements: ['quantify the result'], improved_answer_outline: '- context\n- action\n- result',
}
const REPORT = {
  readiness_score: 74, readiness_tier: 'good', verdict: 'A solid session.',
  dimensions: { communication: { score: 74, comment: 'ok' } }, estimated_practice_minutes: 20, top_strengths: ['depth'], top_gaps: ['metrics'], coaching_plan: [],
  next_session_recommendation: { type: 'technical', focus_areas: [], difficulty: 'medium' }, confidence_booster: 'Keep going.',
}

const model = {
  calls: [], analyses: [], followUps: [], questions: 0, down: new Set(),
  reset() { this.calls = []; this.analyses = []; this.followUps = []; this.questions = 0; this.down = new Set() },
  async generateJSON(args) {
    this.calls.push(args)
    const system = args.messages?.[0]?.content || ''
    if (this.down.has(args.operation)) throw new Error(`simulated outage of ${args.operation}`)
    if (args.operation === 'interview_evaluation') return STAR
    if (args.operation === 'interview_readiness') return REPORT
    if (args.operation === 'interview_competency_question') return { question: QUESTIONS[this.questions++ % QUESTIONS.length] }
    if (/follow-up writer/i.test(system)) {
      const next = this.followUps.length ? this.followUps.shift() : { follow_up_question: FU_1 }
      if (next instanceof Error) throw next
      return next
    }
    // everything else on the adaptive-question operation is the answer analysis
    if (this.down.has('analysis')) throw new Error('simulated outage of the answer analysis')
    const next = this.analyses.length ? this.analyses.shift() : analysisReply()
    if (next instanceof Error) throw next
    return next
  },
}
aiService.providerFor = () => ({ provider: model, model: 'scripted' })
aiService.provider = () => model

const service = new InterviewIntelligenceService()
const quiet = async (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return await fn() } finally { console.warn = w; console.error = e } }
/** Runs fn and returns its result together with the `[interview/flow]` lines the service logged meanwhile. */
async function withFlowLog(fn) {
  const lines = []
  const realLog = console.log
  console.log = (...a) => { const s = a.map(String).join(' '); if (s.includes('[interview/flow]')) lines.push(s); else realLog(...a) }
  try { const value = await quiet(fn); return { value, lines } } finally { console.log = realLog }
}
const parse = (lines) => lines.map((l) => JSON.parse(l))
const start = (extra = {}) => service.startSession({ userId: USER, type: 'technical', targetRole: ROLE, questionCount: 3, difficulty: 'medium', mode: 'text', ...extra })
const answer = (session, current, text) => service.evaluateAnswer({ userId: USER, sessionId: session, questionId: current, answer: text })
const INTERNAL = ['dossier', 'thread', 'turn_log', 'depth_calibration', 'flow_summary', 'engine_seed', 'memory', 'competency_plan', 'resume_text']
const savedWords = ['dedupe', 'settlement', 'Kafka', 'PostgreSQL', 'Kubernetes', 'idempotency', 'Finlytics', 'ShopKart']
delete process.env.INTERVIEW_QUESTION_ENGINE

// =================================================================================================================
t.section('a v2 session: start')
model.reset()
const run = await withFlowLog(async () => {
  const startedView = await start()
  const first = await saved(startedView.id)
  const lines = {}
  // the whole interview, answer by answer, as the page would drive it
  model.analyses.push(wantsFollowUp('challenge', ANCHOR_1, FU_1))
  lines.r1 = await answer(startedView.id, startedView.current_question.id, ANSWER)
  const s1 = await saved(startedView.id)
  model.analyses.push(analysisReply({ evidence_quality: 'strong', understanding: 'They justified the choice with a measurement.' }))
  lines.r2 = await answer(startedView.id, s1.current_question.id, ANSWER_2)
  const s2 = await saved(startedView.id)
  lines.r3 = await answer(startedView.id, s2.current_question.id, ANSWER_3)
  const s3 = await saved(startedView.id)
  lines.r4 = await answer(startedView.id, s3.current_question.id, ANSWER_3)
  const s4 = await saved(startedView.id)
  return { startedView, first, s1, s2, s3, s4, ...lines }
})
const { startedView, first, s1, s2, s3, s4, r1, r2, r3, r4 } = run.value

t.eq(first.engine_version, 2, 'the session records that it runs on the v2 engine')
t.ok(typeof first.engine_seed === 'string' && first.engine_seed.length === 8, 'it records the seed that makes lead-in choices repeatable')
t.ok(first.dossier && first.dossier.has_data === true && first.dossier.roles.length >= 2, 'it keeps the candidate dossier built from the career graph and résumé')
t.ok(['senior', 'lead'].includes(first.depth_calibration.tier), 'it keeps the depth the questions are pitched at')
t.eq(first.thread.id, first.current_question.id, 'the first question opens the topic')
t.eq(first.current_question.thread_id, first.current_question.id, 'and carries that topic id')
t.eq(first.turn_log.length, 1, 'the turn log starts with one entry')
t.eq([first.turn_log[0].action, first.turn_log[0].reason], ['start', 'opening_question'], 'which is the opening question')
t.eq(first.follow_ups_used, 0, 'no follow-up has been spent yet')
t.eq(first.primary_questions_asked_count, 1, 'one topic has been asked')
t.eq(first.question_count_target, 3, 'the plan has three topics')
t.eq(first.current_question.generation_meta.engine, 'v2', 'the question was written by the v2 engine')
t.eq(first.current_question.generation_meta.method, 'ai', 'and it came from the model, not a fallback')
t.eq(first.current_question.question, QUESTIONS[0], 'the candidate is asked the model\'s question')
t.eq(first.asked_question_texts, [first.current_question.core_question], 'repeats are judged on the question alone')
t.eq(first.status, 'in_progress', 'the interview is in progress')
t.eq(INTERNAL.filter((k) => k in startedView), [], 'the browser is shown none of the engine\'s internal state')
t.eq(startedView.engine_version, 2, 'it may know which engine runs')
t.eq(startedView.current_question.question, QUESTIONS[0], 'it is shown the question')

// =================================================================================================================
t.section('answer 1: a follow-up on the same topic')
t.eq(r1.overall_score, 72, 'the answer is still scored by the separate STAR evaluator')
t.eq(r1.is_complete, false, 'the interview goes on')
t.eq(r1.next_question.is_follow_up, true, 'the next question is a follow-up')
t.eq(r1.next_question.question, FU_1, 'built on what the candidate said')
t.eq(r1.next_question.thread_id, first.current_question.id, 'it stays in the same topic')
t.eq(r1.next_question.generation_meta.method, 'answer_analysis_follow_up', 'it is the follow-up the answer analysis wrote')
t.eq(INTERNAL.filter((k) => k in r1), [], 'the reply to the browser carries none of the engine\'s internal state')
t.eq(s1.answers.length, 1, 'the answer is saved')
t.eq(s1.thread.depth, 1, 'the topic is one follow-up deep')
t.eq(s1.thread.id, first.thread.id, 'still the same topic')
t.eq(s1.follow_ups_used, 1, 'the interview\'s follow-up allowance is spent by one')
t.eq(s1.primary_questions_asked_count, 1, 'a follow-up is not a new topic')
t.eq(s1.current_question.id, r1.next_question.id, 'the saved current question is the one just sent')
t.eq(s1.asked_question_texts, [QUESTIONS[0], FU_1], 'the follow-up is remembered so it is never asked twice')
t.eq(s1.turn_log.length, 2, 'the turn is logged')
t.eq([s1.turn_log[1].action, s1.turn_log[1].reason, s1.turn_log[1].move], ['follow_up', 'follow_up_challenge', 'challenge'], 'with its named reason')
t.eq(s1.turn_log[1].analysis, 'ai', 'and how the answer was understood')

// =================================================================================================================
t.section('answer 2: strong evidence after a follow-up -> the topic breaks, a lead-in rebuilds continuity')
t.eq(r2.is_complete, false, 'the interview goes on')
t.eq(r2.next_question.is_follow_up, false, 'a new topic')
t.eq(r2.next_question.core_question, QUESTIONS[1], 'a new question')
t.ok(r2.next_question.bridge && r2.next_question.question.startsWith(r2.next_question.bridge), 'spoken after a lead-in')
t.eq(r2.next_question.thread_id, r2.next_question.id, 'it opens its own topic')
t.eq([s2.turn_log[2].action, s2.turn_log[2].reason], ['next_question', 'competency_satisfied'], 'the break point is named')
t.eq(s2.turn_log[2].bridge, r2.next_question.bridge_id, 'the lead-in used is recorded')
t.eq(s2.thread.id, r2.next_question.id, 'the saved topic is the new one')
t.eq(s2.thread.depth, 0, 'with no follow-ups yet')
t.eq(s2.primary_questions_asked_count, 2, 'two topics asked')
t.eq(s2.follow_ups_used, 1, 'the allowance is not changed by a new topic')
t.eq(s2.asked_question_texts[s2.asked_question_texts.length - 1], QUESTIONS[1], 'the question alone is remembered, not the lead-in')

// =================================================================================================================
t.section('answers 3 and 4: another break with a different lead-in, then the end')
t.eq(r3.next_question.core_question, QUESTIONS[2], 'the third topic')
t.ok(s3.turn_log[3].bridge && s3.turn_log[3].bridge !== s2.turn_log[2].bridge, 'a different lead-in from the one before')
t.eq(r4.is_complete, true, 'after the third topic the interview is complete')
t.eq(r4.next_question, null, 'with no next question')
t.eq(s4.current_question, null, 'nothing is left to answer')
t.eq(s4.answers.length, 4, 'all four answers are saved')
t.eq([s4.turn_log[4].action, s4.turn_log[4].reason, s4.turn_log[4].thread_break], ['complete', 'question_budget_reached', 'competency_satisfied'], 'it ends because the planned questions were asked, and says how the last topic ended')
t.eq(s4.flow_summary, { turns: 4, follow_ups: 1, topics_closed: 3, breaks: { competency_satisfied: 3 }, ended_by: 'question_budget_reached' }, 'a finished interview keeps its summary')
t.eq(s4.status, 'in_progress', 'finishing the questions does not close the session (the page calls complete next, as before)')
{
  // The STAR scorer judges an answer against the question that was asked, not against the lead-in spoken before it.
  const starPrompts = model.calls.filter((c) => c.operation === 'interview_evaluation').map((c) => c.messages[1].content)
  t.eq(starPrompts.length, 4, 'fixture: one STAR scoring per answer')
  t.ok(starPrompts[2].includes(`QUESTION: ${QUESTIONS[1]}`) && !starPrompts[2].includes(r2.next_question.bridge), 'the answer to a topic that opened with a lead-in is scored against the question alone')
  t.ok(starPrompts[3].includes(`QUESTION: ${QUESTIONS[2]}`) && !starPrompts[3].includes(r3.next_question.bridge), 'and so is the next one')
}

// =================================================================================================================
t.section('the flow log: one line per turn, the named reason, no words from the interview')
const flow = parse(run.lines)
t.eq(flow.length, 5, 'one line for the start and one for each of the four answers')
t.eq(flow[0].msg, '[interview/flow] start', 'the first is the start')
t.eq(flow[0].engine, 'v2', 'it names the engine')
t.eq(flow.slice(1).map((l) => l.reason), ['follow_up_challenge', 'competency_satisfied', 'competency_satisfied', 'question_budget_reached'], 'every turn line names why it went on or moved on')
t.eq(flow[4].interview_complete, true, 'the last says the interview is complete')
t.eq(flow[4].follow_ups_used, 1, 'and how many follow-ups were used')
t.ok(flow.every((l) => l.interview === startedView.id), 'each line names the interview, so one interview\'s lines can be followed together')
t.ok(run.lines.every((l) => savedWords.every((w) => !l.includes(w))), 'no line contains a word of any question or answer')

// =================================================================================================================
t.section('reading the session back and finishing it')
const view = await service.getSession(startedView.id, USER)
t.eq(INTERNAL.filter((k) => k in view), [], 'a re-fetched session hides the engine state as well')
const report = await quiet(() => service.completeSession({ userId: USER, sessionId: startedView.id }))
const done = await saved(startedView.id)
t.eq(report.readiness_score, 74, 'the report is produced')
t.eq(done.status, 'complete', 'the session is closed')
t.eq(done.flow_summary, s4.flow_summary, 'completing keeps the flow summary')

// =================================================================================================================
t.section('a session whose summary was never stored gets one when it is completed')
{
  const id = startedView.id
  const doc = await saved(id)
  const { flow_summary: _dropped, ...rest } = doc
  rows.set(id, JSON.stringify({ ...rest, status: 'in_progress' }))
  await quiet(() => service.completeSession({ userId: USER, sessionId: id }))
  const again = await saved(id)
  t.eq(again.flow_summary, s4.flow_summary, 'it is rebuilt from the turn log')
}

// =================================================================================================================
t.section('kill switch at the start: INTERVIEW_QUESTION_ENGINE=classic')
model.reset()
process.env.INTERVIEW_QUESTION_ENGINE = 'classic'
const classic = await withFlowLog(async () => {
  const view = await start()
  const a = await saved(view.id)
  const reply = await answer(view.id, view.current_question.id, ANSWER)
  const b = await saved(view.id)
  return { view, a, reply, b }
})
delete process.env.INTERVIEW_QUESTION_ENGINE
const kc = classic.value
t.ok(!('engine_version' in kc.a), 'the session does not claim the v2 engine')
t.eq(['dossier', 'thread', 'turn_log', 'depth_calibration', 'engine_seed', 'follow_ups_used'].filter((k) => k in kc.a), [], 'none of the v2 state is saved')
t.ok(typeof kc.a.current_question.question === 'string' && kc.a.current_question.question.length > 0, 'the interview still starts with a question')
t.ok(kc.a.current_question.generation_meta?.engine !== 'v2', 'written by the classic engine')
t.eq(kc.reply.overall_score, 72, 'an answer is still scored')
t.eq(['thread', 'turn_log', 'follow_ups_used'].filter((k) => k in kc.b), [], 'and still no v2 state is saved')
t.eq(classic.lines.length, 0, 'no [interview/flow] lines are logged')

// =================================================================================================================
t.section('kill switch flipped in the middle of an interview')
model.reset()
const mid = await withFlowLog(async () => {
  const view = await start()
  model.analyses.push(wantsFollowUp('challenge', ANCHOR_1, FU_1))
  await answer(view.id, view.current_question.id, ANSWER)
  const a1 = await saved(view.id)
  model.analyses.push(analysisReply({ evidence_quality: 'strong' }))
  await answer(view.id, a1.current_question.id, ANSWER_2)
  const a2 = await saved(view.id)

  // the switch is flipped: the very next answer is processed by the classic engine
  process.env.INTERVIEW_QUESTION_ENGINE = 'classic'
  const mark = model.calls.length
  const classicTurn = await answer(view.id, a2.current_question.id, ANSWER_3)
  const a3 = await saved(view.id)
  const classicCalls = model.calls.slice(mark)
  delete process.env.INTERVIEW_QUESTION_ENGINE

  // and flipped back: the v2 engine picks up a session whose topic it did not write
  const last = await answer(view.id, a3.current_question.id, ANSWER_3)
  const a4 = await saved(view.id)
  return { view, a2, a3, a4, classicTurn, classicCalls, last }
})
delete process.env.INTERVIEW_QUESTION_ENGINE
const m = mid.value
const bridge = m.a2.current_question.bridge
t.ok(bridge && bridge.length > 10, 'fixture: the question being answered has a spoken lead-in')
const analysisCall = m.classicCalls.find((c) => c.operation === 'interview_adaptive_question' && !/follow-up writer/i.test(c.messages[0].content))
t.ok(analysisCall && analysisCall.messages[1].content.includes(m.a2.current_question.core_question), 'the classic engine is given the question that was asked')
t.ok(analysisCall && !analysisCall.messages[1].content.includes(bridge), 'without the lead-in the v2 engine put in front of it')
t.eq(m.a3.turn_log.length, 3, 'the classic turn writes nothing to the v2 log')
t.eq(m.a3.thread, m.a2.thread, 'nor to the saved topic')
t.eq(m.a3.follow_ups_used, m.a2.follow_ups_used, 'nor to the follow-up count')
t.eq(m.a3.answers.length, 3, 'but the answer is saved')
t.ok(m.a3.current_question && m.a3.current_question.id && m.a3.current_question.id !== m.a2.current_question.id, 'the interview moved on, with an id for the next question')
t.eq(m.a3.primary_questions_asked_count, 3, 'the classic engine asked the third topic')
t.eq(m.last.is_complete, true, 'back on v2 the interview is completed by the planned question budget')
t.eq(m.a4.turn_log.length, 4, 'and the v2 log picks up where it left off')
t.eq(m.a4.turn_log[3].reason, 'question_budget_reached', 'with a named reason')
t.ok(parse(mid.lines).every((l) => l.interview === m.view.id), 'the flow lines belong to this interview')
t.eq(parse(mid.lines).filter((l) => l.msg === '[interview/flow] turn').length, 3, 'two v2 turns before the flip and one after; the classic turn logs no flow line')

// =================================================================================================================
t.section('the model is down')
model.reset()
model.down = new Set(['interview_competency_question'])
const down = await withFlowLog(async () => {
  const view = await start()
  const a = await saved(view.id)
  model.down = new Set(['interview_competency_question', 'analysis'])
  const reply = await answer(view.id, view.current_question.id, ANSWER)
  const b = await saved(view.id)
  return { view, a, reply, b }
})
const d = down.value
t.ok(['grounded_fallback', 'template_fallback_after_check'].includes(d.a.current_question.generation_meta.method), 'the session still starts, with a question built without the model')
t.ok(typeof d.a.current_question.question === 'string' && d.a.current_question.question.length > 20, 'a real question')
t.eq(d.a.thread.id, d.a.current_question.id, 'and the topic is open')
t.eq(d.reply.is_complete, false, 'an answer with the analysis down still gets a next question')
t.ok(d.reply.next_question && typeof d.reply.next_question.question === 'string', 'the candidate is never left without one')
t.eq(d.b.turn_log[1].reason, 'analysis_unavailable', 'the log says the answer could not be analysed, instead of calling the topic covered')
t.eq(d.b.turn_log[1].analysis, 'failed', 'with how it failed')
t.eq(d.b.primary_questions_asked_count, 2, 'and moves to the next topic')

// =================================================================================================================
t.section('a session that started before the engine existed')
{
  model.reset()
  const view = (await withFlowLog(() => start())).value
  const doc = await saved(view.id)
  const { engine_version: _v, engine_seed: _s, dossier: _d, depth_calibration: _c, thread: _t, turn_log: _l, follow_ups_used: _f, ...legacy } = doc
  rows.set(doc.id, JSON.stringify(legacy))
  const { lines, value } = await withFlowLog(() => answer(view.id, doc.current_question.id, ANSWER))
  const after = await saved(view.id)
  t.eq(value.overall_score, 72, 'it is scored as before')
  t.eq(['engine_version', 'thread', 'turn_log', 'follow_ups_used', 'dossier'].filter((k) => k in after), [], 'and keeps running on the classic engine, writing no v2 state')
  t.eq(lines.length, 0, 'logging no flow lines')
}

// =================================================================================================================
t.section('a video interview opens with a personal greeting, and the greeting is not part of the question')
delete process.env.INTERVIEW_QUESTION_ENGINE
process.env.INTERVIEW_AVATAR_PROVIDER = 'internal'
// what the avatar is asked to say (the real providers call a paid voice service; this one records instead)
const spoken = []
getAvatarProvider().prepareSpeechAudio = async (args) => { spoken.push(args); return { audioBase64: 'AAAA', format: 'pcm16', sampleRate: 16000 } }
const MODEL_TEXT = () => model.calls.map((c) => JSON.stringify(c.messages)).join('\n')
const v = await withFlowLog(async () => {
  model.reset()
  const view = await start({ mode: 'video' })
  const doc = await saved(view.id)
  return { view, doc, prompts: MODEL_TEXT() }
})
const { view: videoView, doc: videoDoc, prompts: videoPrompts } = v.value
const greeting = videoDoc.current_question.opening
const interviewer = videoDoc.persona.character.displayName.split(' ')[0]
t.ok(greeting && /^opening_\d{4}$/.test(greeting.id) && typeof greeting.text === 'string', 'the first question carries a greeting', JSON.stringify(greeting))
t.ok(greeting.text.includes('Priya') && !greeting.text.includes('Nair'), 'it greets the candidate by first name, from their own profile, and never by surname', greeting.text)
t.ok(greeting.text.includes(interviewer) && greeting.text.includes(ROLE), 'it says who the interviewer is and which role the conversation is for', greeting.text)
t.ok(/\?/.test(greeting.text) === false, 'and asks nothing: the question comes after it', greeting.text)
t.eq(videoDoc.candidate_first_name, 'Priya', 'the session keeps the first name for the goodbye')
t.eq(videoDoc.current_question.question, QUESTIONS[0], 'the question text is exactly what the writer produced: the greeting is not inside it')
t.eq(videoDoc.current_question.core_question, QUESTIONS[0], 'neither is the core question that gets scored')
t.eq(videoDoc.asked_question_texts, [QUESTIONS[0]], 'repeat detection sees the question alone')
t.ok(!/Priya|Nair|opening_/.test(videoPrompts), 'the candidate\'s name is in no prompt a model reads while the interview opens', (videoPrompts.match(/.{40}(Priya|Nair).{40}/) || [''])[0])
t.ok('opening' in videoView.current_question, 'the browser is shown the greeting (it is spoken to them)')
t.ok(!('candidate_first_name' in videoView), 'but is never sent the stored first name')
t.eq(INTERNAL.concat('candidate_first_name').filter((k) => k in videoView), [], 'and none of the engine\'s internal state')
t.ok(v.lines.map((l) => JSON.parse(l)).some((l) => l.msg === '[interview/flow] start' ? l.opening === greeting.id : false) || v.lines.some((l) => l.includes(greeting.id)), 'the start line of the flow log says which greeting was used', v.lines[0])
t.ok(!v.lines.join('\n').match(/Priya|Nair/), 'and that log never carries the name')

{
  const textView = (await withFlowLog(() => start({ mode: 'text' }))).value
  const audioView = (await withFlowLog(() => start({ mode: 'audio' }))).value
  const noMode = (await withFlowLog(() => start({ mode: undefined }))).value
  for (const [label, view] of [['text', textView], ['audio', audioView], ['no mode', noMode]]) {
    const doc = await saved(view.id)
    t.ok(!('opening' in doc.current_question) && !('candidate_first_name' in doc), `a ${label} interview has no greeting and stores no name`)
  }
}
{
  // a profile with no usable name, and no role anywhere: still a complete, correct greeting
  const real = careerIntelligenceService.getCareerGraph
  careerIntelligenceService.getCareerGraph = async () => ({ latest_resume: { resume_text: RESUME_TEXT, analysis: {} }, career_profile: { ...PROFILE, full_name: 'Admin', name: null } })
  try {
    const doc = await saved((await withFlowLog(() => start({ mode: 'video', targetRole: undefined }))).value.id)
    t.eq(doc.candidate_first_name, null, 'a placeholder name is not used')
    t.ok(doc.current_question.opening.text.length > 40 && !/Admin|undefined|null|the the|target role/i.test(doc.current_question.opening.text), 'the greeting is still complete, with no name and no made-up role', doc.current_question.opening.text)
    careerIntelligenceService.getCareerGraph = async () => ({ latest_resume: { job_title: ROLE, resume_text: RESUME_TEXT, analysis: { full_name: 'Dr. Meera Iyer' } }, career_profile: { ...PROFILE, full_name: null } })
    const fromAnalysis = await saved((await withFlowLog(() => start({ mode: 'video' }))).value.id)
    t.eq(fromAnalysis.candidate_first_name, 'Meera', 'the name is also read from the résumé analysis when the profile has none, without the title')
  } finally { careerIntelligenceService.getCareerGraph = real }
}

// =================================================================================================================
t.section('what the avatar is asked to say: the greeting with the first question, the question alone after that')
{
  const say = async (extra = {}) => { spoken.length = 0; await service.prepareAvatarSpeech({ userId: USER, sessionId: videoDoc.id, ...extra }); return spoken[0] }
  const first = await say()
  t.eq(first.text, `${greeting.text} ${QUESTIONS[0]}`, 'the first question is spoken after the greeting, in one go')
  t.ok(/welcoming/i.test(first.instructions), 'in the welcoming tone of an opening')
  t.eq(first.userId, USER, 'for this user')
  t.eq((await say({ repeat: true })).text, QUESTIONS[0], 'asking to hear it again says the question alone')
  t.eq((await say({ repeat: false })).text, `${greeting.text} ${QUESTIONS[0]}`, 'and anything but a clear request to repeat keeps the greeting')
  t.eq((await say({ kind: 'dance' })).text, `${greeting.text} ${QUESTIONS[0]}`, 'an unknown kind is just the question')
  spoken.length = 0
  const early = await service.prepareAvatarSpeech({ userId: USER, sessionId: videoDoc.id, kind: 'closing' }).catch((e) => e)
  t.eq(early.code, 'avatar-no-closing', 'the goodbye cannot be requested while the interview is going on', String(early.message))
  t.eq(spoken.length, 0, 'and nothing is spoken for the attempt')

  // the interview goes on: the next question is spoken alone
  model.analyses.push(wantsFollowUp('challenge', ANCHOR_1, FU_1))
  const afterOne = (await withFlowLog(() => answer(videoDoc.id, videoDoc.current_question.id, ANSWER))).value
  const next = await saved(videoDoc.id)
  t.ok(!('opening' in next.current_question), 'the follow-up carries no greeting')
  spoken.length = 0
  await service.prepareAvatarSpeech({ userId: USER, sessionId: videoDoc.id })
  t.eq(spoken[0].text, next.current_question.question, 'so a later question is spoken alone')
  t.ok(!/welcoming/i.test(spoken[0].instructions), 'in the tone for that moment of the interview, not the opening one')
  t.eq(afterOne.is_complete, false, 'and the interview goes on')
  spoken.length = 0
  const midway = await service.prepareAvatarSpeech({ userId: USER, sessionId: videoDoc.id, kind: 'closing' }).catch((e) => e)
  t.eq([midway.code, spoken.length], ['avatar-no-closing', 0], 'an answer has been given but a question is still open: still no goodbye')

  // the end: answer until the engine says it is over
  let state = next
  let guard = 0
  while (state.current_question && guard++ < 12) {
    model.analyses.push(analysisReply({ evidence_quality: 'strong' }))
    await withFlowLog(() => answer(videoDoc.id, state.current_question.id, ANSWER_3))
    state = await saved(videoDoc.id)
  }
  t.eq(state.current_question, null, 'the interview runs out of questions')
  spoken.length = 0
  await service.prepareAvatarSpeech({ userId: USER, sessionId: videoDoc.id, kind: 'closing' })
  const bye = spoken[0]
  t.ok(bye && bye.text.includes('Priya') && !bye.text.includes('Nair') && /feedback/i.test(bye.text), 'now the interviewer says goodbye, to the candidate by first name, and says the feedback is coming', bye?.text)
  t.ok(!/score|percent|%|ready|readiness|well done|great job|excellent|impressive|passed|failed/i.test(bye.text), 'without judging the interview or stating a result', bye.text)
  t.ok(/wrapping up a good conversation/.test(bye.instructions) && /never sound like you are announcing a result/i.test(bye.instructions), 'in the voice of a goodbye, warm and not announcing anything')
  t.eq(bye.voice, spoken[0].voice, 'in the interviewer\'s own voice')
  t.ok(!/welcoming/i.test(bye.instructions), 'and not in the tone of an opening')
  spoken.length = 0
  const none = await service.prepareAvatarSpeech({ userId: USER, sessionId: videoDoc.id }).catch((e) => e)
  t.eq([none.code, spoken.length], ['avatar-no-question', 0], 'there is no current question to speak any more, so nothing is said')
}
{
  // a goodbye needs a conversation to say goodbye to
  const fresh = (await withFlowLog(() => start({ mode: 'video' }))).value
  const err = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, kind: 'closing' }).catch((e) => e)
  t.eq(err.code, 'avatar-no-closing', 'no goodbye before any answer')
  // and a session with nothing left to ask but nothing answered either (a broken state) is not a finished interview
  rows.set(fresh.id, JSON.stringify({ ...(await saved(fresh.id)), current_question: null, answers: [] }))
  const hollow = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, kind: 'closing' }).catch((e) => e)
  t.eq(hollow.code, 'avatar-no-closing', 'even when no question is open, there is no goodbye without a single answer')
  // only a video interview has a live interviewer: a text or voice interview is never spoken for (that would only spend
  // text-to-speech on a candidate who is not looking at anybody), whatever the page or anyone else asks for
  for (const [label, extra] of [['text', { mode: 'text' }], ['voice', { mode: 'audio' }], ['no-mode', { mode: undefined }]]) {
    const other = (await withFlowLog(() => start(extra))).value
    spoken.length = 0
    const codes = []
    for (const kind of ['question', 'ack', 'closing']) {
      codes.push((await service.prepareAvatarSpeech({ userId: USER, sessionId: other.id, kind }).catch((e) => e)).code)
    }
    t.eq(codes, ['avatar-not-video', 'avatar-not-video', 'avatar-not-video'], `a ${label} interview is refused every kind of speech, with its own code`)
    const partErr = await service.prepareAvatarSpeech({ userId: USER, sessionId: other.id, part: 0 }).catch((e) => e)
    t.eq([partErr.code, spoken.length], ['avatar-not-video', 0], `also when a part is asked for, and no speech is made for the ${label} interview`)
  }
}
{
  // the speech belongs to its owner only
  const err = await service.prepareAvatarSpeech({ userId: 'someone-else', sessionId: videoDoc.id }).catch((e) => e)
  t.eq(String(err.message), 'Session not found', 'another user cannot have this interview spoken')
}

// =================================================================================================================
t.section('speech is made only for a video interview that is still running (and can show its interviewer)')
{
  const fresh = (await withFlowLog(() => start({ mode: 'video' }))).value
  const open = await saved(fresh.id)
  const setState = async (patch) => { rows.set(fresh.id, JSON.stringify({ ...(await saved(fresh.id)), ...patch })) }
  const ask = async (extra = {}) => {
    spoken.length = 0
    const out = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, ...extra }).catch((e) => e)
    return { code: out?.code, made: spoken.length }
  }
  const ONE_ANSWER = [{ questionId: open.current_question.id, answer: ANSWER, evaluation: { verdict: 'strong', overall_score: 80 } }]

  // running: everything is spoken
  t.eq(await ask(), { code: undefined, made: 1 }, 'a running video interview has its question spoken')
  t.eq(await ask({ kind: 'ack' }), { code: undefined, made: 1 }, 'and the quick acknowledgement')
  t.eq(await ask({ kind: 'bridge' }), { code: 'avatar-no-kind', made: 0 }, 'but there is no "give me just a moment" any more: an old page that still asks for one gets a refusal and no speech is made')

  // over (the report is stored): a straggling request from a page that was slow to close is refused, and costs nothing
  for (const status of ['complete', 'completed']) {
    await setState({ status })
    for (const kind of ['question', 'ack']) {
      t.eq(await ask({ kind }), { code: 'avatar-not-running', made: 0 }, `a ${status} interview is refused its ${kind}, and no speech is made`)
    }
    t.eq((await ask({ part: 0 })).code, 'avatar-not-running', `also by part, once the interview is ${status}`)
  }
  // ...except the goodbye, which is asked for a moment before the report is stored, so it may arrive just after
  await setState({ status: 'complete', current_question: null, answers: ONE_ANSWER })
  t.eq(await ask({ kind: 'closing' }), { code: undefined, made: 1 }, 'the goodbye may still arrive just after the interview was marked complete')
  await setState({ status: 'completed' })
  t.eq(await ask({ kind: 'closing' }), { code: undefined, made: 1 }, 'whichever way "complete" is spelled')
  // one that was given up on has no goodbye either
  await setState({ status: 'abandoned' })
  for (const kind of ['question', 'ack', 'closing']) {
    t.eq(await ask({ kind }), { code: 'avatar-not-running', made: 0 }, `an abandoned interview is refused its ${kind}`)
  }
  // and the goodbye of an interview that is still running but not finished is still the engine's call, not this guard's
  await setState({ status: 'in_progress', current_question: open.current_question, answers: [] })
  t.eq(await ask({ kind: 'closing' }), { code: 'avatar-no-closing', made: 0 }, 'a goodbye before the end keeps its own refusal')

  // a picture service that is switched off (or out of minutes) means nobody can see an interviewer: nothing is spoken
  const was = process.env.INTERVIEW_AVATAR_PROVIDER
  process.env.INTERVIEW_AVATAR_PROVIDER = 'none'
  try {
    for (const kind of ['question', 'ack']) {
      t.eq(await ask({ kind }), { code: 'avatar-unavailable', made: 0 }, `with the live interviewer switched off, ${kind} speech is refused`)
    }
  } finally { process.env.INTERVIEW_AVATAR_PROVIDER = was }
  t.eq(await ask(), { code: undefined, made: 1 }, '(and it works again when it is switched back on)')
}

// =================================================================================================================
t.section('the quick acknowledgement, speech in short parts, and speech made ahead of time')
{
  const fresh = (await withFlowLog(() => start({ mode: 'video' }))).value
  const doc0 = await saved(fresh.id)
  const asked = async (extra = {}) => { spoken.length = 0; const out = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, ...extra }); return { out, said: spoken[0], count: spoken.length } }
  const candidateFirst = doc0.candidate_first_name

  // ---- the acknowledgement: fixed lines from the server, never about the answer ----
  const ack1 = await asked({ kind: 'ack' })
  t.ok(ACK_LINES.default.includes(ack1.said.text), 'the acknowledgement is one of the server\'s own fixed lines', ack1.said.text)
  t.ok(/acknowledgement/i.test(ack1.said.instructions) && !/welcoming/i.test(ack1.said.instructions), 'delivered as a light, quiet acknowledgement, not as an opening', ack1.said.instructions)
  t.eq(ack1.said.voice, (await asked()).said.voice, 'in the interviewer\'s own voice, the same one that asks the questions')
  t.ok(!ack1.said.text.includes(candidateFirst) && !/\?/.test(ack1.said.text), 'it does not use the candidate\'s name and asks nothing', ack1.said.text)
  // the bank is chosen by a closed word that describes the SHAPE of the answer; anything else is the plain bank
  const longAck = await asked({ kind: 'ack', ackKind: 'long' })
  t.ok(ACK_LINES.long.includes(longAck.said.text), 'a long answer gets a line from the longer bank', longAck.said.text)
  const unsureAck = await asked({ kind: 'ack', ackKind: 'unsure' })
  t.ok(ACK_LINES.unsure.includes(unsureAck.said.text), 'an uncertain one a line from the kinder bank', unsureAck.said.text)
  for (const odd of ['default', 'bridge', 'LONG', 'angry', '', null, 7, {}, '__proto__']) {
    t.ok(ACK_LINES.default.includes((await asked({ kind: 'ack', ackKind: odd })).said.text), `ackKind ${JSON.stringify(odd)} is the plain bank`)
  }
  t.eq(longAck.said.voice, ack1.said.voice, 'every bank is in the interviewer\'s own voice')
  t.ok(/acknowledgement/i.test(longAck.said.instructions) && /acknowledgement/i.test(unsureAck.said.instructions), 'and delivered the same quiet way')
  const noKind = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, kind: 'bridge' }).catch((e) => e)
  t.eq(noKind.code, 'avatar-no-kind', 'a kind that does not exist is refused, never read as the question')
  t.eq(ack1.out.part, undefined, 'asking without a part gives the whole line, exactly as before')
  const ackP = await asked({ kind: 'ack', part: 0 })
  t.eq([ackP.out.part, ackP.out.parts, ackP.out.kind], [0, 1, 'ack'], 'a short line is a single part')
  const sameAgain = await asked({ kind: 'ack' })
  t.eq(sameAgain.said.text, ack1.said.text, 'the same turn gets the same line (so a repeated request or a line made ahead is the same words)')
  // an acknowledgement is not tied to a question and never needs one
  t.eq((await asked({ kind: 'ack', qid: 'does-not-matter' })).said.text, ack1.said.text, 'it does not depend on which question is open')

  // ---- the question in parts ----
  const parts = splitSpeech(`${doc0.current_question.opening.text} ${doc0.current_question.question}`)
  t.ok(parts.length >= 2, 'the greeting and the first question are long enough to be said in more than one part', String(parts.length))
  const heard = []
  for (let i = 0; i < parts.length; i += 1) {
    const r = await asked({ part: i, qid: doc0.current_question.id })
    heard.push(r.said.text)
    t.eq([r.out.part, r.out.parts, r.out.kind, r.count], [i, parts.length, 'question', 1], `part ${i + 1} of ${parts.length}: one speech request, labelled with its place`)
  }
  t.eq(heard, parts, 'each part is exactly the words of that part')
  t.eq(heard.join(' '), `${doc0.current_question.opening.text} ${doc0.current_question.question}`, 'and together they are exactly the greeting and the question, nothing added or lost')
  t.ok(heard[0].length <= 150, 'the first part is short, so the interviewer starts speaking sooner', String(heard[0].length))
  for (const bad of [parts.length, 99, -1, 1.5, '0', NaN]) {
    const err = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, part: bad }).catch((e) => e)
    t.eq(err.code, 'avatar-no-part', `part ${String(bad)} does not exist and is refused with its own code`)
  }
  // asking to hear the question again says the question alone (the greeting is not repeated), in parts if it is long
  const repeatPlan = splitSpeech(doc0.current_question.question)
  const repeatHeard = []
  for (let i = 0; i < repeatPlan.length; i += 1) {
    const r = await asked({ repeat: true, part: i, qid: doc0.current_question.id })
    repeatHeard.push(r.said.text)
    t.eq([r.out.part, r.out.parts], [i, repeatPlan.length], `repeat, part ${i + 1} of ${repeatPlan.length}`)
  }
  t.eq(repeatHeard.join(' '), doc0.current_question.question, 'asking to hear the question again says the question alone, without the greeting')

  // ---- a request that is out of date ----
  const stale = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, part: 0, qid: 'an-older-question' }).catch((e) => e)
  t.eq(stale.code, 'avatar-stale', 'a request for a question that is no longer the open one is refused')
  spoken.length = 0
  await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, part: 0, qid: 'an-older-question' }).catch(() => {})
  t.eq(spoken.length, 0, 'and no speech is made for it')

  // ---- speech made ahead of time ----
  const realMode = process.env.INTERVIEW_AVATAR_PROVIDER
  const realKey = process.env.SIMLI_API_KEY
  process.env.INTERVIEW_AVATAR_PROVIDER = 'simli'
  process.env.SIMLI_API_KEY = 'test-key-for-warming'
  try {
    const simli = getAvatarProvider()
    t.eq(simli.providerName, 'simli', '(the photoreal provider is in use for this part)')
    const warmed = []
    const requested = []
    simli.warmSpeechAudio = (args) => { warmed.push(args) }
    simli.prepareSpeechAudio = async (args) => { requested.push(args); return { audioBase64: 'AAAA', format: 'pcm_s16le', sampleRate: 16000, channels: 1, durationMs: 1 } }
    const keyOf = (a) => `${a.voice}|${a.instructions}|${a.text}`
    const stored = await saved(fresh.id)

    service.warmAvatarSpeech(stored, USER)
    const questionParts = splitSpeech(`${stored.current_question.opening.text} ${stored.current_question.question}`)
    t.eq(warmed.length, questionParts.length + 1, 'a new video interview has every part of the greeting and first question made ahead, plus the plain acknowledgement', String(warmed.length))
    t.eq(warmed.filter((a) => a.lasting === true).length, 1, 'and only that fixed line is marked to be kept for hours')
    // The page will later ask for exactly these; a line made ahead is only useful if it is the same words in the same voice.
    for (let i = 0; i < questionParts.length; i += 1) await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, part: i, qid: stored.current_question.id })
    await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, kind: 'ack', part: 0 })
    t.eq(requested.filter((a) => a.lasting === true).length, 1, 'the page\'s request for the acknowledgement is also marked to be kept for hours (and the questions\' are not)')
    t.eq(new Set(warmed.map(keyOf)).size, warmed.length, 'none of them is made twice')
    t.eq(warmed.map(keyOf).sort(), requested.map(keyOf).sort(), 'and each is exactly what the page asks for later: same words, same voice, same delivery')
    t.ok(warmed.every((a) => a.userId === USER), 'attributed to the candidate for usage logging')

    // which lines are made ahead can be limited
    for (const [label, kinds, expected] of [
      ['only the question', ['question'], questionParts],
      ['only the acknowledgement', ['ack'], [service._spokenPlan(stored, { kind: 'ack' }).text]],
      ['the old "give me just a moment"', ['bridge'], []],
      ['nothing at all', [], []],
      ['a line that does not exist', ['dance'], []],
    ]) {
      warmed.length = 0
      service.warmAvatarSpeech(stored, USER, { kinds })
      t.eq(warmed.map((a) => a.text), expected, `asked for ${label}, that is all that is made`)
    }
    warmed.length = 0
    service.warmAvatarSpeech(stored, USER, {})
    t.eq(warmed.length, questionParts.length + 1, 'with no limit given, everything is made ahead, as before')
    {
      // ...and starting a video interview asks for the question and the plain acknowledgement
      const realWarmAtStart = service.warmAvatarSpeech
      const startCalls = []
      service.warmAvatarSpeech = function (...args) { startCalls.push(args); return realWarmAtStart.apply(this, args) }
      warmed.length = 0
      let begun
      try { begun = (await withFlowLog(() => start({ mode: 'video' }))).value } finally { service.warmAvatarSpeech = realWarmAtStart }
      const begunDoc = await saved(begun.id)
      const begunParts = splitSpeech(`${begunDoc.current_question.opening.text} ${begunDoc.current_question.question}`)
      t.eq(startCalls.length, 1, 'starting a video interview starts the speech once')
      t.eq(startCalls[0][2], { kinds: ['question', 'ack'] }, 'for the question and the plain acknowledgement')
      t.eq(warmed.map((a) => a.text), [...begunParts, service._spokenPlan(begunDoc, { kind: 'ack' }).text], 'so the greeting and the first question are made ahead in the parts the page asks for, and the first "mm-hm, thank you" with them')
    }

    // the cases where nothing is made ahead
    for (const [label, session] of [
      ['a text interview', { ...stored, mode: 'text' }],
      ['a voice interview', { ...stored, mode: 'audio' }],
      ['a session with no interviewer', { ...stored, persona: {} }],
      ['no session', null],
    ]) {
      warmed.length = 0
      service.warmAvatarSpeech(session, USER)
      t.eq(warmed.length, 0, `${label}: nothing is made ahead (nobody would hear it)`)
    }
    process.env.INTERVIEW_AVATAR_PROVIDER = 'none'
    warmed.length = 0
    service.warmAvatarSpeech(stored, USER)
    t.eq(warmed.length, 0, 'with the photoreal interviewer switched off, nothing is made ahead')
    process.env.INTERVIEW_AVATAR_PROVIDER = 'simli'

    // the picture service knows its monthly allowance is used up: the page is not offered the interviewer, so nobody would hear
    // the speech either, and none is made for it (neither on request nor ahead of time)
    {
      simli.blockedReason = () => 'monthly_cap'
      try {
        requested.length = 0
        warmed.length = 0
        const blockedAsk = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id }).catch((e) => e)
        service.warmAvatarSpeech(stored, USER)
        t.eq([blockedAsk.code, blockedAsk.reason, requested.length, warmed.length], ['avatar-unavailable', 'monthly_cap', 0, 0], 'with the monthly allowance used up, no speech is asked for or made ahead, and the reason is passed on')
      } finally { delete simli.blockedReason }
      const again = await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, part: 0, qid: stored.current_question.id }).catch((e) => e)
      t.ok(!again.code, '(and speech works again as soon as the allowance does)', String(again.code))
      requested.length = 0
    }

    // a finished interview has a goodbye to make ahead, and nothing else
    warmed.length = 0
    const finished = { ...stored, current_question: null, answers: [{ questionId: 'q', answer: 'a', evaluation: { verdict: 'strong', overall_score: 80 } }] }
    service.warmAvatarSpeech(finished, USER)
    const goodbye = warmed.map((a) => a.text).join(' ')
    t.ok(warmed.length >= 1 && warmed.length <= 3, 'a finished interview has just its goodbye made ahead', String(warmed.length))
    t.ok(goodbye.includes(candidateFirst) && /feedback/i.test(goodbye), 'and it is the goodbye', goodbye)
    t.eq(warmed.map((a) => a.text), splitSpeech(service._spokenPlan(finished, { kind: 'closing' }).text), 'made in exactly the parts the page will ask for (the same cut as a part request gets)')

    // the next question after an answer is made ahead from the stored state, with the tone for that moment
    warmed.length = 0
    const realWarm = service.warmAvatarSpeech
    const warmCalls = []
    service.warmAvatarSpeech = function (session, userId) { warmCalls.push({ session, userId }); return realWarm.call(this, session, userId) }
    simli.warmSpeechAudio = (args) => { warmed.push(args) }
    model.analyses.push(analysisReply({ evidence_quality: 'strong' }))
    const reply = (await withFlowLog(() => answer(fresh.id, stored.current_question.id, ANSWER))).value
    service.warmAvatarSpeech = realWarm
    const afterAnswer = await saved(fresh.id)
    t.eq(warmCalls.length, 1, 'answering a question starts the next one\'s speech once')
    t.eq([warmCalls[0].userId, warmCalls[0].session.current_question?.id], [USER, afterAnswer.current_question.id], 'for the question that is now open')
    t.ok(warmed.some((a) => a.text.includes(afterAnswer.current_question.question.slice(0, 40))), 'the next question\'s words are among them', warmed.map((a) => a.text.slice(0, 40)).join(' | '))
    requested.length = 0
    const nextParts = splitSpeech(afterAnswer.current_question.question)
    for (let i = 0; i < nextParts.length; i += 1) await service.prepareAvatarSpeech({ userId: USER, sessionId: fresh.id, part: i, qid: afterAnswer.current_question.id })
    t.ok(nextParts.every((p) => warmed.some((a) => a.text === p && requested.some((r) => keyOf(r) === keyOf(a)))), 'and are the same words in the same voice and tone the page then asks for')
    t.ok(reply.next_question || reply.is_complete, '(the answer itself was handled normally)')

    // making speech ahead is an extra: if it breaks, the turn does not
    simli.warmSpeechAudio = () => { throw new Error('simulated failure') }
    let threw = false
    try { service.warmAvatarSpeech(stored, USER) } catch { threw = true }
    t.eq(threw, false, 'a failure while making speech ahead never reaches the interview')
  } finally {
    if (realMode === undefined) delete process.env.INTERVIEW_AVATAR_PROVIDER; else process.env.INTERVIEW_AVATAR_PROVIDER = realMode
    if (realKey === undefined) delete process.env.SIMLI_API_KEY; else process.env.SIMLI_API_KEY = realKey
  }
}
delete process.env.INTERVIEW_AVATAR_PROVIDER

t.finish()
process.exit(process.exitCode || 0)
