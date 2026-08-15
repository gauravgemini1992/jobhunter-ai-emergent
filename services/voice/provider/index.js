// v4.1.0 — Voice provider registry + resolver.
//
// Reads env var VOICE_PROVIDER to pick the active provider. Defaults to
// "openai". The application uses `getActiveVoiceProvider()` — never imports
// a specific provider directly.

import { OpenAIRealtimeProvider } from './openai.provider.js'
import { VoiceProvider } from './provider.interface.js'

const registry = {
  openai: new OpenAIRealtimeProvider(),
  // elevenlabs: new ElevenLabsProvider(),   // future
  // azure:      new AzureRealtimeProvider(),// future
  // deepgram:   new DeepgramProvider(),     // future
}

export function listVoiceProviders() { return Object.keys(registry) }

export function getVoiceProvider(name) {
  const p = registry[name]
  if (!(p instanceof VoiceProvider)) throw new Error(`Unknown voice provider: ${name}`)
  return p
}

export function getActiveVoiceProvider() {
  const name = process.env.VOICE_PROVIDER || 'openai'
  return getVoiceProvider(name)
}
