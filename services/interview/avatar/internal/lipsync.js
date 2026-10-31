// In-house interviewer avatar (zero cost, no vendor) -- LIP-SYNC FROM TEXT.
//
// WHY TEXT, NOT AUDIO. The interviewer speaks through the browser's built-in voice
// (speechSynthesis, see packages/voice/browser-provider.js). A web page cannot read the
// samples of that voice, so there is no audio to analyse. What the browser DOES give us is
// the exact words being spoken plus start / boundary / end events. This module turns the
// words into a mouth-shape timeline, and the controller below re-synchronises that timeline
// to the real voice with those events. It is deliberately not phoneme-accurate (viewers
// cannot tell +-100 ms); it is rhythmic, shaped by the actual vowels, and it pauses where
// punctuation pauses.
//
// Pure ES module: no imports, no DOM, no Node APIs. It runs unchanged in the browser bundle,
// under plain `node` (tests/interview/internal-avatar-lipsync.mjs) and in the standalone
// gallery page. Keep it that way (the gallery builder bundles this very file with esbuild).

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const finite = (n, fallback) => (typeof n === 'number' && Number.isFinite(n) ? n : fallback)

// ---- mouth shapes ----------------------------------------------------------------------
// open  0..1   how far the jaw drops
// wide -1..1   -1 = lips rounded/pursed, +1 = lips spread
// teeth 0..1   how much of the teeth show
// press 0/1    lips pressed together (b, m, p)
// tuck  0/1    lower lip tucked under the upper teeth (f, v)
// tongue 0/1   tongue tip visible (th)
function shape(open, wide, teeth, extra = {}) {
  return Object.freeze({ open, wide, teeth, press: 0, tuck: 0, tongue: 0, ...extra })
}
export const VISEME_SHAPES = Object.freeze({
  rest: shape(0, 0, 0),
  mm: shape(0, -0.1, 0, { press: 1 }),
  aa: shape(1, 0.15, 0.55),
  eh: shape(0.5, 0.55, 0.7),
  ee: shape(0.34, 1, 1),
  uh: shape(0.55, 0, 0.35),
  oh: shape(0.74, -0.65, 0.2),
  oo: shape(0.28, -1, 0),
  ff: shape(0.14, 0.25, 1, { tuck: 1 }),
  ss: shape(0.15, 0.55, 1),
  sh: shape(0.22, -0.45, 0.8),
  th: shape(0.2, 0.3, 0.8, { tongue: 1 }),
  nn: shape(0.2, 0.1, 0.4),
  rr: shape(0.24, -0.4, 0.3),
})
export const VISEME_IDS = Object.freeze(Object.keys(VISEME_SHAPES))

// Average speaking speed of the browser voices at rate 1.0 (about 150-160 words/min).
export const SYLLABLES_PER_SECOND = 4.2

// ---- text -> units ---------------------------------------------------------------------
const VOWEL_WEIGHT = { aa: 1.05, eh: 0.95, ee: 0.95, uh: 0.85, oh: 1.0, oo: 1.0 }
const CONSONANT_WEIGHT = { mm: 0.34, ff: 0.36, ss: 0.42, sh: 0.46, th: 0.4, nn: 0.28, rr: 0.3, oo: 0.3 }
const SINGLE_VOWEL = { a: 'aa', e: 'eh', i: 'ee', o: 'oh', u: 'uh', y: 'ee' }
// Small words are said lightly; they should not flap the jaw as hard as content words.
const LIGHT_WORDS = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'or', 'in', 'on', 'at', 'is', 'it', 'as', 'be', 'by', 'we', 'i', 'you', 'me', 'my', 'so', 'if', 'do', 'up'])
const PAUSE_MS = { ',': 180, ';': 240, ':': 240, '—': 220, '–': 200, '-': 60, '.': 380, '!': 380, '?': 380, '…': 420, '\n': 300 }
const GENERIC_CYCLE = ['nn', 'aa', 'nn', 'oh', 'nn', 'ee', 'nn', 'uh']
const DIGIT_VOWELS = ['oh', 'ee', 'uh', 'aa', 'eh']

const isVowelChar = c => c === 'a' || c === 'e' || c === 'i' || c === 'o' || c === 'u' || c === 'y'

function vowelUnit(v, ch, amp) { return { v, kind: 'vowel', w: VOWEL_WEIGHT[v] ?? 1, amp, ch } }
function consonantUnit(v, ch) { return { v, kind: 'consonant', w: CONSONANT_WEIGHT[v] ?? 0.3, amp: 1, ch } }

// A small, forgiving spelling-to-mouth-shape pass for English. Not a pronunciation engine:
// it only has to put plausible vowels and lip closures in plausible places.
function englishWordUnits(word, startIdx) {
  const w = word.replace(/'/g, '')
  const n = w.length
  const units = []
  let i = 0
  while (i < n) {
    const c = w[i]
    const two = w.slice(i, i + 2)
    const three = w.slice(i, i + 3)
    if (isVowelChar(c)) {
      // silent final "e" ("cake", "time"): no syllable of its own
      if (c === 'e' && i === n - 1 && n > 2 && !isVowelChar(w[i - 1]) && units.some(u => u.kind === 'vowel')) { i++; continue }
      // a leading "y" before a vowel is a consonant ("you", "year")
      if (c === 'y' && i === 0 && isVowelChar(w[1] || '')) { units.push(consonantUnit('nn', startIdx + i)); i++; continue }
      let v; let len = 1
      if (three === 'eau') { v = 'oh'; len = 3 }
      else if (two === 'ee' || two === 'ea' || two === 'ie' || two === 'ei') { v = 'ee'; len = 2 }
      else if (two === 'oo' || two === 'ue' || two === 'ew' || two === 'ui') { v = 'oo'; len = 2 }
      else if (two === 'ou' || two === 'ow' || two === 'oa' || two === 'oi' || two === 'oy') { v = 'oh'; len = 2 }
      else if (two === 'ai' || two === 'ay' || two === 'ey') { v = 'eh'; len = 2 }
      else if (two === 'au' || two === 'aw') { v = 'aa'; len = 2 }
      else v = SINGLE_VOWEL[c]
      units.push(vowelUnit(v, startIdx + i, 0.9))
      i += len
      continue
    }
    // consonants (letter groups first)
    let v; let len = 1
    if (three === 'tch' || three === 'dge') { v = 'sh'; len = 3 }
    else if (two === 'sh' || two === 'ch' || two === 'zh') { v = 'sh'; len = 2 }
    else if (two === 'th') { v = 'th'; len = 2 }
    else if (two === 'ph') { v = 'ff'; len = 2 }
    else if (two === 'wh' || two === 'qu') { v = 'oo'; len = 2 }
    else if (two === 'ck' || two === 'ng' || two === 'nk') { v = 'nn'; len = 2 }
    else if (c === 'f' || c === 'v') v = 'ff'
    else if (c === 'b' || c === 'm' || c === 'p') v = 'mm'
    else if (c === 'w') v = 'oo'
    else if (c === 's' || c === 'z' || c === 'x') v = 'ss'
    else if (c === 'c') v = 'eiy'.includes(w[i + 1] || '') ? 'ss' : 'nn'
    else if (c === 'j') v = 'sh'
    else if (c === 'r') v = 'rr'
    else v = 'nn'
    // double letters ("ll", "tt") are one sound
    const prev = units[units.length - 1]
    if (!(prev && prev.kind === 'consonant' && w[i - 1] === c)) units.push(consonantUnit(v, startIdx + i))
    i += len
  }
  // emphasis: the first vowel of a content word carries the stress, light words stay light
  const vowels = units.filter(u => u.kind === 'vowel')
  if (LIGHT_WORDS.has(w)) vowels.forEach(u => { u.amp = 0.68 })
  else if (vowels.length >= 2) { vowels[0].amp = 1; for (let k = 1; k < vowels.length; k++) vowels[k].amp = 0.8 }
  else if (vowels.length === 1) vowels[0].amp = 0.95
  return units
}

// Any other script (Hindi, Arabic, CJK...): a plain syllable rhythm so the face still talks.
function genericWordUnits(word, startIdx) {
  const syllables = Math.max(1, Math.round([...word].length / 2.6))
  const units = []
  for (let k = 0; k < syllables * 2; k++) {
    const v = GENERIC_CYCLE[k % GENERIC_CYCLE.length]
    units.push(v === 'nn' ? consonantUnit(v, startIdx) : vowelUnit(v, startIdx, 0.85))
  }
  return units
}

function pauseUnit(token, ch) {
  let ms = 0
  for (const c of token) ms = Math.max(ms, PAUSE_MS[c] || 0)
  return ms ? { v: 'rest', kind: 'pause', w: 0, amp: 0, ch, ms } : null
}

const TOKEN_RE = /[\p{L}\p{M}']+|\p{N}+|[.,;:!?…—–-]+|\n+/gu
const ENGLISH_RE = /^[a-z']+$/i

/** Words -> a flat list of mouth units (vowels, consonants, pauses), each tagged with the
 *  character index it came from so boundary events can be mapped back onto the timeline. */
export function textToUnits(text) {
  const src = String(text ?? '')
  const units = []
  TOKEN_RE.lastIndex = 0
  let m
  while ((m = TOKEN_RE.exec(src))) {
    const tok = m[0]
    const idx = m.index
    if (ENGLISH_RE.test(tok)) units.push(...englishWordUnits(tok.toLowerCase(), idx))
    else if (/^\p{N}+$/u.test(tok)) {
      for (let k = 0; k < tok.length; k++) units.push(vowelUnit(DIGIT_VOWELS[Number(tok[k]) % 5] || 'oh', idx + k, 0.9))
    } else if (/^[\p{L}\p{M}']+$/u.test(tok)) units.push(...genericWordUnits(tok, idx))
    else { const p = pauseUnit(tok, idx); if (p) units.push(p) }
  }
  // A pause before the first spoken sound (leading newline, stray punctuation) would only
  // delay the mouth; text with nothing to say has no units at all.
  const firstSound = units.findIndex(u => u.kind !== 'pause')
  return firstSound < 0 ? [] : units.slice(firstSound)
}

const closedSample = () => ({ viseme: 'rest', open: 0, wide: 0, teeth: 0, press: 0, tuck: 0, tongue: 0, stress: 0 })

/**
 * The mouth timeline for one utterance.
 * @param {{ text: string, rate?: number, calibration?: number }} p
 *   rate         the SpeechSynthesisUtterance.rate that will be used
 *   calibration  learned speed factor for this voice (>1 = the voice is faster than assumed)
 */
export function createTextLipSync({ text, rate = 1, calibration = 1 } = {}) {
  const r = clamp(finite(rate, 1), 0.4, 3)
  const cal = calibration > 0 ? clamp(finite(calibration, 1), 0.4, 3) : 1
  const units = textToUnits(text)
  const talking = units.filter(u => u.kind !== 'pause')
  const syllables = Math.max(1, talking.filter(u => u.kind === 'vowel').length)
  const speechSec = talking.length ? syllables / (SYLLABLES_PER_SECOND * r * cal) : 0
  const weightSum = talking.reduce((a, u) => a + u.w, 0) || 1

  const segments = []
  let t = 0
  for (const u of units) {
    const dur = u.kind === 'pause' ? (u.ms / 1000) / (r * cal) : speechSec * (u.w / weightSum)
    segments.push({ v: u.v, kind: u.kind, start: t * 1000, end: (t + dur) * 1000, amp: u.amp, ch: u.ch })
    t += dur
  }
  const durationMs = t * 1000

  function sample(ms) {
    if (!(ms >= 0) || ms >= durationMs || !segments.length) return closedSample()
    let lo = 0; let hi = segments.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (segments[mid].start <= ms) lo = mid; else hi = mid - 1 }
    const s = segments[lo]
    if (s.kind === 'pause' || s.v === 'rest') return closedSample()
    const span = Math.max(1e-6, s.end - s.start)
    const local = clamp((ms - s.start) / span, 0, 1)
    const bump = 0.5 - 0.5 * Math.cos(2 * Math.PI * local) // 0 -> 1 -> 0 across the segment
    const sh = VISEME_SHAPES[s.v]
    if (s.v === 'mm') return { ...closedSample(), viseme: 'mm', wide: sh.wide, press: 0.55 + 0.45 * bump, stress: s.amp }
    const floor = s.kind === 'vowel' ? 0.3 : 0.55 // vowels never let the jaw fully shut between two sounds
    const env = floor + (1 - floor) * bump
    return {
      viseme: s.v,
      open: clamp(sh.open * env * s.amp, 0, 1),
      wide: sh.wide, teeth: sh.teeth, press: 0, tuck: sh.tuck, tongue: sh.tongue,
      stress: s.amp,
    }
  }

  // The time at which the unit for character `charIndex` (or the next one) starts.
  function timeAtChar(charIndex) {
    if (!Number.isFinite(charIndex) || charIndex < 0) return null
    for (const s of segments) if (s.ch >= charIndex && s.kind !== 'pause') return s.start
    return null
  }

  return { durationMs, segments, sample, timeAtChar, syllables }
}

// ---- learned speed per voice -----------------------------------------------------------
// Voices differ a lot in speed. After each utterance we compare the real duration with our
// estimate and nudge a per-voice factor, so from the second question on the mouth keeps pace
// even on voices that never send boundary events (Chrome's network voices).
export function createCalibrationStore() {
  const factors = new Map()
  return {
    get(key) { return factors.get(key) ?? 1 },
    /** @param ratio estimate / actual duration (< 1 means the voice is slower than assumed) */
    update(key, ratio) {
      if (!Number.isFinite(ratio) || ratio < 0.33 || ratio > 3) return // a paused or cancelled utterance says nothing about speed
      const next = clamp((factors.get(key) ?? 1) * (1 + 0.6 * (ratio - 1)), 0.5, 2)
      factors.delete(key); factors.set(key, next)
      if (factors.size > 32) factors.delete(factors.keys().next().value)
    },
  }
}
export const sharedCalibrationStore = createCalibrationStore()

const defaultNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())

/**
 * One controller per avatar. The page tells it when the voice starts, hits a word boundary
 * and ends; the face asks it for the current mouth shape on every animation frame.
 * Everything is injectable (clock, calibration store) so it is testable with a fake clock.
 */
export function createSpeechSync({ now = defaultNow, calibration = sharedCalibrationStore } = {}) {
  let cur = null

  const timelineAt = nowMs => (cur ? Math.max(0, (nowMs - cur.startedAt - cur.b) * cur.a) : 0)

  return {
    get active() { return !!cur && cur.active },
    get estimateMs() { return cur ? cur.sync.durationMs : 0 },

    /** @returns {boolean} false when ignored (no text, or the very same utterance was just started) */
    beginSpeech({ text, rate = 1, voiceKey = 'default' } = {}) {
      const s = String(text ?? '').trim()
      if (!s) return false
      const t0 = now()
      // The voice's start event and the page's own effect can both ask within a few ms.
      if (cur && cur.active && cur.text === s && t0 - cur.startedAt < 800) return false
      cur = {
        text: s, rate, voiceKey, startedAt: t0,
        a: 1, b: 0, // timeline = (elapsed - b) * a   (speed and offset corrections)
        anchor: null, active: true,
        sync: createTextLipSync({ text: s, rate, calibration: calibration.get(voiceKey) }),
      }
      return true
    },

    /** A word boundary from the browser voice: charIndex is the start of the word being spoken NOW. */
    boundary(charIndex) {
      if (!cur || !cur.active) return
      const T = cur.sync.timeAtChar(charIndex)
      if (T === null) return
      const elapsed = now() - cur.startedAt
      // Speed: two anchors far enough apart tell us how fast the voice really is.
      if (cur.anchor && elapsed - cur.anchor.e > 400 && T > cur.anchor.T) {
        const aEst = (T - cur.anchor.T) / (elapsed - cur.anchor.e)
        cur.a += 0.5 * (clamp(aEst, 0.6, 1.7) - cur.a)
      }
      // Offset: make "now" land on this word. Boundary events are authoritative, so correct hard.
      const bNew = elapsed - T / cur.a
      cur.b += 0.9 * (bNew - cur.b)
      cur.anchor = { e: elapsed, T }
    },

    /** The voice finished: learn its real speed for next time and close the mouth. */
    endSpeech() {
      if (!cur) return
      if (cur.active) {
        const elapsed = now() - cur.startedAt
        const est = cur.sync.durationMs
        if (elapsed >= 600 && est >= 800) calibration.update(cur.voiceKey, est / elapsed)
      }
      cur.active = false
    },

    /** Stop without learning anything (interrupted, muted, navigated away). */
    cancel() { if (cur) cur.active = false },

    timeAtChar(charIndex) { return cur ? cur.sync.timeAtChar(charIndex) : null },
    timelineMs(nowMs = now()) { return timelineAt(nowMs) },

    /** Current mouth shape; `active: false` means nothing is being spoken. */
    sample(nowMs = now()) {
      if (!cur || !cur.active) return { active: false, ...closedSample() }
      const dur = cur.sync.durationMs
      let t = timelineAt(nowMs)
      if (dur <= 0) return { active: true, ...closedSample() }
      // The voice outlasted our estimate: keep the rhythm going on its last words instead of freezing.
      if (t >= dur) { const win = Math.min(dur, 1600); t = dur - win + ((t - dur) % win) }
      return { active: true, ...cur.sync.sample(t) }
    },
  }
}
