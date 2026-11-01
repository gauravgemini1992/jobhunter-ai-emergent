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

t.finish()
process.exit(process.exitCode || 0)
