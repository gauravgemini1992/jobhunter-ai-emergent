// v4.1.0 — VoiceProvider interface.
//
// Every voice provider (OpenAI Realtime, ElevenLabs, Azure Realtime, Deepgram)
// MUST implement this contract. The application never talks to a provider
// directly — only through this interface.
//
// A provider implementation lives at `services/voice/provider/<name>.provider.js`
// and is registered in `services/voice/provider/index.js`.

export const VoiceCapability = Object.freeze({
  REALTIME_WEBRTC: 'realtime_webrtc',
  REALTIME_WEBSOCKET: 'realtime_websocket',
  TEXT_TO_SPEECH: 'text_to_speech',
  SPEECH_TO_TEXT: 'speech_to_text',
  FUNCTION_CALLING: 'function_calling',
})

/**
 * @typedef {Object} EphemeralSession
 * @property {string} value           Ephemeral client secret (safe to pass to browser)
 * @property {number} expires_at      Unix timestamp
 * @property {string} model           Model id used
 * @property {string} provider        Provider id (e.g. "openai")
 * @property {string=} callUrl        Optional realtime call endpoint URL (browser POSTs SDP here)
 * @property {Record<string, unknown>=} raw  Provider-native response for debugging
 */

/**
 * @typedef {Object} EphemeralSessionRequest
 * @property {string} userId
 * @property {string} instructions             Dynamic system prompt from PromptBuilder
 * @property {'HR'|'Technical'|'Behavioural'|'Leadership'|'SystemDesign'} interviewType
 * @property {string=} model                   Optional model override
 * @property {Array<any>=} tools               Function-calling tool defs
 * @property {string=} voice                   Voice id (provider-specific)
 * @property {number=} maxSessionSeconds
 */

/**
 * VoiceProvider interface. Do not instantiate this directly — subclass and
 * override.
 */
export class VoiceProvider {
  /** Human-readable id ("openai", "elevenlabs", ...). */
  get id() { return 'unknown' }

  /** Provider capabilities. */
  get capabilities() { return [] }

  /** Whether this provider is enabled + has credentials configured. */
  isAvailable() { return false }

  /**
   * Mint a short-lived credential the browser can use to open a WebRTC or WS
   * session with the provider.
   * @param {EphemeralSessionRequest} req
   * @returns {Promise<EphemeralSession>}
   */
  async createEphemeralSession(_req) {
    throw new Error('VoiceProvider.createEphemeralSession not implemented')
  }

  /**
   * Optional: Text-to-speech for reports / narration. Not required for
   * WebRTC-only providers.
   * @param {{ text: string, voice?: string, format?: string }} req
   * @returns {Promise<{ audioBase64: string, contentType: string }>}
   */
  async synthesizeSpeech(_req) {
    throw new Error('VoiceProvider.synthesizeSpeech not implemented')
  }

  /**
   * Optional: Transcribe uploaded audio. Not required if the realtime
   * session emits transcription events natively.
   */
  async transcribeAudio(_req) {
    throw new Error('VoiceProvider.transcribeAudio not implemented')
  }

  /**
   * Provider-agnostic health probe. Should return quickly, never throw.
   */
  async healthCheck() { return { ok: this.isAvailable(), provider: this.id } }
}
