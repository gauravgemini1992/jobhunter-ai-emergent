// Part C avatar layer — provider factory, mirroring services/ai/providers/
// index.js's getProvider() pattern deliberately (same problem shape: pick a
// real implementation when credentials exist, degrade to a safe no-op when
// they don't, never guess or fake). Simli is the only registered real
// provider today (requirement 1: architecture is provider-agnostic; Simli
// is just the first entry).
import { NullAvatarProvider } from './avatar-provider.js'
import { SimliAvatarProvider } from './simli-provider.js'

let _simliSingleton = null
function simliProvider() {
  if (!_simliSingleton) _simliSingleton = new SimliAvatarProvider()
  return _simliSingleton
}

const NULL_PROVIDER = new NullAvatarProvider()

/**
 * @returns {import('./avatar-provider.js').InterviewAvatarProvider}
 */
export function getAvatarProvider() {
  const simli = simliProvider()
  return simli.isConfigured() ? simli : NULL_PROVIDER
}

export { InterviewAvatarProvider, NullAvatarProvider } from './avatar-provider.js'
export { SimliAvatarProvider } from './simli-provider.js'
export { resolveCharacterAsset } from './character-assets.js'
