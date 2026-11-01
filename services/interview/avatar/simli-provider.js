// Part C — REAL-TIME AI INTERVIEWER AVATAR, requirement 2: Simli as the
// first concrete InterviewAvatarProvider. Simli is used ONLY as the
// presentation/rendering layer (requirement 2's own words) — this file
// makes exactly two kinds of calls: (1) mint a short-lived, browser-safe
// realtime session for a given face, and (2) turn already-decided
// interviewer text into audio Simli's realtime input can consume. It never
// sees a candidate's answer, never decides what to ask, and never touches
// scoring/coverage/memory.
//
// SOURCES FOR THE API SHAPES BELOW (verified against Simli's live published
// docs during implementation, not assumed from memory):
//   - REST endpoints + schemas: https://api.simli.ai/openapi.yaml (Simli's
//     own OpenAPI 3.1 spec) — POST /compose/token (StartStreamingSessionRequest
//     -> { session_token }), GET /compose/ice (-> ICE server array).
//   - Auth: `x-simli-api-key` header on every authenticated call.
//   - Client SDK contract (what the BROWSER does with the token this file
//     mints): https://docs.simli.com/api-reference/javascript and
//     https://docs.simli.com/api-reference/javascript-auth — the
//     `simli-client` npm package's SimliClient, driven by
//     hooks/useInterviewAvatar.js on the frontend. That SDK accepts ONLY
//     raw PCM16 audio at 16kHz via sendAudioData() — Simli's realtime path
//     has NO text-input / built-in-TTS mode (confirmed: the JS SDK docs
//     state text-to-speech must happen before the audio reaches the SDK).
//     That is exactly why prepareSpeechAudio() below exists: it is this
//     provider hiding a real, documented Simli quirk behind the
//     provider-agnostic interface, so nothing above this file needs to know
//     Simli specifically cannot take text directly.
//   - Face/character creation (Trinity pipeline: POST
//     /faces/trinity/preprocess -> POST /faces/trinity -> GET
//     /faces/trinity/generation_status) is a separate, offline, one-time
//     administrative step, not something a live interview session ever
//     calls — see scripts/avatar/create-simli-character.mjs.
//
// NOT EXERCISED AGAINST THE REAL API IN THIS SANDBOX (no SIMLI_API_KEY
// configured here) — implemented strictly per Simli's published contract,
// matching this codebase's existing honesty precedent for OpenAI
// transcription/TTS (services/ai/providers/openai.provider.js's own header
// comments). Tests in scripts/smoke-test-avatar-provider.mjs cover request
// shaping, error handling, and the missing-credential path against a fake
// fetch — never a live call.
import { InterviewAvatarProvider } from './avatar-provider.js'
import { getProvider } from '@/services/ai/providers/index.js'
import { resamplePCM16Mono } from './pcm-resample.js'
import { DEFAULT_MONTHLY_MINUTES_CAP } from './simli-budget.js'

const DEFAULT_BASE_URL = 'https://api.simli.ai'
// Documented realtime input rate for Simli's client SDK (see the
// javascript/javascript-auth sources above) — not caller-configurable, so
// it is a constant here rather than a parameter threaded through from
// callers who have no actual choice in the matter.
const SIMLI_REALTIME_SAMPLE_RATE = 16000
const DEFAULT_MAX_SESSION_LENGTH_SEC = 3600
// How long Simli keeps a stream open with no audio sent to it. A candidate's answer can run several
// minutes while the avatar has nothing to say, so 5 minutes (Simli's default) is too tight; 8 minutes
// still ends a forgotten tab promptly, and the page falls back to the normal voice if it ever does end.
const DEFAULT_MAX_IDLE_TIME_SEC = 480

/** A usable camera zoom for Trinity-2 faces: a number above 0 and at most 4 (Simli's documented range), else null. */
// Longest reason from Simli that goes into an error message (and so into one line of the server log).
const MAX_REASON_CHARS = 300

/**
 * The reason inside an error answer from Simli, as words: its `detail` when that is text or a list of problems
 * that each carry a `msg` (the shape a validation error has), else its `error` or `message`. Never the whole body,
 * and never an object printed as "[object Object]": anything that is not text or such a list reads as no reason.
 */
function reasonText(parsed) {
  if (!parsed || typeof parsed !== 'object') return ''
  for (const field of [parsed.detail, parsed.error, parsed.message]) {
    if (typeof field === 'string' && field.trim()) return field.trim()
    if (Array.isArray(field)) {
      const parts = field.map(item => (typeof item === 'string' ? item : typeof item?.msg === 'string' ? item.msg : '').trim()).filter(Boolean)
      if (parts.length) return parts.join('; ')
    }
  }
  return ''
}

export function parseCameraZoom(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const n = Number(String(value).trim())
  return Number.isFinite(n) && n > 0 && n <= 4 ? n : null
}

export class SimliAvatarProvider extends InterviewAvatarProvider {
  /**
   * @param {object} [opts]
   * @param {import('./simli-budget.js').SimliBudget | null} [opts.budget] the monthly spending guard. The
   *   production factory (index.js) always passes one; without it no cap is enforced, which only the tests
   *   that exercise request shaping on their own rely on.
   * @param {number} [opts.capMinutes] monthly cap in minutes, used with `budget`
   * @param {number | null} [opts.cameraZoom] optional Trinity-2 starting zoom (SIMLI_CAMERA_ZOOM), null = Simli's own framing
   */
  constructor({
    apiKey = process.env.SIMLI_API_KEY,
    baseUrl = process.env.SIMLI_BASE_URL || DEFAULT_BASE_URL,
    ttsProvider = null,
    fetchImpl = fetch,
    budget = null,
    capMinutes = DEFAULT_MONTHLY_MINUTES_CAP,
    cameraZoom = null,
  } = {}) {
    super()
    this._apiKey = apiKey && apiKey !== '__missing__' ? apiKey : null
    this._baseUrl = baseUrl.replace(/\/+$/, '')
    // Injectable for tests; defaults to the real OpenAI provider lazily
    // (only resolved when actually needed) rather than at construction, so
    // constructing a SimliAvatarProvider never itself requires OPENAI_API_KEY.
    this._injectedTTSProvider = ttsProvider
    this._fetch = fetchImpl
    this._budget = budget
    this._capMinutes = capMinutes
    this._cameraZoom = parseCameraZoom(cameraZoom)
  }

  /** True when a spending guard is attached (see simli-budget.js). */
  get hasBudgetGuard() { return !!this._budget }

  /** Cache-only: why the page should not be offered an avatar right now (e.g. 'monthly_cap'), or null. */
  blockedReason() {
    if (!this._budget || !this._apiKey) return null
    return this._budget.blockedReason({ apiKey: this._apiKey, baseUrl: this._baseUrl, capMinutes: this._capMinutes })
  }

  get providerName() { return 'simli' }

  capabilities() {
    return {
      realtimeLipSync: true,
      // Simli's underlying video-generation model produces natural idle
      // motion (blinking, subtle gaze/head movement) as part of making
      // realtime output look alive — this is automatic/generative, not
      // something this provider (or any caller) explicitly requests.
      automaticIdleMotion: true,
      // Honest per requirement 12: no endpoint in Simli's realtime API
      // accepts an emotion/expression parameter. "Skeptical", "concerned",
      // "impressed" etc. are NOT independently controllable today — see
      // this codebase's avatar README for how the product spec's
      // expressive-behavior list maps (or does not map) onto what is
      // actually implemented.
      explicitEmotionControl: false,
      explicitGazeControl: false,
      textInput: false,
    }
  }

  isConfigured() { return !!this._apiKey }

  /**
   * @param {{ faceId: string, sessionAggregator?: string, maxSessionLengthSec?: number, maxIdleTimeSec?: number }} params
   * @returns {Promise<import('./avatar-provider.js').AvatarSessionHandle>}
   */
  async createRealtimeSession({ faceId, sessionAggregator, maxSessionLengthSec = DEFAULT_MAX_SESSION_LENGTH_SEC, maxIdleTimeSec = DEFAULT_MAX_IDLE_TIME_SEC } = {}) {
    if (!this.isConfigured()) throw Object.assign(new Error('Simli avatar provider is not configured (no SIMLI_API_KEY).'), { code: 'avatar-provider-unavailable' })
    if (!faceId) throw Object.assign(new Error('createRealtimeSession requires a faceId.'), { code: 'avatar-missing-face-id' })

    // The spending guard runs BEFORE anything is minted: no token, no session, no minutes.
    let sessionLengthSec = maxSessionLengthSec
    if (this._budget) {
      const gate = await this._budget.check({ apiKey: this._apiKey, baseUrl: this._baseUrl, capMinutes: this._capMinutes })
      if (!gate.ok) {
        const message = gate.reason === 'monthly_cap'
          ? 'The live interviewer avatar is paused: this month\'s avatar minutes are used up.'
          : 'The live interviewer avatar is paused: its usage could not be checked.'
        throw Object.assign(new Error(message), { code: 'avatar-unavailable', reason: gate.reason })
      }
      // No session may run past what is left of the month's cap.
      sessionLengthSec = Math.max(60, Math.min(maxSessionLengthSec, Math.floor(gate.remainingMinutes * 60)))
    }

    const tokenRes = await this._call('/compose/token', {
      method: 'POST',
      body: {
        faceId,
        apiVersion: 'v2',
        ...(sessionAggregator ? { sessionAggregator } : {}),
        handleSilence: true,
        maxSessionLength: sessionLengthSec,
        maxIdleTime: maxIdleTimeSec,
        audioInputFormat: 'pcm16',
        ...(this._cameraZoom ? { camera: { zoom: this._cameraZoom } } : {}),
      },
    })
    if (!tokenRes?.session_token || tokenRes.session_token === 'FAIL TOKEN') {
      throw Object.assign(new Error(this._reasonLine(tokenRes) || 'Simli did not return a usable session token.'), { code: 'avatar-session-failed' })
    }
    if (Array.isArray(tokenRes.warnings) && tokenRes.warnings.length) console.warn('[simli] session token warnings:', tokenRes.warnings.join('; '))

    const iceServers = await this._call('/compose/ice', { method: 'GET' })

    return {
      provider: this.providerName,
      faceId,
      sessionToken: tokenRes.session_token,
      iceServers: Array.isArray(iceServers) ? iceServers : [],
      maxSessionLengthSec: sessionLengthSec,
      maxIdleTimeSec,
    }
  }

  /**
   * @param {{ text: string, userId?: string, voice?: string, instructions?: string }} params
   *   `voice` and `instructions` are this interviewer's own voice and delivery (see speech-style.js);
   *   when omitted the text-to-speech provider's defaults apply.
   * @returns {Promise<import('./avatar-provider.js').AvatarSpeechAudio>}
   */
  async prepareSpeechAudio({ text, userId, voice, instructions } = {}) {
    if (!this.isConfigured()) throw Object.assign(new Error('Simli avatar provider is not configured (no SIMLI_API_KEY).'), { code: 'avatar-provider-unavailable' })
    const trimmed = (text || '').trim()
    if (!trimmed) throw Object.assign(new Error('prepareSpeechAudio requires non-empty text.'), { code: 'avatar-empty-text' })

    const tts = this._resolveTTSProvider()
    if (!tts.supportsTTS()) throw Object.assign(new Error(`${tts.name} does not support speech synthesis (needed for the avatar's voice).`), { code: 'avatar-tts-unavailable' })

    const synthesized = await tts.synthesizeSpeech({
      text: trimmed,
      userId,
      ...(voice ? { voice } : {}),
      ...(instructions ? { instructions } : {}),
    })
    const resampled = resamplePCM16Mono(synthesized.bytes, synthesized.sampleRate, SIMLI_REALTIME_SAMPLE_RATE)
    return { audioBase64: resampled.toString('base64'), sampleRate: SIMLI_REALTIME_SAMPLE_RATE, format: 'pcm_s16le', channels: 1 }
  }

  /**
   * Documented no-op: Simli's realtime API has no explicit
   * session-teardown REST call in its published spec — sessions are
   * token-scoped and naturally bounded by maxSessionLength/maxIdleTime, and
   * the client SDK's own stop() ends the WebRTC connection client-side.
   * Kept as a real (empty) method rather than omitted so callers never
   * need an `if (provider.endSession)` guard.
   */
  async endSession() {}

  _resolveTTSProvider() {
    return this._injectedTTSProvider || getProvider('openai')
  }

  /** One short line of Simli's reason for refusing, with this provider's key hidden should Simli ever echo it. */
  _reasonLine(parsed) {
    let text = reasonText(parsed)
    if (text && this._apiKey) text = text.split(this._apiKey).join('[hidden]')
    return text.replace(/\s+/g, ' ').trim().slice(0, MAX_REASON_CHARS)
  }

  async _call(path, { method, body } = {}) {
    const res = await this._fetch(`${this._baseUrl}${path}`, {
      method,
      headers: {
        'x-simli-api-key': this._apiKey,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    let parsed = null
    try { parsed = await res.json() } catch { /* non-JSON or empty body */ }
    if (!res.ok) {
      const reason = this._reasonLine(parsed)
      throw Object.assign(new Error(`Simli ${method} ${path} failed with status ${res.status}${reason ? `: ${reason}` : '.'}`), { code: 'avatar-request-failed', status: res.status })
    }
    return parsed
  }
}
