import { OpenAIProvider } from './openai.provider.js'
import { GeminiProvider } from './gemini.provider.js'

// Platform-independent AI provider registry.
// Each provider prefers its own dedicated env vars (works on Vercel / any host)
// and falls back to the Emergent Universal LLM key (works on Emergent preview).

const emergentKey = process.env.EMERGENT_LLM_KEY
const emergentBase = process.env.EMERGENT_LLM_BASE_URL || 'https://integrations.emergentagent.com/llm'

function buildProvider(name, DirectClass, directEnv) {
  // 1) Direct provider credentials take precedence (production / Vercel path)
  if (process.env[directEnv.apiKey]) {
    return new DirectClass({
      apiKey: process.env[directEnv.apiKey],
      baseURL: process.env[directEnv.baseURL] || directEnv.defaultBase, // undefined for openai = official API
      defaultModel: process.env[directEnv.model] || directEnv.defaultModel,
    })
  }
  // 2) Emergent Universal LLM key fallback (dev / preview path)
  if (emergentKey) {
    return new DirectClass({
      apiKey: emergentKey,
      baseURL: emergentBase,
      defaultModel: process.env[directEnv.model] || directEnv.defaultModel,
    })
  }
  // 3) No credentials -> lazy-fail at first call (allows UI to still render)
  return new DirectClass({ apiKey: '__missing__', baseURL: undefined, defaultModel: directEnv.defaultModel })
}

const registry = {
  openai: buildProvider('openai', OpenAIProvider, {
    apiKey: 'OPENAI_API_KEY',
    baseURL: 'OPENAI_BASE_URL',
    model: 'OPENAI_MODEL',
    defaultBase: undefined,           // -> OpenAI SDK default = https://api.openai.com/v1
    defaultModel: 'gpt-4o-mini',
  }),
  gemini: buildProvider('gemini', GeminiProvider, {
    apiKey: 'GEMINI_API_KEY',
    baseURL: 'GEMINI_BASE_URL',
    model: 'GEMINI_MODEL',
    defaultBase: 'https://generativelanguage.googleapis.com/v1beta/openai/', // Google Gen AI OpenAI-compatible endpoint
    defaultModel: 'gemini-2.0-flash',
  }),
  // Future: anthropic, groq, ollama — same pattern
}

export function getProvider(name) {
  const key = (name || process.env.DEFAULT_AI_PROVIDER || 'openai').toLowerCase()
  return registry[key] || registry.openai
}

export function listProviders() { return Object.keys(registry) }
