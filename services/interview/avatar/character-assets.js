// Part C — REAL-TIME AI INTERVIEWER AVATAR, requirement 8 (originally: "implement the
// architecture and Character 01 only. Do not fabricate the remaining eight assets.").
//
// Deliberately NOT a second character roster. services/interview/
// interviewer-persona.js already owns the ONE roster (INTERVIEWER_CHARACTERS,
// 9 entries, full visual briefs) and the ONE deterministic rotation formula
// (resolveInterviewerForNumber — the governing spec's own
// `((interviewNumber - 1) % 9) + 1`, already persisted per-session as
// session.persona.character.id). Building a parallel "avatar roster" here
// would create two sources of truth for "who is interviewer N" — this file
// exists ONLY to answer the one question interviewer-persona.js explicitly
// does not: which real, usable face plays THIS character (by id)? That is a
// presentation-provider concern (requirement 2), so it lives here, not in the
// persona file.
//
// Every one of the nine characters has a photoreal face out of the box: Simli's own ready-made
// ("preset") faces, which work on every plan including the free one and need no upload. They are
// matched to each roster entry's `visual` brief (presented gender, age range, look) by looking at
// the faces on https://docs.simli.com/api-reference/preset-faces . The ids are public and listed
// there; nothing here is a secret, and no asset is invented.
//
// A custom face replaces a preset per character, with no code change: set
// SIMLI_CHARACTER_0N_FACE_ID (N = 1..9) to the faceId of a face made from the roster's own reference
// portrait. Custom faces are a paid-plan feature; scripts/avatar/create-simli-character.mjs makes one
// (it needs SIMLI_API_KEY and an image that matches the character's `visual` brief, e.g.
// reference-portraits/character-01-amara.png).
//
// Honest gaps in the match, because the presets are a fixed set of 19:
//   - Leila H. (7) is described with a hijab; no preset face wears one. Zahra is the closest in age and
//     look. A custom face is the way to get the described look.
//   - Amara O. (1): Sara is the closest preset; a reference portrait for a custom Amara already exists.
//   - Rajiv M. (2) has no glasses on the preset, Daniel K. (8) none either, and Peter H. (4) looks
//     younger than described. Differences like these only show in the picture, never in anything said.
import { INTERVIEWER_CHARACTERS } from '../interviewer-persona.js'
import { getInternalLook } from './internal/looks.js'
import { internalFaceId } from './internal/internal-provider.js'

/**
 * characterId (1-9) -> Simli's ready-made face that plays them. `name` is the preset's own name in
 * Simli's gallery, kept so the pairing can be checked by eye.
 */
export const SIMLI_PRESET_FACES = Object.freeze({
  1: Object.freeze({ name: 'Sara', id: 'f735e62c-dce7-4c0b-8e85-1c7e21774c45' }),
  2: Object.freeze({ name: 'Victor', id: '3bad681f-1b4a-4507-bc54-fbc675c191b7' }),
  3: Object.freeze({ name: 'Tina', id: '66d1f5af-9b9b-49e2-a97f-6f5f3d59a2d5' }),
  4: Object.freeze({ name: 'Hank', id: '9fcd5739-bf66-49a5-b525-d02d7f0bc2fc' }),
  5: Object.freeze({ name: 'Elena', id: '80459b57-2d66-4ca7-8682-59e1c649bc53' }),
  6: Object.freeze({ name: 'Jordan', id: '3dcb9c78-8822-4e6e-913f-b629c602524a' }),
  7: Object.freeze({ name: 'Zahra', id: 'a6d08e06-038a-4b32-84ae-b02e0f0f1140' }),
  8: Object.freeze({ name: 'Daniel', id: '03ce3ee8-db97-4150-a333-8f643d48fee9' }),
  9: Object.freeze({ name: 'Sophie', id: '99126e69-c224-404c-9aed-80805c1c9a94' }),
})

/** The env var that overrides a character's preset with a custom face id. */
export function customFaceEnvVar(characterId) { return `SIMLI_CHARACTER_0${characterId}_FACE_ID` }

/**
 * Does this character have a usable face for the provider in use?
 *
 * - 'internal' (the free in-house avatar): all nine characters have a portrait drawn in code
 *   (services/interview/avatar/internal/looks.js), so every roster id is available.
 * - 'null' (avatar switched off): nothing is available, and it says so.
 * - anything else / omitted (Simli): the character's custom face if SIMLI_CHARACTER_0N_FACE_ID is set,
 *   otherwise its ready-made preset face. All nine are available.
 *
 * @param {number} characterId - 1-9, from resolveInterviewerForNumber()/session.persona.character.id
 * @param {string} [providerName] - InterviewAvatarProvider#providerName
 * @param {Record<string, string | undefined>} [env] - injectable for tests; defaults to process.env
 * @returns {{ characterId: number, available: boolean, faceId: string|null, reason?: string }}
 */
export function resolveCharacterAsset(characterId, providerName, env = process.env) {
  const character = INTERVIEWER_CHARACTERS.find((c) => c.id === characterId)
  if (!character) return { characterId, available: false, faceId: null, reason: 'unknown_character' }

  if (providerName === 'null') return { characterId, available: false, faceId: null, reason: 'avatar_disabled' }

  if (providerName === 'internal') {
    if (!getInternalLook(characterId)) return { characterId, available: false, faceId: null, reason: 'asset_not_yet_created' }
    return { characterId, available: true, faceId: internalFaceId(characterId) }
  }

  const preset = SIMLI_PRESET_FACES[characterId]
  const custom = String(env?.[customFaceEnvVar(characterId)] ?? '').trim()
  const faceId = custom || preset?.id
  if (!faceId) return { characterId, available: false, faceId: null, reason: 'asset_not_yet_created' }

  return { characterId, available: true, faceId }
}
