// The interviewer's voice on its way to the picture service: 24 kHz speech from the voice model becomes 16 kHz speech
// for Simli (services/interview/avatar/pcm-resample.js), then is tidied (pcm-polish.js).
//
// What must hold, because this is what a candidate hears as "clear" or "muffled and harsh":
//   - going from 24 kHz to 16 kHz must not fold the top of the spectrum back into the voice. The old linear interpolation had
//     no filter at all: a 10 kHz hiss component came back as a loud 6 kHz one (the harsh edge on s, t and f);
//   - speech frequencies (up to about 6.5 kHz) pass at their own level, and the sound stays on the same time line;
//   - the old guarantees stay: same-rate is a pass-through, 240 samples become 160, nothing leaves the 16-bit range, odd
//     buffers and non-buffers are handled;
//   - the tidy-up never cuts speech: leading and trailing silence are shortened (not removed), pauses inside a line stay,
//     parts of one question come out at a similar level, nothing clips, and the edges are faded so two parts never click.
//
// Pure modules: node --no-warnings tests/interview/pcm-audio.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { resamplePCM16Mono } from '../../services/interview/avatar/pcm-resample.js'
import { trimSilence, fadeEdges, levelSpeech, measureSpeech, polishSpeechPcm } from '../../services/interview/avatar/pcm-polish.js'

const t = createSuite('pcm-audio')

/** A sine of `freq` Hz at `rate` Hz, `ms` long, peak `amp`, as 16-bit little-endian mono. */
function tone(freq, rate, ms, amp = 10000, phase = 0) {
  const n = Math.round((ms / 1000) * rate)
  const b = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(amp * Math.sin(phase + (2 * Math.PI * freq * i) / rate)), i * 2)
  return b
}
function silence(rate, ms, noise = 0) {
  const n = Math.round((ms / 1000) * rate)
  const b = Buffer.alloc(n * 2)
  let seed = 7
  for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; b.writeInt16LE(Math.round((seed / 0x7fffffff - 0.5) * 2 * noise), i * 2) }
  return b
}
const samples = (b) => Array.from({ length: Math.floor(b.length / 2) }, (_, i) => b.readInt16LE(i * 2))
/** RMS of the middle of a buffer (the first and last `edge` samples are skipped: filters need a moment to settle). */
function rms(b, edge = 100) {
  const s = samples(b).slice(edge, Math.max(edge + 1, samples(b).length - edge))
  return Math.sqrt(s.reduce((a, v) => a + v * v, 0) / s.length)
}
const db = (x) => 20 * Math.log10(Math.max(x, 1e-9))
const gainDb = (input, output) => db(rms(output)) - db(rms(input))

// =========================================================================================================
t.section('1. 24 kHz to 16 kHz does not fold the top of the spectrum into the voice')
for (const f of [9000, 10000, 11000, 11800]) {
  const src = tone(f, 24000, 400)
  const out = resamplePCM16Mono(src, 24000, 16000)
  const g = gainDb(src, out)
  t.ok(g < -55, `a ${f} Hz component (above what 16 kHz can carry) comes out at least 55 dB down, not as a loud alias`, `${g.toFixed(1)} dB`)
}
{
  // What the old linear interpolation did, for reference: a 10 kHz tone came back about 6 dB down, i.e. clearly audible.
  const src = tone(10000, 24000, 400)
  const linear = (() => {
    const inN = src.length / 2; const outN = Math.round(inN * (16000 / 24000)); const out = Buffer.alloc(outN * 2)
    const ratio = (inN - 1) / Math.max(1, outN - 1)
    for (let i = 0; i < outN; i++) { const p = i * ratio; const k = Math.floor(p); const fr = p - k; const s0 = src.readInt16LE(k * 2); const s1 = k + 1 < inN ? src.readInt16LE((k + 1) * 2) : s0; out.writeInt16LE(Math.round(s0 + (s1 - s0) * fr), i * 2) }
    return out
  })()
  t.ok(gainDb(src, linear) > -15, 'sanity check of this test: plain linear interpolation leaves a 10 kHz tone within 15 dB of full level (that is the harshness)', `${gainDb(src, linear).toFixed(1)} dB`)
}

// =========================================================================================================
t.section('2. speech frequencies pass at their own level')
for (const f of [150, 300, 1000, 2500, 4000, 5500, 6500]) {
  const src = tone(f, 24000, 400)
  const out = resamplePCM16Mono(src, 24000, 16000)
  const g = gainDb(src, out)
  t.ok(Math.abs(g) < 0.6, `${f} Hz keeps its level (within 0.6 dB)`, `${g.toFixed(2)} dB`)
}
{
  const src = tone(7000, 24000, 400)
  t.ok(gainDb(src, resamplePCM16Mono(src, 24000, 16000)) > -3, '7 kHz (the top of what a 16 kHz line carries) is at most 3 dB down')
}

// =========================================================================================================
t.section('3. the sound stays on the same time line and has the length it should')
{
  const src = tone(1000, 24000, 100)   // 2400 samples
  const out = resamplePCM16Mono(src, 24000, 16000)
  t.eq(out.length / 2, 1600, '2400 samples at 24 kHz become 1600 at 16 kHz')
  const want = (i) => 10000 * Math.sin((2 * Math.PI * 1000 * i) / 16000)
  let worst = 0
  for (let i = 80; i < 1520; i++) worst = Math.max(worst, Math.abs(out.readInt16LE(i * 2) - want(i)))
  t.ok(worst < 150, 'a 1 kHz tone comes out as the same 1 kHz tone, sample for sample (no stretch, no shift)', `worst error ${worst.toFixed(0)} of 10000`)
}
{
  const src = Buffer.alloc(480)   // 240 samples
  t.eq(resamplePCM16Mono(src, 24000, 16000).length / 2, 160, '240 samples become 160 (the ratio the pipeline relies on)')
}

// =========================================================================================================
t.section('4. the old guarantees')
{
  const src = tone(1000, 16000, 50)
  t.ok(resamplePCM16Mono(src, 16000, 16000) === src, 'same rate: the very same buffer, no copy')
  t.eq(resamplePCM16Mono(Buffer.alloc(1), 24000, 16000).length, 0, 'less than one sample: empty')
  t.eq(resamplePCM16Mono(Buffer.alloc(0), 24000, 16000).length, 0, 'empty in, empty out')
  const odd = Buffer.concat([tone(1000, 24000, 50), Buffer.from([1])])
  const outOdd = resamplePCM16Mono(odd, 24000, 16000)
  t.ok(outOdd.length % 2 === 0, 'a buffer with a stray last byte still produces whole samples')
  t.eq(outOdd.length, resamplePCM16Mono(tone(1000, 24000, 50), 24000, 16000).length, 'and ignores that byte')
  t.throws(() => resamplePCM16Mono('x', 24000, 16000), 'a non-buffer is refused')
  t.throws(() => resamplePCM16Mono(src, 0, 16000), 'a bad source rate is refused')
  t.throws(() => resamplePCM16Mono(src, 24000, Number.NaN), 'a bad target rate is refused')
}
{
  // full-scale square wave: filter overshoot must clamp, never wrap round to the other sign
  const n = 2400; const sq = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) sq.writeInt16LE(Math.floor(i / 12) % 2 ? -32768 : 32767, i * 2)
  const out = resamplePCM16Mono(sq, 24000, 16000)
  const s = samples(out)
  t.ok(s.every((v) => v >= -32768 && v <= 32767), 'a full-scale square wave stays inside the 16-bit range')
  let wraps = 0
  for (let i = 60; i < s.length - 60; i++) if (Math.abs(s[i] - s[i - 1]) > 60000) wraps++
  t.eq(wraps, 0, 'and an overshoot is clamped, not wrapped to the opposite sign')
}

// =========================================================================================================
t.section('5. other rates work too')
{
  const up = resamplePCM16Mono(tone(1000, 16000, 200), 16000, 24000)
  t.eq(up.length / 2, 4800, '16 kHz to 24 kHz: 3200 samples become 4800')
  t.ok(Math.abs(gainDb(tone(1000, 16000, 200), up)) < 0.6, 'and the level is kept')
  const down48 = tone(9000, 48000, 400)
  t.ok(gainDb(down48, resamplePCM16Mono(down48, 48000, 16000)) < -55, '48 kHz to 16 kHz also rejects what 16 kHz cannot carry')
}
{
  // twenty seconds of speech must not take noticeable time (this runs on the server for every spoken line)
  const long = tone(300, 24000, 20000)
  const t0 = performance.now()
  resamplePCM16Mono(long, 24000, 16000)
  const ms = performance.now() - t0
  t.ok(ms < 1500, 'twenty seconds of audio resample in well under 1.5 s', `${ms.toFixed(0)} ms`)
}

// =========================================================================================================
t.section('6. trimming silence: shortened, never cut into speech')
const R = 16000
{
  const voiced = tone(300, R, 500, 9000)
  const line = Buffer.concat([silence(R, 400, 20), voiced, silence(R, 600, 20)])
  const out = trimSilence(line, { rate: R })
  const ms = out.length / 2 / R * 1000
  t.inRange(ms, 500 + 30 + 100 - 15, 500 + 30 + 100 + 15, 'a line with 400 ms lead-in and 600 ms tail keeps about 30 ms before and 100 ms after the sound')
  t.ok(out.length % 2 === 0, 'and whole samples')
  // the voiced part is untouched
  t.ok(out.includes(voiced), 'the spoken part is in the result byte for byte')
}
{
  const word = tone(300, R, 300, 9000)
  const gap = silence(R, 250, 10)
  const line = Buffer.concat([silence(R, 200, 10), word, gap, word, silence(R, 200, 10)])
  const out = trimSilence(line, { rate: R })
  t.ok(out.includes(Buffer.concat([word, gap, word])), 'a 250 ms pause between two words is left exactly as it was')
}
{
  const quietTail = Buffer.concat([tone(300, R, 400, 9000), tone(300, R, 120, 200)])   // a fading consonant at about -47 dBFS
  const out = trimSilence(Buffer.concat([quietTail, silence(R, 500, 5)]), { rate: R })
  t.ok(out.includes(quietTail), 'a soft word ending (a quiet consonant) is not trimmed away')
}
{
  const quiet = silence(R, 800, 8)
  const out = trimSilence(quiet, { rate: R })
  t.ok(out.length > 0 && out.length <= quiet.length, 'a line that is all silence is never turned into nothing')
  t.eq(trimSilence(Buffer.alloc(0), { rate: R }).length, 0, 'empty stays empty')
  t.throws(() => trimSilence('x'), 'a non-buffer is refused')
  const short = tone(300, R, 60, 9000)
  t.ok(trimSilence(short, { rate: R }).includes(short), 'a very short sound is kept whole')
}
{
  const already = Buffer.concat([silence(R, 20, 5), tone(300, R, 300, 9000), silence(R, 60, 5)])
  const out = trimSilence(already, { rate: R })
  t.eq(out.length, already.length, 'a line that already starts and ends tight is left as it is')
}

// =========================================================================================================
t.section('7. edges are faded so two parts never click')
{
  const loud = tone(200, R, 300, 20000, Math.PI / 2)   // starts at full amplitude
  const out = fadeEdges(loud, { rate: R, ms: 4 })
  const s = samples(out)
  t.ok(Math.abs(s[0]) <= 1, 'the first sample is silent', String(s[0]))
  t.ok(Math.abs(s.at(-1)) <= 700, 'the last sample is (nearly) silent', String(s.at(-1)))
  const mid = Math.floor(s.length / 2)
  t.eq(s[mid], samples(loud)[mid], 'the middle is untouched')
  t.ok(out !== loud && loud.readInt16LE(0) === 20000, 'the input buffer is not modified')
  const half = s[32] / samples(loud)[32]
  t.inRange(half, 0.4, 0.6, 'halfway through the 4 ms fade the sound is at about half level (a smooth ramp)')
  const tiny = fadeEdges(tone(200, R, 5, 9000), { rate: R, ms: 4 })
  t.eq(tiny.length, tone(200, R, 5, 9000).length, 'a sound shorter than two fades keeps its length')
}

// =========================================================================================================
t.section('8. levelling: parts of one question sound like the same person at the same distance')
{
  const quiet = tone(300, R, 500, 800)      // about -35 dBFS peak
  const loud = tone(300, R, 500, 24000)     // about -2.7 dBFS peak
  const q = levelSpeech(quiet)
  const l = levelSpeech(loud)
  const mq = measureSpeech(quiet); const mq2 = measureSpeech(q)
  t.ok(mq2.rmsDb - mq.rmsDb > 5.5 && mq2.rmsDb - mq.rmsDb <= 6.05, 'a very quiet line is lifted, by at most 6 dB (it is not turned into a different voice)', `${(mq2.rmsDb - mq.rmsDb).toFixed(2)} dB`)
  const ml = measureSpeech(loud); const ml2 = measureSpeech(l)
  t.ok(ml2.rmsDb < ml.rmsDb, 'a very loud line is brought down')
  t.ok(ml.rmsDb - ml2.rmsDb <= 6.05, 'by at most 6 dB')
  t.ok(ml2.peakDb <= -0.95, 'and its peaks stay under -1 dBFS (no clipping)', `${ml2.peakDb.toFixed(2)} dBFS`)
  const mid = tone(300, R, 500, Math.round(32767 * Math.pow(10, -21 / 20) * Math.SQRT2))   // already at the target
  t.ok(Math.abs(measureSpeech(levelSpeech(mid)).rmsDb - measureSpeech(mid).rmsDb) < 0.3, 'a line that is already at the target level is left alone')
  const edgy = Buffer.concat([tone(300, R, 400, 6000), tone(300, R, 20, 32767)])
  t.ok(measureSpeech(levelSpeech(edgy)).peakDb <= -0.95, 'a sharp peak in an otherwise quiet line is not lifted past -1 dBFS')
  t.ok(levelSpeech(silence(R, 300, 0)).equals(silence(R, 300, 0)), 'silence stays silence (no gain on nothing)')
  t.eq(levelSpeech(Buffer.alloc(0)).length, 0, 'empty stays empty')
  t.throws(() => levelSpeech('x'), 'a non-buffer is refused')
  const input = tone(300, R, 100, 800); const copy = Buffer.from(input)
  levelSpeech(input)
  t.ok(input.equals(copy), 'the input buffer is not modified')
}
{
  // pauses do not count when judging how loud a line is
  const talk = tone(300, R, 300, 6000)
  const withPauses = Buffer.concat([talk, silence(R, 900, 3), talk])
  const dense = Buffer.concat([talk, talk])
  const a = measureSpeech(withPauses).rmsDb; const b = measureSpeech(dense).rmsDb
  t.ok(Math.abs(a - b) < 0.5, 'loudness is measured over the spoken parts only (a long pause does not make a line "quiet")', `${a.toFixed(2)} vs ${b.toFixed(2)}`)
}

// =========================================================================================================
t.section('9. the whole tidy-up')
{
  const line = Buffer.concat([silence(R, 350, 15), tone(300, R, 800, 5000), silence(R, 500, 15)])
  const out = polishSpeechPcm(line, { rate: R })
  t.ok(out.length % 2 === 0 && out.length < line.length, 'shorter than what came in, whole samples')
  t.ok(samples(out).every((v) => v >= -32768 && v <= 32767), 'inside the 16-bit range')
  t.ok(Math.abs(samples(out)[0]) <= 1, 'starts silently')
  const kept = measureSpeech(out)
  t.ok(kept.peakDb <= -0.95, 'never clips')
  t.eq(polishSpeechPcm(Buffer.alloc(0), { rate: R }).length, 0, 'empty stays empty')
  const asIs = polishSpeechPcm(line, { rate: R, enabled: false })
  t.ok(asIs === line, 'switched off (INTERVIEW_AUDIO_POLISH=off) it hands back exactly what it was given')
}

t.finish()
