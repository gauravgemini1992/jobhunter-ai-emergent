// The photoreal (Simli) interviewer avatar: the parts that protect the bill and shape the voice.
// Everything here runs the real production modules; only the network is faked, so no SIMLI_API_KEY,
// OPENAI_API_KEY or internet is needed and nothing can reach a real service.
//
//   1-3  the monthly minute cap (the spending guard)    services/interview/avatar/simli-budget.js
//   4    the provider obeys the guard; session length; the speech memory   services/interview/avatar/simli-provider.js
//   5    switch + public view                           services/interview/avatar/index.js
//   6-7  voice per interviewer, delivery per moment     services/interview/avatar/speech-style.js
//   8    OpenAI speech "instructions"                   services/ai/providers/openai.provider.js
//   9    the service wires it all together              services/interview/interview.service.js
//   10   static guards (client never sees the key, avatar never feeds scoring, lazy loading)
//
// Run: node --no-warnings --import ./scripts/lib/register-at-alias.mjs tests/interview/simli-photoreal.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSuite } from './internal-avatar-test-kit.mjs'

const t = createSuite('simli-photoreal')
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8')

const KEY = 'sk-test-simli-key-0123456789'
const MIN = 60

// ---- a fake network: history, token and ICE answers from Simli; anything else is an error -------------
const net = { real: null, calls: [], usedSeconds: 0, historyStatus: 200, historyBody: null, token: 'tok-abc', tokenWarnings: undefined, ice: [{ urls: ['stun:stun.example.org:3478'] }] }
const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
function installFakeNet() {
  net.real = globalThis.fetch
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url)
    net.calls.push({ url: u, opts })
    if (u.includes('/history/sessions')) {
      if (net.historyStatus !== 200) return json({ detail: 'history refused' }, net.historyStatus)
      return json(net.historyBody ?? { sessions: net.usedSeconds ? [{ sessionTotalTime: net.usedSeconds }] : [] })
    }
    if (u.endsWith('/compose/token')) return json({ session_token: net.token, ...(net.tokenWarnings ? { warnings: net.tokenWarnings } : {}) })
    if (u.endsWith('/compose/ice')) return json(net.ice)
    throw new Error(`unexpected network call to ${u}`)
  }
}
function resetNet() { net.calls.length = 0; net.usedSeconds = 0; net.historyStatus = 200; net.historyBody = null; net.token = 'tok-abc'; net.tokenWarnings = undefined }
const historyCalls = () => net.calls.filter(c => c.url.includes('/history/sessions'))
const tokenCalls = () => net.calls.filter(c => c.url.endsWith('/compose/token'))
const iceCalls = () => net.calls.filter(c => c.url.endsWith('/compose/ice'))

// a Budget that talks to its own fake history (separate from the global fake network) and a fake clock
function historyFetch(initial = { minutes: 0 }) {
  const state = { ...initial, calls: [], delayMs: 0 }
  const fn = async (url, opts) => {
    state.calls.push({ url, opts })
    if (state.delayMs) await new Promise(r => setTimeout(r, state.delayMs))
    if (state.throwError) throw state.throwError
    if (state.status && state.status !== 200) return json({ detail: 'refused' }, state.status)
    if (state.rawBody !== undefined) return json(state.rawBody)
    if (state.badJson) return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <') } }
    const sessions = state.sessions ?? (state.minutes ? [{ sessionTotalTime: state.minutes * MIN }] : [])
    return json({ sessions })
  }
  fn.state = state
  fn.calls = state.calls
  return fn
}
function captureLog() { const lines = []; return { lines, info: m => lines.push(`info: ${m}`), warn: m => lines.push(`warn: ${m}`) } }

const [budgetMod, providerMod, indexMod, styleMod, assetsMod, personaMod, openaiMod] = await Promise.all([
  import('@/services/interview/avatar/simli-budget.js'),
  import('@/services/interview/avatar/simli-provider.js'),
  import('@/services/interview/avatar/index.js'),
  import('@/services/interview/avatar/speech-style.js'),
  import('@/services/interview/avatar/character-assets.js'),
  import('@/services/interview/interviewer-persona.js'),
  import('@/services/ai/providers/openai.provider.js'),
])
const { SimliBudget, simliBudget, monthlyMinutesCap, monthStartSeconds, usedMinutesFromHistory, describeHistoryShape, DEFAULT_MONTHLY_MINUTES_CAP, MIN_START_MINUTES, CACHE_MS } = budgetMod
const { SimliAvatarProvider, parseCameraZoom } = providerMod
const { getAvatarProvider, toPublicAvatarView, avatarProviderMode } = indexMod
const { AVATAR_VOICES, FALLBACK_VOICE, voiceForCharacter, momentForSession, speechInstructions, avatarSpeechDelivery, expressionForMoment } = styleMod
const { SIMLI_PRESET_FACES } = assetsMod
const { INTERVIEWER_CHARACTERS, getCharacterById } = personaMod
const { OpenAIProvider } = openaiMod

const envBefore = { provider: process.env.INTERVIEW_AVATAR_PROVIDER, key: process.env.SIMLI_API_KEY, cap: process.env.SIMLI_MONTHLY_MINUTES_CAP, zoom: process.env.SIMLI_CAMERA_ZOOM }
const restoreEnv = () => {
  for (const [name, v] of [['INTERVIEW_AVATAR_PROVIDER', envBefore.provider], ['SIMLI_API_KEY', envBefore.key], ['SIMLI_MONTHLY_MINUTES_CAP', envBefore.cap], ['SIMLI_CAMERA_ZOOM', envBefore.zoom]]) {
    if (v === undefined) delete process.env[name]; else process.env[name] = v
  }
}
for (const n of ['INTERVIEW_AVATAR_PROVIDER', 'SIMLI_API_KEY', 'SIMLI_MONTHLY_MINUTES_CAP', 'SIMLI_CAMERA_ZOOM']) delete process.env[n]

// The shared guard (simliBudget) logs a line per usage read; keep those out of the test output but
// remember them, so we can check at the end that none of them ever carried the key.
const budgetLogs = []
const realConsole = { info: console.info, warn: console.warn }
for (const level of ['info', 'warn']) {
  console[level] = (...a) => { const m = a.join(' '); if (m.startsWith('[avatar-budget]')) budgetLogs.push(m); else realConsole[level](...a) }
}

installFakeNet()
try {
  // =========================================================================================================
  t.section('1. the monthly cap setting')
  t.eq(DEFAULT_MONTHLY_MINUTES_CAP, 45, 'the default cap is 45 minutes, inside the free plan\'s 50')
  t.eq(MIN_START_MINUTES, 15, 'a session needs at least 15 minutes left to start')
  for (const [label, env, expected] of [
    ['unset', {}, 45], ['null', { SIMLI_MONTHLY_MINUTES_CAP: null }, 45], ['empty', { SIMLI_MONTHLY_MINUTES_CAP: '' }, 45], ['blank', { SIMLI_MONTHLY_MINUTES_CAP: '   ' }, 45],
    ['text', { SIMLI_MONTHLY_MINUTES_CAP: 'lots' }, 45], ['negative', { SIMLI_MONTHLY_MINUTES_CAP: '-10' }, 45], ['NaN', { SIMLI_MONTHLY_MINUTES_CAP: 'NaN' }, 45], ['Infinity', { SIMLI_MONTHLY_MINUTES_CAP: 'Infinity' }, 45],
    ['30', { SIMLI_MONTHLY_MINUTES_CAP: '30' }, 30], ['padded', { SIMLI_MONTHLY_MINUTES_CAP: ' 12.5 ' }, 12.5], ['paid plan', { SIMLI_MONTHLY_MINUTES_CAP: '900' }, 900], ['zero switches the avatar off', { SIMLI_MONTHLY_MINUTES_CAP: '0' }, 0],
  ]) t.eq(monthlyMinutesCap(env), expected, `cap: ${label}`)
  t.eq(monthlyMinutesCap(undefined), monthlyMinutesCap(process.env), 'cap with no env argument reads the real environment')

  // =========================================================================================================
  t.section('2. which month, which sessions count')
  t.eq(monthStartSeconds(Date.UTC(2026, 9, 31, 17, 26, 12)), Date.UTC(2026, 9, 1) / 1000, 'mid-month maps to the 1st of that UTC month (seconds)')
  t.eq(monthStartSeconds(Date.UTC(2026, 9, 1, 0, 0, 0)), Date.UTC(2026, 9, 1) / 1000, 'the first second of a month is its own month start')
  t.eq(monthStartSeconds(Date.UTC(2026, 8, 30, 23, 59, 59)), Date.UTC(2026, 8, 1) / 1000, 'one second earlier is still the previous month')
  t.eq(monthStartSeconds(Date.UTC(2026, 11, 31, 23, 59, 59)), Date.UTC(2026, 11, 1) / 1000, 'December stays December')
  t.eq(monthStartSeconds(Date.UTC(2027, 0, 1, 0, 0, 0)), Date.UTC(2027, 0, 1) / 1000, 'and January 1st starts the new year\'s month')

  const monthStart = Date.UTC(2026, 9, 1) / 1000
  t.near(usedMinutesFromHistory({ sessions: [{ sessionTotalTime: 600 }, { sessionTotalTime: 1200 }] }, monthStart), 30, 1e-9, 'two sessions of 10 and 20 minutes add up to 30')
  t.near(usedMinutesFromHistory([{ sessionTotalTime: 90 }], monthStart), 1.5, 1e-9, 'a bare array is accepted too')
  t.eq(usedMinutesFromHistory({ sessions: [] }, monthStart), 0, 'no sessions means nothing used')
  t.near(usedMinutesFromHistory({ sessions: [{ startTime: monthStart + 100, endTime: monthStart + 400 }] }, monthStart), 5, 1e-9, 'without sessionTotalTime the start and end times are used')
  t.near(usedMinutesFromHistory({ sessions: [{ sessionTotalTime: -50, startTime: monthStart + 100, endTime: monthStart + 220 }] }, monthStart), 2, 1e-9, 'a negative duration falls back to the start and end times')
  t.eq(usedMinutesFromHistory({ sessions: [null, 'x', 7, {}, { sessionTotalTime: 'abc' }, { sessionTotalTime: NaN }] }, monthStart), 0, 'junk rows count as zero, not as a crash')
  t.near(usedMinutesFromHistory({ sessions: [{ sessionTotalTime: 600, startTime: monthStart - 3600 }, { sessionTotalTime: 300, startTime: monthStart + 5 }] }, monthStart), 5, 1e-9, 'a session that started before this month is not counted against it')
  t.eq(usedMinutesFromHistory({ sessions: [{ endTime: monthStart + 10, startTime: monthStart + 200 }] }, monthStart), 0, 'an end before the start counts as zero')
  // An account that has never streamed a session is the first thing a real key meets, and Simli's schema does not
  // say how "nothing yet" is written: an empty list, a missing list and a null list all mean "nothing used".
  // (Production, 1 Nov 2026: the first version of this rule read that answer as "not a history", failed closed,
  // and the avatar never appeared for the first real candidate.)
  for (const [label, body] of [
    ['an empty list', []], ['sessions: []', { sessions: [] }], ['sessions: null', { sessions: null }], ['no sessions field at all', {}], ['a bare null', null],
    ['sessions: null next to other fields', { sessions: null, total: 0 }], ['an empty list next to a null error', { sessions: [], error: null }], ['an empty list next to an empty detail', { sessions: [], detail: '' }],
  ]) {
    t.eq(usedMinutesFromHistory(body, monthStart), 0, `${label} means nothing used yet`)
  }
  // Anything else that is not a history stays "cannot tell", which fails closed.
  for (const [label, body] of [
    ['undefined', undefined], ['a string', 'ok'], ['a number', 5], ['a boolean', true], ['sessions that is not a list', { sessions: 'none' }], ['sessions that is an object', { sessions: {} }],
    ['an error object', { detail: 'nope' }], ['an error with a code', { error: 'bad key', code: 'E1' }], ['an error next to a null list', { sessions: null, error: 'bad key' }],
    ['an error next to a real list', { sessions: [{ sessionTotalTime: 60 }], detail: 'partial' }], ['an object of some other shape', { total: 3 }],
    ['rows under another name', { history: [{ sessionTotalTime: 60 }] }],
  ]) {
    t.eq(usedMinutesFromHistory(body, monthStart), null, `${label} is not a history answer (null, so the guard fails closed)`)
  }

  // What the log says when it cannot tell: the names and kinds of the fields Simli sent, never a value.
  t.eq(describeHistoryShape(null), 'null', 'shape: null')
  t.eq(describeHistoryShape(undefined), 'nothing', 'shape: nothing at all')
  t.eq(describeHistoryShape([1, 2, 3]), 'a list of 3', 'shape: a list')
  t.eq(describeHistoryShape({}), 'an empty object', 'shape: an empty object')
  t.eq(describeHistoryShape('hello'), 'a string', 'shape: a string (not its text)')
  t.eq(describeHistoryShape(42), 'a number', 'shape: a number (not its value)')
  t.eq(describeHistoryShape({ sessions: null }), 'an object with sessions (null)', 'shape: one field')
  t.eq(describeHistoryShape({ a: 1, b: 'secret-value-123', c: [1, 2], d: { x: 1 }, e: null, f: true }), 'an object with a (number), b (string), c (list of 2), d (object), e (null), f (boolean)', 'shape: every field with its kind')
  t.ok(!describeHistoryShape({ b: 'secret-value-123', k: 'sk-live-abcdef' }).includes('secret-value-123') && !describeHistoryShape({ k: 'sk-live-abcdef' }).includes('sk-live'), 'shape: never a value')
  {
    const many = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`field${i}`, i]))
    const d = describeHistoryShape(many)
    t.ok(d.includes('field9 (number)') && !d.includes('field10') && d.endsWith('and 4 more'), 'shape: at most ten fields are named, the rest are counted', d)
    const odd = describeHistoryShape({ ['x'.repeat(100)]: 1, 'bad\nname\u0000': 2 })
    t.ok(!/[\n\u0000]/.test(odd) && odd.length < 160, 'shape: long or odd field names are cut and cleaned, so a log line stays one short line', odd)
  }

  // =========================================================================================================
  t.section('3. the guard decides before any minute is spent')
  const T0 = Date.UTC(2026, 9, 15, 12, 0, 0)
  let nowMs = T0
  const mk = (fetchImpl, log = captureLog()) => ({ b: new SimliBudget({ fetchImpl, now: () => nowMs, log }), log })
  const ask = (b, cap = 45, apiKey = KEY, baseUrl = 'https://api.simli.ai') => b.check({ apiKey, baseUrl, capMinutes: cap })
  {
    nowMs = T0
    const f = historyFetch({ minutes: 10 }); const { b, log } = mk(f)
    const r = await ask(b)
    t.eq([r.ok, r.reason], [true, undefined], '10 of 45 minutes used: a session may start')
    t.near(r.usedMinutes, 10, 1e-9, 'it reports the 10 used minutes'); t.near(r.remainingMinutes, 35, 1e-9, 'and the 35 that are left'); t.eq(r.capMinutes, 45, 'and the cap in force')
    t.eq(f.calls.length, 1, 'Simli\'s history is asked exactly once')
    const u = new URL(f.calls[0].url)
    t.eq(u.origin + u.pathname, 'https://api.simli.ai/history/sessions', 'it asks the documented history endpoint')
    t.eq(Number(u.searchParams.get('startTime')), monthStartSeconds(T0), 'from the first second of this month')
    t.eq(Number(u.searchParams.get('endTime')), Math.floor(T0 / 1000) + 60, 'to a minute from now')
    t.eq(f.calls[0].opts.method, 'GET', 'with GET')
    t.eq(f.calls[0].opts.headers['x-simli-api-key'], KEY, 'authenticated with the key header')
    t.ok(log.lines.some(l => l.includes('[avatar-budget] 10 of 45 Simli minutes used this month (2026-10)')), 'one summary line is logged', log.lines.join(' | '))
    t.ok(!log.lines.some(l => l.includes(KEY)), 'and the key is never in the log')

    await ask(b); nowMs = T0 + 59_000; await ask(b)
    t.eq(f.calls.length, 1, 'repeat checks within a minute reuse the answer')
    nowMs = T0 + CACHE_MS.room + 1_000; await ask(b)
    t.eq(f.calls.length, 2, 'a minute later the history is read again')
  }
  {
    nowMs = T0
    const f = historyFetch({ minutes: 44 }); const { b } = mk(f)
    const r = await ask(b)
    t.eq([r.ok, r.reason], [false, 'monthly_cap'], '44 of 45 minutes used: no new session (not enough left for a real interview)')
    t.near(r.remainingMinutes, 1, 1e-9, 'one minute is reported as left')
    nowMs = T0 + 4 * 60_000; await ask(b)
    t.eq(f.calls.length, 1, 'once capped, the answer is kept for five minutes')
    nowMs = T0 + CACHE_MS.capped + 1_000; await ask(b)
    t.eq(f.calls.length, 2, 'and then checked again')
  }
  for (const [used, expectOk] of [[30, true], [30.1, false], [29.9, true], [0, true], [45, false], [60, false]]) {
    nowMs = T0
    const f = historyFetch({ sessions: [{ sessionTotalTime: Math.round(used * MIN) }] }); const { b } = mk(f)
    const r = await ask(b)
    t.eq(r.ok, expectOk, `${used} of 45 minutes used: ${expectOk ? 'allowed' : 'blocked'} (15 must remain)`)
    t.eq(r.reason, expectOk ? undefined : 'monthly_cap', `${used} of 45: the reason is ${expectOk ? 'none' : 'monthly_cap'}`)
    t.ok(r.remainingMinutes >= 0, `${used} of 45: remaining is never negative`)
  }
  for (const [cap, used, expectOk, why] of [[10, 0, true, 'a 10-minute cap needs only 10 minutes'], [10, 1, false, 'but 9 left is not enough for it'], [0, 0, false, 'a zero cap switches the avatar off'], [-5, 0, false, 'a negative cap never allows a session']]) {
    nowMs = T0
    const f = historyFetch({ minutes: used }); const { b } = mk(f)
    const r = await ask(b, cap)
    t.eq(r.ok, expectOk, `cap ${cap}, used ${used}: ${why}`)
  }
  {
    // failing closed: every way the answer can be missing means "no avatar", never "unlimited"
    const cases = [
      ['HTTP 401', f => { f.state.status = 401 }], ['HTTP 500', f => { f.state.status = 500 }], ['a network error', f => { f.state.throwError = new Error('socket hang up') }],
      ['an answer that is not a history', f => { f.state.rawBody = { detail: 'who are you' } }], ['an answer of some other shape', f => { f.state.rawBody = { total: 3 } }], ['an unreadable body', f => { f.state.badJson = true }],
    ]
    for (const [label, tweak] of cases) {
      nowMs = T0
      const f = historyFetch({ minutes: 1 }); tweak(f); const { b, log } = mk(f)
      const r = await ask(b)
      t.eq([r.ok, r.reason, r.usedMinutes, r.remainingMinutes], [false, 'budget_unknown', null, 0], `${label}: no session (usage unknown)`)
      t.ok(log.lines.some(l => l.startsWith('warn: [avatar-budget] could not read Simli usage')), `${label}: the reason is logged as a warning`)
      t.ok(!log.lines.some(l => l.includes(KEY)), `${label}: and the key is not in it`)
      await ask(b); t.eq(f.calls.length, 1, `${label}: the failure is remembered for 30 seconds, so a busy hour is not a storm of calls`)
      f.state.status = 200; f.state.throwError = null; f.state.rawBody = undefined; f.state.badJson = false
      nowMs = T0 + CACHE_MS.unknown + 1_000
      const again = await ask(b)
      t.eq(again.ok, true, `${label}: after 30 seconds it tries again and recovers by itself`)
    }
  }
  {
    // A brand-new account has no history yet. However Simli writes "nothing yet", that is "nothing used", not
    // "cannot tell": the first real candidate must get the avatar, with the whole allowance free.
    for (const [label, body] of [['an empty list', { sessions: [] }], ['sessions: null', { sessions: null }], ['an empty object', {}], ['a bare null', null], ['a bare empty list', []]]) {
      nowMs = T0
      const f = historyFetch({ minutes: 0 }); f.state.rawBody = body; const { b, log } = mk(f)
      const r = await ask(b)
      t.eq([r.ok, r.reason, r.usedMinutes, r.remainingMinutes], [true, undefined, 0, 45], `${label}: a new account may start a session, with all 45 minutes free`)
      t.ok(!log.lines.some(l => l.startsWith('warn:')), `${label}: and nothing is logged as a problem`, log.lines.join(' | '))
    }
    // The summary line says what Simli actually sent whenever it was not the documented { sessions: [...] }, so the
    // real answer can be read from the logs; for the documented shape it stays exactly as before.
    {
      nowMs = T0
      const f = historyFetch(); f.state.rawBody = { sessions: null }; const { b, log } = mk(f)
      await ask(b)
      t.ok(log.lines.some(l => l.includes('[avatar-budget] 0 of 45 Simli minutes used this month (2026-10)') && l.includes('Simli sent an object with sessions (null)')), 'an undocumented-but-empty answer is read as empty and its shape is logged', log.lines.join(' | '))
      const f2 = historyFetch({ minutes: 3 }); const { b: b2, log: log2 } = mk(f2)
      await ask(b2)
      t.ok(log2.lines.some(l => l === 'info: [avatar-budget] 3 of 45 Simli minutes used this month (2026-10)'), 'the documented shape keeps the plain summary line', log2.lines.join(' | '))
    }
    // When it really cannot tell, the warning names the fields Simli sent (so the cause is visible in the logs) but
    // carries no value and never the key.
    {
      nowMs = T0
      const f = historyFetch(); f.state.rawBody = { total: 3, token: 'sk-secret-should-never-be-logged', rows: [1] }; const { b, log } = mk(f)
      const r = await ask(b)
      t.eq(r.reason, 'budget_unknown', 'an answer of an unknown shape still fails closed')
      const warn = log.lines.find(l => l.startsWith('warn: [avatar-budget]')) || ''
      t.ok(warn.includes('unexpected shape') && warn.includes('total (number)') && warn.includes('token (string)') && warn.includes('rows (list of 1)'), 'the warning names the fields and their kinds', warn)
      t.ok(!warn.includes('sk-secret-should-never-be-logged') && !warn.includes(KEY), 'but never a value and never the key', warn)
    }
  }
  {
    // a new month starts a new allowance
    nowMs = Date.UTC(2026, 9, 31, 23, 59, 0)
    const f = historyFetch({ minutes: 44 }); const { b } = mk(f)
    t.eq((await ask(b)).ok, false, 'end of October with 44 minutes used: blocked')
    f.state.minutes = 0
    nowMs = Date.UTC(2026, 10, 1, 0, 0, 30)
    const r = await ask(b)
    t.eq(r.ok, true, '30 seconds into November the allowance is fresh, even though the October answer had not expired')
    t.eq(Number(new URL(f.calls[f.calls.length - 1].url).searchParams.get('startTime')), Date.UTC(2026, 10, 1) / 1000, 'and the history is read from the first of November')
  }
  {
    // many visitors at once -> one history call
    nowMs = T0
    const f = historyFetch({ minutes: 5 }); f.state.delayMs = 15; const { b } = mk(f)
    const rs = await Promise.all(Array.from({ length: 8 }, () => ask(b)))
    t.eq(f.calls.length, 1, 'eight simultaneous checks share one history call')
    t.ok(rs.every(r => r.ok), 'and all of them get the same decision')
  }
  {
    nowMs = T0
    const f = historyFetch({ minutes: 5 }); const { b } = mk(f)
    await ask(b, 45, 'key-one'); await ask(b, 45, 'key-two'); await ask(b, 45, 'key-one', 'https://other.example')
    t.eq(f.calls.length, 3, 'a different key or server has its own usage record')
    t.eq(f.calls[0].opts.headers['x-simli-api-key'], 'key-one', 'each call carries its own key')
    const { b: b2 } = mk(historyFetch({ minutes: 5 }), {})
    t.eq((await ask(b2)).ok, true, 'a logger without info/warn methods does not break the guard')
  }
  {
    nowMs = T0
    const f = historyFetch({ minutes: 44 }); const { b } = mk(f)
    const args = { apiKey: KEY, capMinutes: 45 }
    t.eq(b.blockedReason(args), null, 'before anything is known the page may try (the real gate is check)')
    await b.check(args)
    t.eq(b.blockedReason(args), 'monthly_cap', 'once capped, the page is told at once, without a network call')
    t.eq(f.calls.length, 1, 'asking costs no extra call')
    t.eq(b.blockedReason({ ...args, capMinutes: 100 }), null, 'a raised cap lifts the block immediately')
    nowMs = T0 + CACHE_MS.capped + 1; t.eq(b.blockedReason(args), null, 'an expired answer is not trusted either way')
    b.reset(); t.eq(b.blockedReason(args), null, 'reset forgets everything')
    f.state.status = 503; nowMs = T0; await b.check(args)
    t.eq(b.blockedReason(args), 'budget_unknown', 'a failed read also keeps the avatar from being offered')
    nowMs = T0 + CACHE_MS.unknown + 1; t.eq(b.blockedReason(args), null, 'for 30 seconds only')
    f.state.status = 200; f.state.minutes = 1; nowMs = T0
    const fresh = new SimliBudget({ fetchImpl: f, now: () => nowMs, log: captureLog() })
    await fresh.check(args); t.eq(fresh.blockedReason(args), null, 'room left: nothing blocks the page')
  }

  // =========================================================================================================
  t.section('4. the provider asks the guard first')
  const simliFetchLog = []
  const simliApi = (opts = {}) => {
    const calls = []
    const fn = async (url, o = {}) => {
      calls.push({ url: String(url), opts: o })
      if (String(url).endsWith('/compose/token')) return json({ session_token: opts.token ?? 'tok-xyz', ...(opts.warnings ? { warnings: opts.warnings } : {}) })
      if (String(url).endsWith('/compose/ice')) return json([{ urls: ['stun:stun.example.org:3478'] }])
      throw new Error(`unexpected ${url}`)
    }
    fn.calls = calls; return fn
  }
  const tokenBody = api => JSON.parse(api.calls.find(c => c.url.endsWith('/compose/token')).opts.body)
  const FACE = SIMLI_PRESET_FACES[1].id
  {
    nowMs = T0
    for (const [label, tweak, reason] of [['monthly allowance used up', f => { f.state.minutes = 44 }, 'monthly_cap'], ['usage cannot be read', f => { f.state.status = 500 }, 'budget_unknown']]) {
      const hf = historyFetch({ minutes: 0 }); tweak(hf)
      const api = simliApi()
      const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api, budget: new SimliBudget({ fetchImpl: hf, now: () => nowMs, log: captureLog() }), capMinutes: 45 })
      let err = null
      try { await p.createRealtimeSession({ faceId: FACE }) } catch (e) { err = e }
      t.eq(err?.code, 'avatar-unavailable', `${label}: the session is refused with the code the page falls back on`)
      t.eq(err?.reason, reason, `${label}: with the reason ${reason}`)
      t.ok(/avatar/i.test(err?.message || ''), `${label}: and a plain message`)
      t.eq(api.calls.length, 0, `${label}: no token is minted and no Simli call is made at all`)
    }
  }
  {
    nowMs = T0
    const hf = historyFetch({ minutes: 20 }); const api = simliApi()
    const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api, budget: new SimliBudget({ fetchImpl: hf, now: () => nowMs, log: captureLog() }), capMinutes: 45 })
    t.eq(p.hasBudgetGuard, true, 'a provider built with a budget reports the guard')
    const handle = await p.createRealtimeSession({ faceId: FACE, sessionAggregator: 'interview:abc' })
    const body = tokenBody(api)
    t.eq(body.maxSessionLength, 25 * MIN, '25 minutes left: the token\'s session length is cut to exactly that')
    t.eq(handle.maxSessionLengthSec, 25 * MIN, 'and the handle says so')
    t.eq([body.faceId, body.apiVersion, body.sessionAggregator, body.handleSilence, body.audioInputFormat, body.maxIdleTime], [FACE, 'v2', 'interview:abc', true, 'pcm16', 480], 'the rest of the token request is unchanged')
    t.eq(handle.sessionToken, 'tok-xyz', 'the browser gets only the short-lived token'); t.eq(handle.iceServers.length, 1, 'and the connection servers')
    t.ok(!JSON.stringify(handle).includes(KEY), 'the API key is not in what goes to the browser')
    t.eq(api.calls.find(c => c.url.endsWith('/compose/token')).opts.headers['x-simli-api-key'], KEY, 'the key travels only in the server-to-Simli header')
    await p.createRealtimeSession({ faceId: FACE })
    t.eq(hf.calls.length, 1, 'a second session right after reuses the cached usage (one history call)')
    t.eq(body.camera, undefined, 'no camera setting is sent unless one is configured')
  }
  for (const [capMin, usedMin, asked, expectSec, label] of [[1000, 0, undefined, 3600, 'plenty left: the usual one hour'], [45, 30, undefined, 15 * MIN, 'exactly the 15-minute minimum is left: a 15-minute session'], [45, 0, 600, 600, 'the caller\'s own shorter limit is kept'], [45, 0, undefined, 2700, 'a fresh month on the free cap: 45 minutes']]) {
    nowMs = T0
    const hf = historyFetch({ minutes: usedMin }); const api = simliApi()
    const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api, budget: new SimliBudget({ fetchImpl: hf, now: () => nowMs, log: captureLog() }), capMinutes: capMin })
    await p.createRealtimeSession({ faceId: FACE, ...(asked ? { maxSessionLengthSec: asked } : {}) })
    t.eq(tokenBody(api).maxSessionLength, expectSec, `session length: ${label}`)
  }
  {
    const api = simliApi(); const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api })
    t.eq(p.hasBudgetGuard, false, 'without a budget no guard is reported (only unit tests build providers like this)')
    await p.createRealtimeSession({ faceId: FACE })
    t.eq(tokenBody(api).maxSessionLength, 3600, 'and the session length stays at the one-hour default')
    t.eq(p.blockedReason(), null, 'blockedReason is null without a guard')
    t.eq(new SimliAvatarProvider({ apiKey: null, budget: simliBudget }).blockedReason(), null, 'and without a key')
  }
  {
    // the 60-second floor, even for a tiny cap
    nowMs = T0
    const hf = historyFetch({ minutes: 0 }); const api = simliApi()
    const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api, budget: new SimliBudget({ fetchImpl: hf, now: () => nowMs, log: captureLog() }), capMinutes: 0.5 })
    await p.createRealtimeSession({ faceId: FACE })
    t.eq(tokenBody(api).maxSessionLength, 60, 'a half-minute cap still asks for a valid 60-second session, never zero')
  }
  {
    const warns = []; const realWarn = console.warn; console.warn = (...a) => warns.push(a.join(' '))
    try {
      const api = simliApi({ warnings: ['camera zoom ignored', 'face is old'] }); const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api })
      await p.createRealtimeSession({ faceId: FACE })
      t.ok(warns.some(w => w.includes('camera zoom ignored') && w.includes('face is old')), 'warnings in Simli\'s token answer are logged for the operator', warns.join(' | '))
      t.ok(!warns.some(w => w.includes(KEY)), 'without the key')
    } finally { console.warn = realWarn }
  }
  {
    // When Simli itself refuses a request (a plan limit, a face this plan cannot use, a bad key) the reason has to
    // reach our log as readable words, with Simli's HTTP status: that line is the only place anyone will look.
    const refuse = (status, body, onlyPath = '/compose/token') => async (url) => {
      if (String(url).endsWith(onlyPath)) return { ok: false, status, json: async () => { if (body === 'not-json') throw new SyntaxError('Unexpected token <'); return body } }
      if (String(url).endsWith('/compose/token')) return json({ session_token: 'tok-xyz' })
      if (String(url).endsWith('/compose/ice')) return json([])
      throw new Error(`unexpected ${url}`)
    }
    const attempt = async (status, body, onlyPath) => {
      const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: refuse(status, body, onlyPath) })
      try { await p.createRealtimeSession({ faceId: FACE }); return null } catch (e) { return e }
    }
    let e = await attempt(402, { detail: 'Your plan does not include this face.' })
    t.eq([e?.code, e?.status], ['avatar-request-failed', 402], 'a refusal from Simli keeps its code and its HTTP status')
    t.ok(/402/.test(e?.message || '') && /does not include this face/.test(e?.message || ''), 'and the message carries both the status and Simli\'s own words', e?.message)
    t.ok(/\/compose\/token/.test(e?.message || ''), 'and says which call was refused', e?.message)
    e = await attempt(422, { detail: [{ loc: ['body', 'faceId'], msg: 'field required', type: 'missing' }, { loc: ['body', 'maxSessionLength'], msg: 'must be positive', type: 'value_error' }] })
    t.ok(/field required/.test(e?.message || '') && /must be positive/.test(e?.message || ''), 'a list of validation problems is written out, not shown as [object Object]', e?.message)
    t.ok(!/object Object/.test(e?.message || ''), 'never "[object Object]"')
    e = await attempt(401, { error: 'Invalid API key' })
    t.ok(/401/.test(e?.message || '') && /Invalid API key/.test(e?.message || ''), 'an answer that uses "error" instead of "detail" is read too', e?.message)
    e = await attempt(500, 'not-json')
    t.ok(/500/.test(e?.message || '') && !/undefined|null/.test(e?.message || ''), 'a refusal with no readable body still says the status, with no junk', e?.message)
    e = await attempt(403, { detail: { nested: 'x' } })
    t.ok(/403/.test(e?.message || '') && !/object Object/.test(e?.message || ''), 'an odd detail is dropped rather than printed as an object', e?.message)
    e = await attempt(400, { detail: 'x'.repeat(2000) })
    t.ok((e?.message || '').length < 600, 'a very long reason is cut, so a log line stays one line', String((e?.message || '').length))
    e = await attempt(502, { detail: 'no key: ' + KEY })
    t.ok(!(e?.message || '').includes(KEY), 'the API key is never in the message, even if Simli were to echo it back')
    // a refusal at the ICE step is explained the same way
    e = await attempt(503, { detail: 'ice servers unavailable' }, '/compose/ice')
    t.ok(/503/.test(e?.message || '') && /ice servers unavailable/.test(e?.message || '') && /\/compose\/ice/.test(e?.message || ''), 'a refusal at the ICE step is explained the same way', e?.message)
    // a 200 that is not a usable token carries its reason too
    const noToken = async (url) => String(url).endsWith('/compose/token') ? json({ session_token: 'FAIL TOKEN', detail: [{ msg: 'face not found' }] }) : json([])
    try { await new SimliAvatarProvider({ apiKey: KEY, fetchImpl: noToken }).createRealtimeSession({ faceId: FACE }); e = null } catch (err) { e = err }
    t.eq(e?.code, 'avatar-session-failed', 'an unusable token keeps its own code')
    t.ok(/face not found/.test(e?.message || '') && !/object Object/.test(e?.message || ''), 'and its reason is written out too', e?.message)
  }
  t.eq(parseCameraZoom(undefined), null, 'zoom: unset means Simli\'s own framing')
  for (const [input, expected] of [[null, null], ['', null], ['   ', null], ['1.5', 1.5], [1.5, 1.5], [' 2 ', 2], ['4', 4], ['0.8', 0.8], ['4.01', null], ['0', null], ['-1', null], ['abc', null], ['NaN', null], ['Infinity', null], [true, null]]) {
    t.eq(parseCameraZoom(input), expected, `zoom: ${JSON.stringify(input)} -> ${expected}`)
  }
  {
    const api = simliApi(); const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api, cameraZoom: 1.5 })
    await p.createRealtimeSession({ faceId: FACE })
    t.eq(tokenBody(api).camera, { zoom: 1.5 }, 'a valid SIMLI_CAMERA_ZOOM is sent as the starting camera zoom')
    const api2 = simliApi(); const p2 = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api2, cameraZoom: 9 })
    await p2.createRealtimeSession({ faceId: FACE })
    t.eq('camera' in tokenBody(api2), false, 'an out-of-range zoom is dropped, never sent')
  }
  // The picture shape: a wide frame, so the interviewer can fill a laptop screen like a real video call (Trinity-2 faces).
  {
    const SIMLI_ENV_FOR_FRAMING = { INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: KEY }
    t.eq([providerMod.DEFAULT_STREAM_WIDTH, providerMod.DEFAULT_STREAM_HEIGHT], [1366, 768], 'the default wide picture is 1366x768, the 16:9 size Simli\'s own interview example uses')
    for (const [w, h, ok] of [[1366, 768, true], [1280, 720, true], [1920, 1080, true], [1024, 576, true], [768, 768, true], [768, 1365, true], [720, 1280, true], [910, 512, true], [911, 512, true], [1600, 900, true], [1366, 767, false], [1000, 700, false], [800, 600, false], [511, 511, false], [1920, 1081, false], [2560, 1440, false], [3840, 2160, false], [1366.5, 768, false], ['1366', 768, false], [null, null, false], [NaN, 768, false]]) {
      t.eq(providerMod.isAllowedStreamShape(w, h), ok, `shape ${JSON.stringify(w)}x${JSON.stringify(h)} ${ok ? 'is allowed' : 'is refused'}`)
    }
    const dflt = { streaming_width: 1366, streaming_height: 768, avatar_position_x: 0.5, avatar_position_y: 1 }
    t.eq(providerMod.parseStreamFraming({}), dflt, 'framing: nothing set = the default wide picture, centred, anchored at the bottom')
    t.eq(providerMod.parseStreamFraming(undefined), providerMod.parseStreamFraming(process.env), 'framing: no argument reads the real environment')
    t.eq(providerMod.parseStreamFraming({ SIMLI_STREAM_FRAMING: 'off' }), null, 'framing: off = ask for no size')
    t.eq(providerMod.parseStreamFraming({ SIMLI_STREAM_FRAMING: ' OFF ' }), null, 'framing: off is read leniently')
    t.eq(providerMod.parseStreamFraming({ SIMLI_STREAM_FRAMING: 'on' }), dflt, 'framing: any other value of the switch keeps it on')
    t.eq(providerMod.parseStreamFraming({ SIMLI_STREAM_WIDTH: '1280', SIMLI_STREAM_HEIGHT: '720' }), { ...dflt, streaming_width: 1280, streaming_height: 720 }, 'framing: a valid size is taken as written')
    t.eq(providerMod.parseStreamFraming({ SIMLI_STREAM_WIDTH: '1280' }), dflt, 'framing: only one side given = the default size (never half of a size)')
    t.eq(providerMod.parseStreamFraming({ SIMLI_STREAM_WIDTH: '1280', SIMLI_STREAM_HEIGHT: '800' }), dflt, 'framing: a shape Simli would refuse = the default size')
    t.eq(providerMod.parseStreamFraming({ SIMLI_STREAM_WIDTH: 'wide', SIMLI_STREAM_HEIGHT: 'tall' }), dflt, 'framing: text = the default size')
    t.eq(providerMod.parseStreamFraming({ SIMLI_AVATAR_POSITION_X: '0.4', SIMLI_AVATAR_POSITION_Y: '0.9' }), { ...dflt, avatar_position_x: 0.4, avatar_position_y: 0.9 }, 'framing: positions in 0..1 are taken')
    t.eq(providerMod.parseStreamFraming({ SIMLI_AVATAR_POSITION_X: '0', SIMLI_AVATAR_POSITION_Y: '0' }), { ...dflt, avatar_position_x: 0, avatar_position_y: 0 }, 'framing: zero is a real position, not "unset"')
    t.eq(providerMod.parseStreamFraming({ SIMLI_AVATAR_POSITION_X: '1.5', SIMLI_AVATAR_POSITION_Y: '-1' }), dflt, 'framing: positions outside 0..1 = the defaults')
    t.eq(providerMod.parseStreamFraming({ SIMLI_AVATAR_POSITION_X: '', SIMLI_AVATAR_POSITION_Y: 'abc' }), dflt, 'framing: empty / text positions = the defaults')

    // asked for in the token request, next to everything that was already there
    const api = simliApi(); const p = new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api, framing: dflt, cameraZoom: 1.2 })
    await p.createRealtimeSession({ faceId: FACE, sessionAggregator: 'interview:abc' })
    const body = tokenBody(api)
    t.eq([body.streaming_width, body.streaming_height, body.avatar_position_x, body.avatar_position_y], [1366, 768, 0.5, 1], 'the wide picture is asked for in the token request')
    t.eq([body.faceId, body.apiVersion, body.handleSilence, body.audioInputFormat, body.camera], [FACE, 'v2', true, 'pcm16', { zoom: 1.2 }], 'next to everything the request already carried')
    t.eq(api.calls.filter(c => c.url.endsWith('/compose/token')).length, 1, 'one token request when Simli accepts it')
    // without a framing nothing about the shape is sent
    const api0 = simliApi(); await new SimliAvatarProvider({ apiKey: KEY, fetchImpl: api0 }).createRealtimeSession({ faceId: FACE })
    t.eq(Object.keys(tokenBody(api0)).filter(k => /^(streaming_|avatar_position)/.test(k)), [], 'framing null: no size field is sent')

    // Simli refuses the shape: the session is asked for again WITHOUT it (the candidate loses nothing but the wide picture)
    const warns = []; const realWarn = console.warn; console.warn = (...a) => warns.push(a.join(' '))
    try {
      for (const status of [400, 403, 422]) {
        const seen = []
        const refuseShape = async (url, o = {}) => {
          seen.push({ url: String(url), body: o.body ? JSON.parse(o.body) : null })
          if (String(url).endsWith('/compose/token')) {
            const b = JSON.parse(o.body)
            if ('streaming_width' in b) return json({ detail: 'streaming_width not allowed on this plan' }, status)
            return json({ session_token: 'tok-narrow' })
          }
          if (String(url).endsWith('/compose/ice')) return json([])
          throw new Error(`unexpected ${url}`)
        }
        const handle = await new SimliAvatarProvider({ apiKey: KEY, fetchImpl: refuseShape, framing: dflt }).createRealtimeSession({ faceId: FACE })
        const tokens = seen.filter(s => s.url.endsWith('/compose/token'))
        t.eq([handle.sessionToken, tokens.length], ['tok-narrow', 2], `a ${status} about the picture shape: asked again, and the session starts`)
        t.ok('streaming_width' in tokens[0].body && !Object.keys(tokens[1].body).some(k => /^(streaming_|avatar_position)/.test(k)), `${status}: the second request carries no shape at all`)
        t.eq([tokens[1].body.faceId, tokens[1].body.maxIdleTime, tokens[1].body.audioInputFormat], [FACE, 480, 'pcm16'], `${status}: and the rest of it is the same`)
      }
      t.ok(warns.some(w => /wide picture was refused/.test(w) && /not allowed on this plan/.test(w)), 'the refusal and Simli\'s reason are logged', warns.join(' | '))
      t.ok(!warns.some(w => w.includes(KEY)), 'without the key')
    } finally { console.warn = realWarn }
    // failures that are not about the shape are not retried
    for (const status of [401, 429, 500, 503]) {
      let calls = 0
      const down = async (url) => { if (String(url).endsWith('/compose/token')) { calls++; return json({ detail: 'nope' }, status) } return json([]) }
      let err = null
      try { await new SimliAvatarProvider({ apiKey: KEY, fetchImpl: down, framing: dflt }).createRealtimeSession({ faceId: FACE }) } catch (e) { err = e }
      t.eq([calls, err?.status], [1, status], `a ${status} is not about the shape: one request, raised as it is`)
    }
    // no shape was sent, so a 422 cannot be about it: not retried
    {
      let calls = 0
      const bad = async (url) => { if (String(url).endsWith('/compose/token')) { calls++; return json({ detail: 'bad' }, 422) } return json([]) }
      let err = null
      try { await new SimliAvatarProvider({ apiKey: KEY, fetchImpl: bad }).createRealtimeSession({ faceId: FACE }) } catch (e) { err = e }
      t.eq([calls, err?.status], [1, 422], 'with no shape asked for, a 422 is raised after one request')
    }
    // the production factory asks for the wide picture by default and honours the switches
    const wide = getAvatarProvider(SIMLI_ENV_FOR_FRAMING)
    t.ok(wide._framing && wide._framing.streaming_width === 1366, 'the production provider asks for the wide picture by default')
    t.eq(getAvatarProvider({ ...SIMLI_ENV_FOR_FRAMING, SIMLI_STREAM_FRAMING: 'off' })._framing, null, 'and SIMLI_STREAM_FRAMING=off turns that off')
    t.ok(getAvatarProvider({ ...SIMLI_ENV_FOR_FRAMING, SIMLI_STREAM_WIDTH: '1280', SIMLI_STREAM_HEIGHT: '720' }) !== wide, 'a changed shape builds a new provider')
    t.ok(getAvatarProvider(SIMLI_ENV_FOR_FRAMING) === wide, 'and the same settings reuse one')
  }
  {
    // voice + delivery reach the text-to-speech step, and only when given
    const seen = []
    const tts = { name: 'fake', supportsTTS: () => true, synthesizeSpeech: async params => { seen.push(params); return { bytes: Buffer.alloc(4800), sampleRate: 24000 } } }
    const p = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts })
    await p.prepareSpeechAudio({ text: '  Tell me about yourself.  ', userId: 'u1', voice: 'coral', instructions: 'Be warm.' })
    t.eq(seen[0], { text: 'Tell me about yourself.', userId: 'u1', voice: 'coral', instructions: 'Be warm.' }, 'text is trimmed and voice + instructions are passed through')
    await p.prepareSpeechAudio({ text: 'Hello', userId: 'u1' })
    t.eq(['voice' in seen[1], 'instructions' in seen[1]], [false, false], 'when omitted, the provider\'s own defaults apply (the keys are not sent at all)')
  }
  {
    // the voice is tidied on its way out: dead air before and after the words is shortened, the words are not touched
    const rate = 24000
    const voice = Buffer.alloc(Math.round(rate * 0.5) * 2)                    // half a second of "speech" (a 300 Hz tone)
    for (let i = 0; i < voice.length / 2; i++) voice.writeInt16LE(Math.round(6000 * Math.sin((2 * Math.PI * 300 * i) / rate)), i * 2)
    const line = Buffer.concat([Buffer.alloc(Math.round(rate * 0.3) * 2), voice, Buffer.alloc(Math.round(rate * 0.4) * 2)])   // 300 ms before, 400 ms after
    const tts = { name: 'fake', supportsTTS: () => true, synthesizeSpeech: async () => ({ bytes: line, sampleRate: rate }) }
    const saved = process.env.INTERVIEW_AUDIO_POLISH
    try {
      delete process.env.INTERVIEW_AUDIO_POLISH
      const polished = await new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts, speechCache: null }).prepareSpeechAudio({ text: 'Tidy.', userId: 'u1' })
      t.near(polished.durationMs, 500 + 30 + 100, 25, 'by default the line keeps its words plus a breath before (30 ms) and 100 ms after, not the 700 ms of silence the voice model added')
      process.env.INTERVIEW_AUDIO_POLISH = 'off'
      const raw = await new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts, speechCache: null }).prepareSpeechAudio({ text: 'Tidy.', userId: 'u1' })
      t.near(raw.durationMs, 1200, 2, 'with INTERVIEW_AUDIO_POLISH=off the whole line is sent as the voice model made it')
    } finally {
      if (saved === undefined) delete process.env.INTERVIEW_AUDIO_POLISH; else process.env.INTERVIEW_AUDIO_POLISH = saved
    }
  }
  {
    // the same line is made once (the speech memory), and a different voice or delivery is a different line
    let made = 0
    const gate = { wait: null }
    const tts = { name: 'fake', supportsTTS: () => true, synthesizeSpeech: async () => { made += 1; if (gate.wait) await gate.wait; return { bytes: Buffer.alloc(48000), sampleRate: 24000 } } }
    const p = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts })
    const a = await p.prepareSpeechAudio({ text: 'Hello there.', userId: 'u1', voice: 'coral', instructions: 'Be warm.' })
    t.eq([a.format, a.sampleRate, a.channels], ['pcm_s16le', 16000, 1], 'the audio is 16-bit mono at the rate the picture service takes')
    t.near(a.durationMs, 1000, 2, 'the length is sent along (one second of 24 kHz sound is one second at 16 kHz), so the page can pace and time out without guessing')
    t.eq(a.audioBase64.length, Math.ceil(32000 / 3) * 4, 'and the audio is the right size for that length')
    const b = await p.prepareSpeechAudio({ text: '  Hello there.  ', userId: 'someone-else', voice: 'coral', instructions: 'Be warm.' })
    t.eq([made, b === a], [1, true], 'the same words in the same voice and delivery are made once, whoever asks')
    await p.prepareSpeechAudio({ text: 'Hello there.', userId: 'u1', voice: 'sage', instructions: 'Be warm.' })
    await p.prepareSpeechAudio({ text: 'Hello there.', userId: 'u1', voice: 'coral', instructions: 'Be stern.' })
    await p.prepareSpeechAudio({ text: 'Hello there!', userId: 'u1', voice: 'coral', instructions: 'Be warm.' })
    t.eq(made, 4, 'a different voice, a different delivery, or different words are each made separately')

    // two requests at the same moment are one job
    let release
    gate.wait = new Promise((r) => { release = r })
    const before = made
    const first = p.prepareSpeechAudio({ text: 'At the same moment.', userId: 'u1', voice: 'coral' })
    const second = p.prepareSpeechAudio({ text: 'At the same moment.', userId: 'u1', voice: 'coral' })
    await new Promise((r) => setImmediate(r))
    release()
    const [one, two] = await Promise.all([first, second])
    gate.wait = null
    t.eq([made - before, one === two], [1, true], 'two requests for one line at the same moment cost one speech job')

    // a failure is not kept
    let calls = 0
    const flaky = { name: 'flaky', supportsTTS: () => true, synthesizeSpeech: async () => { calls += 1; if (calls === 1) throw new Error('busy'); return { bytes: Buffer.alloc(4800), sampleRate: 24000 } } }
    const pf = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: flaky })
    await t.rejects(() => pf.prepareSpeechAudio({ text: 'Try again.', userId: 'u1' }), 'the first attempt fails')
    const ok = await pf.prepareSpeechAudio({ text: 'Try again.', userId: 'u1' })
    t.eq([calls, ok.format], [2, 'pcm_s16le'], 'the next request tries again and succeeds')

    // A line with no usable sound in it is a failure too, and is not remembered. (The speech service can answer with an empty body, or
    // a click; remembered, it would silence that line for everyone for the length of the memory, which is HOURS for the fixed
    // acknowledgement lines.)
    let hollowCalls = 0
    const hollow = { name: 'hollow', supportsTTS: () => true, synthesizeSpeech: async () => { hollowCalls += 1; return { bytes: Buffer.alloc(hollowCalls === 1 ? 0 : hollowCalls === 2 ? 480 : 4800), sampleRate: 24000 } } }
    const ph = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: hollow })
    const empty = await ph.prepareSpeechAudio({ text: 'Say something.', userId: 'u1', lasting: true }).catch((e) => e)
    t.eq(empty?.code, 'avatar-speech-empty', 'a speech service that returns no sound at all is an error with its own code, not an empty line')
    const click = await ph.prepareSpeechAudio({ text: 'Say something.', userId: 'u1', lasting: true }).catch((e) => e)
    t.eq([click?.code, hollowCalls], ['avatar-speech-empty', 2], 'so is a 10 ms click, and the second request was made afresh (the empty one was not kept)')
    const fine = await ph.prepareSpeechAudio({ text: 'Say something.', userId: 'u1', lasting: true })
    t.eq([hollowCalls, fine.format, fine.durationMs], [3, 'pcm_s16le', 100], 'and when the service does produce sound, the next request gets it')
    const again = await ph.prepareSpeechAudio({ text: 'Say something.', userId: 'u1', lasting: true })
    t.eq([hollowCalls, again === fine], [3, true], 'which is then remembered as usual')
  }
  {
    // the memory can be turned off, or replaced
    let made = 0
    const tts = { name: 'fake', supportsTTS: () => true, synthesizeSpeech: async () => { made += 1; return { bytes: Buffer.alloc(4800), sampleRate: 24000 } } }
    const off = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts, speechCache: null })
    await off.prepareSpeechAudio({ text: 'Same.', userId: 'u1' })
    await off.prepareSpeechAudio({ text: 'Same.', userId: 'u1' })
    t.eq(made, 2, 'with the speech memory switched off (speechCache: null) every request is made afresh')
    const mine = { calls: 0, getOrMake(key, make) { this.calls += 1; return make() } }
    const custom = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts, speechCache: mine })
    await custom.prepareSpeechAudio({ text: 'Same.', userId: 'u1' })
    t.eq(mine.calls, 1, 'and a memory of the caller\'s own can be used instead')
    // fixed lines (the acknowledgement bank) ask the memory to keep them for hours; nothing else does
    const seenOptions = []
    const spy = { getOrMake(key, make, options) { seenOptions.push(options); return make() } }
    const spied = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts, speechCache: spy })
    await spied.prepareSpeechAudio({ text: 'Fixed line.', userId: 'u1', lasting: true })
    await spied.prepareSpeechAudio({ text: 'Ordinary line.', userId: 'u1' })
    await spied.prepareSpeechAudio({ text: 'Odd flag.', userId: 'u1', lasting: 'yes' })
    t.eq(seenOptions.map((o) => o?.lasting === true), [true, false, false], 'only an explicit lasting: true reaches the memory as a long-lived line')
    const a = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts })
    const b = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts })
    made = 0
    await a.prepareSpeechAudio({ text: 'Same.', userId: 'u1' })
    await b.prepareSpeechAudio({ text: 'Same.', userId: 'u1' })
    t.eq(made, 2, 'two providers do not share a memory')
  }
  {
    // speech made ahead of time
    let made = 0
    const tts = { name: 'fake', supportsTTS: () => true, synthesizeSpeech: async () => { made += 1; return { bytes: Buffer.alloc(9600), sampleRate: 24000 } } }
    const p = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: tts })
    t.eq(p.warmSpeechAudio({ text: 'Warm me up.', userId: 'u1', voice: 'coral', instructions: 'Calm.' }), undefined, 'making speech ahead of time returns nothing and does not make anyone wait')
    const asked = await p.prepareSpeechAudio({ text: 'Warm me up.', userId: 'u1', voice: 'coral', instructions: 'Calm.' })
    t.eq([made, asked.format], [1, 'pcm_s16le'], 'a line made ahead is what the page gets later, without a second speech job')
    p.warmSpeechAudio({ text: 'Warm me up.', userId: 'u1', voice: 'coral', instructions: 'Calm.' })
    await new Promise((r) => setImmediate(r))
    t.eq(made, 1, 'and making it ahead twice makes it once')

    // it never throws, whatever it is given or whatever goes wrong
    for (const bad of [undefined, null, {}, { text: '' }, { text: '   ' }, { text: 42 }, 'text']) {
      let threw = false
      try { p.warmSpeechAudio(bad) } catch { threw = true }
      t.eq(threw, false, `making ${JSON.stringify(bad)} ahead of time is quietly ignored`)
    }
    const broken = new SimliAvatarProvider({ apiKey: KEY, ttsProvider: { name: 'broken', supportsTTS: () => true, synthesizeSpeech: async () => { throw new Error('speech service down') } } })
    let unhandled = null
    const onUnhandled = (e) => { unhandled = e }
    process.once('unhandledRejection', onUnhandled)
    broken.warmSpeechAudio({ text: 'This will fail.', userId: 'u1' })
    await new Promise((r) => setTimeout(r, 30))
    process.off('unhandledRejection', onUnhandled)
    t.eq(unhandled, null, 'a failure while making speech ahead is not an unhandled error (nothing crashes later)')
    const lateAsk = await broken.prepareSpeechAudio({ text: 'This will fail.', userId: 'u1' }).catch((e) => e)
    t.ok(lateAsk instanceof Error, 'and the real request, when it comes, sees the real failure rather than a remembered one')

    const noKey = new SimliAvatarProvider({ apiKey: null, ttsProvider: tts })
    made = 0
    noKey.warmSpeechAudio({ text: 'No key.', userId: 'u1' })
    await new Promise((r) => setImmediate(r))
    t.eq(made, 0, 'an unconfigured provider makes nothing (and says nothing)')
  }
  {
    // the base provider knows the method too, so nothing has to check which provider is in use
    const { InterviewAvatarProvider, NullAvatarProvider } = await import('@/services/interview/avatar/avatar-provider.js')
    for (const Provider of [InterviewAvatarProvider, NullAvatarProvider]) {
      const base = new Provider()
      t.eq(typeof base.warmSpeechAudio, 'function', `${Provider.name}: can be asked to make speech ahead of time`)
      t.eq(base.warmSpeechAudio({ text: 'x' }), undefined, `${Provider.name}: and by default does nothing`)
    }
  }

  // =========================================================================================================
  t.section('5. the switch and what the page is told')
  const SIMLI_ENV = { INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: KEY }
  resetNet()
  t.eq([avatarProviderMode({}), avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'simli' }), avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: ' INTERNAL ' }), avatarProviderMode({ INTERVIEW_AVATAR_PROVIDER: 'true' })], ['none', 'simli', 'internal', 'none'], 'the mode reads none / simli / internal and treats anything else as none')
  {
    const p = getAvatarProvider(SIMLI_ENV)
    t.eq([p.providerName, p.isConfigured(), p.hasBudgetGuard], ['simli', true, true], 'the production factory always attaches the spending guard')
    t.ok(getAvatarProvider(SIMLI_ENV) === p, 'the same settings reuse one provider')
    t.ok(getAvatarProvider({ ...SIMLI_ENV, SIMLI_MONTHLY_MINUTES_CAP: '20' }) !== p, 'a changed cap builds a new provider that honours it')
    t.ok(getAvatarProvider({ ...SIMLI_ENV, SIMLI_CAMERA_ZOOM: '1.4' }) !== p, 'and so does a changed zoom')
    t.eq(getAvatarProvider({ INTERVIEW_AVATAR_PROVIDER: 'simli', SIMLI_API_KEY: '__missing__' }).providerName, 'null', 'the registry\'s "__missing__" sentinel is not a key')
  }
  {
    const view = toPublicAvatarView(1, SIMLI_ENV)
    t.eq(view, { character_id: 1, available: true, provider: 'simli' }, 'with a key the page is told a Simli avatar is available')
    const text = JSON.stringify(view) + JSON.stringify(toPublicAvatarView(5, SIMLI_ENV))
    t.ok(!text.includes(KEY) && !Object.values(SIMLI_PRESET_FACES).some(f => text.includes(f.id)), 'the view carries neither the key nor any face id')
    t.eq(toPublicAvatarView(3, { INTERVIEW_AVATAR_PROVIDER: 'internal' }), { character_id: 3, available: true, provider: 'internal' }, 'the opt-in illustrated avatar is offered when asked for')
    t.eq(toPublicAvatarView(3, {}), { character_id: 3, available: false, reason: 'avatar_disabled', provider: 'null' }, 'by default no avatar is offered (the plain voice orb)')
    t.eq(toPublicAvatarView(0, SIMLI_ENV), null, 'no character, no avatar block')

    // once the cap is known to be reached the page is told so and shows the voice orb without trying
    net.usedSeconds = 44 * MIN
    const p = getAvatarProvider(SIMLI_ENV)
    let err = null
    try { await p.createRealtimeSession({ faceId: FACE }) } catch (e) { err = e }
    t.eq([err?.code, err?.reason], ['avatar-unavailable', 'monthly_cap'], 'through the real factory and the real guard, a used-up month refuses the session')
    t.eq(tokenCalls().length + iceCalls().length, 0, 'and nothing but the history was asked of Simli')
    t.eq(toPublicAvatarView(1, SIMLI_ENV), { character_id: 1, available: false, reason: 'monthly_cap', provider: 'simli' }, 'and the session view then says "not available: monthly_cap"')
    simliBudget.reset(); resetNet(); net.usedSeconds = 5 * MIN
    t.eq(toPublicAvatarView(1, SIMLI_ENV).available, true, 'after a reset the view offers the avatar again')
    const ok = await getAvatarProvider(SIMLI_ENV).createRealtimeSession({ faceId: FACE })
    t.eq([ok.sessionToken, ok.maxSessionLengthSec], ['tok-abc', 40 * MIN], 'with 5 of 45 minutes used a session starts, limited to the remaining 40 minutes')
    simliBudget.reset(); resetNet(); net.historyStatus = 500
    let err2 = null
    try { await getAvatarProvider(SIMLI_ENV).createRealtimeSession({ faceId: FACE }) } catch (e) { err2 = e }
    t.eq(err2?.reason, 'budget_unknown', 'if Simli\'s history is down, no session starts (fail closed)')
    t.eq(toPublicAvatarView(1, SIMLI_ENV).reason, 'budget_unknown', 'and the page is not offered the avatar for that moment')
    simliBudget.reset(); resetNet()
  }

  // =========================================================================================================
  t.section('6. each interviewer\'s own voice')
  const FEMALE = INTERVIEWER_CHARACTERS.filter(c => c.visual.genderPresentation === 'woman').map(c => c.id)
  const MALE = INTERVIEWER_CHARACTERS.filter(c => c.visual.genderPresentation === 'man').map(c => c.id)
  const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse']
  t.eq(Object.keys(AVATAR_VOICES).map(Number).sort((a, b) => a - b), INTERVIEWER_CHARACTERS.map(c => c.id), 'every interviewer in the roster has a voice (and no one else)')
  t.ok(Object.values(AVATAR_VOICES).every(v => OPENAI_VOICES.includes(v)), 'every voice is a real OpenAI voice name', Object.values(AVATAR_VOICES).join(','))
  t.eq(new Set(Object.values(AVATAR_VOICES)).size, 9, 'no two interviewers share a voice')
  t.ok(Object.isFrozen(AVATAR_VOICES), 'the mapping cannot be changed at run time')
  t.eq([FEMALE.length, MALE.length], [5, 4], 'sanity: five women and four men in the roster')
  const femaleVoices = new Set(FEMALE.map(id => AVATAR_VOICES[id])); const maleVoices = new Set(MALE.map(id => AVATAR_VOICES[id]))
  t.ok(![...femaleVoices].some(v => maleVoices.has(v)), 'women and men never share a voice')
  t.ok([...maleVoices].every(v => ['ash', 'ballad', 'echo', 'fable', 'onyx', 'verse'].includes(v)), 'the men use deeper, male-sounding voices', [...maleVoices].join(','))
  t.ok([...femaleVoices].every(v => ['alloy', 'coral', 'nova', 'sage', 'shimmer'].includes(v)), 'the women use female-sounding voices', [...femaleVoices].join(','))
  t.eq(voiceForCharacter(1), 'coral', 'Amara speaks with coral'); t.eq(voiceForCharacter(4), 'onyx', 'Peter with onyx')
  t.eq(voiceForCharacter(99, {}), FALLBACK_VOICE, 'an unknown interviewer gets the neutral fallback voice')
  t.eq(voiceForCharacter(undefined, { INTERVIEW_TTS_VOICE: ' sage ' }), 'sage', 'or the operator\'s configured default voice')
  t.eq(voiceForCharacter(3, { INTERVIEW_TTS_VOICE: 'sage' }), AVATAR_VOICES[3], 'a known interviewer keeps their own voice whatever the default is')

  t.section('7. empathy through delivery: the moment of the interview')
  const ans = (verdict, overall_score) => ({ answer: 'x', evaluation: { ...(verdict !== undefined ? { verdict } : {}), ...(overall_score !== undefined ? { overall_score } : {}) } })
  for (const [label, session, expected] of [
    ['no answers yet', { answers: [] }, 'opening'], ['no answers field', {}, 'opening'], ['a missing session', null, 'opening'], ['undefined', undefined, 'opening'],
    ['an excellent answer', { answers: [ans('excellent')] }, 'after_strong'], ['a strong answer', { answers: [ans('strong')] }, 'after_strong'], ['capital letters', { answers: [ans('STRONG')] }, 'after_strong'],
    ['a weak answer', { answers: [ans('weak')] }, 'after_weak'], ['needs improvement', { answers: [ans('needs_improvement')] }, 'after_weak'],
    ['a high score and no verdict', { answers: [ans(undefined, 88)] }, 'after_strong'], ['75 exactly', { answers: [ans(undefined, 75)] }, 'after_strong'], ['a middling score', { answers: [ans(undefined, 60)] }, 'steady'], ['49', { answers: [ans(undefined, 49)] }, 'after_weak'], ['a low score', { answers: [ans(undefined, 20)] }, 'after_weak'],
    ['an unknown verdict, middling score', { answers: [ans('fine', 60)] }, 'steady'], ['the verdict wins over the score', { answers: [ans('weak', 95)] }, 'after_weak'],
    ['no evaluation at all', { answers: [{ answer: 'x' }] }, 'steady'], ['an empty evaluation', { answers: [ans()] }, 'steady'], ['a junk answer entry', { answers: [null] }, 'steady'],
    ['only the LAST answer counts (strong, then weak)', { answers: [ans('excellent'), ans('weak')] }, 'after_weak'], ['only the LAST answer counts (weak, then strong)', { answers: [ans('weak'), ans('strong')] }, 'after_strong'],
    ['answers that is not a list', { answers: 'nope' }, 'opening'],
  ]) t.eq(momentForSession(session), expected, `moment: ${label} -> ${expected}`)

  const MOMENTS = ['opening', 'after_strong', 'after_weak', 'steady', 'closing']
  const byMoment = Object.fromEntries(MOMENTS.map(m => [m, speechInstructions({ characterId: 1, moment: m })]))
  t.eq(new Set(MOMENTS.map(m => byMoment[m].instructions)).size, 5, 'the five moments are delivered differently')
  t.ok(/welcoming/i.test(byMoment.opening.instructions), 'the opening is welcoming and relaxed')
  t.ok(/wrapping up a good conversation/i.test(byMoment.closing.instructions) && /unhurried/i.test(byMoment.closing.instructions) && /never sound like you are announcing a result/i.test(byMoment.closing.instructions), 'the goodbye is warm and unhurried, and never announces a result')
  t.eq(expressionForMoment('closing'), 'ACKNOWLEDGING', 'and its expression is the roster\'s ACKNOWLEDGING')
  t.eq(momentForSession({ answers: [ans('weak'), ans('weak')] }), 'after_weak', 'the goodbye is never read off a session: the caller asks for it by name')
  t.ok(/appreciative/i.test(byMoment.after_strong.instructions), 'after a strong answer the interviewer sounds genuinely appreciative')
  t.ok(/gentle/i.test(byMoment.after_weak.instructions) && /patient/i.test(byMoment.after_weak.instructions) && /reassuring/i.test(byMoment.after_weak.instructions), 'after a weak answer the interviewer is gentle, patient and reassuring')
  t.ok(/never sound disappointed or critical/i.test(byMoment.after_weak.instructions), 'and is told never to sound disappointed or critical')
  t.ok(MOMENTS.filter(m => m !== 'after_weak').every(m => !/disappoint|critical|sceptic|skeptic|cold|harsh/i.test(byMoment[m].instructions)), 'no other moment mentions a negative tone')
  t.eq(speechInstructions({ characterId: 1, moment: 'nonsense' }).moment, 'steady', 'an unknown moment is treated as steady')
  t.eq(speechInstructions({ characterId: 1 }).moment, 'steady', 'and so is a missing one')
  t.eq(JSON.stringify(speechInstructions({ characterId: 1, moment: 'opening' })), JSON.stringify(speechInstructions({ characterId: 1, moment: 'opening' })), 'the same inputs always give the same instructions')
  t.eq(expressionForMoment('after_strong'), 'IMPRESSED', 'a strong answer maps to the roster\'s IMPRESSED expression'); t.eq(expressionForMoment('after_weak'), 'SUPPORTIVE', 'a weak answer to SUPPORTIVE (never SKEPTICAL or CONCERNED)')
  t.ok(!['SKEPTICAL', 'CONCERNED', 'SERIOUS'].includes(MOMENTS.map(expressionForMoment).find(e => ['SKEPTICAL', 'CONCERNED', 'SERIOUS'].includes(e)) ?? ''), 'no moment ever maps to a negative-looking expression')
  for (const c of INTERVIEWER_CHARACTERS) {
    const s = speechInstructions({ characterId: c.id, moment: 'steady', warmth: c.personality.baseWarmth })
    t.eq(s.voice, AVATAR_VOICES[c.id], `${c.displayName}: the voice is theirs`)
    const style = c.personality.baseCommunicationStyle.split(/\s+[—–-]\s+/)[0]
    t.ok(s.instructions.includes(style), `${c.displayName}: the instructions carry their own manner ("${style}")`, s.instructions)
    t.ok(!/undefined|null|NaN|\[object/.test(s.instructions), `${c.displayName}: no stray undefined/null in the instructions`)
    t.inRange(s.instructions.length, 200, 900, `${c.displayName}: the instructions are a sensible length`)
  }
  t.ok(/warmth: high/i.test(speechInstructions({ characterId: 1, warmth: 5 }).instructions) && /warmth: high/i.test(speechInstructions({ characterId: 1, warmth: 4 }).instructions), 'a warmth of 4-5 adds a friendly line')
  t.ok(/composed and professional/i.test(speechInstructions({ characterId: 1, warmth: 2 }).instructions) && /composed and professional/i.test(speechInstructions({ characterId: 1, warmth: 1 }).instructions), 'a warmth of 1-2 adds a composed line')
  t.ok(!/warmth:/i.test(speechInstructions({ characterId: 1, warmth: 3 }).instructions) && !/warmth:/i.test(speechInstructions({ characterId: 1 }).instructions), 'a middle or missing warmth adds nothing')
  t.ok(speechInstructions({ characterId: 99, moment: 'opening' }).instructions.length > 100 && speechInstructions({ characterId: 99 }).voice === FALLBACK_VOICE, 'an unknown interviewer still gets safe instructions and the fallback voice')
  t.ok(/say exactly the words given/i.test(byMoment.steady.instructions), 'the model is told to say exactly the given words (delivery changes, the words never do)')
  {
    const session = { persona: { character: { id: 7 }, warmth: 2 }, answers: [ans('weak', 30)] }
    const d = avatarSpeechDelivery(session)
    t.eq([d.voice, d.moment, d.expression], ['shimmer', 'after_weak', 'SUPPORTIVE'], 'avatarSpeechDelivery(session) combines the persona and the last answer')
    t.ok(/composed and professional/i.test(d.instructions) && /gentle/i.test(d.instructions), 'with Leila\'s composed warmth and a gentle tone')
    t.eq(avatarSpeechDelivery(null).voice, FALLBACK_VOICE, 'a missing session degrades to the fallback voice')
    t.eq(avatarSpeechDelivery({ persona: { character: { id: 4 } }, answers: [ans('excellent')] }).voice, 'onyx', 'Peter is onyx whatever the answers were')
  }

  // =========================================================================================================
  t.section('8. OpenAI speech "instructions"')
  {
    const sent = []
    const p = new OpenAIProvider({ apiKey: 'sk-test-openai' })
    p.client.audio.speech.create = async params => { sent.push(params); return { arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer } }
    const r = await p.synthesizeSpeech({ text: '  Hello there  ', voice: 'coral', instructions: '  Be warm.  ' })
    t.eq(sent[0], { model: 'gpt-4o-mini-tts', voice: 'coral', input: 'Hello there', response_format: 'pcm', instructions: 'Be warm.' }, 'gpt-4o-mini-tts gets the trimmed text, the voice and the trimmed instructions')
    t.eq([r.sampleRate, r.format, r.channels, r.voice, r.bytes.length], [24000, 'pcm_s16le', 1, 'coral', 4], 'the result is raw 24 kHz PCM for the resampler')
    await p.synthesizeSpeech({ text: 'Hi', model: 'tts-1', voice: 'alloy', instructions: 'Be warm.' })
    t.eq('instructions' in sent[1], false, 'older speech models, which reject instructions, never receive them')
    await p.synthesizeSpeech({ text: 'Hi', model: 'GPT-4o-mini-tts', instructions: 'Be warm.' })
    t.eq(sent[2].instructions, 'Be warm.', 'the model name check ignores case')
    await p.synthesizeSpeech({ text: 'Hi', model: 'gpt-4o-tts-next', instructions: 'Be warm.' })
    t.eq(sent[3].instructions, 'Be warm.', 'and covers the whole gpt-4o family')
    for (const [label, instructions] of [['blank', '   '], ['empty', ''], ['a number', 42], ['an object', { a: 1 }], ['null', null], ['undefined', undefined]]) {
      await p.synthesizeSpeech({ text: 'Hi', instructions })
      t.eq('instructions' in sent[sent.length - 1], false, `${label} instructions are not sent`)
    }
    t.eq(sent[sent.length - 1].voice, 'alloy', 'the default voice is used when none is given')
    await t.rejects(() => p.synthesizeSpeech({ text: '   ' }), 'blank text is refused before any request', 'empty-text')
    await t.rejects(() => new OpenAIProvider({ apiKey: '__missing__' }).synthesizeSpeech({ text: 'Hi' }), 'a missing OpenAI key is a clean, coded error', 'provider-unavailable')
  }

  // =========================================================================================================
  t.section('9. the interview service puts it together')
  {
    const { interviewIntelligenceService: svc } = await import('@/services/interview/interview.service.js')
    const { repos } = await import('@/repositories')
    const realInterviewRepo = repos.interview
    const realSynth = OpenAIProvider.prototype.synthesizeSpeech
    const ttsCalls = []
    OpenAIProvider.prototype.synthesizeSpeech = async function (params) { ttsCalls.push(params); return { bytes: Buffer.alloc(4800), sampleRate: 24000, format: 'pcm_s16le', channels: 1, model: 'm', voice: params.voice, requestedAt: '' } }
    const sessions = {
      s_open: { mode: 'video', status: 'in_progress', persona: { character: { id: 1 }, warmth: 4 }, current_question: { question: 'Tell me about yourself.' }, answers: [] },
      s_strong: { mode: 'video', status: 'in_progress', persona: { character: { id: 4 }, warmth: 4 }, current_question: { question: 'What did you learn from that project?' }, answers: [ans('excellent', 93)] },
      s_weak: { mode: 'video', status: 'in_progress', persona: { character: { id: 7 }, warmth: 2 }, current_question: { question: 'How would you handle that differently?' }, answers: [ans('strong', 80), ans('weak', 31)] },
      s_noq: { mode: 'video', status: 'in_progress', persona: { character: { id: 2 } }, current_question: null, answers: [] },
      s_text: { mode: 'text', status: 'in_progress', persona: { character: { id: 1 }, warmth: 4 }, current_question: { question: 'Tell me about yourself.' }, answers: [] },
      s_over: { mode: 'video', status: 'complete', persona: { character: { id: 1 }, warmth: 4 }, current_question: { question: 'Tell me about yourself.' }, answers: [] },
      s_nochar: { mode: 'video', status: 'in_progress', persona: {}, current_question: { question: 'x' }, answers: [] },
      s_char2: { mode: 'video', status: 'in_progress', persona: { character: { id: 2 } }, current_question: { question: 'x' }, answers: [] },
      // a paid picture stream is only ever started for a video interview that is still running
      s_char2_text: { mode: 'text', status: 'in_progress', persona: { character: { id: 2 } }, current_question: { question: 'x' }, answers: [] },
      s_char2_audio: { mode: 'audio', status: 'in_progress', persona: { character: { id: 2 } }, current_question: { question: 'x' }, answers: [] },
      s_char2_nomode: { status: 'in_progress', persona: { character: { id: 2 } }, current_question: { question: 'x' }, answers: [] },
      s_char2_done: { mode: 'video', status: 'complete', persona: { character: { id: 2 } }, current_question: null, answers: [] },
      s_char2_completed: { mode: 'video', status: 'completed', persona: { character: { id: 2 } }, current_question: null, answers: [] },
      s_char2_gone: { mode: 'video', status: 'abandoned', persona: { character: { id: 2 } }, current_question: { question: 'x' }, answers: [] },
    }
    repos.interview = { findById: async (id, userId) => (userId === 'u1' ? sessions[id] || null : null) }
    process.env.INTERVIEW_AVATAR_PROVIDER = 'simli'; process.env.SIMLI_API_KEY = KEY
    try {
      for (const [id, voice, tone, label] of [['s_open', 'coral', /welcoming/i, 'at the start'], ['s_strong', 'onyx', /appreciative/i, 'after a strong answer'], ['s_weak', 'shimmer', /gentle/i, 'after a weak answer']]) {
        ttsCalls.length = 0
        const out = await svc.prepareAvatarSpeech({ userId: 'u1', sessionId: id })
        t.eq([ttsCalls.length, ttsCalls[0]?.voice], [1, voice], `${label}: one speech request, in this interviewer's voice (${voice})`)
        t.ok(tone.test(ttsCalls[0]?.instructions || ''), `${label}: delivered in the right tone`, ttsCalls[0]?.instructions)
        t.eq(ttsCalls[0]?.text, sessions[id].current_question.question, `${label}: the words are exactly the question the engine decided`)
        t.eq(ttsCalls[0]?.userId, 'u1', `${label}: the request is attributed to the candidate for usage logging`)
        t.eq([out.sampleRate, out.format, out.channels, typeof out.audioBase64], [16000, 'pcm_s16le', 1, 'string'], `${label}: the answer is 16 kHz PCM for the avatar`)
        // Exactly what the stored session decides, not merely something that sounds right (this replaces a search through the
        // service's source text for the same promise).
        const decided = avatarSpeechDelivery(sessions[id])
        t.eq([ttsCalls[0]?.voice, ttsCalls[0]?.instructions], [decided.voice, decided.instructions], `${label}: the voice and the delivery are exactly the ones the session's interviewer and the moment decide`)
      }
      // Nothing the browser sends can change the words: whatever else comes with the request (a text, a message, the words
      // themselves) is ignored, and the question is what is said. (Replaces a search of the source for a `text` parameter.)
      // (Watched at the provider, because the speech memory answers a repeated line without calling the speech service again.)
      {
        const asked = []
        const realPrepare = SimliAvatarProvider.prototype.prepareSpeechAudio
        SimliAvatarProvider.prototype.prepareSpeechAudio = function (params) { asked.push(params); return realPrepare.call(this, params) }
        try {
          for (const extra of [{ text: 'Say something else.' }, { message: 'Say something else.' }, { content: 'Say something else.' }, { words: 'Say something else.' }, { question: 'Say something else.' }, { instructions: 'Shout.', voice: 'echo' }]) {
            asked.length = 0
            await svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_open', ...extra })
            t.eq([asked.length, asked[0]?.text, asked[0]?.voice, asked[0]?.instructions], [1, sessions.s_open.current_question.question, 'coral', avatarSpeechDelivery(sessions.s_open).instructions], `an extra ${Object.keys(extra).join('+')} from the browser changes neither the words nor the voice`)
          }
          // The fixed acknowledgement lines are asked to be kept for hours (they are the same words for everyone); a question, whole
          // or in parts, is not. (Seen at the provider: the speech service itself is never told.)
          asked.length = 0
          await svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_strong', kind: 'ack' })
          await svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_strong' })
          await svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_strong', part: 0 })
          t.eq(asked.map((a) => a.lasting === true), [true, false, false], 'only the fixed acknowledgement is asked to be kept for hours, not a question (whole or in parts)')
          t.eq(asked.map((a) => a.voice), ['onyx', 'onyx', 'onyx'], 'all in the same interviewer\'s voice')
        } finally { SimliAvatarProvider.prototype.prepareSpeechAudio = realPrepare }
      }
      ttsCalls.length = 0
      await t.rejects(() => svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 'missing' }), 'an unknown session is refused', undefined)
      await t.rejects(() => svc.prepareAvatarSpeech({ userId: 'someone-else', sessionId: 's_open' }), 'another user\'s session is refused', undefined)
      await t.rejects(() => svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_noq' }), 'a session with no question has nothing to say', 'avatar-no-question')
      await t.rejects(() => svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_text' }), 'a text interview has no live interviewer, so nothing is spoken for it', 'avatar-not-video')
      await t.rejects(() => svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_over' }), 'and neither is an interview that has already ended', 'avatar-not-running')
      t.eq(ttsCalls.length, 0, 'and no speech is paid for in those cases')
      process.env.INTERVIEW_AVATAR_PROVIDER = 'none'
      await t.rejects(() => svc.prepareAvatarSpeech({ userId: 'u1', sessionId: 's_open' }), 'with the avatar switched off, no speech is prepared', 'avatar-unavailable')
      t.eq(ttsCalls.length, 0, 'and none is paid for')

      // session start: the right face, within the cap
      process.env.INTERVIEW_AVATAR_PROVIDER = 'simli'; simliBudget.reset(); resetNet(); net.usedSeconds = 10 * MIN
      const handle = await svc.createAvatarSession({ userId: 'u1', sessionId: 's_char2' })
      const tok = JSON.parse(tokenCalls()[0].opts.body)
      t.eq(tok.faceId, SIMLI_PRESET_FACES[2].id, 'interviewer 2 (Rajiv) is played by his own ready-made face')
      t.eq(tok.sessionAggregator, 'interview:s_char2', 'the Simli session is tagged with the interview')
      t.eq(handle.maxSessionLengthSec, 35 * MIN, 'a session is limited to what is left of the month (45 - 10 = 35 minutes)')
      t.ok(!JSON.stringify(handle).includes(KEY) && handle.faceId === SIMLI_PRESET_FACES[2].id, 'the browser receives the token, not the key')
      await t.rejects(() => svc.createAvatarSession({ userId: 'u1', sessionId: 's_nochar' }), 'a session without an interviewer cannot start an avatar', 'avatar-no-character')

      // The picture stream is the one paid-by-the-minute thing: a text or voice interview, one that has ended, or a session of
      // someone else must never be able to start it, and Simli must not even be contacted when they try.
      simliBudget.reset(); resetNet()
      const callsBeforeRefusals = net.calls.length
      for (const [id, code, what] of [
        ['s_char2_text', 'avatar-not-video', 'a typed interview'],
        ['s_char2_audio', 'avatar-not-video', 'a voice-only interview'],
        ['s_char2_nomode', 'avatar-not-video', 'a session that never said it was a video interview'],
        ['s_char2_done', 'avatar-not-running', 'an interview that is complete'],
        ['s_char2_completed', 'avatar-not-running', 'an interview that is completed'],
        ['s_char2_gone', 'avatar-not-running', 'an interview that was abandoned'],
      ]) {
        await t.rejects(() => svc.createAvatarSession({ userId: 'u1', sessionId: id }), `${what} cannot start a picture stream`, code)
      }
      await t.rejects(() => svc.createAvatarSession({ userId: 'someone-else', sessionId: 's_char2' }), 'and neither can someone else\'s session', undefined)
      await t.rejects(() => svc.createAvatarSession({ userId: 'u1', sessionId: 'missing' }), 'or one that does not exist', undefined)
      t.eq([tokenCalls().length, iceCalls().length, net.calls.length - callsBeforeRefusals], [0, 0, 0], 'and Simli was not contacted at all, not even to read the minutes left')

      simliBudget.reset(); resetNet(); net.usedSeconds = 45 * MIN
      const before = net.calls.length
      await t.rejects(() => svc.createAvatarSession({ userId: 'u1', sessionId: 's_char2' }), 'with the month used up, starting a session fails with the code the API turns into 503', 'avatar-unavailable')
      t.eq(tokenCalls().length + iceCalls().length, 0, 'and no session is minted')
      t.eq(net.calls.length - before, 1, 'only the history was read')
      process.env.INTERVIEW_AVATAR_PROVIDER = 'none'
      await t.rejects(() => svc.createAvatarSession({ userId: 'u1', sessionId: 's_char2' }), 'with the avatar off, no session at all', 'avatar-unavailable')
    } finally {
      repos.interview = realInterviewRepo; OpenAIProvider.prototype.synthesizeSpeech = realSynth
      restoreEnv(); simliBudget.reset(); resetNet()
    }
  }

  // =========================================================================================================
  t.section('10. guards that keep it honest')
  {
    const clientFiles = []
    const walk = (dir) => { for (const e of fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) { const rel = `${dir}/${e.name}`; if (e.isDirectory()) walk(rel); else if (/\.(jsx?|mjs)$/.test(e.name)) clientFiles.push(rel) } }
    for (const d of ['hooks', 'packages/ui', 'app/(dashboard)']) walk(d)
    const leaks = clientFiles.filter(f => /SIMLI_API_KEY|x-simli-api-key/.test(read(f)))
    t.eq(leaks.filter(f => !/^hooks\/useInterviewAvatar\.js$/.test(f)), [], 'no browser-side file mentions the Simli key or its header')
    t.ok(!/process\.env/.test(read('hooks/useInterviewAvatar.js').replace(/\/\/.*$/gm, '')), 'the avatar hook reads no environment variable (comments aside)')
    const hookCode = read('hooks/useInterviewAvatar.js').replace(/\/\/.*$/gm, '')
    t.ok(!/generateSimliSessionToken|generateIceServers/.test(hookCode), 'the browser never calls the SDK helpers that take the API key')

    const page = read('app/(dashboard)/interview/page.jsx')
    t.ok(/import dynamic from 'next\/dynamic'/.test(page), 'the interview page imports next/dynamic')
    t.ok(/InternalInterviewerFace\s*=\s*dynamic\(/.test(page), 'the illustrated face is loaded on demand')
    t.ok(!/import\s*\{[^}]*InternalInterviewerFace[^}]*\}\s*from/.test(page), 'and is not bundled into the page unless used (opt-in only)')
    t.ok(/avatar\.displayName/.test(page), 'the caption under the face uses the interviewer name from the avatar hook')

    // (That the service derives the voice and delivery from the stored session, keeps the fixed acknowledgement for hours and
    // cuts long lines into parts is checked by RUNNING it, not by reading its source: section 9 above, and
    // interview-service-v2.mjs, which asks the real service for every kind and every part and compares what reaches the speech
    // service with what the page asks for later.)
    const serviceSrc = read('services/interview/interview.service.js')
    // The speech request carries the session id and CLOSED switches only (which kind of line; say the question again
    // without the greeting; which part; which question the page means), never words: what is said is written by the
    // server (the engine's question, and opening.js's greeting, goodbye and acknowledgement lines).
    const routeSrc = read('app/api/[[...path]]/route.js')
    const speechLine = routeSrc.split('\n').find(l => l.includes("sub === 'avatar/speech'")) || ''
    t.ok(/async prepareAvatarSpeech\(\{ userId, sessionId, repeat = false, kind = 'question', part, qid, ackKind \}\)/.test(serviceSrc) && /async createAvatarSession\(\{ userId, sessionId \}\)/.test(serviceSrc), 'and accepts nothing from the client but the session id and the closed switches')
    t.ok(!/prepareAvatarSpeech\(\{[^}]*\btext\b/.test(serviceSrc) && !/prepareAvatarSpeech\(\{[^}]*\btext\b/.test(speechLine), 'never a text to say')
    t.ok(/repeat: speechBody\?\.repeat === true/.test(speechLine) && /\['closing', 'ack', 'bridge'\]\.includes\(speechBody\?\.kind\) \? speechBody\.kind : 'question'/.test(speechLine), 'the route turns the body into exactly those: a true, and one of the closed kinds (anything else is the question; a removed kind is refused by the service)')
    t.ok(/\['long', 'unsure'\]\.includes\(speechBody\?\.ackKind\) \? speechBody\.ackKind : 'default'/.test(speechLine) && /ackKind: speechAckKind/.test(speechLine), 'and the shape of the answer arrives as one of three words, never as text')
    t.ok(/Number\.isInteger\(speechBody\?\.part\)/.test(speechLine) && /\/\^\[A-Za-z0-9_-\]\{1,64\}\$\/\.test\(speechBody\.qid\)/.test(speechLine), 'a part is a small whole number and a question id looks like an id; nothing else gets through')
    t.ok(!/speechBody\??\.(text|message|content|words)/.test(speechLine), 'and reads no words from the body')
    t.ok(/checkLimit\(userId, 'avatar_speech'\)/.test(speechLine) && !/ai_expensive/.test(speechLine), 'speech has its own, wider rate limit (several requests per turn must never be refused mid-conversation)')

    const scoringFiles = ['services/interview/interview-orchestrator.js', 'services/interview/answer-analysis.service.js', 'services/interview/competency-coverage.js']
    t.ok(scoringFiles.every(f => !/speech-style|simli|avatar/i.test(read(f))), 'question choice, answer analysis and coverage never reference the avatar or its delivery (empathy is presentation only)')
    const importers = []
    const walkSvc = (dir) => { for (const e of fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) { const rel = `${dir}/${e.name}`; if (e.isDirectory()) walkSvc(rel); else if (/\.(jsx?|mjs)$/.test(e.name) && /^\s*(import|export)\b[^;\n]*from\s+['"][^'"]*speech-style(\.js)?['"]/m.test(read(rel))) importers.push(rel) } }
    walkSvc('services')
    // (the interviewer clip maker is the third: the short example clip of each interviewer, made once by an admin, is spoken with the same
    // delivery the live interviewer uses, so a visitor hears on the page the voice they will meet in the interview)
    t.eq(importers.sort(), ['services/interview/avatar/clip-maker.js', 'services/interview/avatar/index.js', 'services/interview/interview.service.js'].sort(), 'only the avatar layer\'s index, the interview service and the interviewer clip maker import the delivery rules')

    const budgetSrc = read('services/interview/avatar/simli-budget.js')
    t.ok(!/\$\{[^}]*apiKey[^}]*\}/.test(budgetSrc.split('\n').filter(l => /_log\.(info|warn)/.test(l)).join('\n')), 'no log line in the spending guard interpolates the API key')
    t.ok(/INTERVIEW_AVATAR_PROVIDER/.test(read('.env.example')) && /^#\s+none\s+kill switch/m.test(read('.env.example')), '.env.example documents the switch and its kill-switch value')
  }
  t.ok(budgetLogs.length >= 4, 'the shared guard reports each usage read in the log', String(budgetLogs.length))
  t.ok(budgetLogs.every(l => !l.includes(KEY) && !/sk-/.test(l)), 'and none of those lines carries the key')
} finally {
  console.info = realConsole.info; console.warn = realConsole.warn
  if (net.real) globalThis.fetch = net.real
  restoreEnv()
  simliBudget.reset()
}
t.finish()
