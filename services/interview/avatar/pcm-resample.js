// Part C avatar layer — a small, pure, synchronous PCM16 mono resampler.
//
// WHY THIS EXISTS: OpenAI's TTS `response_format: 'pcm'` is documented to
// produce raw 24kHz 16-bit signed little-endian mono samples (see
// services/ai/providers/openai.provider.js's synthesizeSpeech()). Simli's
// realtime client SDK is documented to expect PCM16 at 16kHz (see
// services/interview/avatar/simli-provider.js's header comment for the
// exact sources). Those two numbers do not match, and nothing upstream
// reconciles them — so this module exists specifically to do that one job,
// in isolation, so it can be tested with plain synthetic buffers and no
// network access at all (no OpenAI key, no Simli key, no real audio).
//
// Deliberately linear-interpolation resampling, not a windowed-sinc / FIR
// filter: interview speech intelligibility for a lip-sync driver does not
// need broadcast-quality resampling, and pulling in a native resampling
// dependency (e.g. libsamplerate bindings) for a Next.js serverless-style
// deployment target is a real operational cost this does not justify. If
// audio quality ever proves genuinely insufficient in practice, upgrading
// this one function is a contained, well-tested change — that judgment
// call is flagged here rather than made silently.

/**
 * Resample mono 16-bit signed little-endian PCM from one sample rate to
 * another via linear interpolation. Never throws on a same-rate input (pure
 * pass-through, no needless copy — used by callers that want to always
 * route through this function regardless of the actual input rate).
 *
 * @param {Buffer} pcmBytes - raw PCM16 mono samples, little-endian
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

  const inSampleCount = Math.floor(pcmBytes.length / 2)
  const outSampleCount = Math.max(1, Math.round(inSampleCount * (toRate / fromRate)))
  const out = Buffer.alloc(outSampleCount * 2)
  const ratio = (inSampleCount - 1) / Math.max(1, outSampleCount - 1)

  for (let i = 0; i < outSampleCount; i++) {
    const srcPos = i * ratio
    const srcIdx = Math.floor(srcPos)
    const frac = srcPos - srcIdx
    const s0 = pcmBytes.readInt16LE(srcIdx * 2)
    const s1 = srcIdx + 1 < inSampleCount ? pcmBytes.readInt16LE((srcIdx + 1) * 2) : s0
    const interpolated = Math.round(s0 + (s1 - s0) * frac)
    const clamped = Math.max(-32768, Math.min(32767, interpolated))
    out.writeInt16LE(clamped, i * 2)
  }
  return out
}
