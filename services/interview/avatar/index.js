// Part C avatar layer — provider factory, mirroring services/ai/providers/
// index.js's getProvider() pattern deliberately (same problem shape: pick a
// real implementation, degrade to a safe no-op, never guess or fake).
//
// Providers (requirement 1: the architecture is provider-agnostic):
//   internal  FREE. The in-house animated portraits, drawn and lip-synced in the browser with the
//             browser's own text-to-speech. No vendor, no key, no usage bill. This is the default.
//   simli     PAID photoreal avatar. Used ONLY when INTERVIEW_AVATAR_PROVIDER=simli is set on
//             purpose AND a SIMLI_API_KEY exists. A key lying around never switches it on by itself,
//             so nobody gets billed by accident.
//   none      The kill switch (NullAvatarProvider): the interview falls back to the plain voice orb.
//
// INTERVIEW_AVATAR_PROVIDER = internal (default) | simli | none. "auto", empty or a typo mean internal.
import { NullAvatarProvider } from './avatar-provider.js'
import { SimliAvatarProvider } from './simli-provider.js'
import { InternalAvatarProvider } from './internal/internal-provider.js'
import { resolveCharacterAsset } from './character-assets.js'

const NULL_PROVIDER = new NullAvatarProvider()
const INTERNAL_PROVIDER = new InternalAvatarProvider()

const OFF_VALUES = new Set(['none', 'off', 'null', 'disabled', 'false', '0'])

/** @returns {'internal' | 'simli' | 'none'} */
export function avatarProviderMode(env = process.env) {
  const v = String(env?.INTERVIEW_AVATAR_PROVIDER ?? '').trim().toLowerCase()
  if (OFF_VALUES.has(v)) return 'none'
  return v === 'simli' ? 'simli' : 'internal'
}

// One Simli provider per key, so a changed key is picked up and a repeated lookup is free.
const simliByKey = new Map()
function simliFor(env) {
  const apiKey = env?.SIMLI_API_KEY
  if (!apiKey || apiKey === '__missing__') return null
  const cacheKey = `${apiKey}|${env?.SIMLI_BASE_URL || ''}`
  let provider = simliByKey.get(cacheKey)
  if (!provider) {
    provider = new SimliAvatarProvider({ apiKey, ...(env?.SIMLI_BASE_URL ? { baseUrl: env.SIMLI_BASE_URL } : {}) })
    simliByKey.set(cacheKey, provider)
  }
  return provider.isConfigured() ? provider : null
}

/**
 * @param {Record<string, string | undefined>} [env] defaults to the real environment; injectable for tests
 * @returns {import('./avatar-provider.js').InterviewAvatarProvider}
 */
export function getAvatarProvider(env = process.env) {
  const mode = avatarProviderMode(env)
  if (mode === 'none') return NULL_PROVIDER
  if (mode === 'simli') return simliFor(env) || NULL_PROVIDER
  return INTERNAL_PROVIDER
}

/**
 * The avatar block of the client-safe session view: who plays the interviewer, whether the page may
 * show an avatar, and which kind. Never carries a face id or any credential.
 * @param {number} characterId the session's persisted persona.character.id
 */
export function toPublicAvatarView(characterId, env = process.env) {
  if (!characterId) return null
  const provider = getAvatarProvider(env)
  const asset = resolveCharacterAsset(characterId, provider.providerName, env)
  return {
    character_id: characterId,
    available: asset.available,
    ...(asset.available ? {} : { reason: asset.reason }),
    provider: provider.providerName,
  }
}

export { InterviewAvatarProvider, NullAvatarProvider } from './avatar-provider.js'
export { SimliAvatarProvider } from './simli-provider.js'
export { InternalAvatarProvider, internalFaceId } from './internal/internal-provider.js'
export { resolveCharacterAsset } from './character-assets.js'
