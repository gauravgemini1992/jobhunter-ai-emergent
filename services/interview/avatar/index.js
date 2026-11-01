// Part C avatar layer — provider factory, mirroring services/ai/providers/
// index.js's getProvider() pattern deliberately (same problem shape: pick a
// real implementation, degrade to a safe no-op, never guess or fake).
//
// Providers (requirement 1: the architecture is provider-agnostic):
//   simli     PHOTOREAL video avatar (real human faces, lip-synced to the interviewer's voice). PAID per
//             minute (Simli's free plan includes 50 minutes a month). Used ONLY when
//             INTERVIEW_AVATAR_PROVIDER=simli is set on purpose AND a SIMLI_API_KEY exists. A key lying
//             around never switches it on by itself, and a monthly minute cap (simli-budget.js, default
//             45) keeps the bill at zero on the free plan.
//   internal  The in-house ILLUSTRATED portraits, drawn and lip-synced in the browser with the browser's
//             own text-to-speech. Free, but stylised, not photoreal. Opt-in only (it was rejected as the
//             look for this product), kept as a zero-cost option.
//   none      The plain voice orb the interview always had (NullAvatarProvider). This is the default, so
//             deploying this code changes nothing a candidate sees until the switch is flipped.
//
// INTERVIEW_AVATAR_PROVIDER = none (default) | simli | internal. Anything else, including an empty value
// or a typo, means none: the safe state.
import { NullAvatarProvider } from './avatar-provider.js'
import { SimliAvatarProvider, parseCameraZoom, parseStreamFraming } from './simli-provider.js'
import { InternalAvatarProvider } from './internal/internal-provider.js'
import { resolveCharacterAsset } from './character-assets.js'
import { simliBudget, monthlyMinutesCap } from './simli-budget.js'

const NULL_PROVIDER = new NullAvatarProvider()
const INTERNAL_PROVIDER = new InternalAvatarProvider()

/** @returns {'none' | 'simli' | 'internal'} */
export function avatarProviderMode(env = process.env) {
  const v = String(env?.INTERVIEW_AVATAR_PROVIDER ?? '').trim().toLowerCase()
  if (v === 'simli') return 'simli'
  if (v === 'internal') return 'internal'
  return 'none'
}

// One Simli provider per key + cap + zoom + picture shape, so a changed setting is picked up and a repeated lookup is free.
const simliByKey = new Map()
function simliFor(env) {
  const apiKey = env?.SIMLI_API_KEY
  if (!apiKey || apiKey === '__missing__') return null
  const capMinutes = monthlyMinutesCap(env)
  const cameraZoom = parseCameraZoom(env?.SIMLI_CAMERA_ZOOM)
  const framing = parseStreamFraming(env)
  const cacheKey = `${apiKey}|${env?.SIMLI_BASE_URL || ''}|${capMinutes}|${cameraZoom ?? ''}|${framing ? Object.values(framing).join('x') : 'none'}`
  let provider = simliByKey.get(cacheKey)
  if (!provider) {
    provider = new SimliAvatarProvider({
      apiKey,
      ...(env?.SIMLI_BASE_URL ? { baseUrl: env.SIMLI_BASE_URL } : {}),
      budget: simliBudget,
      capMinutes,
      cameraZoom,
      framing,
    })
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
  if (mode === 'simli') return simliFor(env) || NULL_PROVIDER
  if (mode === 'internal') return INTERNAL_PROVIDER
  return NULL_PROVIDER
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
  // A paid provider that already knows its monthly allowance is used up (or cannot be checked) is not
  // offered at all: the page goes straight to the plain voice orb instead of trying and failing.
  const blocked = asset.available ? provider.blockedReason?.() ?? null : null
  if (blocked) return { character_id: characterId, available: false, reason: blocked, provider: provider.providerName }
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
export { resolveCharacterAsset, SIMLI_PRESET_FACES } from './character-assets.js'
export { simliBudget, monthlyMinutesCap } from './simli-budget.js'
export { avatarSpeechDelivery } from './speech-style.js'
