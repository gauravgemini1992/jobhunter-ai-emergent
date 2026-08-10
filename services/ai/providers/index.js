import { OpenAIProvider } from './openai.provider.js'
import { GeminiProvider } from './gemini.provider.js'

const EMERGENT_BASE = process.env.EMERGENT_LLM_BASE_URL || 'https://integrations.emergentagent.com/llm'
const apiKey = process.env.EMERGENT_LLM_KEY

const registry = {
  openai: new OpenAIProvider({ apiKey, baseURL: EMERGENT_BASE, defaultModel: 'gpt-4o-mini' }),
  gemini: new GeminiProvider({ apiKey, baseURL: EMERGENT_BASE, defaultModel: 'gemini-2.0-flash' }),
  // future: anthropic, local
}

export function getProvider(name) {
  const key = (name || process.env.DEFAULT_AI_PROVIDER || 'openai').toLowerCase()
  return registry[key] || registry.openai
}

export function listProviders() { return Object.keys(registry) }
