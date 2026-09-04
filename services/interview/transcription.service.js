// Phase E — thin transcription orchestration. Deliberately force-routes to
// the 'openai' entry in services/ai/providers/index.js's registry
// regardless of DEFAULT_AI_PROVIDER, the same way services/voice/provider's
// Realtime provider is openai-only — Gemini's OpenAI-compatible endpoint
// (services/ai/providers/gemini.provider.js) is chat-completions only and
// does not implement supportsTranscription(), so routing transcription
// through "whatever DEFAULT_AI_PROVIDER happens to be" would silently break
// the moment someone changes that env var for chat. Transcription is a
// distinct capability, not a chat operation, so it picks its own provider.
import { getProvider } from '@/services/ai/providers/index.js'
import { isSupportedLanguageRequest, AUTO_LANGUAGE, MAX_TRANSCRIBABLE_BYTES } from './recording-model.js'

export class TranscriptionService {
  constructor({ providerFactory = getProvider } = {}) {
    this._providerFactory = providerFactory
  }

  /**
   * @param {{ bytes: Buffer, filename: string, mimeType: string, language?: string, userId: string }} params
   * @returns {Promise<{ text: string, language: string, detectedLanguage: string|null, requestedLanguage: string, durationSec: number|null, segments: Array|null, provider: string, model: string, requestedAt: string }>}
   */
  async transcribe({ bytes, filename, mimeType, language = AUTO_LANGUAGE, userId }) {
    if (!isSupportedLanguageRequest(language)) {
      throw Object.assign(new Error(`Unsupported language: ${language}`), { code: 'unsupported-language' })
    }
    const size = bytes?.length || 0
    if (size > MAX_TRANSCRIBABLE_BYTES) {
      throw Object.assign(new Error(`Recording (${Math.round(size / 1024 / 1024)}MB) exceeds the transcription provider's ${Math.round(MAX_TRANSCRIBABLE_BYTES / 1024 / 1024)}MB per-file limit.`), { code: 'transcription-too-large' })
    }
    const provider = this._providerFactory('openai')
    if (!provider.supportsTranscription()) {
      throw Object.assign(new Error(`${provider.name} does not support transcription.`), { code: 'provider-unsupported' })
    }
    const result = await provider.transcribe({ bytes, filename, mimeType, language, userId })
    return {
      text: result.text,
      // Original-language transcript is ALL that is ever stored/returned
      // here — never translated (Phase E's own explicit instruction). The
      // language actually used is recorded distinctly from what the client
      // requested, so an auto-detect result is never confused with an
      // explicit selection.
      language: result.language,
      detectedLanguage: language === AUTO_LANGUAGE ? (result.language || null) : null,
      requestedLanguage: language,
      durationSec: result.durationSec,
      segments: result.segments,
      provider: provider.name,
      model: result.model,
      requestedAt: result.requestedAt,
    }
  }
}

export const transcriptionService = new TranscriptionService()
