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

const { avatarProblemFields, cleanProblemText, cleanProblemCode, cleanProblemId } = await import('@/services/interview/avatar/avatar-problem.js')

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
t.ok(/import \{ avatarProblemFields \} from '@\/services\/interview\/avatar\/avatar-problem(\.js)?'/.test(route), 'the route imports the cleaner')
t.ok(!/SIMLI_API_KEY|x-simli-api-key/.test(read('services/interview/avatar/avatar-problem.js').replace(/\/\/.*$/gm, '')), 'the cleaner never touches the key')

t.finish()
