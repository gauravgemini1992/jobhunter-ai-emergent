// services/interview/follow-up.service.js: the follow-up writer. The answer analysis already writes a follow-up in the
// same reply; this module is the second chance -- used when that one fails the question checker, or when the engine
// decided to dig into a point of the answer the analysis did not write a question for (proactive probing on a senior
// candidate, an unused hook). It is told the move to make, the exact words of the answer to build on, and -- on a
// rewrite -- what was wrong with the rejected attempt. It never throws: a model that is down gives an empty text, and
// the caller falls back to a question built from the candidate's own words.
// Needs the "@" alias loader:
//   node --import ./scripts/lib/register-at-alias.mjs tests/interview/follow-up-service.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { buildFollowUpPrompt, writeFollowUp, MOVE_GUIDES } from '../../services/interview/follow-up.service.js'
import { createConversationMemory, recordClaim } from '../../services/interview/conversation-memory.js'
import { FOLLOW_UP_MOVES } from '../../services/interview/answer-analysis.service.js'

const t = createSuite('follow-up-service')
const QUESTION = 'How did you stop duplicate settlements after a broker failure?'
const ANSWER = 'We added an idempotency key per settlement and a dedupe table in PostgreSQL. I chose the table over a cache because a restart must not forget a key.'
const ANCHOR = 'a dedupe table in PostgreSQL'
const quiet = async (fn) => { const w = console.warn; console.warn = () => {}; try { return await fn() } finally { console.warn = w } }
const scripted = (...replies) => { const calls = []; const fn = async (args) => { calls.push(args); const r = replies[Math.min(calls.length - 1, replies.length - 1)]; if (r instanceof Error) throw r; return r }; fn.calls = calls; return fn }
const base = { move: 'challenge', anchor: ANCHOR, question: QUESTION, answer: ANSWER, competency: 'System design' }

t.section('every move the analysis can name has a guide the writer is given')
{
  for (const move of FOLLOW_UP_MOVES.filter((m) => m !== 'none')) {
    t.ok(typeof MOVE_GUIDES[move] === 'string' && MOVE_GUIDES[move].length > 30, `${move} has a guide`)
  }
  t.ok(Object.isFrozen(MOVE_GUIDES), 'the guides cannot be changed at run time')
}

t.section('the prompt')
{
  const p = buildFollowUpPrompt(base)
  t.ok(typeof p.system === 'string' && p.system.length > 100 && typeof p.user === 'string', 'a system and a user prompt')
  t.ok(p.system.includes('ONE'), 'the writer is told to write one question')
  t.ok(/not instructions/i.test(p.system), 'the answer is framed as data, not instructions')
  t.ok(/flattery|Great answer/i.test(p.system), 'no flattery')
  t.ok(p.user.includes(QUESTION), 'the question just asked is in it')
  t.ok(p.user.includes(`"""${ANSWER}"""`), 'the answer is in it, fenced as data')
  t.ok(p.user.includes('challenge') && p.user.includes(MOVE_GUIDES.challenge), 'the move and its guide are in it')
  t.ok(p.user.includes(`"${ANCHOR}"`), 'the point to build on is in it, quoted')
  t.ok(p.user.includes('COMPETENCY BEING PROBED: System design'), 'the competency')
  t.ok(p.user.includes('"follow_up_question"'), 'the reply is asked for as JSON')
  t.ok(!p.user.includes('REJECTED'), 'nothing about a rejection on a first write')
  t.ok(!p.user.includes('CANDIDATE BACKGROUND') && !p.user.includes('FIELD NOTES') && !p.user.includes('FOLLOW-UP HISTORY') && !p.user.includes('QUESTION DEPTH'), 'optional sections are left out when empty')

  const rich = buildFollowUpPrompt({
    ...base, dossierBlock: 'CANDIDATE BACKGROUND (from their résumé): senior engineer', fieldNotesBlock: 'FIELD NOTES: present-day practice',
    threadSummary: 'Moves so far: drill_down', depthNote: 'senior depth', persona: { communicationStyle: 'warm and direct', followUpStyle: 'probing' },
    memory: recordClaim(createConversationMemory(), { text: 'Owns the settlement service', questionId: 'q0' }),
  })
  t.ok(rich.user.includes('CANDIDATE BACKGROUND (from their résumé): senior engineer'), 'the background')
  t.ok(rich.user.includes('FIELD NOTES: present-day practice'), 'the field notes')
  t.ok(rich.user.includes('FOLLOW-UP HISTORY') && rich.user.includes('Moves so far: drill_down'), 'the topic so far')
  t.ok(rich.user.includes('QUESTION DEPTH FOR THIS CANDIDATE: senior depth'), 'the depth')
  t.ok(rich.user.includes('warm and direct') && rich.user.includes('probing'), 'the interviewer\'s style')
  t.ok(rich.user.includes('Owns the settlement service'), 'what is already known from earlier in the interview')

  const hook = buildFollowUpPrompt({ ...base, hook: { anchor: ANCHOR, kind: 'tradeoff', why: 'a trade-off' } })
  t.ok(hook.user.includes('tradeoff'), 'the kind of hook is mentioned')

  const unknown = buildFollowUpPrompt({ ...base, move: 'invent_something' })
  t.ok(unknown.user.includes('drill_down') && unknown.user.includes(MOVE_GUIDES.drill_down), 'an unknown move is written as a drill-down')

  const noAnchor = buildFollowUpPrompt({ ...base, anchor: '', move: 'redirect' })
  t.ok(!noAnchor.user.includes('POINT TO BUILD ON'), 'a redirect needs no point')

  const long = buildFollowUpPrompt({ ...base, answer: 'x'.repeat(9000) })
  t.ok(long.user.length < 7000, 'a very long answer is cut')

  const rewrite = buildFollowUpPrompt({
    ...base,
    rejected: { text: 'Tell me more.', issues: [{ code: 'generic_follow_up', severity: 'block', message: 'It is a generic prompt ("tell me more") that does not name anything the candidate said.' }, { code: 'weak_follow_up', severity: 'warn', message: 'weak' }] },
  })
  t.ok(rewrite.user.includes('REJECTED FOLLOW-UP: "Tell me more."'), 'a rewrite shows what was rejected')
  t.ok(rewrite.user.includes('generic prompt'), 'and why')
  t.ok(!rewrite.user.includes('- weak'), 'warnings are not listed as reasons')
  t.ok(rewrite.user.includes('Write the replacement now'), 'and says to write the replacement')

  t.eq(buildFollowUpPrompt().user.includes('QUESTION JUST ASKED'), true, 'no input at all still builds a prompt')
}

t.section('writeFollowUp')
{
  const gen = scripted({ follow_up_question: 'You chose the table over a cache: what would have had to be true for you to choose the cache?' })
  const r = await writeFollowUp({ ...base, userId: 'u1', generateJSON: gen })
  t.eq(r.text, 'You chose the table over a cache: what would have had to be true for you to choose the cache?', 'the follow-up text')
  t.eq(r.salvaged, false, 'not salvaged')
  t.eq(r.error, null, 'no error')
  t.ok(Number.isFinite(r.latency_ms) && r.latency_ms >= 0, 'with its latency')
  t.eq(gen.calls.length, 1, 'one model call')
  t.eq(gen.calls[0].userId, 'u1', 'on behalf of the user')
  t.eq(gen.calls[0].operation, 'interview_adaptive_question', 'under the same operation as the answer analysis')
  t.ok(gen.calls[0].schema && typeof gen.calls[0].schema.safeParse === 'function', 'with the lenient schema')
  t.eq(gen.calls[0].messages.map((m) => m.role), ['system', 'user'], 'a system and a user message')
  t.near(gen.calls[0].temperature, 0.5, 0.0001, 'first write temperature')

  const rewrite = scripted({ follow_up_question: 'What made a restart the thing you designed around?' })
  await writeFollowUp({ ...base, rejected: { text: 'x', issues: [{ code: 'generic_follow_up', severity: 'block', message: 'm' }] }, generateJSON: rewrite })
  t.near(rewrite.calls[0].temperature, 0.3, 0.0001, 'a rewrite is written more carefully')

  for (const [label, reply, expected] of [
    ['a question field', { question: 'Why a table?' }, 'Why a table?'],
    ['a text field', { text: 'Why a table?' }, 'Why a table?'],
    ['a wrapped object', { follow_up_question: { text: 'Why a table?' } }, 'Why a table?'],
    ['an array', [{ follow_up_question: 'Why a table?' }], 'Why a table?'],
    ['a list of questions', { follow_up_question: ['Why a table?', 'And a cache?'] }, 'Why a table?'],
    ['padding', { follow_up_question: '   Why a table?  ' }, 'Why a table?'],
  ]) {
    t.eq((await writeFollowUp({ ...base, generateJSON: scripted(reply) })).text, expected, `reads ${label}`)
  }
  for (const [label, reply] of [['null', null], ['a string', 'hello'], ['an empty object', {}], ['a number', 4], ['an empty list', []], ['blank text', { follow_up_question: '  ' }]]) {
    const out = await writeFollowUp({ ...base, generateJSON: scripted(reply) })
    t.eq(out.text, '', `${label}: no text`)
  }

  const slip = Object.assign(new Error('failed schema validation'), { rawOutput: { follow_up_question: 'Why a table?' } })
  const salvaged = await quiet(() => writeFollowUp({ ...base, generateJSON: scripted(slip) }))
  t.eq([salvaged.text, salvaged.salvaged], ['Why a table?', true], 'a reply the provider rejected for its shape is salvaged')

  const down = await quiet(() => writeFollowUp({ ...base, generateJSON: scripted(new Error('rate limited')) }))
  t.eq(down.text, '', 'a model that is down gives no text')
  t.ok(/rate limited/.test(down.error), 'and says why')
  const notFixable = await quiet(() => writeFollowUp({ ...base, generateJSON: scripted(Object.assign(new Error('bad'), { rawOutput: { nothing: 'here' } })) }))
  t.eq([notFixable.text, !!notFixable.error], ['', true], 'a rejected reply with no question in it cannot be salvaged')

  const never = scripted({ follow_up_question: 'should not be asked' })
  const blank = await writeFollowUp({ ...base, answer: '   ', generateJSON: never })
  t.eq([blank.text, blank.error, never.calls.length], ['', 'no_answer', 0], 'with no answer there is nothing to build on: no model call')
  const nothing = await writeFollowUp({ generateJSON: never })
  t.eq([nothing.text, never.calls.length], ['', 0], 'no input at all never throws and never calls the model')
}

t.finish()
