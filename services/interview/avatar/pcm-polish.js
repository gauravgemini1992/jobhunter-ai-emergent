// Tidying the interviewer's voice before it is cached and sent to the picture service. Pure, synchronous, no network.
//
// Four small jobs, each chosen because a candidate can hear it:
//   trimSilence   The voice model starts every line with a fraction of a second of silence and ends it with more. In a
//                 question that is spoken in two or three parts, each part adds its own, so the interviewer seems to
//                 "think" between sentences, and every first word arrives that much later. Leading silence is cut to a
//                 breath (30 ms) and trailing silence to 100 ms; pauses INSIDE a line are never touched, and a line that is
//                 all silence is left as it is.
//   levelSpeech   Parts of one question are made separately, with different delivery notes, and can come out at
//                 different levels, which is heard as the voice moving closer and away. Each part is brought towards one
//                 speaking level, by at most 6 dB either way (so a soft delivery stays soft), and its peaks are kept under
//                 -1 dBFS (the low-pass in pcm-resample.js can overshoot a little, and a clipped peak is a click).
//   fadeEdges     A 4 ms fade at both ends so that two parts joined together, or a line cut by an interruption, never click.
//   polishSpeechPcm  All three in that order. `enabled: false` (INTERVIEW_AUDIO_POLISH=off) hands the input back untouched.
//
// All of them take and return 16-bit little-endian mono PCM buffers and never change their input.

const FULL_SCALE = 32768

function samplesOf(buf) {
  const n = buf.length >> 1
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(i * 2)
  return out
}
function bufferOf(samples) {
  const out = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.round(samples[i])
    out.writeInt16LE(v > 32767 ? 32767 : v < -32768 ? -32768 : v, i * 2)
  }
  return out
}
function assertBuffer(buf, who) {
  if (!Buffer.isBuffer(buf)) throw new TypeError(`${who}: pcm must be a Buffer`)
}
const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-9))
const windowSamples = (rate, ms) => Math.max(1, Math.round((rate * ms) / 1000))

/** RMS (in dBFS) of each consecutive window. */
function windowLevels(samples, size) {
  const levels = []
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size)
    let sum = 0
    for (let i = start; i < end; i++) sum += samples[i] * samples[i]
    levels.push(toDb(Math.sqrt(sum / (end - start)) / FULL_SCALE))
  }
  return levels
}

/**
 * How loud the spoken parts of a line are and how high its peaks go.
 * `rmsDb` is measured over the windows that are above the gate only, so a long pause does not make a line seem quiet.
 * @returns {{ rmsDb: number, peakDb: number, speechMs: number }}
 */
export function measureSpeech(pcm, { rate = 16000, gateDb = -50, windowMs = 20 } = {}) {
  assertBuffer(pcm, 'measureSpeech')
  const s = samplesOf(pcm)
  if (!s.length) return { rmsDb: -120, peakDb: -120, speechMs: 0 }
  const size = windowSamples(rate, windowMs)
  let peak = 0
  for (let i = 0; i < s.length; i++) { const a = Math.abs(s[i]); if (a > peak) peak = a }
  let sum = 0
  let count = 0
  for (let start = 0; start < s.length; start += size) {
    const end = Math.min(s.length, start + size)
    let w = 0
    for (let i = start; i < end; i++) w += s[i] * s[i]
    if (toDb(Math.sqrt(w / (end - start)) / FULL_SCALE) > gateDb) { sum += w; count += end - start }
  }
  return {
    rmsDb: count ? toDb(Math.sqrt(sum / count) / FULL_SCALE) : -120,
    peakDb: toDb(peak / FULL_SCALE),
    speechMs: Math.round((count / rate) * 1000),
  }
}

/**
 * Shortens the silence before and after the sound of a line.
 * @param {Buffer} pcm
 * @param {{ rate?: number, thresholdDb?: number, keepLeadMs?: number, keepTailMs?: number, windowMs?: number }} [opts]
 */
export function trimSilence(pcm, { rate = 16000, thresholdDb = -55, keepLeadMs = 30, keepTailMs = 100, windowMs = 10 } = {}) {
  assertBuffer(pcm, 'trimSilence')
  const s = samplesOf(pcm)
  if (!s.length) return Buffer.alloc(0)
  const size = windowSamples(rate, windowMs)
  const levels = windowLevels(s, size)
  let first = levels.findIndex((l) => l > thresholdDb)
  if (first === -1) return Buffer.from(pcm)          // nothing above the threshold: do not turn a line into nothing
  let last = levels.length - 1
  while (last > first && !(levels[last] > thresholdDb)) last -= 1
  const start = Math.max(0, first * size - Math.round((rate * keepLeadMs) / 1000))
  const end = Math.min(s.length, (last + 1) * size + Math.round((rate * keepTailMs) / 1000))
  return Buffer.from(pcm.subarray(start * 2, end * 2))
}

/** A raised-cosine fade in at the start and out at the end. */
export function fadeEdges(pcm, { rate = 16000, ms = 4 } = {}) {
  assertBuffer(pcm, 'fadeEdges')
  const s = samplesOf(pcm)
  if (!s.length) return Buffer.alloc(0)
  const k = Math.min(Math.floor(s.length / 2), windowSamples(rate, ms))
  const out = new Float64Array(s)
  for (let i = 0; i < k; i++) {
    const g = 0.5 * (1 - Math.cos((Math.PI * i) / k))
    out[i] *= g
    out[s.length - 1 - i] *= g
  }
  return bufferOf(out)
}

/**
 * Brings a line towards one speaking level (by at most `maxBoostDb` up and `maxCutDb` down) and keeps its peaks under
 * `peakCeilingDb`. Silence is returned as it is.
 */
export function levelSpeech(pcm, { rate = 16000, targetRmsDb = -21, maxBoostDb = 6, maxCutDb = 6, peakCeilingDb = -1, gateDb = -50 } = {}) {
  assertBuffer(pcm, 'levelSpeech')
  if (!pcm.length) return Buffer.alloc(0)
  const m = measureSpeech(pcm, { rate, gateDb })
  if (m.speechMs === 0) return Buffer.from(pcm)
  let gain = Math.max(-maxCutDb, Math.min(maxBoostDb, targetRmsDb - m.rmsDb))
  if (m.peakDb + gain > peakCeilingDb) gain = peakCeilingDb - m.peakDb   // the ceiling wins over the target
  if (Math.abs(gain) < 0.15) return Buffer.from(pcm)
  const factor = Math.pow(10, gain / 20)
  const s = samplesOf(pcm)
  const out = new Float64Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s[i] * factor
  return bufferOf(out)
}

/**
 * The whole tidy-up, in the order that matters: trim, level, fade.
 * @param {Buffer} pcm
 * @param {{ rate?: number, enabled?: boolean }} [opts]  `enabled: false` returns `pcm` itself
 */
export function polishSpeechPcm(pcm, { rate = 16000, enabled = true } = {}) {
  assertBuffer(pcm, 'polishSpeechPcm')
  if (!enabled) return pcm
  if (!pcm.length) return Buffer.alloc(0)
  return fadeEdges(levelSpeech(trimSilence(pcm, { rate }), { rate }), { rate })
}
