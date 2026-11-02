// Part C avatar layer — a small, pure, synchronous PCM16 mono resampler.
//
// WHY THIS EXISTS: OpenAI's TTS `response_format: 'pcm'` is documented to produce raw 24kHz 16-bit signed little-endian
// mono samples (see services/ai/providers/openai.provider.js's synthesizeSpeech()). Simli's realtime client is
// documented to expect PCM16 at 16kHz (https://docs.simli.com/api-reference/audio-info; see also
// services/interview/avatar/simli-provider.js's header comment). Those two numbers do not match, and nothing upstream
// reconciles them, so this module does that one job in isolation, with plain synthetic buffers and no network.
//
// HOW (changed from plain linear interpolation): going from 24 kHz to 16 kHz may only keep what 16 kHz can carry (up to
// 8 kHz). Everything between 8 and 12 kHz in the source (breath, the top of s, t and f sounds) has to be removed BEFORE the
// samples are dropped; otherwise it folds back into the 4 to 8 kHz band as a harsh, slightly digital edge. Linear
// interpolation has no such filter. This is a windowed-sinc low-pass (Kaiser window, about 80 dB of rejection above 8.4 kHz,
// flat to 6.8 kHz) evaluated at each output sample's exact time, so the sound also stays on the same time line (the old
// code stretched it by up to one sample). Cost: roughly 75 multiply-adds per output sample, a few tens of milliseconds for
// twenty seconds of speech, on the server and once per spoken line (the result is cached).

const ZERO_CROSSINGS = 24   // lobes of the sinc each side of the centre: sets how sharp the cut-off is
const ROLLOFF = 0.95        // the -6 dB point as a share of the lower of the two Nyquist frequencies (7.6 kHz for 16 kHz out)
const KAISER_BETA = 8       // about 80 dB of rejection
const PHASES = 512          // fractional positions per input sample that the kernel is tabulated at

const kernels = new Map()

function bessel0(x) {
  let sum = 1
  let term = 1
  const q = (x * x) / 4
  for (let k = 1; k < 60; k++) {
    term *= q / (k * k)
    sum += term
    if (term < 1e-14 * sum) break
  }
  return sum
}

/** The tabulated kernel for one pair of rates: PHASES rows of 2 x halfWidth taps, each row summing to 1. */
function kernelFor(fromRate, toRate) {
  const key = `${fromRate}>${toRate}`
  const cached = kernels.get(key)
  if (cached) return cached
  // cut-off in cycles per INPUT sample: the lower of the two Nyquist frequencies, a little inside
  const fc = 0.5 * Math.min(1, toRate / fromRate) * ROLLOFF
  const halfWidth = ZERO_CROSSINGS / (2 * fc)       // input samples each side where the window is non-zero
  const hw = Math.ceil(halfWidth)
  const taps = 2 * hw
  const table = new Float64Array(PHASES * taps)
  const i0Beta = bessel0(KAISER_BETA)
  for (let p = 0; p < PHASES; p++) {
    const frac = p / PHASES
    let sum = 0
    for (let j = 0; j < taps; j++) {
      const x = j - hw + 1 - frac                    // distance in input samples from the output sample's time
      const u = x / halfWidth
      let w = 0
      if (Math.abs(u) < 1) w = bessel0(KAISER_BETA * Math.sqrt(1 - u * u)) / i0Beta
      const arg = 2 * fc * x
      const s = Math.abs(arg) < 1e-12 ? 1 : Math.sin(Math.PI * arg) / (Math.PI * arg)
      const h = 2 * fc * s * w
      table[p * taps + j] = h
      sum += h
    }
    for (let j = 0; j < taps; j++) table[p * taps + j] /= sum   // unity gain at 0 Hz for every phase
  }
  const built = { hw, taps, table }
  kernels.set(key, built)
  return built
}

/**
 * Resample mono 16-bit signed little-endian PCM from one sample rate to another with a windowed-sinc low-pass. A same-rate
 * input is returned as it is (no copy), so callers can always route through this function. Never throws on a same-rate
 * input.
 *
 * @param {Buffer} pcmBytes - raw PCM16 mono samples, little-endian (a stray last byte is ignored)
 * @param {number} fromRate - source sample rate in Hz (e.g. 24000)
 * @param {number} toRate - target sample rate in Hz (e.g. 16000)
 * @returns {Buffer} resampled PCM16 mono samples, little-endian
 */
export function resamplePCM16Mono(pcmBytes, fromRate, toRate) {
  if (!Buffer.isBuffer(pcmBytes)) throw new TypeError('resamplePCM16Mono: pcmBytes must be a Buffer')
  if (!Number.isFinite(fromRate) || fromRate <= 0) throw new RangeError(`resamplePCM16Mono: invalid fromRate ${fromRate}`)
  if (!Number.isFinite(toRate) || toRate <= 0) throw new RangeError(`resamplePCM16Mono: invalid toRate ${toRate}`)
  if (fromRate === toRate) return pcmBytes
  if (pcmBytes.length < 2) return Buffer.alloc(0) // not even one full sample

  const inCount = Math.floor(pcmBytes.length / 2)
  const outCount = Math.max(1, Math.round(inCount * (toRate / fromRate)))
  const { hw, taps, table } = kernelFor(fromRate, toRate)

  // The input with zeros on both sides, so the kernel can overhang either end without a branch in the inner loop.
  const pad = hw + 2
  const x = new Float64Array(inCount + 2 * pad)
  for (let i = 0; i < inCount; i++) x[pad + i] = pcmBytes.readInt16LE(i * 2)

  const out = Buffer.alloc(outCount * 2)
  const step = fromRate / toRate
  for (let i = 0; i < outCount; i++) {
    const pos = i * step
    let n = Math.floor(pos)
    let p = Math.round((pos - n) * PHASES)
    if (p >= PHASES) { n += 1; p = 0 }
    const base = pad + n - hw + 1
    const row = p * taps
    let acc = 0
    for (let j = 0; j < taps; j++) acc += x[base + j] * table[row + j]
    const v = Math.round(acc)
    out.writeInt16LE(v > 32767 ? 32767 : v < -32768 ? -32768 : v, i * 2)
  }
  return out
}
