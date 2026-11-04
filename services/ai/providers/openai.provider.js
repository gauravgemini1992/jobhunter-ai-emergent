import OpenAI, { toFile } from 'openai'
import { BaseAIProvider } from './base.provider.js'

// Phase E — STEP 5 audit findings, documented here rather than re-derived
// at call time:
//   - Accepted upload formats (OpenAI's published API reference): mp3, mp4,
//     mpeg, mpga, m4a, wav, webm. Phase D's MediaRecorder only ever
//     produces video/webm or video/mp4 containers (see
//     packages/media/browser-media-controller.js's RECORDING_MIME_CANDIDATES)
//     — both are natively accepted, so no ffmpeg/transcoding step is added
//     (Phase E's own instructions: "only add it if testing proves it is
//     necessary" — this has NOT been proven necessary and is not the
//     default assumption; it has also NOT been proven sufficient by a real
//     API call, since no OPENAI_API_KEY exists in this sandbox — see the
//     final report's BLOCKED item).
//   - Hard per-file size limit: 25 MB (documented). A 20-minute Phase D
//     recording at the bitrate this sandbox's real MediaRecorder produced
//     (~5.4 MB/min, see the Phase D report) is ~108 MB — well over the
//     limit. MAX_TRANSCRIBABLE_BYTES in recording-model.js enforces this
//     BEFORE any network call, so oversized recordings fail fast with an
//     explicit, recoverable error rather than a wasted request. Real
//     interviews longer than ~4-5 minutes will need audio-only extraction
//     (or chunked transcription) before this limit stops being a practical
//     blocker — flagged as a known limitation, not solved in this phase.
//   - `whisper-1` is used (not `gpt-4o-transcribe`/`gpt-4o-mini-transcribe`)
//     specifically because only whisper-1 is documented to support
//     `response_format: 'verbose_json'` with segment-level timestamps —
//     Step 7 asks for "timestamps/segments where available", and the newer
//     transcribe models are documented as json/text only as of this
//     writing. Configurable via TRANSCRIPTION_MODEL for when that changes.
//   - `language` accepts ISO-639-1 codes — the exact same 8 codes
//     (en/de/ja/fr/es/pt/it/hi) Phase E's language requirement lists, so no
//     translation table between "our" codes and the provider's is needed.
//     Omitting `language` entirely engages the provider's own automatic
//     language detection; verbose_json's response `language` field then
//     reports what it detected.
//   - Retry/timeout: handled by the same OpenAI SDK client instance
//     (network-level retries on connection errors/408/409/429/5xx) already
//     configured for chat completions — no separate retry logic needed.
//   - Cost: see the Phase E final report's cost analysis section.
//   - NONE of the above has been exercised against the real API in this
//     sandbox (no OPENAI_API_KEY configured) — it is implemented strictly
//     per OpenAI's published API contract, not verified live. The final
//     report marks this BLOCKED, not PASS.
const TRANSCRIPTION_MODEL = process.env.TRANSCRIPTION_MODEL || 'whisper-1'
// Part C avatar layer. gpt-4o-mini-tts is the current lowest-latency model
// documented to support the full realtime-appropriate response_format set
// (including 'pcm'); overridable the same way TRANSCRIPTION_MODEL is above.
const TTS_MODEL = process.env.INTERVIEW_TTS_MODEL || 'gpt-4o-mini-tts'
const TTS_VOICE = process.env.INTERVIEW_TTS_VOICE || 'alloy'

export class OpenAIProvider extends BaseAIProvider {
  constructor({ apiKey, baseURL, defaultModel = 'gpt-4o-mini', timeout, maxRetries } = {}) {
    super()
    // timeout/maxRetries are handled natively by the OpenAI SDK client
    // (network-level retries on connection errors/408/409/429/5xx with
    // exponential backoff) rather than hand-rolled here.
    this.client = new OpenAI({ apiKey, baseURL, timeout, maxRetries })
    this._defaultModel = defaultModel
    this._apiKeyConfigured = Boolean(apiKey && apiKey !== '__missing__')
  }
  get name() { return 'openai' }
  get defaultModel() { return this._defaultModel }
  supportsTranscription() { return true }

  /**
   * Batch transcription of a recorded audio/video file. Never translates —
   * always returns the transcript in the language the provider produced it
   * in (the ORIGINAL spoken language when `language` is passed explicitly;
   * whatever the provider auto-detects when it is omitted). Translation, if
   * ever needed, is explicitly a separate derived step per Phase E's own
   * instructions — this method never performs one.
   *
   * @param {{ bytes: Buffer, filename: string, mimeType: string, language?: string, userId?: string }} params
   * @returns {Promise<{ text: string, language: string, durationSec: number|null, segments: Array|null, model: string, requestedAt: string }>}
   */
  async transcribe({ bytes, filename, mimeType, language, userId }) {
    if (!this._apiKeyConfigured) throw Object.assign(new Error('OpenAI transcription is not configured (no OPENAI_API_KEY).'), { code: 'provider-unavailable' })
    if (!bytes || !bytes.length) throw Object.assign(new Error('No audio/video bytes supplied for transcription.'), { code: 'empty-recording' })
    const requestedAt = new Date().toISOString()
    const started = Date.now()
    try {
      const file = await toFile(bytes, filename || 'recording.webm', { type: mimeType || 'video/webm' })
      const res = await this.client.audio.transcriptions.create({
        file,
        model: TRANSCRIPTION_MODEL,
        response_format: 'verbose_json',
        ...(language && language !== 'auto' ? { language } : {}),
      })
      const latency = Date.now() - started
      if (userId) { try { const { repos } = await import('@/repositories'); await repos.aiUsage.logCall({ userId, provider: this.name, model: TRANSCRIPTION_MODEL, operation: 'transcribe', prompt_chars: 0, response_chars: (res?.text || '').length, latency_ms: latency }) } catch {} }
      return {
        text: res?.text || '',
        language: res?.language || language || 'unknown',
        durationSec: Number.isFinite(res?.duration) ? res.duration : null,
        segments: Array.isArray(res?.segments) ? res.segments.map((s) => ({ start: s.start, end: s.end, text: s.text })) : null,
        model: TRANSCRIPTION_MODEL,
        requestedAt,
      }
    } catch (e) {
      const latency = Date.now() - started
      if (userId) { try { const { repos } = await import('@/repositories'); await repos.aiUsage.logCall({ userId, provider: this.name, model: TRANSCRIPTION_MODEL, operation: 'transcribe', prompt_chars: 0, response_chars: 0, latency_ms: latency, error: e.message }) } catch {} }
      // Never leak raw provider internals to the caller beyond a message —
      // consistent with every other provider error path in this file.
      throw Object.assign(new Error(e?.message || 'Transcription failed.'), { code: e?.code || 'transcription-failed', status: e?.status })
    }
  }

  supportsTTS() { return true }

  /**
   * Part C avatar layer — real-time interviewer voice. Deliberately requests
   * `response_format: 'pcm'`: OpenAI's documented PCM output is raw 24kHz
   * 16-bit signed little-endian mono samples, with no container/header to
   * strip — the cheapest possible handoff into a real-time avatar pipeline
   * (Simli's realtime input is PCM16 too, just at 16kHz — see
   * services/interview/avatar/pcm-resample.js for the 24kHz->16kHz step;
   * that mismatch is real and is NOT solved here, deliberately, so this
   * method stays a thin, honest wrapper around OpenAI's actual contract
   * rather than silently baking in another provider's assumptions).
   * NOT exercised against the real API in this sandbox (no OPENAI_API_KEY
   * configured here) — implemented strictly per OpenAI's published API
   * contract, matching this file's own transcribe() precedent above.
   *
   * `instructions` is a short description of HOW to say it (tone, pace, warmth). Only the gpt-4o family of
   * speech models accepts it (the older tts-1 models reject it), so it is sent only to those and quietly
   * dropped for any other model set through INTERVIEW_TTS_MODEL.
   *
   * @param {{ text: string, voice?: string, model?: string, instructions?: string, userId?: string }} params
   * @returns {Promise<{ bytes: Buffer, sampleRate: number, format: 'pcm_s16le', channels: number, model: string, voice: string, requestedAt: string }>}
   */
  async synthesizeSpeech({ text, voice = TTS_VOICE, model = TTS_MODEL, instructions, userId } = {}) {
    if (!this._apiKeyConfigured) throw Object.assign(new Error('OpenAI speech synthesis is not configured (no OPENAI_API_KEY).'), { code: 'provider-unavailable' })
    const trimmed = (text || '').trim()
    if (!trimmed) throw Object.assign(new Error('No text supplied for speech synthesis.'), { code: 'empty-text' })
    const requestedAt = new Date().toISOString()
    const started = Date.now()
    const style = typeof instructions === 'string' && instructions.trim() && /^gpt-4o/i.test(String(model)) ? instructions.trim() : null
    try {
      const res = await this.client.audio.speech.create({ model, voice, input: trimmed, response_format: 'pcm', ...(style ? { instructions: style } : {}) })
      const bytes = Buffer.from(await res.arrayBuffer())
      const latency = Date.now() - started
      if (userId) { try { const { repos } = await import('@/repositories'); await repos.aiUsage.logCall({ userId, provider: this.name, model, operation: 'tts', prompt_chars: trimmed.length, response_chars: 0, latency_ms: latency }) } catch {} }
      return { bytes, sampleRate: 24000, format: 'pcm_s16le', channels: 1, model, voice, requestedAt }
    } catch (e) {
      const latency = Date.now() - started
      if (userId) { try { const { repos } = await import('@/repositories'); await repos.aiUsage.logCall({ userId, provider: this.name, model, operation: 'tts', prompt_chars: trimmed.length, response_chars: 0, latency_ms: latency, error: e.message }) } catch {} }
      throw Object.assign(new Error(e?.message || 'Speech synthesis failed.'), { code: e?.code || 'tts-failed', status: e?.status })
    }
  }
}
