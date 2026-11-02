// A stand-in for the `simli-client` package, used ONLY by simli-photoreal-client.mjs (esbuild aliases the
// package name to this file in the test bundle). It has the same surface hooks/useInterviewAvatar.js
// uses -- constructor(sessionToken, video, audio, iceServers, logLevel, transport), on(), start(), stop(),
// sendAudioData(), ClearBuffer() -- and records everything, so a test can see what the hook did and can
// make the "service" end a stream, fail, or speak, at a moment of its choosing.
export const LogLevel = Object.freeze({ DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 })

export const registry = {
  instances: [],
  startError: null,
  // when true, start() never settles (a connection that hangs)
  startHangs: false,
  // a real client announces 'stop' after it is stopped; some tests need to control when
  stopEmitsStop: true,
  // when set, sendAudioData() throws it (the real one throws when its websocket is not open)
  sendError: null,
  reset() { this.instances.length = 0; this.startError = null; this.startHangs = false; this.stopEmitsStop = true; this.sendError = null },
}

export class SimliClient {
  constructor(...args) {
    this.args = args
    this.handlers = new Map()
    this.sent = []
    this.sentAt = []   // when each piece went out (ms, performance.now)
    this.cleared = 0
    this.stopCalls = 0
    // The real client opens an AudioContext in its constructor (16 kHz, for a worklet we never use) and never closes it: its stop()
    // only ends the connection. Same shape here: close() on a closed one rejects, as in a browser.
    this.audioContext = { state: 'running', closeCalls: 0, close() { this.closeCalls += 1; if (this.state === 'closed') return Promise.reject(new Error('Cannot close a closed AudioContext')); this.state = 'closed'; return Promise.resolve() } }
    this.started = false
    registry.instances.push(this)
  }
  on(event, fn) { if (!this.handlers.has(event)) this.handlers.set(event, []); this.handlers.get(event).push(fn); return this }
  emit(event, ...payload) { for (const fn of this.handlers.get(event) || []) fn(...payload) }
  async start() { if (registry.startHangs) return new Promise(() => {}); if (registry.startError) throw registry.startError; this.started = true }
  stop() { this.stopCalls++; if (registry.stopEmitsStop) queueMicrotask(() => this.emit('stop')) }
  sendAudioData(bytes) { if (registry.sendError) throw registry.sendError; this.sent.push(bytes); this.sentAt.push(performance.now()) }
  ClearBuffer() { this.cleared++ }
}
