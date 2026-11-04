import OpenAI from 'openai'
import { BaseAIProvider } from './base.provider.js'

export class GeminiProvider extends BaseAIProvider {
  constructor({ apiKey, baseURL, defaultModel = 'gemini-2.0-flash', timeout, maxRetries } = {}) {
    super()
    // Gemini is reached via Google's OpenAI-compatible endpoint, so the
    // same OpenAI SDK client (and its native timeout/retry handling) works
    // here too.
    this.client = new OpenAI({ apiKey, baseURL, timeout, maxRetries })
    this._defaultModel = defaultModel
    this._apiKeyConfigured = Boolean(apiKey && apiKey !== '__missing__') // same placeholder convention as the registry (providers/index.js)
  }
  get name() { return 'gemini' }
  get defaultModel() { return this._defaultModel }
}
