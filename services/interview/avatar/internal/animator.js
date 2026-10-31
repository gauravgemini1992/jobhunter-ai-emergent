// In-house interviewer avatar (zero cost, no vendor) -- THE FACE ANIMATOR.
//
// Turns "what is the interviewer doing right now" into a lifelike pose on every animation
// frame: blinking, eye movement, a calm drifting head, breathing, brows, smile, and the
// mouth shape handed in by the lip-sync (./lipsync.js). A face that merely opens and closes
// its mouth reads as a puppet; the small involuntary motions are what make it read as a
// person who is listening to you.
//
// Design rules:
//  * PURE. No DOM, no timers, no Date. The caller passes the elapsed time of each frame.
//  * DETERMINISTIC. A seeded random generator drives every "random" behaviour, so the same
//    interviewer moves the same way and tests are exact. Each interviewer gets its own seed,
//    so nine interviewers never blink in lockstep.
//  * FRAME-RATE INDEPENDENT. Events (a blink, a glance, a nod) are scheduled at absolute
//    times and a frame is split at each event, and all easing uses 1 - exp(-dt/tau). A 144 Hz
//    screen and a 30 Hz phone show the same movement.
//  * CALM. Amplitudes are small on purpose; an interview is a serious setting.
//  * ACCESSIBLE. `reducedMotion` removes every idle movement (sway, breathing, wandering
//    gaze, nods); the mouth still follows the speech because that is content, not decoration.
//
// Self-contained ES module (no imports) so the browser bundle, plain node tests and the
// standalone gallery page all run exactly this file.

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const fin = (n, d) => (typeof n === 'number' && Number.isFinite(n) ? n : d)
const TAU = Math.PI * 2

/** mulberry32: small, fast, well-distributed seeded random numbers in [0, 1). */
export function createRng(seed) {
  let a = Number.isFinite(seed) ? Math.floor(seed) >>> 0 : 1
  if (a === 0) a = 0x9e3779b9
  return function rng() {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- expressions -----------------------------------------------------------------------
// One row per interviewer expression (the 12 in services/interview/interviewer-persona.js).
// Every channel is a TARGET the face eases toward:
//   browRaise  -1..1   both brows up (+) or down (-)
//   browAsym   -1..1   extra raise of the LEFT brow (+) or the RIGHT brow (-)
//   furrow     -1..1   +1 knits the brows together and down (serious), -1 draws the inner
//                      ends up (worry / sympathy)
//   lidUpper   -0.3..1 upper lid droop (+) or wide-open eyes (-)
//   lidLower    0..1   lower lid pushed up (a warm "smiling eyes" squint)
//   smile      -1..1   mouth corners up (+) or down (-)
//   cheek       0..1   cheeks lifted
//   roll / pitch       head tilt in degrees / lean forward (+) or back (-)
//   gaze  [x, y]|null  where the eyes prefer to rest (THINKING looks up and away)
//   nod        bool    a small nod the moment this expression starts
// Negative expressions (SKEPTICAL, CONCERNED) are reserved by the persona file for genuine
// contradictions; they are subtle here for the same reason.
const E = o => Object.freeze({ browRaise: 0, browAsym: 0, furrow: 0, lidUpper: 0, lidLower: 0, smile: 0, cheek: 0, roll: 0, pitch: 0, gaze: null, nod: false, ...o })
export const EXPRESSION_TABLE = Object.freeze({
  NEUTRAL_LISTENING: E({ browRaise: 0.04, smile: 0.14 }),
  ENGAGED: E({ browRaise: 0.22, smile: 0.34, lidLower: 0.12, cheek: 0.1, roll: -1.2, pitch: -0.05 }),
  THINKING: E({ browRaise: 0.2, browAsym: 0.25, furrow: 0.12, smile: 0.02, lidUpper: 0.06, roll: 2.4, gaze: [0.52, -0.48] }),
  CURIOUS: E({ browRaise: 0.42, browAsym: -0.2, smile: 0.12, roll: 4.2, pitch: 0.06 }),
  ACKNOWLEDGING: E({ browRaise: 0.2, smile: 0.4, lidLower: 0.1, cheek: 0.12, nod: true }),
  IMPRESSED: E({ browRaise: 0.72, smile: 0.5, lidUpper: -0.12, cheek: 0.25, pitch: -0.08, nod: true }),
  CONCERNED: E({ browRaise: 0.18, furrow: -0.55, smile: -0.16, lidLower: 0.04, roll: 3 }),
  SKEPTICAL: E({ browRaise: 0.15, browAsym: 0.6, furrow: 0.1, smile: -0.04, lidLower: 0.14, roll: -2.2 }),
  CLARIFYING: E({ browRaise: 0.26, furrow: 0.18, smile: 0.06, roll: 2.8 }),
  SUPPORTIVE: E({ browRaise: 0.18, furrow: -0.22, smile: 0.42, cheek: 0.2, roll: 2, pitch: -0.04 }),
  SERIOUS: E({ browRaise: -0.08, furrow: 0.38, smile: -0.06, lidUpper: 0.08 }),
  SPEAKING: E({ browRaise: 0.1, smile: 0.16 }),
})
const DEFAULT_EXPRESSION = 'NEUTRAL_LISTENING'

/** Which expression the face shows for this input. An explicit, known `expression` wins
 * (it shapes the upper face even while speaking -- the mouth is driven separately). */
export function resolveExpression(input) {
  const i = input && typeof input === 'object' ? input : {}
  if (typeof i.expression === 'string' && Object.prototype.hasOwnProperty.call(EXPRESSION_TABLE, i.expression)) return i.expression
  if (i.speaking) return 'SPEAKING'
  if (i.thinking) return 'THINKING'
  return DEFAULT_EXPRESSION
}

// ---- helpers ---------------------------------------------------------------------------
const MOUTH_KEYS = ['open', 'wide', 'teeth', 'press', 'tuck', 'tongue']
const MOUTH_TAU = { open: 0.04, wide: 0.06, teeth: 0.05, press: 0.05, tuck: 0.05, tongue: 0.05 }

function readMouth(m) {
  const o = m && typeof m === 'object' ? m : {}
  return {
    open: clamp(fin(o.open, 0), 0, 1),
    wide: clamp(fin(o.wide, 0), -1, 1),
    teeth: clamp(fin(o.teeth, 0), 0, 1),
    press: clamp(fin(o.press, 0), 0, 1),
    tuck: clamp(fin(o.tuck, 0), 0, 1),
    tongue: clamp(fin(o.tongue, 0), 0, 1),
  }
}

const smoothstep = x => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t) }

// A blink: a quick close, a hold, a slower open.
const BLINK_CLOSE = 0.07
const BLINK_HOLD = 0.03
const BLINK_OPEN = 0.12
function blinkCurve(u) {
  if (!(u >= 0)) return 0
  if (u < BLINK_CLOSE) return smoothstep(u / BLINK_CLOSE)
  if (u < BLINK_CLOSE + BLINK_HOLD) return 1
  const v = (u - BLINK_CLOSE - BLINK_HOLD) / BLINK_OPEN
  return v >= 1 ? 0 : 1 - smoothstep(v)
}
const NOD_SECONDS = 0.55

/**
 * @param {{ seed?: number, warmth?: number, reducedMotion?: boolean }} [opts]
 *   seed          makes this interviewer's movements their own (use the character id)
 *   warmth        1-5, from the persona; a warmer interviewer smiles a little more
 *   reducedMotion honour prefers-reduced-motion
 */
export function createAvatarAnimator({ seed = 1, warmth = 3, reducedMotion = false } = {}) {
  const warmthK = 0.7 + 0.1 * clamp(fin(warmth, 3), 1, 5)
  let reduced = !!reducedMotion
  let s // all mutable state, rebuilt by init()

  function init() {
    const rng = createRng(seed)
    const phase = Array.from({ length: 8 }, () => rng() * TAU)
    s = {
      rng, phase, t: 0,
      thinkSide: rng() < 0.5 ? -1 : 1,
      expr: DEFAULT_EXPRESSION,
      browL: 0.04, browR: 0.04, furrow: 0, lidU: 0, lidL: 0, smile: 0.14, cheek: 0, roll: 0, pitch: 0,
      speakEnv: 0,
      gx: 0, gy: 0, tgx: 0, tgy: 0, glancing: false,
      mouth: { open: 0, wide: 0, teeth: 0, press: 0, tuck: 0, tongue: 0 },
      blinkAt: 1.2 + rng() * 2.4, blinkStart: -10, blinkStart2: -10,
      gazeAt: 0.8 + rng() * 1.6,
      nodAt: 3 + rng() * 4, nodStart: -10, nodAmp: 0,
      pose: null,
    }
    s.pose = computePose(resolveExpression(null))
  }

  // ---- events (each draws a FIXED number of random numbers, so the sequence never depends
  //      on the frame rate or on which branch was taken) --------------------------------
  function fireBlink(input) {
    const r1 = s.rng(); const r2 = s.rng()
    s.blinkStart = s.blinkAt
    s.blinkStart2 = !reduced && r2 < 0.18 ? s.blinkAt + 0.3 : -10
    const base = reduced ? 6 + r1 * 4.5 : 2 + r1 * 3.2
    s.blinkAt += (input.expression === 'THINKING' ? base * 0.75 : base) + (s.blinkStart2 > 0 ? 0.3 : 0)
  }

  function fireGaze(input) {
    const r1 = s.rng(); const r2 = s.rng(); const r3 = s.rng(); const r4 = s.rng()
    if (reduced) { s.tgx = 0; s.tgy = 0; s.gazeAt += 4; return }
    const pref = EXPRESSION_TABLE[input.expression].gaze
    if (pref) { // looking up and away to think
      s.tgx = s.thinkSide * Math.abs(pref[0]) + (r1 - 0.5) * 0.12
      s.tgy = pref[1] + (r2 - 0.5) * 0.1
      s.glancing = false
      s.gazeAt += 0.9 + r3 * 1.2
    } else if (!s.glancing && r1 < (input.speaking ? 0.22 : 0.26)) { // a glance away, then back
      const ang = r2 * TAU; const mag = 0.26 + r3 * 0.2
      s.tgx = Math.cos(ang) * mag; s.tgy = Math.sin(ang) * mag * 0.7
      s.glancing = true
      s.gazeAt += 0.5 + r4 * 0.6
    } else { // a tiny re-aim near the camera
      s.tgx = (r2 - 0.5) * 0.2; s.tgy = (r3 - 0.5) * 0.14
      s.glancing = false
      s.gazeAt += 1.4 + r4 * 2.2
    }
  }

  function fireNod(input) {
    const r1 = s.rng(); const r2 = s.rng()
    const warmListener = input.expression === 'ENGAGED' || input.expression === 'ACKNOWLEDGING' || input.expression === 'SUPPORTIVE'
    const canNod = !reduced && input.expression !== 'THINKING' && (input.speaking || input.listening || input.expression !== DEFAULT_EXPRESSION)
    if (canNod) {
      s.nodStart = s.nodAt
      s.nodAmp = (input.speaking ? 0.14 + r2 * 0.1 : 0.2 + r2 * 0.1)
    }
    s.nodAt += input.speaking ? 1.8 + r1 * 2.4 : warmListener ? 2.5 + r1 * 2.5 : 4.5 + r1 * 4.5
  }

  const nextEventTime = () => Math.min(s.blinkAt, s.gazeAt, s.nodAt)

  function fireDue(input) {
    if (s.t >= s.blinkAt - 1e-9) fireBlink(input)
    if (s.t >= s.gazeAt - 1e-9) fireGaze(input)
    if (s.t >= s.nodAt - 1e-9) fireNod(input)
  }

  function integrate(sub, input) {
    if (sub <= 0) return
    const k = tau => 1 - Math.exp(-sub / tau)
    const e = EXPRESSION_TABLE[input.expression]
    const kk = k(0.18)
    s.browL += (clamp(e.browRaise + e.browAsym / 2, -1, 1) - s.browL) * kk
    s.browR += (clamp(e.browRaise - e.browAsym / 2, -1, 1) - s.browR) * kk
    s.furrow += (e.furrow - s.furrow) * kk
    s.lidU += (e.lidUpper - s.lidU) * kk
    s.lidL += (e.lidLower - s.lidL) * kk
    const smileT = clamp(e.smile * warmthK, -1, 1)
    s.smile += (smileT - s.smile) * kk
    s.cheek += (clamp(e.cheek + 0.25 * Math.max(0, smileT), 0, 1) - s.cheek) * kk
    const kt = k(0.3)
    s.roll += (e.roll * (reduced ? 0.5 : 1) - s.roll) * kt
    s.pitch += (e.pitch * (reduced ? 0.5 : 1) - s.pitch) * kt
    s.speakEnv += ((input.speaking ? 1 : 0) - s.speakEnv) * k(0.35)
    const kg = k(0.06)
    s.gx += (s.tgx - s.gx) * kg
    s.gy += (s.tgy - s.gy) * kg
    for (const key of MOUTH_KEYS) s.mouth[key] += (input.mouth[key] - s.mouth[key]) * k(MOUTH_TAU[key])
  }

  function computePose(expression) {
    const t = s.t; const p = s.phase
    const sway = reduced ? 0 : 1
    const A = 0.11 * (1 + 0.7 * s.speakEnv) * sway
    const wob = (f1, f2, a, b, i) => a * Math.sin(TAU * f1 * t + p[i]) + b * Math.sin(TAU * f2 * t + p[i + 1])
    const nodU = (t - s.nodStart) / NOD_SECONDS
    const nod = nodU >= 0 && nodU < 1 ? s.nodAmp * Math.sin(Math.PI * nodU) ** 2 : 0
    const bob = sway * s.speakEnv * 0.04 * Math.sin(TAU * 1.3 * t + p[6])
    const blink = clamp(Math.max(blinkCurve(t - s.blinkStart), blinkCurve(t - s.blinkStart2)), 0, 1)
    const m = {}
    for (const key of MOUTH_KEYS) m[key] = s.mouth[key]
    return {
      t,
      expression,
      blink,
      gaze: { x: clamp(s.gx, -1, 1), y: clamp(s.gy, -1, 1) },
      head: {
        yaw: A * wob(0.11, 0.23, 0.62, 0.38, 0),
        pitch: A * 0.6 * wob(0.09, 0.19, 0.6, 0.4, 2) + s.pitch + nod + bob,
        roll: sway * 0.9 * wob(0.07, 0.17, 0.6, 0.4, 4) + s.roll,
      },
      breath: sway * Math.sin(TAU * 0.26 * t + p[7]),
      brow: { left: s.browL, right: s.browR, furrow: s.furrow },
      lid: { upper: clamp(s.lidU, -0.3, 1), lower: clamp(s.lidL, 0, 1) },
      smile: clamp(s.smile, -1, 1),
      cheek: clamp(s.cheek, 0, 1),
      mouth: m,
    }
  }

  init()

  return {
    /** The most recent pose. */
    get pose() { return s.pose },
    /** Advance by `dt` seconds with the current inputs and return the new pose.
     * @param {number} dt seconds since the last frame (clamped to 0.25 so a backgrounded tab does not jump)
     * @param {{ speaking?: boolean, listening?: boolean, thinking?: boolean, expression?: string, mouth?: object }} [input] */
    step(dt, input) {
      const raw = input && typeof input === 'object' ? input : {}
      const inp = {
        speaking: !!raw.speaking, listening: !!raw.listening, thinking: !!raw.thinking,
        expression: resolveExpression(raw), mouth: readMouth(raw.mouth),
      }
      if (inp.expression !== s.expr) { // the expression just changed
        const e = EXPRESSION_TABLE[inp.expression]
        if (!reduced && e.nod && s.t - s.nodStart > 1) { s.nodStart = s.t; s.nodAmp = 0.28 }
        if (inp.expression === 'THINKING') s.gazeAt = Math.min(s.gazeAt, s.t) // look away now, not in a second
        s.expr = inp.expression
      }
      let remaining = clamp(fin(dt, 0), 0, 0.25)
      for (let guard = 0; guard < 16; guard++) {
        const until = s.t + remaining
        const next = nextEventTime()
        if (next > until) { integrate(remaining, inp); s.t = until; break }
        const sub = Math.max(0, next - s.t)
        integrate(sub, inp); s.t += sub; remaining -= sub
        fireDue(inp)
        if (remaining <= 0) break
      }
      s.pose = computePose(inp.expression)
      return s.pose
    },
    /** Start over (same seed -> same movements again). */
    reset() { init() },
    setReducedMotion(v) {
      reduced = !!v
      if (reduced) { s.tgx = 0; s.tgy = 0 }
    },
  }
}
