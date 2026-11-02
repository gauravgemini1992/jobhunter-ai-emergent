// The avatar problem log: what the server writes when the interviewer avatar does not start or breaks.
// The text of a report comes from the browser, so it is untrusted: this proves it is cleaned, that nothing
// that looks like a token or key survives, and that the routes use it. Real modules, no network, no keys.
//
// Run: node --no-warnings --import ./scripts/lib/register-at-alias.mjs tests/interview/avatar-problem.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSuite } from './internal-avatar-test-kit.mjs'

const t = createSuite('avatar-problem')
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8')

const { avatarProblemFields, avatarHealthFields, avatarTurnFields, cleanProblemText, cleanProblemCode, cleanProblemId } = await import('@/services/interview/avatar/avatar-problem.js')

// =========================================================================================================
t.section('1. the fields of one problem')
t.eq(
  avatarProblemFields({ interviewId: '9273b113-53da-430f-a655-6747fbb1cc09', stage: 'session', code: 'avatar-unavailable', reason: 'budget_unknown', status: 503, message: 'The live interviewer avatar is paused: its usage could not be checked.' }),
  { interview: '9273b113-53da-430f-a655-6747fbb1cc09', stage: 'session', code: 'avatar-unavailable', reason: 'budget_unknown', status: 503, message: 'The live interviewer avatar is paused: its usage could not be checked.' },
  'a server-side problem keeps its interview, stage, code, reason, status and message',
)
t.ok(!('session' in avatarProblemFields({ interviewId: 'x' })), 'the interview id is never in a field called "session" (the logger would blank it)')
for (const stage of ['session', 'connect', 'runtime', 'speech']) t.eq(avatarProblemFields({ stage }).stage, stage, `stage "${stage}" is kept`)
for (const stage of ['hack', '', undefined, null, 5, {}, 'SESSION', 'session ']) t.eq(avatarProblemFields({ stage }).stage, 'other', `stage ${JSON.stringify(stage)} becomes "other"`)

t.eq([cleanProblemCode('avatar-unavailable'), cleanProblemCode('budget_unknown'), cleanProblemCode('E.1:x')], ['avatar-unavailable', 'budget_unknown', 'E.1:x'], 'a short machine code is kept')
for (const bad of ['has space', 'x'.repeat(41), '', undefined, null, 5, { a: 1 }, 'line\nbreak', '<script>']) t.eq(cleanProblemCode(bad), undefined, `code ${JSON.stringify(bad)} is dropped`)

for (const [raw, expected] of [[503, 503], ['503', 503], [100, 100], [599, 599], [99, undefined], [600, undefined], [200.5, undefined], ['abc', undefined], [null, undefined], [undefined, undefined], [NaN, undefined], [{}, undefined]]) {
  t.eq(avatarProblemFields({ status: raw }).status, expected, `status ${JSON.stringify(raw)} -> ${expected}`)
}

// =========================================================================================================
t.section('2. free text from the browser is untrusted')
t.eq(cleanProblemText('ICE negotiation failed'), 'ICE negotiation failed', 'plain text passes through')
t.eq(cleanProblemText('line one\nline two\r\n\tline three\u0000end'), 'line one line two line three end', 'control characters and line breaks become single spaces')
t.eq(cleanProblemText('   lots    of     space   '), 'lots of space', 'runs of space collapse')
t.eq(cleanProblemText(undefined) + cleanProblemText(null), '', 'nothing becomes an empty string')
t.eq(cleanProblemText(42), '42', 'a number becomes its text')
t.eq(cleanProblemText({ toString() { return 'custom' } }), 'custom', 'an object uses its own text')
t.eq(cleanProblemText({ toString() { throw new Error('boom') } }), '', 'an object whose text fails is empty, not a crash')
t.eq(cleanProblemText(Symbol('s') ? 'ok' : ''), 'ok', 'sanity')
t.eq(cleanProblemText('x '.repeat(500)).length <= 240, true, 'text is cut at 240 characters')
t.eq(cleanProblemText('abcdefghij', 4), 'abcd', 'and the limit can be set')

for (const [label, raw] of [
  ['a long token', 'failed with eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc'],
  ['a session token', 'bad session eyJzZXNzaW9uX3Rva2VuIjoiYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoifQ'],
  ['a key in a header', 'x-simli-api-key: sk-live-abcdefghijklmnopqrstuvwxyz0123456789'],
  ['token=value', 'GET /x?token=abc123secret&b=1 failed'],
  ['key = value', 'api key = SuperSecretValue99'],
  ['Authorization: Bearer', 'Authorization: Bearer abc.def.ghi'],
  ['a password', 'password: hunter2'],
  ['a uuid-like run', 'face 3bad681f-1b4a-4507-bc54-fbc675c191b7 not found'],
]) {
  const cleaned = cleanProblemText(raw)
  const leaked = ['eyJhbGci', 'eyJzZXNz', 'sk-live', 'abc123secret', 'SuperSecretValue99', 'abc.def.ghi', 'hunter2', '3bad681f-1b4a'].find(s => cleaned.includes(s))
  t.ok(!leaked, `${label}: nothing secret-looking survives`, cleaned)
}
t.ok(cleanProblemText('token=abc123secret&b=1').includes('[hidden]'), 'and the place is marked, so a reader knows something was removed')
t.eq(cleanProblemText('The connection took too long (timeout after 15 seconds).'), 'The connection took too long (timeout after 15 seconds).', 'ordinary sentences with numbers and punctuation are untouched')
t.eq(cleanProblemText('RTCPeerConnection.setRemoteDescription failed: InvalidStateError'), 'RTCPeerConnection.setRemoteDescription failed: InvalidStateError', 'ordinary technical error names are untouched')

t.eq(avatarProblemFields(), { interview: undefined, stage: 'other', code: undefined, reason: undefined, status: undefined, message: '' }, 'no input at all is an empty, safe record')
t.eq(avatarProblemFields(null).stage, 'other', 'null input is safe')
t.eq(avatarProblemFields('text').stage, 'other', 'a string input is safe')
for (const bad of ['a'.repeat(65), 'has space', 'line\nbreak', '<script>', '', undefined, null, 5, {}]) t.eq(cleanProblemId(bad), undefined, `interview id ${JSON.stringify(bad)} is dropped, not guessed at`)
t.eq([cleanProblemId('9273b113-53da-430f-a655-6747fbb1cc09'), cleanProblemId('s1'), cleanProblemId('a'.repeat(64))], ['9273b113-53da-430f-a655-6747fbb1cc09', 's1', 'a'.repeat(64)], 'a real interview id (a UUID, however long) is kept: it is an id, not free text')
{
  const line = JSON.stringify(avatarProblemFields({ interviewId: 'i1', stage: 'connect', message: 'x'.repeat(5000), code: 'c'.repeat(5000) }))
  t.ok(line.length < 500, 'a hostile report still makes a short log line', String(line.length))
}

// =========================================================================================================
t.section('3. the routes use it')
const route = read('app/api/[[...path]]/route.js')
const sessionRoute = route.split('\n').find(l => l.includes("sub === 'avatar/session'")) || ''
const speechRoute = route.split('\n').find(l => l.includes("sub === 'avatar/speech'")) || ''
const reportRoute = route.split('\n').find(l => l.includes("sub === 'avatar/report'")) || ''
t.ok(/avatarProblemFields\(\{[^}]*stage: 'session'/.test(sessionRoute) && /log\.warn\('\[avatar\] session not started'/.test(sessionRoute), 'a session that cannot start is written to the log, with its reason')
t.ok(/avatarProblemFields\(\{[^}]*stage: 'speech'/.test(speechRoute) && /log\.warn\('\[avatar\] speech not prepared'/.test(speechRoute), 'so is speech that cannot be prepared')
t.ok(/status: e\.code === 'avatar-unavailable' \? 503 : 400/.test(sessionRoute) || /const status = e\.code === 'avatar-unavailable' \? 503 : 400/.test(sessionRoute), 'and the answer to the browser keeps its status (503 when unavailable, 400 otherwise)')
t.ok(reportRoute.length > 0, 'the page has a route to report what only a browser can see')
t.ok(/method === 'POST'/.test(reportRoute) && /checkLimit\(userId, 'ai_light'\)/.test(reportRoute), 'it is a POST and rate limited per user')
t.ok(/avatarProblemFields\(/.test(reportRoute) && /log\.warn\('\[avatar\] reported by the page'/.test(reportRoute), 'it logs through the same cleaner')
t.ok(!/request\.headers|cookie|authorization/i.test(reportRoute), 'and never reads headers or cookies')
t.ok(!/interviewIntelligenceService|repos\./.test(reportRoute), 'it touches no stored data and calls no paid service')
t.ok(/import \{ avatarProblemFields, avatarHealthFields(, avatarTurnFields)? \} from '@\/services\/interview\/avatar\/avatar-problem(\.js)?'/.test(route), 'the route imports the cleaners')
t.ok(!/SIMLI_API_KEY|x-simli-api-key/.test(read('services/interview/avatar/avatar-problem.js').replace(/\/\/.*$/gm, '')), 'the cleaner never touches the key')
t.ok(/b\?\.stage === 'health'/.test(reportRoute) && /log\.info\('\[avatar\] health', avatarHealthFields\(\{ interviewId: id, health: b\?\.health \}\)\)/.test(reportRoute), 'a health report goes through its own cleaner and is written as information, not as a warning')
t.ok(/else \{ log\.warn\('\[avatar\] reported by the page', avatarProblemFields\(/.test(reportRoute), 'every other report still goes through the problem cleaner, as before')

// =========================================================================================================
t.section('4. the page\'s health report: only known numbers and yes/no answers survive')
const KNOWN_NUMBERS = ['connect_ms', 'first_speech_ms', 'video_w', 'video_h', 'video_ready_state', 'audio_ready_state', 'video_tracks', 'audio_tracks', 'chunks_sent', 'parts_played', 'acks_played', 'speaking_events', 'silent_events', 'early_events']
const KNOWN_FLAGS = ['video_playing', 'audio_paused', 'audio_muted', 'audio_blocked', 'speaking_seen', 'wide_picture', 'tab_visible']
{
  const full = Object.fromEntries([...KNOWN_NUMBERS.map((k, i) => [k, i + 1]), ...KNOWN_FLAGS.map((k, i) => [k, i % 2 === 0]), ['first_kind', 'question']])
  const out = avatarHealthFields({ interviewId: '9273b113-53da-430f-a655-6747fbb1cc09', health: { ...full, moment: 'first_speech' } })
  t.eq(out, { interview: '9273b113-53da-430f-a655-6747fbb1cc09', ...full, moment: 'first_speech' }, 'a complete, honest report is kept as it is, with its interview and moment')
  t.ok(!('session' in out), 'the interview id is never in a field called "session" (the logger would blank it)')
}
t.eq(avatarHealthFields({ interviewId: 'i1', health: { video_w: 1366, video_h: 768, wide_picture: true } }), { interview: 'i1', video_w: 1366, video_h: 768, wide_picture: true, moment: 'later' }, 'a partial report keeps what it has, and the moment defaults to "later"')
t.eq(avatarHealthFields({ interviewId: 'i1', health: { moment: 'first_speech' } }).moment, 'first_speech', 'the moment "first_speech" is kept')
for (const bad of ['hack', '', undefined, null, 5, {}, 'FIRST_SPEECH', 'first_speech ']) t.eq(avatarHealthFields({ interviewId: 'i1', health: { moment: bad } }).moment, 'later', `moment ${JSON.stringify(bad)} becomes "later"`)

// what the interviewer said first: one of three fixed words (a missing greeting shows up here as "ack" or nothing at all)
for (const kind of ['question', 'ack', 'closing']) t.eq(avatarHealthFields({ interviewId: 'i1', health: { first_kind: kind } }).first_kind, kind, `first_kind "${kind}" is kept`)
for (const bad of ['bridge', 'Question', 'question ', '', 'hello, I am Amara and I will ask you about your salary', undefined, null, 5, {}, [], true]) {
  t.ok(!('first_kind' in avatarHealthFields({ interviewId: 'i1', health: { first_kind: bad } })), `first_kind ${JSON.stringify(bad) ?? String(bad)} is dropped: only the three fixed words can get through, so no text can ride on it`)
}

// numbers: clamped, rounded, never negative, never anything but a finite number
t.eq(avatarHealthFields({ health: { connect_ms: 1234.6 } }).connect_ms, 1235, 'a decimal is rounded')
t.eq(avatarHealthFields({ health: { connect_ms: -50, first_speech_ms: -0.4 } }), { interview: undefined, connect_ms: 0, first_speech_ms: 0, moment: 'later' }, 'a negative number becomes 0')
t.eq(avatarHealthFields({ health: { chunks_sent: 1e15 } }).chunks_sent, 10_000_000, 'a huge number is capped, so one report can never fake a runaway counter')
for (const bad of ['12', '', null, undefined, NaN, Infinity, -Infinity, {}, [], true, 'abc']) {
  t.ok(!('connect_ms' in avatarHealthFields({ health: { connect_ms: bad } })), `a number field holding ${JSON.stringify(bad) ?? String(bad)} is dropped`)
}
// flags: real booleans only
for (const bad of ['true', 'yes', 1, 0, null, undefined, {}, []]) {
  t.ok(!('audio_muted' in avatarHealthFields({ health: { audio_muted: bad } })), `a yes/no field holding ${JSON.stringify(bad) ?? String(bad)} is dropped, not guessed at`)
}
t.eq(avatarHealthFields({ health: { audio_muted: false } }).audio_muted, false, 'a plain "no" is kept (it is information)')

// unknown fields: nothing else gets through, whatever it holds
{
  const hostile = avatarHealthFields({ interviewId: 'i1', health: {
    answer: 'My salary expectation is 140k and my manager at Acme is called Dana',
    question: 'Tell me about a time',
    transcript: 'secret words',
    token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc',
    note: { nested: 'x' },
    __proto__: { polluted: true },
    video_w: 1366,
  } })
  t.eq(Object.keys(hostile).sort(), ['interview', 'moment', 'video_w'], 'a field the page was never meant to send is dropped, whatever its value')
  t.ok(!JSON.stringify(hostile).match(/salary|Dana|secret words|eyJ|Tell me/), 'so none of the candidate\'s or the interviewer\'s words, and no token, can reach the log through this route')
  t.eq({}.polluted, undefined, 'and prototype tricks do nothing')
}
// the shape of the whole input
for (const bad of [undefined, null, 'text', 5, [], [1, 2], () => {}]) {
  const out = avatarHealthFields({ interviewId: 'i1', health: bad })
  t.eq(out, { interview: 'i1', moment: 'later' }, `health ${JSON.stringify(bad) ?? typeof bad} is an empty, safe record`)
}
t.eq(avatarHealthFields(), { interview: undefined, moment: 'later' }, 'no input at all is an empty, safe record')
t.eq(avatarHealthFields(null), { interview: undefined, moment: 'later' }, 'null input is safe')
t.eq(avatarHealthFields('text'), { interview: undefined, moment: 'later' }, 'a string input is safe')
for (const bad of ['a'.repeat(65), 'has space', 'line\nbreak', '<script>', '', undefined, null, 5, {}]) t.eq(avatarHealthFields({ interviewId: bad, health: {} }).interview, undefined, `interview id ${JSON.stringify(bad)} is dropped`)
{
  const flood = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`field_${i}`, 'x'.repeat(200)]))
  const line = JSON.stringify(avatarHealthFields({ interviewId: 'i1', health: { ...flood, connect_ms: 5 } }))
  t.ok(line.length < 400, 'a report stuffed with thousands of fields still makes a short log line', String(line.length))
}

// =========================================================================================================
t.section('5. every avatar route the page calls is reachable through the router')
{
  // The health report was written, tested and called by the page, but the router's pattern did not list its path, so on a
  // real server the request would have been answered "not found" and nothing would ever have reached the log. These checks
  // read the two real files, so a route that is called but not routed (or routed but not handled) fails here.
  const routeSource = read('app/api/[[...path]]/route.js')
  const hookSource = read('hooks/useInterviewAvatar.js')
  const patternLine = routeSource.split('\n').find(line => line.includes('const im = route.match('))
  t.ok(!!patternLine, 'the interview router pattern is found in route.js')
  const literal = patternLine?.match(/route\.match\((\/.+\/)\)\s*$/)?.[1]
  t.ok(!!literal, 'and it is a regular expression literal')
  const router = literal ? new RegExp(literal.slice(1, -1)) : /$^/
  const called = [...new Set([...hookSource.matchAll(/\/api\/interview\/\$\{sessionId\}\/(avatar\/[a-z]+)/g)].map(m => m[1]))].sort()
  t.eq(called, ['avatar/report', 'avatar/session', 'avatar/speech'], 'the page calls exactly the session, speech and report routes')
  for (const sub of called) {
    t.ok(router.test(`/interview/9273b113-53da-430f-a655-6747fbb1cc09/${sub}`), `the router matches /interview/:id/${sub}`)
    t.ok(routeSource.includes(`sub === '${sub}' && method === 'POST'`), `and a handler answers POST ${sub}`)
  }
  t.eq(router.exec('/interview/abc/avatar/report')?.slice(1), ['abc', 'avatar/report'], 'the report route is split into the interview id and the sub-route')
  t.ok(!router.test('/interview/abc/avatar/unknown'), 'a sub-route that does not exist is not matched')
  t.ok(!router.test('/interview/abc/avatar/report/extra'), 'nor one with something added to it')
  t.ok(router.test('/interview/abc/evaluate') && router.test('/interview/abc/complete') && router.test('/interview/abc'), 'the older interview routes are still routed')
}

// =========================================================================================================
t.section('11. how long one turn took (the numbers behind "it feels slow")')
{
  const id = '9273b113-53da-430f-a655-6747fbb1cc09'
  const full = { eot_ms: 1500, ack_ms: 820, fetch_ms: 5400, question_ms: 6900, total_ms: 8400, answer_words: 63, ack: 'long', end: 'complete' }
  t.eq(avatarTurnFields({ interviewId: id, turn: full }), { interview: id, ...full }, 'a full report keeps every known field')
  t.eq(avatarTurnFields({ interviewId: 'i1', turn: { ack_ms: 900.6 } }), { interview: 'i1', ack_ms: 901, ack: 'none' }, 'a partial report keeps what it has; a decimal is rounded; the acknowledgement defaults to "none"')
  t.eq(avatarTurnFields({ turn: { total_ms: -40 } }).total_ms, 0, 'a negative number becomes 0')
  t.eq(avatarTurnFields({ turn: { total_ms: 1e15 } }).total_ms, 600_000, 'a huge duration is capped at ten minutes')
  t.eq(avatarTurnFields({ turn: { answer_words: 1e15 } }).answer_words, 100_000, 'and a huge word count at a hundred thousand')
  for (const bad of ['5', null, undefined, NaN, Infinity, {}, [], true]) t.ok(!('ack_ms' in avatarTurnFields({ turn: { ack_ms: bad } })), `a number field holding ${JSON.stringify(bad) ?? String(bad)} is dropped`)
  for (const kind of ['default', 'long', 'unsure', 'none']) t.eq(avatarTurnFields({ turn: { ack: kind } }).ack, kind, `acknowledgement "${kind}" is kept`)
  for (const bad of ['praise', 'DEFAULT', 'long ', '', 5, null, {}, 'hack<script>']) t.eq(avatarTurnFields({ turn: { ack: bad } }).ack, 'none', `acknowledgement ${JSON.stringify(bad)} becomes "none"`)
  for (const end of ['normal', 'complete', 'unfinished', 'thinking_aloud', 'long_answer']) t.eq(avatarTurnFields({ turn: { end } }).end, end, `end-of-turn reason "${end}" is kept`)
  for (const bad of ['other', '', 5, null, {}, 'COMPLETE']) t.ok(!('end' in avatarTurnFields({ turn: { end: bad } })), `end-of-turn reason ${JSON.stringify(bad)} is dropped`)
  const hostile = avatarTurnFields({ interviewId: 'i1', turn: { ack_ms: 5, answer: 'my salary is 90000', transcript: 'secret', email: 'a@b.co', note: 'x'.repeat(5000), __proto__: { total_ms: 1 }, constructor: 'x' } })
  t.eq(Object.keys(hostile).sort(), ['ack', 'ack_ms', 'interview'], 'anything unknown is dropped: no text of the candidate can reach the log')
  t.eq(avatarTurnFields(), { interview: undefined, ack: 'none' }, 'no input at all is an empty, safe record')
  t.eq(avatarTurnFields(null).ack, 'none', 'null input is safe')
  t.eq(avatarTurnFields('text').ack, 'none', 'a string input is safe')
  for (const bad of ['a'.repeat(65), 'has space', 'line\nbreak', '<script>', '', undefined, null, 5, {}]) t.eq(avatarTurnFields({ interviewId: bad, turn: {} }).interview, undefined, `interview id ${JSON.stringify(bad)} is dropped`)
  t.ok(JSON.stringify(avatarTurnFields({ interviewId: 'i1', turn: { ...Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`k${i}`, i])), ack_ms: 5 } })).length < 200, 'a flood of unknown keys cannot make a long log line')
}
t.ok(/b\?\.stage === 'turn'/.test(reportRoute) && /log\.info\('\[turn-latency\] page', avatarTurnFields\(\{ interviewId: id, turn: b\?\.turn \}\)\)/.test(reportRoute), 'a turn report goes through its own cleaner and is written as `[turn-latency] page`, information, not a warning')
t.ok(/import \{ avatarProblemFields, avatarHealthFields, avatarTurnFields \}/.test(route), 'the route imports the cleaner')
{
  const svc = read('services/interview/interview.service.js')
  t.ok(/log\.info\('\[turn-latency\] server', \{ interview: sessionId, eval_ms: evalTimed\.ms, turn_ms: turnTimed\.ms, store_ms:/.test(svc), 'the server writes `[turn-latency] server` for every answer: both engines, storing, the total, which one was slower')
  t.ok(!/\[turn-latency\] server[^\n]*(answer|question_text|transcript)/.test(svc), 'and no answer or question text is in that line')
}

t.finish()
