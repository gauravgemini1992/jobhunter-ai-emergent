// The browser half of the photoreal interviewer: the REAL hook hooks/useInterviewAvatar.js mounted in
// jsdom, talking to a fake `simli-client` and a fake copy of our own API. What a candidate relies on:
//   - nothing happens unless the session really has a Simli avatar,
//   - the connection starts from our server's short-lived token and ends cleanly,
//   - if the avatar service ends the stream by itself (session length, idle limit, monthly cap, network),
//     the hook reports `error`, which is what makes the interview page carry on in the normal voice,
//   - speech is fetched in parts, handed over at speaking pace in pieces (the tests use small 20 ms pieces so every rule can be
//     seen; the page itself sends 6000-byte pieces a quarter of a second ahead, see tests/interview/speech-pacer.mjs), queued (the quick reply,
//     then the question), can be interrupted at once, and two utterances never interleave,
//   - the acknowledgement is asked for ahead by bank (plain, long, unsure), played whole, dropped if it is late, followed by a
//     short beat; nothing is ever said while the next question is being made,
//   - a question that could not be spoken (all or in part) is reported to the page so it can show the question as text,
//   - a few numbers about what the browser did go to our server once or twice per interview.
//
// jsdom + esbuild, same approach as tests/interview/internal-avatar-client.mjs.
// Run: node --no-warnings tests/interview/simli-photoreal-client.mjs
import { JSDOM } from 'jsdom'
import * as esbuild from 'esbuild'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createSuite } from './internal-avatar-test-kit.mjs'
import { avatarHealthFields } from '../../services/interview/avatar/avatar-problem.js'
import { LEAD_MS as PACER_LEAD_MS, CHUNK_MS as PACER_CHUNK_MS } from '../../lib/interview/speech-pacer.js'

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

// jsdom does not play media: its play() only complains. The hook starts the picture and the sound itself.
window.HTMLMediaElement.prototype.play = function play() { return Promise.resolve() }

// WebRTC support is what makes the hook "supported"
const setWebRTC = on => { if (on) window.RTCPeerConnection = class {}; else delete window.RTCPeerConnection }
setWebRTC(true)

// ---- a fake copy of our own API ------------------------------------------------------------------------
const api = {
  calls: [],
  session: { status: 200, body: { sessionToken: 'tok-1', iceServers: [{ urls: ['stun:stun.example.org:3478'] }] }, delayMs: 0 },
  // What the speech route answers: an array of { status, body, delayMs?, hang? } (the last one repeats), or a function
  // (requestBody, call) => reply for tests that need an answer per request.
  speech: [],
  report: { throws: false }, // the page's best-effort "tell the server what went wrong" call
}
const sessionCalls = () => api.calls.filter(c => /\/avatar\/session$/.test(c.url))
const speechCalls = () => api.calls.filter(c => /\/avatar\/speech$/.test(c.url))
const speechBodies = () => speechCalls().map(c => c.body)
const reportCalls = () => api.calls.filter(c => /\/avatar\/report$/.test(c.url))
const reportBodies = () => reportCalls().map(c => JSON.parse(c.opts.body))
const problemBodies = () => reportBodies().filter(b => b.stage !== 'health')
const healthBodies = () => reportBodies().filter(b => b.stage === 'health')
const abortError = () => Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
/** Waits `ms`, or rejects as a real fetch does when the request is cancelled meanwhile. */
const waitOrAbort = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(abortError())
  const timer = ms === Infinity ? null : setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve() }, ms)
  const onAbort = () => { clearTimeout(timer); reject(abortError()) }
  signal?.addEventListener?.('abort', onAbort, { once: true })
})
G.fetch = async (url, opts = {}) => {
  const u = String(url)
  const call = { url: u, opts, at: Date.now(), body: null, cancelled: false }
  api.calls.push(call)
  if (/\/avatar\/session$/.test(u)) {
    if (api.session.delayMs) await new Promise(r => setTimeout(r, api.session.delayMs))
    const r = api.session
    return { ok: r.status < 400, status: r.status, json: async () => r.body }
  }
  if (/\/avatar\/speech$/.test(u)) {
    try { call.body = opts.body ? JSON.parse(opts.body) : null } catch { call.body = null }
    const r = typeof api.speech === 'function' ? await api.speech(call.body, call) : (api.speech.length > 1 ? api.speech.shift() : api.speech[0])
    try {
      if (r.hang) await waitOrAbort(Infinity, opts.signal)
      else if (r.ignoreAbort) await new Promise(res => setTimeout(res, r.delayMs || 0))   // a request that cannot be cancelled
      else if (r.delayMs) await waitOrAbort(r.delayMs, opts.signal)
      else if (opts.signal?.aborted) throw abortError()
    } catch (e) { call.cancelled = true; throw e }
    return { ok: r.status < 400, status: r.status, json: async () => r.body }
  }
  if (/\/avatar\/report$/.test(u)) {
    if (api.report.throws) throw new Error('network down')
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }
  throw new Error(`unexpected request to ${u}`)
}
const audioOf = (bytes, fill) => Buffer.alloc(bytes, fill).toString('base64')
/** An answer from the speech route: `ms` of sound (16 kHz, 16-bit), every byte `fill`, `parts` in the line. */
const sound = (ms, fill, extra = {}) => ({ status: 200, body: { audioBase64: audioOf(Math.round(ms * 32), fill), ...extra } })
const refused = (status, code, error = 'refused') => ({ status, body: { error, code } })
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
  const { mount, ctx, act, registry, PART_GAP_MS } = await import(pathToFileURL(outfile).href)
  const statusOf = () => ctx.api.status
  const run = async fn => { let out; await act(async () => { out = await fn() }); return out }
  const emit = async (client, ...args) => { await act(async () => { client.emit(...args) }) }
  const settle = () => act(async () => { await sleep(15) })
  // The pacer's real settings (6000-byte pieces and the lead set in lib/interview/speech-pacer.js) are tested in section 5g and by tests/interview/speech-pacer.mjs.
  // Everything else in this file is about what the HOOK does with speech (order, dropping, interrupting, counting), and reads
  // far more clearly with small pieces on a tight clock, so those tests run with these.
  const SMALL_PIECES = { chunkBytes: 640, leadMs: 120, maxBehindMs: 400 }
  const fresh = async (meta = SIMLI, props = {}) => { resetApi(); registry.reset(); const m = mount({ avatarMeta: meta, pacerSettings: SMALL_PIECES, ...props }); await m.render(); return m }
  // A connection that is fully up: the picture service has said its first picture is on the screen.
  const startedClient = async (meta = SIMLI, props = {}) => {
    const m = await fresh(meta, props)
    await run(() => ctx.api.connect())
    const c = registry.instances[0]
    await emit(c, 'start')
    return { m, c }
  }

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
  t.section('2b. the service may speak up before its first picture; only the picture means the face is up')
  {
    // The picture service announces itself over its control channel ("silent": nothing to say yet) a moment BEFORE the first picture is
    // drawn (its client emits 'start' only when the first frame is on the screen). The page took that "silent" for "the interviewer is
    // here", asked for the greeting and the first question while no sound could be sent yet, the request was dropped without a trace,
    // and the candidate got an interviewer who sat there and watched (the first live interviews, 1 Nov 2026).
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await emit(c, 'silent')
    t.eq([statusOf(), ctx.api.speaking], ['connecting', false], 'a "silent" before the first picture does not make the interviewer ready: there is no face to speak with yet')
    await emit(c, 'speaking')
    t.eq([statusOf(), ctx.api.speaking], ['connecting', false], 'nor does a "speaking"')
    await emit(c, 'silent')
    t.eq(statusOf(), 'connecting', 'nor a second "silent"')
    api.calls.length = 0
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), false, 'a question asked now cannot be spoken')
    t.eq(speechCalls().length, 0, 'and no sound is prepared for a face that cannot use it')
    t.eq(ctx.api.speechProblem, { qid: 'q1', kind: 'question', partial: false }, 'but it is not dropped quietly: the page is told the question was not spoken, so it shows the question as text')
    t.eq(problemBodies().map(b => [b.stage, b.code]), [['speech', 'not-ready']], 'and the server\'s log gets a line saying the interviewer was asked before the face was up')
    await emit(c, 'start')
    t.eq(statusOf(), 'ready', 'the first picture is what makes it ready')
    api.speech = [sound(100, 5)]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'and now the same question is spoken')
    t.eq(ctx.api.speechProblem, null, '(the notice is gone)')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // after the picture is up, "silent" and "speaking" mean what they say, as before
    const { m, c } = await startedClient()
    await emit(c, 'speaking'); t.eq([statusOf(), ctx.api.speaking], ['speaking', true], 'once the picture is up, "speaking" is speaking')
    await emit(c, 'silent'); t.eq([statusOf(), ctx.api.speaking], ['ready', false], 'and "silent" is ready again')
    await m.unmount()
  }
  {
    // an older connection's late first picture must not make the NEW connection look ready (the flag is shared by the two)
    const m = await fresh()
    registry.stopEmitsStop = false
    await run(() => ctx.api.connect()); const first = registry.instances[0]
    await act(async () => { ctx.api.disconnect() })
    await run(() => ctx.api.connect()); const second = registry.instances[1]
    await emit(first, 'start')
    t.eq(statusOf(), 'connecting', 'the old connection\'s late first picture does not make the new one ready')
    await emit(first, 'silent'); await emit(first, 'speaking')
    t.eq([statusOf(), ctx.api.speaking], ['connecting', false], 'nor do its late "silent" and "speaking"')
    api.calls.length = 0
    t.eq(await run(() => ctx.api.speakAck()), false, 'and nothing is sent towards a face that is not up')
    t.eq(speechCalls().length, 0, '(no request)')
    await emit(second, 'start')
    t.eq(statusOf(), 'ready', 'the new connection\'s own picture does')
    await m.unmount()
  }
  {
    // the numbers the page reports: how often the service spoke up early, and what the interviewer said first
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await emit(c, 'silent'); await emit(c, 'speaking'); await emit(c, 'silent')
    await emit(c, 'start')
    api.speech = [sound(100, 1)]
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' }))
    await act(async () => { await sleep(300) })
    const h = healthBodies()[0]?.health || {}
    t.eq(h.early_events, 3, 'the report says how many times the service spoke up before the first picture')
    t.eq([h.speaking_events, h.silent_events, h.speaking_seen], [0, 0, false], 'and those are not counted as the mouth moving')
    t.eq(h.first_kind, 'question', 'and what the interviewer said first: the question (with the greeting)')
    t.ok(Object.keys(h).every(k => k in avatarHealthFields({ interviewId: 's1', health: h })), 'every one of those is a field the server keeps', JSON.stringify(Object.keys(h).filter(k => !(k in avatarHealthFields({ interviewId: 's1', health: h })))))
    await m.unmount()
  }
  {
    // if something else came first (a quick reply), the report says so: that is how a missing greeting would show in the log
    const { m } = await startedClient()
    api.speech = [sound(100, 1)]
    await run(() => ctx.api.speakAck())
    await act(async () => { await sleep(300) })
    t.eq(healthBodies()[0]?.health?.first_kind, 'ack', 'when the first thing said is the quick reply, the report says "ack"')
    t.eq(healthBodies()[0]?.health?.early_events, 0, '(and nobody spoke up early)')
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
    // The picture service's client opens an audio context in its constructor and never closes it (its stop() only ends the
    // connection), so one is left running every time an interview connects, and a browser allows only a few. The page sends sound
    // over the socket, never through that context, so it is closed with the client.
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    t.eq(c.audioContext.state, 'running', 'the client has opened an audio context (as the real one does)')
    await act(async () => { ctx.api.disconnect() }); await settle()
    t.eq([c.audioContext.closeCalls, c.audioContext.state], [1, 'closed'], 'disconnect() closes it')
    await act(async () => { window.dispatchEvent(new window.Event('pagehide')) }); await settle()
    t.eq(c.audioContext.closeCalls, 1, 'once, not once per page event')
    await m.unmount()
  }
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    await emit(c, 'error', 'WebRTC data channel closed'); await settle()
    t.eq([statusOf(), c.audioContext.state], ['error', 'closed'], 'a stream that fails by itself leaves no audio context behind either')
    await m.unmount()
  }
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    c.audioContext = undefined   // a client without one (another version of the package) is stopped just the same
    await act(async () => { ctx.api.disconnect() }); await settle()
    t.eq([c.stopCalls, statusOf()], [1, 'idle'], 'a client with no audio context is stopped without trouble')
    await m.unmount()
  }
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    c.audioContext.close = () => { throw new Error('boom') }
    await act(async () => { ctx.api.disconnect() }); await settle()
    t.eq([c.stopCalls, statusOf(), ctx.api.error], [1, 'idle', null], 'an audio context that cannot be closed changes nothing')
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
  t.section('5. speaking the question: asked in parts, handed over at speaking pace')
  const fills = (c) => c.sent.map(b => b[0])
  const runLength = (list) => list.reduce((out, x) => { const last = out[out.length - 1]; if (last && last[0] === x) last[1] += 1; else out.push([x, 1]); return out }, [])
  {
    const { m, c } = await startedClient()
    api.speech = [sound(200, 9)]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'speakActiveQuestion() finishes')
    t.eq([speechCalls()[0]?.url, speechCalls()[0]?.opts?.method], ['/api/interview/s1/avatar/speech', 'POST'], 'it asks OUR server what to say')
    t.eq(speechBodies(), [{ qid: 'q1', part: 0 }], 'with the id of the question it is speaking and the part it wants, and no words of its own (the words always come from the stored question)')
    t.eq(speechCalls()[0].opts.headers, { 'Content-Type': 'application/json' }, 'as JSON')
    t.eq(c.cleared, 0, 'nothing is cleared when nothing was being said')
    t.eq(c.sent.map(b => b.length), Array(10).fill(640), 'the audio goes out in 20 ms pieces (640 bytes)')
    t.ok(c.sent.every(b => b instanceof Uint8Array && b.every(x => x === 9)), 'with the exact bytes the server prepared')
    t.ok(c.sentAt.at(-1) - c.sentAt[0] >= 35, 'at speaking pace, not all at once (the service is kept about a tenth of a second ahead)', `${(c.sentAt.at(-1) - c.sentAt[0]).toFixed(0)} ms`)
    await act(async () => { await sleep(300) })
    t.eq(ctx.api.busy, false, 'and once it has all been spoken the interviewer is no longer busy')
    await m.unmount()
  }
  {
    // a one-piece line of an odd size: the last piece is shorter
    const { m, c } = await startedClient()
    api.speech = [{ status: 200, body: { audioBase64: audioOf(640 * 3 + 100, 9) } }]
    await run(() => ctx.api.speakActiveQuestion())
    t.eq(c.sent.map(b => b.length), [640, 640, 640, 100], 'the last piece is shorter')
    t.eq(speechBodies(), [{ part: 0 }], 'without a question id the request carries only the part')
    await m.unmount()
  }
  {
    // a question in three parts: part 0 alone first, then the others together; played in order, with the beat a person leaves
    // between two sentences (the voice is trimmed to about 130 ms of silence at each join, which on its own sounds rushed)
    const { m, c } = await startedClient()
    api.speech = (body) => (body.part === 0 ? sound(200, 1, { parts: 3, part: 0 }) : sound(200, body.part + 1, { parts: 3, part: body.part }))
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'a line in three parts is spoken')
    t.eq(speechBodies().map(b => b.part).sort(), [0, 1, 2], 'every part was asked for, once')
    t.eq(speechBodies()[0], { qid: 'q1', part: 0 }, 'the first part is asked for on its own first')
    const calls = speechCalls()
    t.ok(calls[1].at - calls[0].at < 60 && Math.abs(calls[2].at - calls[1].at) < 30, 'and once it says how many parts there are, the others are asked for together, not one after another')
    t.eq(runLength(fills(c)), [[1, 10], [2, 10], [3, 10]], 'the parts are played in order, each in full')
    const waits = c.sentAt.map((x, i, a) => (i ? x - a[i - 1] : 0)).slice(1)   // waits[j]: from piece j to piece j + 1 (ten pieces to a part)
    const inside = waits.filter((_, j) => j >= 6 && j !== 9 && j !== 19)
    t.ok(Math.max(...inside) < 70, 'inside a part the pieces keep speaking pace, with no hole (the biggest wait between two pieces)', `${Math.max(...inside).toFixed(0)} ms`)
    for (const [j, label] of [[9, 'first'], [19, 'second']]) {
      t.ok(waits[j] >= PART_GAP_MS - 20 && waits[j] < PART_GAP_MS + 90, `and at the ${label} join between parts there is a beat of about ${PART_GAP_MS} ms: a pause, not a run-on and not a hole`, `${waits[j].toFixed(0)} ms`)
    }
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // the first words do not wait for the rest of the question
    const { m, c } = await startedClient()
    api.speech = (body) => (body.part === 0 ? sound(300, 1, { parts: 2 }) : { ...sound(100, 2, { parts: 2 }), delayMs: 600 })
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(120) })
    t.ok(c.sent.length >= 7, 'the first part is already being said while the second is still being made', String(c.sent.length))
    t.eq(fills(c).every(x => x === 1), true, '(and it is only the first part)')
    t.eq(await run(() => speaking), true, 'then the second follows')
    t.eq(runLength(fills(c)), [[1, 15], [2, 5]], 'in order')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // a part that comes late: the voice resumes when it arrives, nothing is sent in a rush to catch up
    const { m, c } = await startedClient()
    api.speech = (body) => (body.part === 0 ? sound(100, 1, { parts: 2 }) : { ...sound(400, 2, { parts: 2 }), delayMs: 350 })
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'a late part is still spoken')
    t.eq(runLength(fills(c)), [[1, 5], [2, 20]], 'in order')
    const switchAt = fills(c).indexOf(2)
    t.ok(c.sentAt[switchAt] - c.sentAt[switchAt - 1] >= 150, 'after the pause while it was being made', `${(c.sentAt[switchAt] - c.sentAt[switchAt - 1]).toFixed(0)} ms`)
    t.ok(c.sentAt.at(-1) - c.sentAt[switchAt] >= 150, 'and then the second part goes out at speaking pace, not in one lump', `${(c.sentAt.at(-1) - c.sentAt[switchAt]).toFixed(0)} ms`)
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // the part count from the server is trusted only within limits
    const { m, c } = await startedClient()
    api.speech = (body) => sound(40, body.part + 1, { parts: 500 })
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' }))
    t.ok(speechCalls().length <= 8, 'a server that claims hundreds of parts cannot make the page ask for more than eight', String(speechCalls().length))
    await m.unmount()
  }
  {
    const { m } = await startedClient()
    api.speech = [{ status: 200, body: { audioBase64: '' } }]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), false, 'an answer with no sound in it is a failure, not silence')
    t.eq(ctx.api.speechProblem, { qid: 'q1', kind: 'question', partial: false }, 'and the page is told the question was not spoken')
    await m.unmount()
  }
  {
    const { m } = await startedClient()
    api.speech = [refused(503, 'avatar-unavailable', 'The AI interviewer avatar is not configured yet.')]
    t.eq(await run(() => ctx.api.speakActiveQuestion()), false, 'if the server cannot prepare the speech, the call reports false without throwing')
    t.eq([registry.instances[0].sent.length, ctx.api.error?.code], [0, 'avatar-unavailable'], 'nothing is sent and the reason is kept')
    await m.unmount()
  }
  {
    const m = await fresh()
    t.eq(await run(() => ctx.api.speakActiveQuestion()), false, 'speaking before connecting is a quiet no-op')
    t.eq([ctx.api.speechProblem, problemBodies().length], [null, 0], '(nothing was asked of a face that was never started: nothing to report)')
    await run(() => ctx.api.connect())
    t.eq(await run(() => ctx.api.speakAck()), false, 'a quick reply is not attempted while the face is still connecting (it is only worth saying at once)')
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), false, 'and a question asked while the face is still connecting cannot be spoken yet (see 2b for what the page is told)')
    t.eq(speechCalls().length, 0, 'with no request for sound that nothing can play')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5a. interrupting: the interviewer stops at once, and an old line never talks over a new one')
  {
    // the candidate starts answering: the interviewer's audio stops at once
    const { m, c } = await startedClient()
    api.speech = [sound(800, 3)]
    let result; const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' }).then(r => { result = r })
    await act(async () => { await sleep(75) })
    t.eq(ctx.api.busy, true, 'while the interviewer is talking, it is busy')
    const sentWhenInterrupted = c.sent.length
    await act(async () => { ctx.api.interrupt() })
    await speaking
    t.ok(sentWhenInterrupted >= 1 && sentWhenInterrupted < 40, 'audio was flowing when the candidate started to answer', String(sentWhenInterrupted))
    t.eq(result, false, 'the interrupted line reports that it did not finish')
    const sentAfter = c.sent.length
    await act(async () => { await sleep(120) })
    t.eq([c.sent.length, c.cleared >= 1], [sentAfter, true], 'no more audio is sent after the interruption, and the service was told to drop what it had not played')
    t.ok(sentAfter <= sentWhenInterrupted + 1, 'at most one piece was already in flight', `${sentWhenInterrupted} -> ${sentAfter}`)
    t.eq(c.stopCalls, 0, 'the connection (a billed session) stays open for the next question')
    t.eq(ctx.api.busy, false, 'and the interviewer is no longer busy')
    t.eq(ctx.api.speechProblem, null, 'an interruption is not a speaking problem')
    await m.unmount()
  }
  {
    // interrupting before the speech even arrived: when it does arrive, it is not played
    const { m, c } = await startedClient()
    api.speech = [{ ...sound(200, 3), delayMs: 120 }]
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(30) })
    await act(async () => { ctx.api.interrupt() })
    t.eq(await run(() => speaking), false, 'a line interrupted while it was still being made is dropped')
    await act(async () => { await sleep(200) })
    t.eq(c.sent.length, 0, 'and not a byte of it reaches the face when it arrives')
    t.eq(speechCalls()[0].cancelled, true, 'the request for it was cancelled')
    await m.unmount()
  }
  {
    // the same, with a request that cannot be cancelled: when its answer finally comes it is not acted on at all
    const { m, c } = await startedClient()
    api.speech = [{ ...sound(200, 3, { parts: 3 }), delayMs: 120, ignoreAbort: true }]
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(30) })
    await act(async () => { ctx.api.interrupt() })
    t.eq(await run(() => speaking), false, 'a line interrupted while its first part is still being made is dropped')
    await act(async () => { await sleep(250) })
    t.eq([c.sent.length, speechCalls().length], [0, 1], 'even when that part arrives later, nothing is sent and the other parts are never asked for')
    await m.unmount()
  }
  {
    // a new question replaces one that is still going: pieces never interleave
    const { m, c } = await startedClient()
    api.speech = (body) => (body.qid === 'q1' ? sound(800, 1) : sound(80, 2))
    let first
    const a = ctx.api.speakActiveQuestion({ qid: 'q1' }).then(r => { first = r })
    await act(async () => { await sleep(60) })
    const second = await ctx.api.speakActiveQuestion({ qid: 'q2' })
    await a
    t.eq([first, second], [false, true], 'the first line is superseded, the second finishes')
    t.eq(runLength(fills(c)).map(x => x[0]), [1, 2], 'all of the first line\'s pieces come before the second\'s, never mixed')
    t.eq(fills(c).filter(x => x === 2).length, 4, 'and the second was sent in full')
    t.ok(c.cleared >= 1, 'the old line\'s unplayed sound was dropped first')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // asking to hear it again: the old one gives way, and the switch is sent
    const { m, c } = await startedClient()
    api.speech = (body) => (body.repeat ? sound(80, 2) : sound(800, 1))
    const a = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(60) })
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1', repeat: true })), true, 'the repeat is spoken')
    t.eq(await run(() => a), false, 'and what was being said gives way')
    t.eq(speechBodies().at(-1), { qid: 'q1', repeat: true, part: 0 }, 'the request carries the repeat switch, the id and the part')
    t.eq(runLength(fills(c)).map(x => x[0]), [1, 2], 'in order, not mixed')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // the same question asked for twice (the page asking again when its state changes): spoken once
    const { m, c } = await startedClient()
    api.speech = [sound(200, 4)]
    const [a, b] = await run(() => Promise.all([ctx.api.speakActiveQuestion({ qid: 'q1' }), ctx.api.speakActiveQuestion({ qid: 'q1' })]))
    t.eq([a, b], [true, true], 'both calls finish')
    t.eq([speechCalls().length, c.sent.length], [1, 10], 'but the question is fetched and spoken once')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // the connection can drop while the question is being fetched
    const { m, c } = await startedClient()
    api.speech = [{ ...sound(160, 5), delayMs: 60 }]
    let result; const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' }).then(r => { result = r })
    await act(async () => { await sleep(20) })
    await act(async () => { ctx.api.disconnect() })
    await speaking
    t.eq(result, false, 'disconnecting mid-line ends it without error')
    await act(async () => { await sleep(100) })
    t.eq(c.sent.length, 0, 'and sends no audio to the closed connection')
    t.eq(c.cleared, 0, 'nor tries to clear a connection that is being closed')
    await m.unmount()
  }
  {
    // leaving the page in the middle of a sentence
    const { m, c } = await startedClient()
    api.speech = [sound(800, 6)]
    ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(60) })
    await m.unmount()
    const sentAtLeave = c.sent.length
    await sleep(150)
    t.eq([c.sent.length, c.stopCalls], [sentAtLeave, 1], 'leaving the page stops the voice at once and closes the connection once')
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5b. the quick reply (three banks), the goodbye: closed switches, never words')
  {
    const { m, c } = await startedClient()
    api.speech = (body) => sound(40, body.kind === 'ack' ? (body.ackKind === 'long' ? 6 : body.ackKind === 'unsure' ? 7 : 5) : body.kind === 'closing' ? 8 : body.repeat ? 3 : 1)
    t.eq(await run(() => ctx.api.speakActiveQuestion()), true, 'the question is spoken')
    t.eq(speechBodies()[0], { part: 0 }, 'with just the part (the first question comes with the greeting, decided by the server)')
    t.eq(await run(() => ctx.api.speakActiveQuestion({ repeat: true })), true, 'asking to hear it again')
    t.eq(speechBodies()[1], { repeat: true, part: 0 }, 'sends the repeat switch')
    t.eq(await run(() => ctx.api.speakActiveQuestion({ repeat: 'yes', text: 'say this instead' })), true, 'anything but a clear repeat, and any words, are ignored')
    t.eq(speechBodies()[2], { part: 0 }, 'so nothing but the plain request goes out')
    t.eq(await run(() => ctx.api.speakActiveQuestion({ type: 'click', repeat: undefined })), true, 'a click event passed by mistake is just the question')
    t.eq(speechBodies()[3], { part: 0 }, 'with nothing else')
    t.eq(await run(() => ctx.api.speakClosing('words', { kind: 'other' })), true, 'saying goodbye finishes')
    t.eq(speechBodies()[4], { kind: 'closing', part: 0 }, 'and sends exactly one switch, whatever it was handed')
    t.eq(await run(() => ctx.api.speakAck('words', { kind: 'closing' })), true, 'the quick reply finishes')
    t.eq(speechBodies()[5], { kind: 'ack', part: 0 }, 'and is asked for as itself, whatever it was handed')
    t.eq(await run(() => ctx.api.speakAck({ ackKind: 'long' })), true, 'the longer thanks finishes even when it was not fetched ahead')
    t.eq(speechBodies()[6], { kind: 'ack', part: 0 }, 'but then the plain reply is what is asked for (one the server has made already), never a line that would have to be made now')
    t.eq([ctx.api.prefetchAck('long'), ctx.api.prefetchAck('unsure')], [true, true], 'the other banks are asked for ahead of time')
    t.eq(speechBodies().slice(7), [{ kind: 'ack', ackKind: 'long', part: 0 }, { kind: 'ack', ackKind: 'unsure', part: 0 }], 'each naming its bank: one of three fixed words')
    await act(async () => { await sleep(30) })
    t.eq(await run(() => ctx.api.speakAck({ ackKind: 'long' })), true, 'the longer thanks is said')
    t.eq(await run(() => ctx.api.speakAck({ ackKind: 'unsure' })), true, 'and so is the kind one')
    for (const bad of ['praise', 'DEFAULT', 'long ', '', 42, null, { x: 1 }, ['long']]) await run(() => ctx.api.speakAck({ ackKind: bad }))
    t.ok(speechBodies().slice(9).every(b => b.kind === 'ack' && !('ackKind' in b)), 'a bank that is not one of the three is the plain one: nothing but the plain request goes out')
    t.eq(speechCalls().map(x => x.url), Array(17).fill('/api/interview/s1/avatar/speech'), 'always to our own speech route')
    t.ok(speechBodies().every(b => Object.keys(b).every(k => ['kind', 'ackKind', 'repeat', 'qid', 'part'].includes(k))), 'and every request holds only the five closed switches, never words')
    t.eq(runLength(fills(c)).map(x => x[0]), [1, 3, 1, 8, 5, 6, 7, 5], 'each one spoke its own audio, in the order asked (the two plain questions run together: same sound)')
    t.eq(typeof ctx.api.speakBridge, 'undefined', 'and there is no "just a moment" any more: the interviewer never says one')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // the id of the question is accepted only in the form the server makes ids
    const { m } = await startedClient()
    api.speech = [sound(40, 1)]
    for (const bad of ['has space', 'x'.repeat(65), '../etc', 'a/b', '', 42, null, { x: 1 }]) await run(() => ctx.api.speakActiveQuestion({ qid: bad }))
    t.ok(speechBodies().every(b => !('qid' in b)), 'an id that does not look like one of ours is not sent')
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q_1-A' }))
    t.eq(speechBodies().at(-1), { qid: 'q_1-A', part: 0 }, 'a proper one is')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // the goodbye refused (the interview is not over): quiet, false, reported once like any speech problem
    const { m, c } = await startedClient()
    api.speech = [refused(400, 'avatar-no-closing', 'The interview has not finished, so there is no goodbye to say yet.')]
    t.eq(await run(() => ctx.api.speakClosing()), false, 'a goodbye the server refuses reports false without throwing')
    t.eq(c.sent.length, 0, 'and nothing is sent to the avatar')
    t.eq(problemBodies().map(b => [b.stage, b.code, b.status]), [['speech', 'avatar-no-closing', 400]], 'and the refusal is written to our log')
    t.eq(c.stopCalls, 0, 'the connection is left alone')
    await m.unmount()
  }
  {
    const m = await fresh()
    t.eq(await run(() => ctx.api.speakClosing()), false, 'saying goodbye before connecting is a quiet no-op')
    t.eq(speechCalls().length, 0, 'with no request')
    await m.unmount()
  }
  {
    // the goodbye asked for twice: said once
    const { m, c } = await startedClient()
    api.speech = [sound(100, 8)]
    const [a, b] = await run(() => Promise.all([ctx.api.speakClosing(), ctx.api.speakClosing()]))
    t.eq([a, b, speechCalls().length, c.sent.length], [true, true, 1, 5], 'a goodbye that is already on its way is not said twice')
    await act(async () => { await sleep(200) })
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5c. a conversation: the quick reply first, a beat, then the question; a reply that is late is dropped')
  {
    const { m, c } = await startedClient()
    api.speech = (body) => (body.kind === 'ack' ? sound(200, 5) : sound(200, 1, { parts: 1 }))
    const ack = ctx.api.speakAck()
    const question = ctx.api.speakActiveQuestion({ qid: 'q2' })
    t.eq(await run(() => Promise.all([ack, question])), [true, true], 'the quick reply and the question both finish')
    t.eq(runLength(fills(c)), [[5, 10], [1, 10]], 'the quick reply is spoken first, then the question, nothing mixed')
    const firstQuestionPiece = fills(c).indexOf(1)
    t.ok(c.sentAt[firstQuestionPiece] - c.sentAt[0] >= 300, 'with a beat between them, like a person (the question starts well after the reply is over)', `${(c.sentAt[firstQuestionPiece] - c.sentAt[0]).toFixed(0)} ms after the reply began`)
    t.ok(c.sentAt[firstQuestionPiece] - c.sentAt[0] <= 600, 'but not a long silence', `${(c.sentAt[firstQuestionPiece] - c.sentAt[0]).toFixed(0)} ms`)
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // the question was slow: the reply is long over, and the question starts as soon as it is there, with no extra wait
    const { m, c } = await startedClient()
    api.speech = (body) => (body.kind === 'ack' ? sound(100, 5) : sound(100, 1))
    await run(() => ctx.api.speakAck())
    await act(async () => { await sleep(400) })
    const before = c.sent.length
    const t0 = performance.now()
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q2' }))
    t.ok(c.sentAt[before] - t0 < 120, 'a question that arrives after the reply is over starts at once', `${(c.sentAt[before] - t0).toFixed(0)} ms`)
    await act(async () => { await sleep(200) })
    await m.unmount()
  }
  {
    // the reply's words have not arrived (a slow server): the reply is dropped, its request cancelled, and the question is not held back
    const { m, c } = await startedClient(SIMLI, { ackLateMs: 150 })
    api.speech = (body) => (body.kind === 'ack' ? { ...sound(300, 5), delayMs: 1500 } : sound(200, 1))
    const ack = ctx.api.speakAck()
    await act(async () => { await sleep(10) })
    const t0 = performance.now()
    const question = ctx.api.speakActiveQuestion({ qid: 'q3' })
    t.eq(await run(() => Promise.all([ack, question])), [false, true], 'a reply that is late is dropped; the question is spoken')
    t.ok(c.sentAt[0] - t0 < 400, 'and the question starts without waiting for the slow reply', `${(c.sentAt[0] - t0).toFixed(0)} ms`)
    t.eq(runLength(fills(c)).map(x => x[0]), [1], 'only the question is said')
    t.ok(speechCalls().filter(call => call.body?.kind === 'ack').every(call => call.cancelled), 'the request for the late reply was cancelled, not left running')
    t.eq(problemBodies(), [], 'a reply dropped on purpose is not reported as a problem')
    t.eq(ctx.api.speechProblem, null, 'and nothing is shown for it')
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // a reply that is a little slow but inside the window is still said, and the question follows it
    const { m, c } = await startedClient(SIMLI, { ackLateMs: 600 })
    api.speech = (body) => (body.kind === 'ack' ? { ...sound(100, 5), delayMs: 100 } : sound(100, 1))
    const ack = ctx.api.speakAck()
    const question = ctx.api.speakActiveQuestion({ qid: 'q3' })
    t.eq(await run(() => Promise.all([ack, question])), [true, true], 'a reply that arrives in time is said, then the question')
    t.eq(runLength(fills(c)).map(x => x[0]), [5, 1], 'in that order')
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // a reply that fails outright costs the interview nothing: the question is still said
    const { m, c } = await startedClient()
    api.speech = (body) => (body.kind === 'ack' ? refused(503, 'avatar-unavailable') : sound(100, 1))
    const ack = ctx.api.speakAck()
    const question = ctx.api.speakActiveQuestion({ qid: 'q3' })
    t.eq(await run(() => Promise.all([ack, question])), [false, true], 'a reply that cannot be made is skipped; the question is spoken')
    t.eq(runLength(fills(c)).map(x => x[0]), [1], 'only the question is said')
    t.eq(ctx.api.speechProblem, null, 'and the page is not asked to show anything for it')
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // the question's first words are asked for as soon as it is queued, while the quick reply is still being spoken
    const { m, c } = await startedClient()
    api.speech = (body) => (body.kind === 'ack' ? sound(700, 5) : sound(100, 1))
    const t0 = performance.now()
    const ack = ctx.api.speakAck()
    await act(async () => { await sleep(30) })
    const question = ctx.api.speakActiveQuestion({ qid: 'q2' })
    await act(async () => { await sleep(30) })
    const questionAsk = speechCalls().find(call => call.body?.qid === 'q2')
    t.ok(!!questionAsk, 'the question was asked for')
    t.ok(questionAsk && Date.now() - questionAsk.at < 400, 'and that happened while the quick reply was still being spoken (it lasts 700 ms), not after it', `asked ${questionAsk ? Date.now() - questionAsk.at : '?'} ms ago`)
    t.eq(await run(() => Promise.all([ack, question])), [true, true], 'both are spoken')
    t.eq(runLength(fills(c)).map(x => x[0]), [5, 1], 'in order')
    const gapMs = c.sentAt[fills(c).indexOf(1)] - t0
    t.ok(gapMs < 700 + 300 + 250, 'the question follows the reply after the beat only: its words were ready', `${gapMs.toFixed(0)} ms after the reply began`)
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // the longer thanks for a long answer: said first, then the beat, then the question
    const { m, c } = await startedClient()
    api.speech = (body) => (body.kind === 'ack' ? sound(100, body.ackKind === 'long' ? 6 : 5) : sound(100, 1))
    ctx.api.prefetchAck('long')
    await act(async () => { await sleep(30) })
    const ack = ctx.api.speakAck({ ackKind: 'long' })
    const question = ctx.api.speakActiveQuestion({ qid: 'q3' })
    t.eq(await run(() => Promise.all([ack, question])), [true, true], 'the longer thanks and the question are both said')
    t.eq(runLength(fills(c)).map(x => x[0]), [6, 1], 'in that order')
    t.eq(speechBodies()[0], { kind: 'ack', ackKind: 'long', part: 0 }, 'and the longer thanks was asked for by its bank')
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // the candidate speaks over the quick reply: it stops like anything else
    const { m, c } = await startedClient()
    api.speech = [sound(800, 5)]
    ctx.api.speakAck()
    await act(async () => { await sleep(60) })
    await act(async () => { ctx.api.interrupt() })
    const sentAfter = c.sent.length
    await act(async () => { await sleep(100) })
    t.eq([c.sent.length, c.cleared >= 1], [sentAfter, true], 'the quick reply stops when the candidate speaks')
    await m.unmount()
  }
  {
    // the quick reply, fetched ahead of time, is ready when the answer is sent
    const { m, c } = await startedClient()
    api.speech = (body) => sound(100, body.kind === 'ack' ? 5 : 1)
    t.eq(ctx.api.prefetchAck(), true, 'the page can ask for the reply ahead of time')
    ctx.api.prefetchAck()
    await act(async () => { await sleep(30) })
    t.eq(speechBodies(), [{ kind: 'ack', part: 0 }], 'once, however often it asks')
    await run(() => ctx.api.speakAck())
    t.eq(speechCalls().length, 1, 'and when the answer is sent, that reply is used: no new request')
    t.eq(fills(c), Array(5).fill(5), 'it is the one that was fetched')
    await run(() => ctx.api.speakAck())
    t.eq(speechCalls().length, 2, 'a second answer without a new head start fetches its own')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // one head start per bank, each once; the one that fits the answer is used
    const { m, c } = await startedClient()
    api.speech = (body) => sound(100, body.kind === 'ack' ? (body.ackKind === 'long' ? 6 : body.ackKind === 'unsure' ? 7 : 5) : 1)
    for (const bank of ['default', 'long', 'unsure', 'long', 'unsure', undefined, 'praise']) ctx.api.prefetchAck(bank)
    await act(async () => { await sleep(40) })
    t.eq(speechBodies(), [{ kind: 'ack', part: 0 }, { kind: 'ack', ackKind: 'long', part: 0 }, { kind: 'ack', ackKind: 'unsure', part: 0 }],
      'one request per bank, however often each is asked for (a bank that does not exist is the plain one)')
    await run(() => ctx.api.speakAck({ ackKind: 'unsure' }))
    t.eq([speechCalls().length, fills(c)], [3, Array(5).fill(7)], 'the kind one was ready: it is used, no new request')
    await run(() => ctx.api.speakAck({ ackKind: 'long' }))
    t.eq([speechCalls().length, fills(c).slice(5)], [3, Array(5).fill(6)], 'the longer thanks likewise')
    await run(() => ctx.api.speakAck())
    t.eq([speechCalls().length, fills(c).slice(10)], [3, Array(5).fill(5)], 'and the plain one')
    await run(() => ctx.api.speakAck({ ackKind: 'long' }))
    t.eq(speechBodies().length, 4, 'each head start is used once: the next answer asks again')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // the line that fits the answer is still being made but the plain one is ready: the plain one is said, at once
    const { m, c } = await startedClient()
    api.speech = (body) => (body.ackKind === 'long' ? { ...sound(100, 6), delayMs: 1000 } : sound(100, body.kind === 'ack' ? 5 : 1))
    ctx.api.prefetchAck()
    ctx.api.prefetchAck('long')
    await act(async () => { await sleep(40) })
    const t0 = performance.now()
    t.eq(await run(() => ctx.api.speakAck({ ackKind: 'long' })), true, 'the answer ends while the longer thanks is still being made')
    t.eq(fills(c), Array(5).fill(5), 'the plain reply, which is ready, is said instead')
    t.ok(c.sentAt[0] - t0 < 250, 'at once, not after the slow one', `${(c.sentAt[0] - t0).toFixed(0)} ms`)
    await act(async () => { await sleep(250) })
    await m.unmount()
    t.ok(speechCalls().filter(x => x.body.ackKind === 'long').every(x => x.cancelled), 'leaving the page cancels a head start that was still on its way')
  }
  {
    // nothing was fetched ahead: the plain reply is asked for, never one that would have to be made now
    const { m } = await startedClient()
    api.speech = () => sound(100, 5)
    await run(() => ctx.api.speakAck({ ackKind: 'unsure' }))
    t.eq(speechBodies(), [{ kind: 'ack', part: 0 }], 'with no head start, the plain reply is asked for')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // a head start that failed is simply asked for again
    const { m, c } = await startedClient()
    let acks = 0
    api.speech = (body) => (body.kind === 'ack' && (acks += 1) === 1 ? refused(503, 'avatar-unavailable') : sound(100, 5))
    ctx.api.prefetchAck()
    await act(async () => { await sleep(30) })
    t.eq(await run(() => ctx.api.speakAck()), true, 'a head start that failed does not cost the reply')
    t.eq([speechCalls().length, fills(c).length], [2, 5], 'it is asked for again and spoken')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // a head start still on its way when the answer is sent, which then fails: the reply is asked for again, quietly
    const { m, c } = await startedClient()
    let acks = 0
    api.speech = (body) => (body.kind === 'ack' && (acks += 1) === 1 ? { ...refused(503, 'avatar-unavailable'), delayMs: 120 } : sound(100, 5))
    ctx.api.prefetchAck()
    await act(async () => { await sleep(20) })
    t.eq(await run(() => ctx.api.speakAck()), true, 'a head start that fails while the answer is being sent does not cost the reply')
    t.eq([speechCalls().length, fills(c).length], [2, 5], 'it is asked for again and spoken')
    t.eq(problemBodies(), [], 'and the failed head start is not reported as a problem')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // a reply that is asked for at the moment the answer is sent (no head start) and fails IS a problem worth reporting
    const { m, c } = await startedClient()
    api.speech = [refused(503, 'avatar-unavailable', 'The AI interviewer avatar is not configured yet.')]
    t.eq(await run(() => ctx.api.speakAck()), false, 'a reply that cannot be made is not spoken')
    t.eq(c.sent.length, 0, 'nothing is sent')
    t.eq(problemBodies().length, 1, 'but the server is told once (a missing reply costs the interview nothing)')
    t.eq(ctx.api.speechProblem, null, 'and the page is not asked to show the question as text for it')
    await act(async () => { await sleep(100) })
    await m.unmount()
  }
  {
    // the head start survives an interruption (it is for the NEXT answer), but not leaving the page
    const { m, c } = await startedClient()
    api.speech = (body) => (body.kind === 'ack' ? { ...sound(100, 5), delayMs: 60 } : sound(400, 1))
    ctx.api.prefetchAck()
    ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(20) })
    await act(async () => { ctx.api.interrupt() })
    await act(async () => { await sleep(100) })
    t.eq(speechCalls().find(x => x.body.kind === 'ack')?.cancelled, false, 'an interruption does not cancel the head start')
    await run(() => ctx.api.speakAck())
    t.eq(speechCalls().filter(x => x.body.kind === 'ack').length, 1, 'and it is used')
    await act(async () => { await sleep(250) })
    ctx.api.prefetchAck('long')
    await act(async () => { await sleep(10) })
    await m.unmount()
    t.ok(speechCalls().filter(x => x.body.ackKind === 'long').every(x => x.cancelled), 'but leaving the page cancels a head start that is still on its way')
    void c
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5d. when speaking goes wrong, the page is told which question, and how much was heard')
  {
    // the interview moved on while the request was on its way: not a problem, nothing is shown, nothing reported
    const { m, c } = await startedClient()
    api.speech = [refused(409, 'avatar-stale', 'The interview has already moved on to another question.')]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'old' })), false, 'a question that has been overtaken is not spoken')
    t.eq([ctx.api.speechProblem, ctx.api.error, problemBodies().length, c.sent.length], [null, null, 0, 0], 'and that is not a problem: nothing is reported, nothing is shown')
    await m.unmount()
  }
  {
    // the first part could not be made: nothing was heard
    const { m, c } = await startedClient()
    api.speech = [refused(500, 'tts-failed', 'The speech service failed.')]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q4' })), false, 'a question whose speech cannot be made reports false')
    t.eq(ctx.api.speechProblem, { qid: 'q4', kind: 'question', partial: false }, 'and says which question, and that none of it was heard')
    t.eq(problemBodies(), [{ stage: 'speech', message: 'The speech service failed.', code: 'tts-failed', status: 500 }], 'the failure is written to our log')
    t.eq(c.sent.length, 0, 'nothing is sent')
    await m.unmount()
  }
  {
    // a later part could not be made: the beginning was heard, the rest was not
    const { m, c } = await startedClient()
    api.speech = (body) => (body.part === 0 ? sound(200, 1, { parts: 3 }) : body.part === 1 ? refused(500, 'tts-failed', 'The speech service failed.') : sound(200, 3, { parts: 3 }))
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q4' })), false, 'a question that failed half way reports false')
    t.eq(runLength(fills(c)), [[1, 10]], 'the part that was ready was spoken, and the one after the failed part was not (a question with a hole in it makes no sense)')
    t.eq(ctx.api.speechProblem, { qid: 'q4', kind: 'question', partial: true }, 'and the page is told only a part of it was heard')
    await act(async () => { await sleep(200) })
    api.speech = [sound(80, 2)]
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q5' }))
    t.eq(ctx.api.speechProblem, null, 'the next question starts with a clean slate')
    await m.unmount()
  }
  {
    // the goodbye that fails is a problem too (the page has nothing to show for it, but must not wait for it)
    const { m } = await startedClient()
    api.speech = [refused(500, 'tts-failed', 'The speech service failed.')]
    t.eq(await run(() => ctx.api.speakClosing()), false, 'a goodbye that fails reports false')
    t.eq(ctx.api.speechProblem?.kind, 'closing', 'and says it was the goodbye')
    await m.unmount()
  }
  {
    // the quick reply is an extra: reported, but never shown as a problem
    const { m } = await startedClient()
    api.speech = [refused(503, 'avatar-unavailable', 'The AI interviewer avatar is not configured yet.')]
    t.eq(await run(() => ctx.api.speakAck()), false, 'a quick reply that cannot be made reports false')
    t.eq(await run(() => ctx.api.speakAck({ ackKind: 'long' })), false, '...the longer thanks too')
    t.eq([ctx.api.speechProblem, ctx.api.error], [null, null], 'the interview loses nothing: no problem is raised')
    t.eq(problemBodies().length, 1, 'the same refusal is written to our log once')
    await m.unmount()
  }
  {
    // the speech takes too long
    const { m, c } = await startedClient(SIMLI, { speechTimeoutMs: 60 })
    api.speech = [{ hang: true }]
    const t0 = Date.now()
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q6' })), false, 'speech that never comes back is given up on')
    t.ok(Date.now() - t0 < 400, 'after the time limit', `${Date.now() - t0} ms`)
    t.eq(problemBodies().map(b => [b.stage, b.message, b.code]), [['speech', 'Preparing the interviewer speech took too long.', 'speech-timeout']], 'and reported with a plain reason')
    t.eq(ctx.api.speechProblem, { qid: 'q6', kind: 'question', partial: false }, 'so the page can show the question')
    t.eq(c.sent.length, 0, 'nothing was sent')
    await m.unmount()
  }
  {
    // the connection is not open (the real client throws): the line fails cleanly, and the next one works
    const { m, c } = await startedClient()
    api.speech = [sound(200, 2)]
    registry.sendError = Object.assign(new Error('WebSocket is not open'), { code: 'ws-closed' })
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q7' })), false, 'a connection that cannot take the sound makes the line fail, without throwing')
    t.eq(ctx.api.speechProblem, { qid: 'q7', kind: 'question', partial: false }, 'and the page is told')
    t.eq(problemBodies().map(b => b.message), ['WebSocket is not open'], 'and the reason is written to our log')
    registry.sendError = null
    await act(async () => { await sleep(80) })
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q8' })), true, 'when it works again, the next question is spoken')
    t.eq(c.sent.length, 10, 'in full')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // a stream that ends in the middle of a sentence hands over to the normal voice and drops the rest
    const { m, c } = await startedClient()
    api.speech = [sound(800, 1)]
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q9' })
    await act(async () => { await sleep(60) })
    await emit(c, 'stop')
    t.eq(await run(() => speaking), false, 'the line reports that it did not finish')
    const sentAfter = c.sent.length
    await act(async () => { await sleep(120) })
    t.eq([c.sent.length, statusOf(), ctx.api.busy], [sentAfter, 'error', false], 'nothing more is sent, the status is "error" (so the page carries on in the normal voice) and the interviewer is not busy')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5e. the sound has to be able to start: a browser that waits for a tap')
  {
    const m = await fresh()
    const audioEl = m.container.querySelector('[data-testid="audio"]')
    const videoEl = m.container.querySelector('[data-testid="video"]')
    let audioPlays = 0
    audioEl.play = () => { audioPlays += 1; return Promise.reject(Object.assign(new Error('play() failed because the user did not interact'), { name: 'NotAllowedError' })) }
    videoEl.play = () => Promise.resolve()
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    t.eq(ctx.api.audioBlocked, false, 'nothing is flagged before the picture is up')
    await emit(c, 'start'); await settle()
    t.eq([audioPlays >= 1, ctx.api.audioBlocked], [true, true], 'when the picture is up the page starts the sound, and a browser that refuses is noticed (so the page can ask for a tap)')
    audioEl.play = () => { audioPlays += 1; return Promise.resolve() }
    t.eq(await run(() => ctx.api.resumeAudio()), true, 'a tap starts it')
    t.eq(ctx.api.audioBlocked, false, 'and the notice goes away')
    audioEl.play = () => Promise.reject(Object.assign(new Error('still blocked'), { name: 'NotAllowedError' }))
    t.eq(await run(() => ctx.api.resumeAudio()), false, 'a tap that does not work says so')
    await m.unmount()
  }
  {
    // another kind of failure to play is not "needs a tap"; a picture that will not play does not blame the sound
    const m = await fresh()
    const audioEl = m.container.querySelector('[data-testid="audio"]')
    const videoEl = m.container.querySelector('[data-testid="video"]')
    audioEl.play = () => Promise.reject(Object.assign(new Error('The play() request was interrupted'), { name: 'AbortError' }))
    videoEl.play = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }))
    await run(() => ctx.api.connect()); await emit(registry.instances[0], 'start'); await settle()
    t.eq(ctx.api.audioBlocked, false, 'only the sound being refused counts as "tap to hear"')
    await m.unmount()
  }
  {
    // elements that cannot play at all (older browsers): nothing breaks
    const m = await fresh()
    const audioEl = m.container.querySelector('[data-testid="audio"]'); const videoEl = m.container.querySelector('[data-testid="video"]')
    audioEl.play = undefined; videoEl.play = () => { throw new Error('boom') }
    await run(() => ctx.api.connect()); await emit(registry.instances[0], 'start'); await settle()
    t.eq([statusOf(), ctx.api.audioBlocked], ['ready', false], 'a missing or throwing play() changes nothing')
    t.eq(await run(() => ctx.api.resumeAudio()), false, 'and a tap on such a page reports that it did not work, without throwing')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5f. what the browser actually did: a few numbers, once or twice an interview')
  {
    const m = await fresh()
    const videoEl = m.container.querySelector('[data-testid="video"]')
    const audioEl = m.container.querySelector('[data-testid="audio"]')
    Object.defineProperty(videoEl, 'videoWidth', { value: 1366, configurable: true }); Object.defineProperty(videoEl, 'videoHeight', { value: 768, configurable: true })
    Object.defineProperty(videoEl, 'readyState', { value: 4, configurable: true }); Object.defineProperty(videoEl, 'paused', { value: false, configurable: true })
    Object.defineProperty(audioEl, 'readyState', { value: 4, configurable: true })
    videoEl.srcObject = { getVideoTracks: () => [{}] }; audioEl.srcObject = { getAudioTracks: () => [{}, {}] }
    videoEl.play = () => Promise.resolve(); audioEl.play = () => Promise.resolve()
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start')
    api.speech = [sound(100, 1)]
    await emit(c, 'speaking')
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' }))
    await act(async () => { await sleep(300) })
    const health = healthBodies()
    t.eq(health.length, 1, 'one health report once the first line has been spoken')
    const h = health[0]?.health || {}
    t.eq(health[0]?.stage, 'health', 'sent as a "health" report, not a problem')
    t.eq(h.moment, 'first_speech', 'marked as the first')
    t.eq([h.chunks_sent, h.parts_played, h.acks_played, h.speaking_events, h.silent_events], [5, 1, 0, 1, 0], 'what was sent and heard are counted')
    t.eq([h.video_w, h.video_h, h.wide_picture, h.video_playing, h.video_tracks, h.audio_tracks], [1366, 768, true, true, 1, 2], 'the size of the picture, that it is the wide one, that it is playing, and that the tracks are there')
    t.eq([h.speaking_seen, h.audio_blocked, h.audio_muted, h.tab_visible], [true, false, false, true], 'whether the mouth moved, whether the sound was blocked or muted, whether the tab was visible')
    t.ok(typeof h.connect_ms === 'number' && h.connect_ms >= 0 && typeof h.first_speech_ms === 'number' && h.first_speech_ms >= 0, 'and how long the picture took to come up and how soon the first words followed')
    const cleaned = avatarHealthFields({ interviewId: 's1', health: h })
    t.ok(Object.keys(h).every(k => k in cleaned), 'every field the page sends is one the server keeps (nothing is silently dropped)', JSON.stringify(Object.keys(h).filter(k => !(k in cleaned))))
    t.ok(Object.entries(h).every(([k, v]) => typeof v === 'number' || typeof v === 'boolean' || ((k === 'moment' || k === 'first_kind') && ['first_speech', 'later', 'question', 'ack', 'closing'].includes(v))), 'and there is no free text of any kind in it: every value is a number, a yes/no, or one of a few fixed words', JSON.stringify(h))
    t.eq(h.first_kind, 'question', 'the first thing said was the question (with the greeting)')
    await m.unmount()
  }
  {
    // an interviewer cut off in the first sentence still reports
    const { m, c } = await startedClient()
    api.speech = [sound(800, 1)]
    ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(60) })
    t.eq(healthBodies().length, 0, 'nothing is reported while the interviewer is talking')
    await act(async () => { ctx.api.interrupt() })
    t.eq(healthBodies().map(b => b.health.moment), ['first_speech'], 'but if the first words are cut short the numbers are sent then')
    await act(async () => { await sleep(100) })
    void c
    await m.unmount()
  }
  {
    // never more than two, and the second only after several lines
    const { m } = await startedClient()
    api.speech = [sound(40, 1)]
    for (let i = 0; i < 9; i += 1) { await run(() => ctx.api.speakActiveQuestion({ qid: `q${i}` })); await act(async () => { await sleep(190) }) }
    t.eq(healthBodies().map(b => b.health.moment), ['first_speech', 'later'], 'two reports in a whole interview: after the first line and after a few more')
    t.eq(problemBodies().length, 0, 'and none of it is a problem')
    await m.unmount()
  }
  {
    // silence: a connection that never spoke has nothing to report
    const { m } = await startedClient()
    await act(async () => { ctx.api.disconnect() }); await settle()
    await m.unmount()
    t.eq(healthBodies().length, 0, 'an interview where the interviewer never spoke sends no health report')
  }
  {
    // a failing report never changes anything
    const { m } = await startedClient()
    api.report.throws = true
    api.speech = [sound(40, 1)]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'a health report that cannot be sent does not stop the interview')
    await act(async () => { await sleep(250) })
    t.eq(statusOf(), 'ready', 'or change its status')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('5g. the real pacer settings, and the page being told when each line begins')
  {
    // no test settings: pieces of the size the picture service recommends, the first ones ahead of the speaking clock
    const { m, c } = await startedClient(SIMLI, { pacerSettings: undefined })
    api.speech = [sound(1000, 4)]
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' }))
    t.eq(c.sent.map(b => b.length), [6000, 6000, 6000, 6000, 6000, 2000], 'a second of speech goes out in 6000-byte pieces (what the picture service recommends), the last one shorter')
    t.ok(c.sent.every(b => b.length % 2 === 0), 'always whole 16-bit samples')
    const opening = Math.floor(PACER_LEAD_MS / PACER_CHUNK_MS) + 1   // the pieces that fall inside the lead and go out together
    t.ok(c.sentAt[opening - 1] - c.sentAt[0] < 80, `the first ${opening} pieces go out together: the lead (${PACER_LEAD_MS} ms of sound) is handed over ahead of the clock`, `${(c.sentAt[opening - 1] - c.sentAt[0]).toFixed(0)} ms for ${opening} pieces`)
    t.ok(c.sentAt[opening] - c.sentAt[0] > 0.5 * (opening * PACER_CHUNK_MS - PACER_LEAD_MS), 'the next one waits for its time instead of going out with them', `${(c.sentAt[opening] - c.sentAt[0]).toFixed(0)} ms for piece ${opening + 1}`)
    t.ok(c.sentAt[5] - c.sentAt[0] > 300, 'and the rest follows at speaking pace, not in one lump', `${(c.sentAt[5] - c.sentAt[0]).toFixed(0)} ms for six`)
    await act(async () => { await sleep(700) })
    await m.unmount()
  }
  {
    // the page is told when each line begins to be handed over (for timing, never for the interview itself)
    const starts = []
    const { m } = await startedClient(SIMLI, { onSpeechStart: (info) => starts.push(info) })
    api.speech = (body) => sound(100, body.kind === 'ack' ? 5 : 1)
    const ack = ctx.api.speakAck()
    const question = ctx.api.speakActiveQuestion({ qid: 'q2' })
    await run(() => Promise.all([ack, question]))
    t.eq(starts.map(x => x.kind), ['ack', 'question'], 'once per line, in the order they were spoken')
    t.ok(starts.every(x => Number.isFinite(x.at)) && starts[1].at > starts[0].at, 'with the time it began')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // The time given for a line is when it will be HEARD. A question queued behind "mm-hm" is handed over while the acknowledgement is
    // still being spoken (the service is kept a little ahead), but it is heard only after the acknowledgement and the beat: that is
    // the moment the candidate's wait ends, and what the page's turn timing must report.
    const starts = []
    const { m } = await startedClient(SIMLI, { onSpeechStart: (info) => starts.push(info), ackGapMs: 100 })
    api.speech = (body) => (body.kind === 'ack' ? sound(300, 5) : sound(100, 1))
    const ack = ctx.api.speakAck()
    const question = ctx.api.speakActiveQuestion({ qid: 'q2' })
    await run(() => Promise.all([ack, question]))
    const heardAfter = starts[1].at - starts[0].at
    t.ok(heardAfter >= 300 + 100 - 30, 'the question is timed from when it is heard: after the 300 ms acknowledgement and the 100 ms beat, not from when its first piece was handed over', `${heardAfter.toFixed(0)} ms`)
    t.ok(heardAfter < 300 + 100 + 90, 'and no later than that', `${heardAfter.toFixed(0)} ms`)
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // A line that begins a new run (nothing is being spoken) is heard as soon as it is handed over.
    const starts = []
    const { m } = await startedClient(SIMLI, { onSpeechStart: (info) => starts.push(info) })
    api.speech = [sound(100, 1)]
    const before = performance.now()
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q3' }))
    t.ok(starts[0].at >= before && starts[0].at - before < 60, 'a line that begins from silence is timed from now', `${(starts[0].at - before).toFixed(0)} ms`)
    await act(async () => { await sleep(250) })
    await m.unmount()
  }
  {
    // a page whose timing code throws does not stop the interviewer
    const { m, c } = await startedClient(SIMLI, { onSpeechStart: () => { throw new Error('page bug') } })
    api.speech = [sound(100, 1)]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q2' })), true, 'a callback that throws changes nothing')
    t.eq(c.sent.length, 5, 'and the whole line was spoken')
    await act(async () => { await sleep(250) })
    await m.unmount()
  }

  {
    // the beat after the reply is the page's to set (a number, or a function), and a bad value is the default beat
    for (const [label, gap, lo, hi] of [['a number', 500, 440, 560], ['a function', () => 600, 540, 660], ['a bad value', 'long', 240, 360], ['a throwing function', () => { throw new Error('x') }, 240, 360]]) {
      const { m, c } = await startedClient(SIMLI, { ackGapMs: gap })
      api.speech = (body) => (body.kind === 'ack' ? sound(100, 5) : sound(100, 1))
      const ack = ctx.api.speakAck()
      const question = ctx.api.speakActiveQuestion({ qid: 'q2' })
      await run(() => Promise.all([ack, question]))
      const fromAckToQuestion = c.sentAt[fills(c).indexOf(1)] - c.sentAt[0]
      t.ok(fromAckToQuestion >= lo && fromAckToQuestion <= hi, `${label}: the question follows the reply after the beat the page set`, `${fromAckToQuestion.toFixed(0)} ms after the reply began (100 ms of reply + the beat, less the 120 ms the pacer sends ahead)`)
      await act(async () => { await sleep(300) })
      await m.unmount()
    }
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
    t.eq(problemBodies().length, 0, 'connecting, speaking, disconnecting and leaving the page report no problem')
    t.eq(healthBodies().length, 1, '(the numbers about how it went are sent once: they are not a problem)')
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

  // -------------------------------------------------------------------------------------------------------
  t.section('9. a "speaking" that is never followed by "silent" cannot keep the interviewer talking for ever')
  {
    // The service says "speaking" and the "silent" is lost. While sound is still going out the interviewer really is speaking;
    // once it has all been spoken and the grace has passed, it is ready again, so the candidate's microphone can open.
    const { m, c } = await startedClient(SIMLI, { speakingGraceMs: 150 })
    api.speech = [sound(600, 3)]
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(60) })
    await emit(c, 'speaking')
    t.eq([statusOf(), ctx.api.speaking], ['speaking', true], 'the service says it is speaking')
    await act(async () => { await sleep(250) })
    t.eq([statusOf(), ctx.api.busy], ['speaking', true], 'and while sound is still going out it stays speaking, grace or no grace')
    await run(() => speaking)
    await act(async () => { await sleep(900) })
    t.eq([statusOf(), ctx.api.speaking, ctx.api.busy], ['ready', false, false], 'when everything has been spoken and the "silent" never came, the interviewer is ready again')
    await m.unmount()
  }
  {
    // a "silent" that does come needs no guard
    const { m, c } = await startedClient(SIMLI, { speakingGraceMs: 150 })
    api.speech = [sound(200, 3)]
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' }))
    await emit(c, 'speaking'); await emit(c, 'silent')
    t.eq(statusOf(), 'ready', 'the service saying it is silent is believed at once')
    await act(async () => { await sleep(400) })
    t.eq(statusOf(), 'ready', 'and the guard does not disturb it afterwards')
    await m.unmount()
  }
  {
    // a "speaking" that arrives with nothing going out (it was late) is ended by the guard too
    const { m, c } = await startedClient(SIMLI, { speakingGraceMs: 150 })
    await emit(c, 'speaking')
    t.eq(statusOf(), 'speaking', 'a late "speaking"')
    await act(async () => { await sleep(300) })
    t.eq(statusOf(), 'ready', 'with nothing going out, it does not last')
    await m.unmount()
  }
  {
    // interrupting ends "speaking" at once, whatever the service has not yet said about it
    const { m, c } = await startedClient(SIMLI, { speakingGraceMs: 5000 })
    api.speech = [sound(800, 3)]
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(60) })
    await emit(c, 'speaking')
    await act(async () => { ctx.api.interrupt() })
    await run(() => speaking)
    t.eq([statusOf(), ctx.api.speaking], ['ready', false], 'an interruption ends the speaking at once (the sound that was left was dropped)')
    await m.unmount()
  }
  {
    // a new line before the grace is over: the guard waits for that line too
    const { m, c } = await startedClient(SIMLI, { speakingGraceMs: 200 })
    api.speech = [sound(200, 3)]
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' }))
    await emit(c, 'speaking')
    await act(async () => { await sleep(260) })   // the first line is over; the guard is running
    api.speech = [sound(700, 4)]
    const next = ctx.api.speakAck()
    await act(async () => { await sleep(150) })
    await emit(c, 'speaking')
    await act(async () => { await sleep(300) })   // longer than the grace, but the second line is still going out
    t.eq(statusOf(), 'speaking', 'a line that is still going out is not cut short by the guard of the one before it')
    await run(() => next)
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('9a. a stream that fails is stopped, not left to retry on its own')
  {
    const { m, c } = await startedClient()
    await emit(c, 'error', 'WebRTC data channel closed'); await settle()
    t.eq([statusOf(), c.stopCalls], ['error', 1], 'an error ends the client (a client left running may try again by itself, and every try is a metered session)')
    await m.unmount()
  }
  {
    const { m, c } = await startedClient()
    await emit(c, 'startup_error', 'face is not available on this plan'); await settle()
    t.eq([statusOf(), c.stopCalls], ['error', 1], 'so does a start-up error')
    await m.unmount()
  }
  {
    // a start-up error while still connecting: that attempt is over at once, and whoever waits for it is let go
    const m = await fresh()
    registry.startHangs = true
    const attempt = ctx.api.connect()
    await act(async () => { await sleep(30) })
    const c = registry.instances[0]
    t.eq([registry.instances.length, c.started], [1, false], '(the connection is under way but never comes up)')
    await emit(c, 'startup_error', 'no capacity right now')
    let settled = false
    attempt.then(() => { settled = true })
    await act(async () => { await sleep(30) })
    t.eq([settled, await attempt, statusOf(), c.stopCalls], [true, false, 'error', 1], 'the call that was waiting is let go with "no", the status is "error" and the client is stopped')
    t.eq(reportBodies().map(b => [b.stage, b.message]), [['connect', 'no capacity right now']], 'and the reason is reported once, as it was (not replaced by a time-out later)')
    registry.startHangs = false
    t.eq(await run(() => ctx.api.connect()), true, 'a later try is allowed to connect again')
    t.eq(registry.instances.length, 2, 'with a new client')
    await emit(registry.instances[1], 'start')
    t.eq(statusOf(), 'ready', 'which comes up')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('9b. what one interview may report belongs to that interview')
  {
    const m = await fresh()
    await run(() => ctx.api.connect()); const first = registry.instances[0]; await emit(first, 'start')
    for (let i = 0; i < 9; i++) { await emit(first, 'error', `problem ${i}`); await settle() }
    t.eq(reportCalls().length, 6, 'one interview reports at most six different problems')
    await act(async () => { ctx.api.disconnect() }); await settle()
    api.speech = [sound(200, 3)]
    await m.render({ avatarMeta: SIMLI, sessionId: 's2' })
    await run(() => ctx.api.connect()); const second = registry.instances[1]; await emit(second, 'start')
    await emit(second, 'error', 'a problem in the next interview'); await settle()
    t.eq(reportCalls().length, 7, 'the next interview in the same page starts with a clean allowance')
    t.eq([reportCalls().at(-1).url, reportBodies().at(-1).message], ['/api/interview/s2/avatar/report', 'a problem in the next interview'], 'and it is reported against its own interview')
    await m.unmount()
  }
  {
    const m = await fresh()
    api.speech = [sound(200, 3)]
    await run(() => ctx.api.connect()); await emit(registry.instances[0], 'start')
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })); await act(async () => { await sleep(300) })
    t.eq(healthBodies().map(b => b.health.moment), ['first_speech'], '(the first interview sent its numbers)')
    await act(async () => { ctx.api.disconnect() }); await settle()
    await m.render({ avatarMeta: SIMLI, sessionId: 's2' })
    await run(() => ctx.api.connect()); await emit(registry.instances[1], 'start')
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q9' })); await act(async () => { await sleep(300) })
    t.eq(healthBodies().map(b => b.health.moment), ['first_speech', 'first_speech'], 'and so does the next one: its first stretch of speech is a first stretch, not a "later" one')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('9c. interrupting when nothing is being said touches nothing')
  {
    const { m, c } = await startedClient()
    await act(async () => { ctx.api.interrupt() }); await act(async () => { ctx.api.interrupt() })
    t.eq(c.cleared, 0, 'a microphone that opens by itself calls this; the picture service is not told to drop anything')
    api.speech = [sound(300, 3)]
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(50) })
    await act(async () => { ctx.api.interrupt() })
    t.eq(c.cleared, 1, 'while the interviewer is talking, it does stop them')
    t.eq(await run(() => speaking), false, '(and the line reports that it did not finish)')
    await act(async () => { ctx.api.interrupt() })
    t.eq(c.cleared, 1, 'and again, with nothing left to stop, it does nothing')
    api.speech = [sound(200, 3)]
    await run(() => ctx.api.speakActiveQuestion({ qid: 'q2' })); await act(async () => { await sleep(400) })
    await act(async () => { ctx.api.interrupt() })
    t.eq(c.cleared, 1, 'a line that has been spoken to the end leaves nothing to interrupt either')
    await m.unmount()
  }

  // -------------------------------------------------------------------------------------------------------
  t.section('9d. a question that was not heard to the end is asked again, and only that one')
  {
    const { m } = await startedClient()
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), false, 'a question that was never started is left to the normal path (which also adds the greeting)')
    t.eq(speechCalls().length, 0, '(nothing was asked of the server)')
    api.speech = [sound(200, 3)]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'the question is said')
    await act(async () => { await sleep(300) })
    const asked = speechCalls().length
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), false, 'a question heard to the end is not said again')
    t.eq(await run(() => ctx.api.replayIfUnheard('q2')), false, 'and another question is not this one\'s business')
    t.eq(await run(() => ctx.api.replayIfUnheard('')), false, 'nor is nothing')
    t.eq(await run(() => ctx.api.replayIfUnheard({ qid: 'q1' })), false, 'nor is something that is not an id')
    t.eq(speechCalls().length, asked, '(and none of those asked the server for anything)')
    await m.unmount()
  }
  {
    // cut short (the call was paused, the interviewer muted): said again from the start, as a repeat, once
    const { m, c } = await startedClient()
    api.speech = [sound(800, 3)]
    const first = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(60) })
    await act(async () => { ctx.api.interrupt() })
    t.eq(await run(() => first), false, 'the question was cut short')
    api.speech = [sound(200, 4)]
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), true, 'it is said again')
    t.eq(speechBodies().at(-1), { qid: 'q1', part: 0 }, 'the way it was meant to be said the first time (so the first question comes with its greeting again), with the id of the same question')
    await act(async () => { await sleep(300) })
    t.ok(fills(c).includes(4), '(the new words did reach the face)')
    const asked = speechCalls().length
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), false, 'once it has been heard to the end it is not said a third time')
    t.eq(speechCalls().length, asked, '(and nothing more was asked)')
    await m.unmount()
  }
  {
    // a question the candidate asked to hear again, cut short: comes back as just the question, not with the greeting
    const { m } = await startedClient()
    api.speech = [sound(800, 3)]
    const repeated = ctx.api.speakActiveQuestion({ repeat: true, qid: 'q1' })
    await act(async () => { await sleep(60) })
    await act(async () => { ctx.api.interrupt() })
    await run(() => repeated)
    api.speech = [sound(200, 4)]
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), true, 'a repeat that was cut short is said again')
    t.eq(speechBodies().at(-1), { qid: 'q1', repeat: true, part: 0 }, 'as a repeat again (just the question)')
    await act(async () => { await sleep(300) })
    await m.unmount()
  }
  {
    // still being said aloud: not said twice
    const { m } = await startedClient()
    api.speech = [sound(800, 3)]
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(80) })
    const asked = speechCalls().length
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), false, 'a question that is being said right now is left alone')
    t.eq(speechCalls().length, asked, '(nothing was asked)')
    await run(() => speaking)
    await m.unmount()
  }
  {
    // it could not be spoken at all (the server refused): tried again when asked
    const { m } = await startedClient()
    api.speech = [refused(503, 'avatar-unavailable', 'try later')]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), false, 'a question the server could not make is not spoken')
    t.ok(ctx.api.speechProblem !== null, '(and the page is told, so it can show the question as text)')
    api.speech = [sound(200, 5)]
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), true, 'asked again later, it is spoken')
    t.eq(ctx.api.speechProblem, null, 'and the problem is cleared')
    await m.unmount()
  }
  {
    // said while the browser kept the sound off: heard by nobody, so after the tap it is said again
    const m = await fresh()
    const audioEl = m.container.querySelector('[data-testid="audio"]')
    audioEl.play = () => Promise.reject(Object.assign(new Error('blocked until a tap'), { name: 'NotAllowedError' }))
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start'); await settle()
    t.eq(ctx.api.audioBlocked, true, '(the browser is keeping the sound off)')
    api.speech = [sound(200, 3)]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'the question is "said" to a face that makes no sound')
    await act(async () => { await sleep(300) })
    audioEl.play = () => Promise.resolve()
    t.eq(await run(() => ctx.api.resumeAudio()), true, 'the candidate taps; the sound starts')
    api.speech = [sound(200, 5)]
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), true, 'the question that was said into silence is said again')
    t.eq(speechBodies().at(-1), { qid: 'q1', part: 0 }, 'in the same form as the first time')
    await act(async () => { await sleep(300) })
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), false, 'and now that it was heard, not again')
    await m.unmount()
  }
  {
    // the sound is let through part-way into the question: the first words were lost, so it is still said again
    const m = await fresh()
    const audioEl = m.container.querySelector('[data-testid="audio"]')
    audioEl.play = () => Promise.reject(Object.assign(new Error('blocked until a tap'), { name: 'NotAllowedError' }))
    await run(() => ctx.api.connect()); const c = registry.instances[0]; await emit(c, 'start'); await settle()
    api.speech = (body) => (body.part === 0 ? sound(300, 3, { parts: 2, part: 0 }) : sound(500, 3, { parts: 2, part: 1 }))
    const speaking = ctx.api.speakActiveQuestion({ qid: 'q1' })
    await act(async () => { await sleep(100) })
    audioEl.play = () => Promise.resolve()
    await run(() => ctx.api.resumeAudio())
    t.eq(ctx.api.audioBlocked, false, '(the candidate tapped part-way through)')
    api.speech = [sound(200, 6)]
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), true, 'what was said before the tap was not heard, so the question is said again from the start')
    await run(() => speaking)
    await m.unmount()
  }
  {
    // the browser's refusal arrives a moment AFTER the question was queued (making the speech takes longer than the refusal does)
    const m = await fresh()
    const audioEl = m.container.querySelector('[data-testid="audio"]')
    audioEl.play = () => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('blocked until a tap'), { name: 'NotAllowedError' })), 60))
    await run(() => ctx.api.connect()); const c = registry.instances[0]
    await emit(c, 'start')
    t.eq(ctx.api.audioBlocked, false, '(the refusal is on its way, not known yet)')
    api.speech = [{ ...sound(200, 3), delayMs: 150 }]
    t.eq(await run(() => ctx.api.speakActiveQuestion({ qid: 'q1' })), true, 'the question is queued before anyone knows, and said')
    t.eq(ctx.api.audioBlocked, true, '(by then the refusal is known)')
    await act(async () => { await sleep(300) })
    audioEl.play = () => Promise.resolve()
    await run(() => ctx.api.resumeAudio())
    api.speech = [sound(200, 5)]
    t.eq(await run(() => ctx.api.replayIfUnheard('q1')), true, 'it was said into silence all the same, and is said again after the tap')
    await m.unmount()
  }
} finally {
  try { fs.rmSync(outfile, { force: true }) } catch { /* best-effort */ }
}
t.finish()
