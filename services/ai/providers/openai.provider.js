import OpenAI from 'openai'
import { BaseAIProvider } from './base.provider.js'
import { repos } from '@/repositories'
import { log } from '@/lib/logger'

export class OpenAIProvider extends BaseAIProvider {
  constructor({ apiKey, baseURL, defaultModel = 'gpt-4o-mini' } = {}) {
    super()
    this.client = new OpenAI({ apiKey, baseURL })
    this._defaultModel = defaultModel
  }
  get name() { return 'openai' }
  get defaultModel() { return this._defaultModel }

  async generate({ messages, model, temperature = 0.3, responseFormat = 'text', userId, operation = 'chat' }) {
    const started = Date.now()
    const prompt_chars = messages.reduce((s, m) => s + (m.content?.length || 0), 0)
    try {
      const res = await this.client.chat.completions.create({
        model: model || this._defaultModel, messages, temperature,
        ...(responseFormat === 'json' ? { response_format: { type: 'json_object' } } : {}),
      })
      const content = res.choices?.[0]?.message?.content || ''
      const latency = Date.now() - started
      if (userId) { try { await repos.aiUsage.logCall({ userId, provider: 'openai', model: model || this._defaultModel, operation, prompt_chars, response_chars: content.length, latency_ms: latency }) } catch {} }
      log.ai('openai.generate', { userId, operation, latency, prompt_chars, response_chars: content.length })
      return content
    } catch (e) {
      if (userId) { try { await repos.aiUsage.logCall({ userId, provider: 'openai', model: model || this._defaultModel, operation, prompt_chars, response_chars: 0, latency_ms: Date.now() - started, error: e.message }) } catch {} }
      log.error('openai.generate.failed', { userId, operation, error: e.message })
      throw e
    }
  }
}
