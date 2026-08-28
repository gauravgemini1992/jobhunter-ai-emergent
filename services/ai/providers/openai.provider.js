import OpenAI from 'openai'
import { BaseAIProvider } from './base.provider.js'

export class OpenAIProvider extends BaseAIProvider {
  constructor({ apiKey, baseURL, defaultModel = 'gpt-4o-mini', timeout, maxRetries } = {}) {
    super()
    // timeout/maxRetries are handled natively by the OpenAI SDK client
    // (network-level retries on connection errors/408/409/429/5xx with
    // exponential backoff) rather than hand-rolled here.
    this.client = new OpenAI({ apiKey, baseURL, timeout, maxRetries })
    this._defaultModel = defaultModel
  }
  get name() { return 'openai' }
  get defaultModel() { return this._defaultModel }
}
