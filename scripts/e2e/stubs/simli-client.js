// TEST HARNESS ONLY. A stand-in for the `simli-client` package so the real interview page can run its whole video
// conversation in a real browser without a picture service, a key or a network.
//
// It is wired in by scripts/e2e/stubbed-auth-harness.sh when E2E_FAKE_SIMLI=1, and ONLY inside the throwaway copy of the
// app that script makes and deletes. It is never imported by the real app, never referenced from the real next.config.js,
// and must never be used for anything that is deployed.
//
// It has the surface hooks/useInterviewAvatar.js uses -- constructor(token, video, audio, iceServers, logLevel,
// transport), on(), start(), stop(), sendAudioData(), ClearBuffer() -- and:
//   * draws a STILL PHOTO into the <video> (16:9): the repo's own reference portrait of the first interviewer
//     (services/interview/avatar/reference-portraits/character-01-amara.png, which the harness copies to /__e2e/portrait.png
//     inside the throwaway copy), centred in a wide frame with its own background carried out to the sides, so a screenshot
//     shows how a real person's picture is framed and cropped on a given screen. It is only a placeholder for the live
//     video: it does not move its lips or blink (the real service does), and it is NOT what the live interviewer looks like.
//     Without the photo (or when it cannot load) a plain silhouette with a moving mouth is drawn instead;
//   * emits 'start' once the picture is up, 'speaking' when sound arrives and 'silent' when what it was given has played;
//   * records everything on window.__fakeSimli so a test can see what the page did: how many pieces were sent and when,
//     whether the buffer was cleared, whether the connection was stopped.
// A test steers it through window.__fakeSimliConfig (read at the moment of use):
//   startDelayMs   how long the picture takes to come up (default 150)
//   failStart      true: start() throws, as a connection that cannot be made
//   blockAudio     true: the <audio> element's play() is refused (NotAllowedError) until the test sets it back to false
//   endAfterMs     the service ends the stream by itself this long after it started
//   announceBeforeStart  true: the service speaks up over its control channel BEFORE its first picture is drawn, as the real one does:
//                  a "silent" early on, then a "speaking" and a "silent" just before 'start' (the real client emits 'start' only when
//                  the first frame is on the screen). A page that takes those for "the interviewer is here" asks for the greeting too
//                  early and loses it (the first live interviews, 1 Nov 2026). Use it with a startDelayMs of 600 or more.
export const LogLevel = Object.freeze({ DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 })

const W = 1366
const H = 768
const SAMPLE_RATE = 16000

function config() {
  return (typeof window !== 'undefined' && window.__fakeSimliConfig) || {}
}

function registry() {
  const w = window
  if (!w.__fakeSimli) w.__fakeSimli = { instances: [], pieces: [], clears: 0, stops: 0, starts: 0, speakingEvents: 0, silentEvents: 0 }
  return w.__fakeSimli
}

// The still photo, prepared once: the frame's background is the photo itself, enlarged and blurred, and the sharp photo stands
// in the middle with soft edges, as a person in front of an office would in a wide video frame.
const photo = { state: 'idle', base: null }
function loadPhoto() {
  if (photo.state !== 'idle' || typeof Image === 'undefined') return
  photo.state = 'loading'
  const img = new Image()
  img.onload = () => {
    try {
      const base = document.createElement('canvas')
      base.width = W; base.height = H
      const b = base.getContext('2d')
      const cover = Math.max(W / img.width, H / img.height)
      b.filter = 'blur(28px) brightness(0.92)'
      b.drawImage(img, (W - img.width * cover) / 2, (H - img.height * cover) / 2, img.width * cover, img.height * cover)
      b.filter = 'none'
      const h = H
      const w = Math.round((img.width / img.height) * h)
      const person = document.createElement('canvas')
      person.width = w; person.height = h
      const pc = person.getContext('2d')
      pc.drawImage(img, 0, 0, w, h)
      pc.globalCompositeOperation = 'destination-in'
      const fade = pc.createLinearGradient(0, 0, w, 0)
      fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(0.1, 'rgba(0,0,0,1)'); fade.addColorStop(0.9, 'rgba(0,0,0,1)'); fade.addColorStop(1, 'rgba(0,0,0,0)')
      pc.fillStyle = fade; pc.fillRect(0, 0, w, h)
      b.drawImage(person, Math.round((W - w) / 2), 0)
      photo.base = base
      photo.state = 'ready'
    } catch { photo.state = 'failed' }
  }
  img.onerror = () => { photo.state = 'failed' }
  img.src = '/__e2e/portrait.png'
}

function drawFrame(ctx, t, mouth) {
  if (photo.state === 'ready' && photo.base) {
    // a still photo, with a very slight drift so the frames keep changing like a live picture's would
    const drift = Math.sin(t / 1400) * 1.5
    ctx.drawImage(photo.base, drift, 0)
    ctx.fillStyle = '#141a26'; ctx.fillRect(0, 0, 2, H); ctx.fillRect(W - 2, 0, 2, H)
    return
  }
  const g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, '#2b3445'); g.addColorStop(1, '#141a26')
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
  // a window-light on the wall, off to one side, so the framing is easy to judge
  ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(W * 0.08, H * 0.1, W * 0.14, H * 0.5)
  // shoulders
  ctx.fillStyle = '#3d4a63'
  ctx.beginPath(); ctx.ellipse(W / 2, H * 1.02, W * 0.24, H * 0.34, 0, Math.PI, 2 * Math.PI); ctx.fill()
  // neck and head (a waist-up frame puts the face in the upper half)
  ctx.fillStyle = '#c9a384'
  ctx.fillRect(W / 2 - 38, H * 0.5, 76, H * 0.12)
  const sway = Math.sin(t / 900) * 3
  ctx.beginPath(); ctx.ellipse(W / 2 + sway, H * 0.37, 92, 118, 0, 0, 2 * Math.PI); ctx.fill()
  // hair, eyes (they blink now and then), mouth
  ctx.fillStyle = '#2a211c'
  ctx.beginPath(); ctx.ellipse(W / 2 + sway, H * 0.3, 98, 82, 0, Math.PI, 2 * Math.PI); ctx.fill()
  const blink = (t % 4200) < 140
  ctx.fillStyle = '#1b1b1b'
  for (const dx of [-34, 34]) { ctx.beginPath(); ctx.ellipse(W / 2 + sway + dx, H * 0.36, 9, blink ? 1.5 : 7, 0, 0, 2 * Math.PI); ctx.fill() }
  ctx.fillStyle = '#7a3b3b'
  ctx.beginPath(); ctx.ellipse(W / 2 + sway, H * 0.46, 26, 4 + mouth * 14, 0, 0, 2 * Math.PI); ctx.fill()
}

export class SimliClient {
  constructor(sessionToken, video, audio, iceServers, logLevel, transport) {
    this.args = { sessionToken, iceServers, logLevel, transport }
    this.video = video
    this.audio = audio
    this.handlers = new Map()
    this.sent = []
    this.cleared = 0
    this.stopCalls = 0
    this.speaking = false
    this.playedUntil = 0
    this.silentTimer = null
    this.endTimer = null
    this.frameTimer = null
    this.mouth = 0
    registry().instances.push(this)
  }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, [])
    this.handlers.get(event).push(fn)
    return this
  }

  emit(event, ...payload) {
    for (const fn of this.handlers.get(event) || []) {
      try { fn(...payload) } catch (e) { console.error('[fake-simli] handler failed', event, e) }
    }
  }

  async start() {
    const cfg = config()
    if (cfg.failStart) throw new Error('fake-simli: the connection could not be made')
    // the audio element: a test can make the browser refuse the sound, as it does without a tap
    if (this.audio) {
      this.audio.play = () => (config().blockAudio
        ? Promise.reject(Object.assign(new Error('play() failed because the user did not interact with the document first'), { name: 'NotAllowedError' }))
        : Promise.resolve())
    }
    loadPhoto()
    const canvas = document.createElement('canvas')
    canvas.width = W; canvas.height = H
    const ctx = canvas.getContext('2d')
    const t0 = performance.now()
    const tick = () => {
      const now = performance.now()
      const target = this.speaking ? 0.35 + 0.65 * Math.abs(Math.sin(now / 90)) : 0
      this.mouth += (target - this.mouth) * 0.5
      drawFrame(ctx, now - t0, this.mouth)
    }
    tick()
    this.frameTimer = setInterval(tick, 66)
    const stream = canvas.captureStream(15)
    const startDelay = Number.isFinite(cfg.startDelayMs) ? cfg.startDelayMs : 150
    if (cfg.announceBeforeStart) {
      setTimeout(() => this.emit('silent'), Math.round(startDelay * 0.3))
      setTimeout(() => { this.emit('speaking'); this.emit('silent') }, Math.round(startDelay * 0.7))
    }
    await new Promise((r) => setTimeout(r, startDelay))
    // (a picture that is coming up shows the photo from its first frame, so a screenshot never catches the plain silhouette)
    for (let waited = 0; photo.state === 'loading' && waited < 2000; waited += 25) await new Promise((r) => setTimeout(r, 25))
    if (this.video) {
      this.video.srcObject = stream
      try { await this.video.play() } catch { /* a muted video is allowed to start; if not, the frame is still drawn */ }
    }
    registry().starts += 1
    registry().startedAt = performance.now()   // (when the first picture came up: a test measures the beat before the greeting from it)
    this.emit('start')
    if (Number.isFinite(cfg.endAfterMs)) this.endTimer = setTimeout(() => { this.halt(); this.emit('stop') }, cfg.endAfterMs)
  }

  halt() {
    clearInterval(this.frameTimer); this.frameTimer = null
    clearTimeout(this.silentTimer); this.silentTimer = null
    clearTimeout(this.endTimer); this.endTimer = null
  }

  stop() {
    this.stopCalls += 1
    registry().stops += 1
    this.halt()
    queueMicrotask(() => this.emit('stop'))
  }

  sendAudioData(bytes) {
    const reg = registry()
    const now = performance.now()
    const ms = (bytes.length / 2 / SAMPLE_RATE) * 1000
    this.sent.push(bytes.length)
    reg.pieces.push({ at: now, wall: Date.now(), bytes: bytes.length, ms, tag: bytes[0] })   // (a test fills each line with its own byte, to tell the lines apart)
    if (!this.speaking) { this.speaking = true; reg.speakingEvents += 1; this.emit('speaking') }
    this.playedUntil = Math.max(this.playedUntil, now) + ms
    clearTimeout(this.silentTimer)
    this.silentTimer = setTimeout(() => this.goSilent(), Math.max(0, this.playedUntil - now) + 150)
  }

  ClearBuffer() {
    this.cleared += 1
    registry().clears += 1
    this.playedUntil = performance.now()
    clearTimeout(this.silentTimer)
    this.silentTimer = setTimeout(() => this.goSilent(), 40)
  }

  goSilent() {
    if (!this.speaking) return
    this.speaking = false
    registry().silentEvents += 1
    this.emit('silent')
  }
}
