// v3.7.0 — Voice adapter stubs. Architecture only — no credentials, no calls.
// Wave 4 will drive selection via VOICE_PROVIDER env var.
// Providers registered here so the OS knows what is possible; nothing runs today.

export const VOICE_PROVIDERS = ['openai', 'elevenlabs', 'google', 'azure', 'deepgram', 'assemblyai']

export const VOICE_CAPABILITIES = {
  openai:      { tts: true,  stt: true,  streaming: true,  voices: 'preset' },
  elevenlabs:  { tts: true,  stt: false, streaming: true,  voices: 'preset+cloned' },
  google:      { tts: true,  stt: true,  streaming: true,  voices: 'preset' },
  azure:       { tts: true,  stt: true,  streaming: true,  voices: 'preset' },
  deepgram:    { tts: false, stt: true,  streaming: true,  voices: null },
  assemblyai:  { tts: false, stt: true,  streaming: true,  voices: null },
}

// Uniform interface every future adapter must satisfy.
// Every method throws NotConfiguredError until credentials are supplied.
export class NotConfiguredError extends Error {
  constructor(provider) { super(`Voice provider not configured: ${provider}. Set VOICE_PROVIDER + credentials to enable.`); this.provider = provider }
}

function guard(name) { throw new NotConfiguredError(name) }

export function createVoiceAdapter(provider) {
  if (!VOICE_PROVIDERS.includes(provider)) throw new Error(`Unknown voice provider: ${provider}`)
  return {
    provider,
    capabilities: VOICE_CAPABILITIES[provider],
    async tts(_text, _opts) { return guard(provider) },
    async stt(_audio, _opts) { return guard(provider) },
    async streamTts(_text, _opts) { return guard(provider) },
    async streamStt(_stream, _opts) { return guard(provider) },
    async listVoices() { return guard(provider) },
  }
}

// Global getter respects env selection at request time.
export function currentVoiceProvider() {
  return (process.env.VOICE_PROVIDER || 'openai').toLowerCase()
}
