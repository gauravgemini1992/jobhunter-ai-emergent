// Part C — REAL-TIME AI INTERVIEWER AVATAR, requirement 8: "implement the
// architecture and Character 01 only. Do not fabricate the remaining eight
// assets."
//
// Deliberately NOT a second character roster. services/interview/
// interviewer-persona.js already owns the ONE roster (INTERVIEWER_CHARACTERS,
// 9 entries, full visual briefs) and the ONE deterministic rotation formula
// (resolveInterviewerForNumber — the governing spec's own
// `((interviewNumber - 1) % 9) + 1`, already persisted per-session as
// session.persona.character.id). Building a parallel "avatar roster" here
// would create two sources of truth for "who is interviewer N" — this file
// exists ONLY to answer the one question interviewer-persona.js explicitly
// does not: does THIS character (by id) have a real, usable Simli face
// asset yet? That is a presentation-provider concern (requirement 2), so it
// lives here, not in the persona file.
//
// One env var per character slot, checked only for the slots that could
// plausibly exist today. A slot with no env var set is NOT an error — it is
// the expected, honest state for characters 2-9 (and for character 1, until
// the two manual steps below are actually done): isAvatarAssetAvailable()
// returns false and callers degrade to "avatar unavailable" (requirement
// 12), never a fake substitute.
//
// TO ACTUALLY POPULATE CHARACTER 01 (both are one-time, human/credentialed
// steps — see this repo's avatar README):
//   1. Generate the reference portrait matching INTERVIEWER_CHARACTERS[0]
//      (Amara O.)'s existing `visual` brief in interviewer-persona.js —
//      that brief already satisfies the product spec's photorealism/
//      framing requirements; this file does not restate or fork it.
//   2. Run scripts/avatar/create-simli-character.mjs against that image
//      (requires SIMLI_API_KEY) to mint a real Simli faceId via their
//      Trinity pipeline, then set SIMLI_CHARACTER_01_FACE_ID to the result.
import { INTERVIEWER_CHARACTERS } from '../interviewer-persona.js'
import { getInternalLook } from './internal/looks.js'
import { internalFaceId } from './internal/internal-provider.js'

// characterId (1-9) -> the env var name holding its Simli faceId, once
// minted. Only character 1 is listed today — requirement 8 is explicit
// that slots 2-9 stay architecture-only for now; adding a line here per
// future character is the entire integration cost when that day comes.
const CHARACTER_FACE_ID_ENV = { 1: 'SIMLI_CHARACTER_01_FACE_ID' }

/**
 * Does this character have a usable face for the provider in use?
 *
 * - 'internal' (the free in-house avatar): all nine characters have a portrait drawn in code
 *   (services/interview/avatar/internal/looks.js), so every roster id is available.
 * - 'null' (avatar switched off): nothing is available, and it says so.
 * - anything else / omitted (Simli): the original behaviour, unchanged.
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

  const envVar = CHARACTER_FACE_ID_ENV[characterId]
  if (!envVar) return { characterId, available: false, faceId: null, reason: 'asset_not_yet_created' }

  const faceId = env?.[envVar]
  if (!faceId) return { characterId, available: false, faceId: null, reason: 'face_id_not_configured' }

  return { characterId, available: true, faceId }
}
