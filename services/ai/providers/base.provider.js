// Abstract AI provider. Concrete providers (OpenAI, Gemini via its
// OpenAI-compatible endpoint) both talk to an OpenAI-SDK-shaped client, so
// the actual HTTP-calling logic — timeout/retry (handled by the SDK client
// itself, see providers/index.js), usage logging, latency tracking, and
// malformed-JSON recovery — lives here once instead of being duplicated
// per provider. Subclasses only need to set `this.client`, `this._defaultModel`,
// and override `name`/`defaultModel`.
import { repos } from '@/repositories'
import { log } from '@/lib/logger'

export class BaseAIProvider {
  get name() { return 'base' }
  get defaultModel() { return null }
  supportsJsonMode() { return true }
  supportsStreaming() { return false }
  // Phase E — batch audio/video transcription (Whisper-family). Not every
  // OpenAI-SDK-shaped client actually implements /audio/transcriptions
  // (Gemini's OpenAI-compat endpoint is chat-completions only, confirmed by
  // reading its provider — it has no transcribe-capable surface), so this
  // defaults to false here and only OpenAIProvider overrides it, rather
  // than assuming every provider in the registry can transcribe.
  supportsTranscription() { return false }
  async transcribe() { throw Object.assign(new Error(`${this.name} does not support transcription.`), { code: 'unsupported' }) }
  // Part C avatar layer — text-to-speech, the mirror image of
  // supportsTranscription() above. Same reasoning: Gemini's OpenAI-compat
  // endpoint is chat-completions only, so this defaults to false and only
  // OpenAIProvider overrides it, rather than assuming every registry entry
  // can synthesize speech.
  supportsTTS() { return false }
  async synthesizeSpeech() { throw Object.assign(new Error(`${this.name} does not support speech synthesis.`), { code: 'unsupported' }) }
  // False only for the placeholder the registry builds when no API key is set (apiKey '__missing__', so the pages can still render). A provider
  // that does not track its key (a test double that fills in `client` itself) counts as configured, so nothing that worked before changes.
  isConfigured() { return this._apiKeyConfigured !== false }

  /**
   * Generate a chat completion.
   * @param {{ messages: Array<{role:string,content:string}>, model?:string, temperature?:number, responseFormat?:'text'|'json', userId?:string, operation?:string }} params
   * @returns {Promise<string>} raw string content
   */
  async generate({ messages, model, temperature = 0.3, responseFormat = 'text', userId, operation = 'chat' }) {
    if (!this.client) throw new Error(`${this.name}.generate: provider has no client configured`)
    // No key means no request: the placeholder key used to be sent to the vendor anyway (a pointless call answered 401, and in tests a real
    // outbound request). Fail here, at once, with a coded error; callers already treat any thrown error as "AI unavailable" and degrade.
    if (!this.isConfigured()) {
      log.error(`${this.name}.generate.unavailable`, { userId, operation, error: 'no API key configured; no request was sent' })
      throw Object.assign(new Error(`${this.name} is not configured (no API key); no request was sent.`), { code: 'provider-unavailable' })
    }
    const started = Date.now()
    const useModel = model || this.defaultModel
    const prompt_chars = messages.reduce((s, m) => s + (m.content?.length || 0), 0)
    try {
      const res = await this.client.chat.completions.create({
        model: useModel, messages, temperature,
        ...(responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
      })
      const content = res.choices?.[0]?.message?.content || ''
      const latency = Date.now() - started
      if (userId) { try { await repos.aiUsage.logCall({ userId, provider: this.name, model: useModel, operation, prompt_chars, response_chars: content.length, latency_ms: latency }) } catch {} }
      log.ai(`${this.name}.generate`, { userId, operation, latency, prompt_chars, response_chars: content.length })
      return content
    } catch (e) {
      const latency = Date.now() - started
      if (userId) { try { await repos.aiUsage.logCall({ userId, provider: this.name, model: useModel, operation, prompt_chars, response_chars: 0, latency_ms: latency, error: e.message }) } catch {} }
      log.error(`${this.name}.generate.failed`, { userId, operation, latency, error: e.message })
      throw e
    }
  }

  /**
   * Generate and parse a JSON response. Optionally validate against a Zod
   * schema — pass `schema` in params to opt in (backward compatible: omit
   * it and behavior is identical to before). On schema failure, throws with
   * `.zodIssues` and `.rawOutput` attached so callers can log/recover
   * instead of silently displaying malformed AI output.
   */
  async generateJSON(params) {
    const raw = await this.generate({ ...params, responseFormat: 'json' })
    const parsed = this._parseJSON(raw)
    if (params.schema) return this._validateSchema(parsed, params.schema, raw, params.operation)
    return parsed
  }

  _parseJSON(raw) {
    try { return JSON.parse(raw) } catch (e) {
      // Try to extract JSON block (models occasionally wrap JSON in prose or code fences)
      const m = raw.match(/\{[\s\S]*\}/)
      if (m) { try { return JSON.parse(m[0]) } catch { /* fall through */ } }
      throw new Error(`${this.name} returned non-JSON: ${raw.slice(0, 120)}`)
    }
  }

  _validateSchema(parsed, schema, raw, operation) {
    const result = schema.safeParse(parsed)
    if (result.success) return result.data
    log.error(`${this.name}.generateJSON.schema_invalid`, {
      operation,
      issues: (result.error.issues || []).slice(0, 5).map(i => ({ path: i.path.join('.'), message: i.message })),
      raw_preview: raw.slice(0, 300),
    })
    const err = new Error(`${this.name} returned JSON that failed schema validation${operation ? ` for ${operation}` : ''}: ${result.error.issues?.[0]?.message || 'unknown validation error'}`)
    err.zodIssues = result.error.issues
    err.rawOutput = parsed
    throw err
  }
}
