// v4.1 Phase 6 — Voice provider factory.
//
// Reads NEXT_PUBLIC_VOICE_PROVIDER (default: 'browser') and returns the
// matching implementation. Adding a new provider is a two-line change here.
//
// Business logic (Nova, RecommendationEngine, MockInterview) only ever imports
// `getVoiceProvider()` from this file — it must NEVER couple to a specific
// provider's API surface.

import { getBrowserVoiceProvider } from './browser-provider.js'

const PROVIDER_REGISTRY = {
  browser: () => getBrowserVoiceProvider(),
  // Future:
  // openai:     () => getOpenAIRealtimeProvider(),
  // elevenlabs: () => getElevenLabsProvider(),
  // azure:      () => getAzureVoiceProvider(),
}

function currentProviderName() {
  const raw = (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_VOICE_PROVIDER) || 'browser'
  return String(raw).toLowerCase()
}

export function getVoiceProvider() {
  const name = currentProviderName()
  const factory = PROVIDER_REGISTRY[name] || PROVIDER_REGISTRY.browser
  return factory()
}

export function currentVoiceProviderName() {
  return currentProviderName()
}

// Export the null-object interface so pages can render meaningful fallbacks
// even when the provider is unavailable (SSR, feature-flag off, etc.).
export const NULL_VOICE_PROVIDER = {
  name: 'none',
  capabilities: () => ({ provider: 'none', canSpeak: false, canListen: false, streaming: false, free: true }),
  isSupported: () => false,
  voices: async () => [],
  speak: async () => {},
  pauseSpeak() {}, resumeSpeak() {}, cancelSpeak() {},
  isSpeaking: () => false,
  listen: () => ({ stop() {}, abort() {} }),
  stopListen() {},
  isListening: () => false,
}
