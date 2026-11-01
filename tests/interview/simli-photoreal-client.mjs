// The browser half of the photoreal interviewer: the REAL hook hooks/useInterviewAvatar.js mounted in
// jsdom, talking to a fake `simli-client` and a fake copy of our own API. What a candidate relies on:
//   - nothing happens unless the session really has a Simli avatar,
//   - the connection starts from our server's short-lived token and ends cleanly,
//   - if the avatar service ends the stream by itself (session length, idle limit, monthly cap, network),
//     the hook reports `error`, which is what makes the interview page carry on in the normal voice,
//   - speech is paced in 20 ms chunks, can be interrupted, and two utterances never interleave.
//
// jsdom + esbuild, same approach as tests/interview/internal-avatar-client.mjs.
// Run: node --no-warnings tests/interview/simli-photoreal-client.mjs
import { JSDOM } from 'jsdom'
import * as esbuild from 'esbuild'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createSuite } from './internal-avatar-test-kit.mjs'

const t = createSuite('simli-photoreal-client')
const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')

// ---- jsdom + browser bits ------------------------------------------------------------------------------
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
const { window } = dom
const G = globalThis
G.window = window; G.document = window.document
Object.defineProperty(G, 'navigator', { value: window.navigator, configurable: true, writable: true })
for (const k of ['HTMLElement', 'Element', 'Node', 'MouseEvent', 'Event', 'SVGElement', 'Text', 'Comment', 'DocumentFragment']) G[k] = window[k]
G.IS_REACT_ACT_ENVIRONMENT = true
// Events arrive from timers and microtasks, outside act(); React's reminder about that is noise here.
const realConsoleError = console.error
console.error = (...a) => { if (typeof a[0] === 'string' && /not wrapped in act|not configured to support act/.test(a[0])) return; realConsoleError(...a) }

// WebRTC support is what makes the hook "supported"
const setWebRTC = on => { if (on) window.RTCPeerConnection = class {}; else delete window.RTCPeerConnection }
setWebRTC(true)

// ---- a fake copy of our own API ------------------------------------------------------------------------
const api = {
  calls: [],
  session: { status: 200, body: { sessionToken: 'tok-1', iceServers: [{ urls: ['stun:stun.example.org:3478'] }] }, delayMs: 0 },
  speech: [], // queue of { status, body } answers; the last one repeats
  report: { throws: false }, // the page's best-effort "tell the server what went wrong" call
}
const sessionCalls = () => api.calls.filter(c => /\/avatar\/session$/.test(c.url))
const speechCalls = () => api.calls.filter(c => /\/avatar\/speech$/.test(c.url))
const reportCalls = () => api.calls.filter(c => /\/avatar\/report$/.test(c.url))
const reportBodies = () => reportCalls().map(c => JSON.parse(c.opts.body))
G.fetch = async (url, opts = {}) => {
  const u = String(url)
  api.calls.push({ url: u, opts })
  if (/\/avatar\/session$/.test(u)) {
    if (api.session.delayMs) await new Promise(r => setTimeout(r, api.session.delayMs))
    const r = api.session
    return { ok: r.status < 400, status: r.status, json: async () => r.body }
  }
  if (/\/avatar\/speech$/.test(u)) {
    const r = api.speech.length > 1 ? api.speech.shift() : api.speech[0]
    return { ok: r.status < 400, status: r.status, json: async () => r.body }
  }
  if (/\/avatar\/report$/.test(u)) {
    if (api.report.throws) throw new Error('network down')
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }
  throw new Error(`unexpected request to ${u}`)
}
const audioOf = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64')
const resetApi = () => {
  api.calls.length = 0
  api.session = { status: 200, body: { sessionToken: 'tok-1', iceServers: [{ urls: ['stun:stun.example.org:3478'] }] }, delayMs: 0 }
  api.speech = [{ status: 200, body: { audioBase64: audioOf(1280, 7) } }]
  api.report = { throws: false }
}

// ---- bundle the real hook with the fake package --------------------------------------------------------
const tmpDir = path.join(repoRoot, '.tmp-test-bundles')
fs.mkdirSync(tmpDir, { recursive: true })
const outfile = path.join(tmpDir, `simli-photoreal-client-${Date.now()}.mjs`)
await esbuild.build({
  entryPoints: [path.join(here, 'simli-photoreal-client.harness.jsx')],
  bundle: true, platform: 'node', format: 'esm', outfile, jsx: 'automatic', logLevel: 'warning',
  external: ['react', 'react-dom', 'react-dom/client'],
  alias: { '@': repoRoot, 'simli-client': path.join(here, 'simli-photoreal-client.fake-simli.mjs') },
})

const sleep = ms => new Promise(r => setTimeout(r, ms))
const SIMLI = { available: true, provider: 'simli', character_id: 1 }

try {
  const { mount, ctx, act, registry } = await import(pathToFileURL(outfile).href)
  const statusOf = () => ctx.api.status
  const run = async fn => { let out; await act(async () => { out = await fn() }); return out }
  const emit = async (client, ...args) => { await act(async () => { client.emit(...args) }) }
  const settle = () => act(async () => { await sleep(15) })
  const fresh = async (meta = SIMLI, props = {}) => { resetApi(); registry.reset(); const m = mount({ avatarMeta: meta, ...props }); await m.render(); return m }

  // -------------------------------------------------------------------------------------------------------
  t.section('1. nothing happens without a photoreal avatar')
  for (const [label, meta] of [
    ['no avatar block', null], ['not available', { available: false, provider: 'simli', character_id: 1, reason: 'monthly_cap' }],
    ['the free illustrated avatar', { available: true, provider: 'internal', character_id: 3 }], ['avatar switched off', { available: false, provider: 'null', character_id: 1, reason: 'avatar_disabled' }],
  ]) {
    const m = await fresh(meta)
    t.eq(ctx.api.available, false, `${label}: the photoreal hook is not available`)
    t.eq(ctx.api.displayName, null, `${label}: no interviewer name is claimed`)
    t.eq(await run(() => ctx.api.connect()), false, `${label}: connect() does nothing`)
    t.eq([api.calls.length, registry.instances.length], [0, 0], `${label}: no request is made and no client is created`)
    t.eq(statusOf(), 'idle', `${label}: the status stays idle`)
    await m.unmount()
  }
  {
    resetApi(); registry.reset(); setWebRTC(false)
    const m = mount({ avatarMeta: SIMLI }); await m.render()
    t.eq([ctx.api.supported, await run(() => ctx.api.connect())], [false, false], 'a browser without WebRTC never connects')
    t.eq(api.calls.length, 0, 'and asks our server for nothing')
    setWebRTC(true); await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('2. connecting')
  {
    const m = await fresh()
    t.eq([ctx.api.supported, ctx.api.available, ctx.api.displayName, statusOf()], [true, true, 'Amara O.', 'idle'], 'a Simli session is available and names its interviewer from the roster')
    t.eq(await run(() => ctx.api.connect()), true, 'connect() succeeds')
    const c = registry.instances[0]
    t.eq([sessionCalls().length, sessionCalls()[0]?.url, sessionCalls()[0]?.opts?.method], [1, '/api/interview/s1/avatar/session', 'POST'], 'it asks OUR server for the session (never Simli directly)')
    t.ok(!('body' in (sessionCalls()[0]?.opts || {})), 'and sends nothing the client could tamper with')
    t.eq(c.args[0], 'tok-1', 'the client is given the short-lived token')
    t.ok(c.args[1] === m.container.querySelector('[data-testid="video"]') && c.args[2] === m.container.querySelector('[data-testid="audio"]'), 'wired to the page\'s video and audio elements')
    t.eq(c.args[3], [{ urls: ['stun:stun.example.org:3478'] }], 'with the connection servers our server returned')
    t.eq(c.args[5], 'p2p', 'in direct peer-to-peer mode')
    t.eq([c.started, statusOf()], [true, 'connecting'], 'started, and "connecting" until the service says it is up')
    await emit(c, 'start'); t.eq(statusOf(), 'ready', 'start -> ready')
    await emit(c, 'speaking'); t.eq([statusOf(), ctx.api.speaking], ['speaking', true], 'speaking -> speaking')
    await emit(c, 'silent'); t.eq([statusOf(), ctx.api.speaking], ['ready', false], 'silent -> ready')
    t.eq(await run(() => ctx.api.connect()), true, 'connecting again while connected is harmless')
    t.eq([registry.instances.length, sessionCalls().length], [1, 1], 'it does not open a second session')
    await m.unmount()
  }
  {
    const m = await fresh()
    api.session.delayMs = 25
    const [a, b] = await run(() => Promise.all([ctx.api.connect(), ctx.api.connect()]))
    t.eq([a, b], [true, true], 'two simultaneous connect() calls both report success')
    t.eq([sessionCalls().length, registry.instances.length], [1, 1], 'but only one session is requested and one client created')
    await m.unmount()
  }
  {
    const m = await fresh()
    api.session = { status: 503, body: { error: 'The live interviewer avatar is paused: this month\'s avatar minutes are used up.', code: 'avatar-unavailable' }, delayMs: 0 }
    t.eq(await run(() => ctx.api.connect()), false, 'when our server refuses (monthly cap, Simli down), connect() reports failure')
    t.eq([statusOf(), ctx.api.error?.code, /used up/.test(ctx.api.error?.message || '')], ['error', 'avatar-unavailable', true], 'the status is "error" and the reason is kept')
    t.eq(registry.instances.length, 0, 'and no client was ever created')
    await m.unmount()
  }
  {
    const m = await fresh()
    api.session = { status: 400, body: null, delayMs: 0 }
    t.eq(await run(() => ctx.api.connect()), false, 'an unreadable error answer is still a clean failure')
    t.eq([statusOf(), ctx.api.error?.message], ['error', 'Could not start the interviewer avatar.'], 'with a plain message')
    await m.unmount()
  }
  {
    const m = await fresh()
    registry.startError = new Error('ICE negotiation failed')
    t.eq(await run(() => ctx.api.connect()), false, 'a client that fails to start makes connect() report failure')
    const c = registry.instances[0]
    await settle()
    t.eq([statusOf(), ctx.api.error?.message, c.stopCalls], ['error', 'ICE negotiation failed', 1], 'status "error", the reason kept, and the half-open client is stopped')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('3. when the avatar service ends the stream by itself')
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await emit(c, 'start'); t.eq(statusOf(), 'ready', 'connected')
    await emit(c, 'stop')
    t.eq(statusOf(), 'error', 'a stream that ends on its own becomes "error", so the page speaks the next question in the normal voice')
    t.eq(ctx.api.error?.message, 'The interviewer avatar session ended.', 'with an honest message')
    api.calls.length = 0
    t.eq(await run(() => ctx.api.speakActiveQuestion()), false, 'the avatar no longer tries to speak')
    t.eq(speechCalls().length, 0, 'and no speech is prepared (or paid for) for a dead connection')
    await emit(c, 'start'); t.eq(statusOf(), 'error', 'a late event does not revive it')
    await m.unmount()
  }
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    await emit(c, 'error', 'WebRTC data channel closed')
    t.eq([statusOf(), ctx.api.error?.message], ['error', 'WebRTC data channel closed'], 'an error event is surfaced with its detail')
    await emit(c, 'start'); await emit(c, 'speaking'); await emit(c, 'silent')
    t.eq(statusOf(), 'error', 'and later start/speaking/silent events do not hide it')
    await emit(c, 'startup_error', 'face is not available on this plan')
    t.eq(ctx.api.error?.message, 'face is not available on this plan', 'a startup_error carries its message too')
    await emit(c, 'error', { weird: true })
    t.eq(ctx.api.error?.message, 'Interviewer avatar connection error.', 'an error without text gets a default message')
    await emit(c, 'startup_error', '')
    t.eq(ctx.api.error?.message, 'Interviewer avatar failed to start.', 'and so does an empty startup_error')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('4. when WE end it, that is not an error')
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    await act(async () => { ctx.api.disconnect() }); await settle()
    t.eq([c.stopCalls, statusOf(), ctx.api.error], [1, 'idle', null], 'disconnect() stops the client once and the status is plain "idle"')
    await m.unmount()
  }
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await m.unmount(); await sleep(10)
    t.eq(c.stopCalls, 1, 'leaving the page stops the connection (no billed minutes keep running)')
  }
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    await act(async () => { window.dispatchEvent(new window.Event('pagehide')) }); await settle()
    t.eq([c.stopCalls, statusOf()], [1, 'idle'], 'closing or hiding the tab stops the connection, quietly')
    await act(async () => { window.dispatchEvent(new window.Event('beforeunload')) }); await settle()
    t.eq(c.stopCalls, 1, 'a second page event has nothing left to stop')
    await m.unmount()
  }
  {
    // reconnecting after a deliberate disconnect works, and a later unexpected stop is still caught
    const m = await fresh()
    await run(() => ctx.api.connect()); const first = registry.instances[0]; await emit(first, 'start')
    await act(async () => { ctx.api.disconnect() }); await settle()
    await run(() => ctx.api.connect()); const second = registry.instances[1]
    t.eq([registry.instances.length, sessionCalls().length], [2, 2], 'after disconnect() a new connection is made on request')
    await emit(second, 'start'); await emit(second, 'stop')
    t.eq(statusOf(), 'error', 'and the new connection\'s unexpected stop is still treated as a problem (the "we are closing" flag was reset)')
    await m.unmount()
  }
  {
    // an older connection finishing late must not disturb the newer one
    const m = await fresh()
    registry.stopEmitsStop = false
    await run(() => ctx.api.connect()); const first = registry.instances[0]; await emit(first, 'start')
    await act(async () => { ctx.api.disconnect() })
    await run(() => ctx.api.connect()); const second = registry.instances[1]; await emit(second, 'start')
    t.eq(statusOf(), 'ready', 'the new connection is up')
    await emit(first, 'stop')
    t.eq(statusOf(), 'ready', 'the old connection\'s late "stop" does not knock the new one down or flag an error')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5. speaking the question')
  {
    const m = await fresh()
    api.speech = [{ status: 200, body: { audioBase64: audioOf(640 * 3 + 100, 9) } }]
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    t.eq(await run(() => ctx.api.speakActiveQuestion()), true, 'speakActiveQuestion() finishes')
    t.eq([speechCalls()[0]?.url, speechCalls()[0]?.opts?.method], ['/api/interview/s1/avatar/speech', 'POST'], 'it asks OUR server what to say')
    t.ok(!('body' in (speechCalls()[0]?.opts || {})), 'sending no text of its own (the words always come from the stored question)')
    t.eq(c.cleared, 1, 'the previous utterance\'s audio is cleared first')
    t.eq(c.sent.map(b => b.length), [640, 640, 640, 100], 'the audio goes out in 20 ms chunks (640 bytes), the last one shorter')
    t.ok(c.sent.every(b => b instanceof Uint8Array && b.every(x => x === 9)), 'with the exact bytes the server prepared')
    await m.unmount()
  }
  {
    const m = await fresh()
    api.speech = [{ status: 503, body: { error: 'The AI interviewer avatar is not configured yet.', code: 'avatar-unavailable' } }]
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    t.eq(await run(() => ctx.api.speakActiveQuestion()), false, 'if the server cannot prepare the speech, the call reports false without throwing')
    t.eq([c.sent.length, ctx.api.error?.code], [0, 'avatar-unavailable'], 'nothing is sent and the reason is kept')
    await m.unmount()
  }
  {
    const m = await fresh()
    t.eq(await run(() => ctx.api.speakActiveQuestion()), false, 'speaking before connecting is a quiet no-op')
    t.eq(speechCalls().length, 0, 'with no request')
    await m.unmount()
  }
  {
    // an interruption (the candidate starts answering) stops the interviewer's audio at once
    const m = await fresh()
    api.speech = [{ status: 200, body: { audioBase64: audioOf(640 * 12, 3) } }]
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    let result; const speaking = ctx.api.speakActiveQuestion().then(r => { result = r })
    await sleep(75)
    const sentWhenInterrupted = c.sent.length
    await act(async () => { ctx.api.interrupt() })
    await speaking
    t.ok(sentWhenInterrupted >= 1 && sentWhenInterrupted < 12, 'audio was flowing when the candidate started to answer', String(sentWhenInterrupted))
    t.eq(result, false, 'the interrupted utterance reports that it did not finish')
    const sentAfter = c.sent.length
    await sleep(80)
    t.eq([c.sent.length, c.cleared >= 2], [sentAfter, true], 'no more audio is sent after the interruption, and the buffer was cleared')
    t.ok(sentAfter <= sentWhenInterrupted + 1, 'at most one chunk was already in flight', `${sentWhenInterrupted} -> ${sentAfter}`)
    t.eq(c.stopCalls, 0, 'and the connection (a billed session) stays open for the next question')
    await m.unmount()
  }
  {
    // a new utterance replaces one that is still going: chunks never interleave
    const m = await fresh()
    api.speech = [{ status: 200, body: { audioBase64: audioOf(640 * 10, 1) } }, { status: 200, body: { audioBase64: audioOf(640 * 2, 2) } }]
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    let first, second
    const a = ctx.api.speakActiveQuestion().then(r => { first = r })
    await sleep(60)
    second = await ctx.api.speakActiveQuestion()
    await a
    t.eq([first, second], [false, true], 'the first utterance is superseded, the second finishes')
    const marks = c.sent.map(b => b[0])
    const firstTwo = marks.indexOf(2)
    t.ok(firstTwo > 0 && marks.slice(0, firstTwo).every(x => x === 1) && marks.slice(firstTwo).every(x => x === 2), 'all of the first utterance\'s chunks come before the second\'s, never mixed', marks.join(''))
    t.eq(marks.filter(x => x === 2).length, 2, 'and the second was sent in full')
    await m.unmount()
  }
  {
    // the connection can drop while the question is being fetched
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    api.speech = [{ status: 200, body: { audioBase64: audioOf(640 * 4, 5) } }]
    let result; const speaking = ctx.api.speakActiveQuestion().then(r => { result = r })
    await sleep(30)
    await act(async () => { ctx.api.disconnect() })
    await speaking
    t.eq(result, false, 'disconnecting mid-utterance ends it without error')
    t.ok(c.sent.length < 4, 'and sends no audio to the closed connection', String(c.sent.length))
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('6. a new connection per interview, no leaks')
  {
    const m = await fresh()
    const before = registry.instances.length
    await run(() => ctx.api.connect()); await m.render({ avatarMeta: SIMLI, sessionId: 's2' })
    t.eq(registry.instances.length - before, 1, 're-rendering with another id does not silently open a second connection')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('7. a connection that never comes up must not strand the candidate')
  // The interview page holds the first question back while the avatar is "connecting" (so the face and
  // the voice start together). Without a time limit, one stuck connection meant a silent interview.
  const TIMED_OUT = 'The interviewer avatar took too long to connect.'
  {
    // our own server does not answer in time
    const m = await fresh(SIMLI, { connectTimeoutMs: 60 })
    api.session.delayMs = 400
    const t0 = Date.now()
    const result = await run(() => ctx.api.connect())
    t.eq(result, false, 'connect() gives up and reports failure when our server is too slow')
    t.ok(Date.now() - t0 < 300, 'without waiting for the slow answer', `${Date.now() - t0} ms`)
    t.eq([statusOf(), ctx.api.error?.message], ['error', TIMED_OUT], 'status "error" with a plain reason, which makes the page speak in the normal voice')
    await act(async () => { await sleep(450) })
    t.eq(registry.instances.length, 0, 'the slow answer arriving later does not create a client after we gave up')
    t.eq(statusOf(), 'error', 'and does not change the status')
    await m.unmount()
  }
  {
    // the client starts, but the service never reports that it is up
    const m = await fresh(SIMLI, { connectTimeoutMs: 60 })
    t.eq(await run(() => ctx.api.connect()), true, 'connect() returns once the client has started')
    const c = registry.instances[0]
    t.eq(statusOf(), 'connecting', 'and the status stays "connecting" until the service says it is up')
    await act(async () => { await sleep(110) })
    t.eq([statusOf(), ctx.api.error?.message, c.stopCalls], ['error', TIMED_OUT, 1], 'a service that never reports "start" times out: status "error", the half-open client is stopped')
    await emit(c, 'start')
    t.eq(statusOf(), 'error', 'a very late "start" does not revive it')
    await m.unmount()
  }
  {
    // client.start() itself never returns
    const m = await fresh(SIMLI, { connectTimeoutMs: 60 })
    registry.startHangs = true
    const result = await run(() => ctx.api.connect())
    const c = registry.instances[0]
    t.eq([result, statusOf(), ctx.api.error?.message, c?.stopCalls], [false, 'error', TIMED_OUT, 1], 'a client whose start() never returns also times out, and is stopped')
    registry.startHangs = false
    t.eq(await run(() => ctx.api.connect()), true, 'the stuck attempt does not block a later connect()')
    await m.unmount()
  }
  {
    // in time: no timeout later
    const m = await fresh(SIMLI, { connectTimeoutMs: 120 })
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await act(async () => { await sleep(40) }); await emit(c, 'start')
    await act(async () => { await sleep(200) })
    t.eq([statusOf(), ctx.api.error, c.stopCalls], ['ready', null, 0], 'a connection that comes up in time is never timed out afterwards (the timer is cleared)')
    await m.unmount()
  }
  {
    // an error event ends the wait too: only one error, no second one from the timer
    const m = await fresh(SIMLI, { connectTimeoutMs: 80 })
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await emit(c, 'startup_error', 'face is not available on this plan')
    await act(async () => { await sleep(150) })
    t.eq(ctx.api.error?.message, 'face is not available on this plan', 'a real error is not replaced by the timeout message later')
    await m.unmount()
  }
  {
    // leaving while connecting: no client appears afterwards, no error, nothing left running
    const m = await fresh(SIMLI, { connectTimeoutMs: 80 })
    api.session.delayMs = 40
    let pending; await act(async () => { pending = ctx.api.connect(); await sleep(10); ctx.api.disconnect() })
    await run(() => pending)
    await act(async () => { await sleep(140) })
    t.eq([statusOf(), registry.instances.length, ctx.api.error], ['idle', 0, null], 'disconnect() during connecting abandons the attempt: idle, no client, no error')
    await m.unmount()
  }
  {
    // unmounting while the timer is running leaves nothing behind
    const m = await fresh(SIMLI, { connectTimeoutMs: 60 })
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await m.unmount()
    await sleep(120)
    t.eq(c.stopCalls, 1, 'unmounting stops the connection once, and the timer does not fire a second teardown afterwards')
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('8. a failure on the candidate\'s screen reaches our server log')
  // Only the browser sees most avatar failures (a connection that never opened, a stream that ended). The hook
  // tells our server, best effort, so the cause is in the log within seconds instead of needing a browser console.
  {
    // our server refused the session (what happened on 1 Nov 2026)
    const m = await fresh()
    api.session = { status: 503, body: { error: 'The live interviewer avatar is paused: its usage could not be checked.', code: 'avatar-unavailable' }, delayMs: 0 }
    await run(() => ctx.api.connect()); await settle()
    t.eq(reportCalls().length, 1, 'a refused session is reported once')
    t.eq([reportCalls()[0]?.url, reportCalls()[0]?.opts?.method], ['/api/interview/s1/avatar/report', 'POST'], 'to our own server, as a POST')
    t.eq(reportBodies()[0], { stage: 'connect', message: 'The live interviewer avatar is paused: its usage could not be checked.', code: 'avatar-unavailable', status: 503 }, 'with the stage, the error text, its code and the HTTP status, and nothing else')
    await m.unmount()
  }
  {
    // the connection never comes up
    const m = await fresh(SIMLI, { connectTimeoutMs: 60 })
    await run(() => ctx.api.connect()); await act(async () => { await sleep(120) })
    t.eq(reportBodies().map(b => [b.stage, b.message]), [['connect', TIMED_OUT]], 'a connection that times out is reported as a connect problem')
    await m.unmount()
  }
  {
    // the avatar service reports errors and ends the stream
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    t.eq(reportCalls().length, 0, 'a healthy connection reports nothing')
    await emit(c, 'error', 'WebRTC data channel closed'); await settle()
    await emit(c, 'startup_error', 'face is not available on this plan'); await settle()
    t.eq(reportBodies().map(b => [b.stage, b.message]), [['runtime', 'WebRTC data channel closed'], ['connect', 'face is not available on this plan']], 'an error event is a runtime problem, a startup_error a connect problem')
    await m.unmount()
  }
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start'); await emit(c, 'stop'); await settle()
    t.eq(reportBodies().map(b => [b.stage, b.message]), [['runtime', 'The interviewer avatar session ended.']], 'a stream that ends by itself is reported as a runtime problem')
    await m.unmount()
  }
  {
    // the client fails to start
    const m = await fresh()
    registry.startError = new Error('ICE negotiation failed')
    await run(() => ctx.api.connect()); await settle()
    t.eq(reportBodies().map(b => [b.stage, b.message]), [['connect', 'ICE negotiation failed']], 'a client that fails to start is reported with the reason')
    await m.unmount()
  }
  {
    // speech cannot be prepared
    const m = await fresh()
    api.speech = [{ status: 503, body: { error: 'The AI interviewer avatar is not configured yet.', code: 'avatar-unavailable' } }]
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    await run(() => ctx.api.speakActiveQuestion()); await settle()
    t.eq(reportBodies(), [{ stage: 'speech', message: 'The AI interviewer avatar is not configured yet.', code: 'avatar-unavailable', status: 503 }], 'speech that cannot be prepared is reported as a speech problem')
    await m.unmount()
  }
  {
    // our own endings and normal speech are not problems
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    await run(() => ctx.api.speakActiveQuestion())
    await act(async () => { ctx.api.disconnect() }); await settle()
    await m.unmount(); await sleep(10)
    t.eq(reportCalls().length, 0, 'connecting, speaking, disconnecting and leaving the page report nothing')
  }
  {
    // the same problem is reported once; an interview reports a handful of different ones at most
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    for (let i = 0; i < 4; i++) { await emit(c, 'error', 'same problem'); await settle() }
    t.eq(reportCalls().length, 1, 'the same problem repeated is reported once')
    for (let i = 0; i < 12; i++) { await emit(c, 'error', `different problem ${i}`); await settle() }
    t.eq(reportCalls().length, 6, 'and at most six different problems are reported for one interview')
    await m.unmount()
  }
  {
    // reporting must never make things worse
    const m = await fresh()
    api.report.throws = true
    api.session = { status: 503, body: { error: 'paused', code: 'avatar-unavailable' }, delayMs: 0 }
    t.eq(await run(() => ctx.api.connect()), false, 'a failing report call does not change the outcome: connect() still reports failure')
    await settle()
    t.eq([statusOf(), ctx.api.error?.message], ['error', 'paused'], 'the status is "error" with the real reason, so the page still carries on in the normal voice')
    t.eq(reportCalls().length, 1, 'and it was attempted once (and its failure swallowed)')
    await m.unmount()
  }
  {
    // no session id, nobody to report to
    resetApi(); registry.reset()
    const m = mount({ avatarMeta: SIMLI, sessionId: '' }); await m.render()
    await run(() => ctx.api.connect()); await settle()
    t.eq([reportCalls().length, api.calls.length], [0, 0], 'without a session id the hook asks for nothing and reports nothing')
    await m.unmount()
  }
} finally {
  try { fs.rmSync(outfile, { force: true }) } catch { /* best-effort */ }
}
t.finish()
