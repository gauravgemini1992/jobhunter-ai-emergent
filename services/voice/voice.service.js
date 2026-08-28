// v4.1.0 — Voice service (application-facing facade).
//
// Everything outside `services/voice/` talks to `voiceService` — never to a
// provider. This isolates provider details from the rest of the app.

import { getActiveVoiceProvider } from './provider/index.js'

export const voiceService = {
  isEnabled() {
    if (String(process.env.VOICE_INTERVIEW_ENABLED || 'false').toLowerCase() !== 'true') return false
    return getActiveVoiceProvider().isAvailable()
  },
  featureFlag() {
    const provider = getActiveVoiceProvider()
    return {
      enabled: this.isEnabled(),
      provider: provider.id,
      provider_available: provider.isAvailable(),
      capabilities: provider.capabilities,
      reason: this.isEnabled() ? null : (
        provider.isAvailable() ? 'VOICE_INTERVIEW_ENABLED not true' : 'Voice provider credentials missing'
      ),
    }
  },
  async createEphemeralSession(req) {
    if (!this.isEnabled()) { const e = new Error('Voice interviews are not enabled'); e.code = 'VOICE_DISABLED'; throw e }
    return getActiveVoiceProvider().createEphemeralSession(req)
  },
  async healthCheck() { return getActiveVoiceProvider().healthCheck() },
}
