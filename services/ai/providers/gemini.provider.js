import OpenAI from 'openai'
import { BaseAIProvider } from './base.provider.js'

// Gemini via Emergent Universal Key (OpenAI-compatible LiteLLM proxy).
export class GeminiProvider extends BaseAIProvider {
  constructor({ apiKey, baseURL, defaultModel = 'gemini-2.0-flash' } = {}) {
    super()
    this.client = new OpenAI({ apiKey, baseURL })
    this._defaultModel = defaultModel
  }
  get name() { return 'gemini' }
  get defaultModel() { return this._defaultModel }

  async generate({ messages, model, temperature = 0.3, responseFormat = 'text' }) {
    const res = await this.client.chat.completions.create({
      model: model || this._defaultModel,
      messages,
      temperature,
      ...(responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
    })
    return res.choices?.[0]?.message?.content || ''
  }
}
