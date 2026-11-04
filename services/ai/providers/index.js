import { OpenAIProvider } from './openai.provider.js'
import { GeminiProvider } from './gemini.provider.js'

// Platform-independent AI provider registry. NotCookedJobs is independent of
// Emergent: each provider uses only its own direct env vars (works on any
// host — Vercel, a container, a VM). There is no Emergent LLM proxy fallback.

// Per-request timeout and automatic retry-on-transient-failure (connection
// errors, 408/409/429, 5xx) are handled natively by the OpenAI SDK client —
// configurable here so both providers share one place to tune them.
const REQUEST_TIMEOUT_MS = Number(process.env.AI_REQUEST_TIMEOUT_MS) || 60_000
const MAX_RETRIES = process.env.AI_MAX_RETRIES != null ? Number(process.env.AI_MAX_RETRIES) : 2

function buildProvider(name, DirectClass, directEnv) {
  // 1) Direct provider credentials (the only supported path)
  if (process.env[directEnv.apiKey]) {
    return new DirectClass({
      apiKey: process.env[directEnv.apiKey],
      baseURL: process.env[directEnv.baseURL] || directEnv.defaultBase, // undefined for openai = official API
      defaultModel: process.env[directEnv.model] || directEnv.defaultModel,
      timeout: REQUEST_TIMEOUT_MS,
      maxRetries: MAX_RETRIES,
    })
  }
  // 2) No credentials -> lazy-fail at first call (allows UI to still render). The placeholder provider reports isConfigured() === false and its
  //    generate() throws { code: 'provider-unavailable' } locally; the placeholder key is never sent to the vendor (tests/ai/no-key-no-request.mjs).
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
