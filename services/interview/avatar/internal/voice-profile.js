// Free interviewer voices -- the voice PROFILE of each of the nine interviewers.
//
// A profile says WHICH kind of voice an interviewer wants (gender, a slot that separates
// interviewers of the same gender, a pitch and a speaking rate); packages/voice/
// voice-selection.js turns it into a concrete voice on the visitor's own device. Nothing
// here costs anything -- no audio is generated or fetched.
//
// The gender follows the character's presentation in interviewer-persona.js (the one roster).
// Accent and voice are deliberately NOT derived from a character's descent: the persona
// file scrambles every personality trait across age / gender / descent on purpose, and a
// voice that "matched" a background would reintroduce exactly the stereotype that file is
// written to avoid. Pitch and pace are small, natural offsets that only exist so two
// interviewers who land on the same installed voice still sound like two people.
//
// Pure data + one lookup: no imports other than the roster, so it is safe to bundle for the
// browser and to run in plain node.
import { getCharacterById } from '../../interviewer-persona.js'

// id -> { slot, pitch, rate }. Slots are unique per gender: the five women use slots 0-4 and
// the four men 0-3, so on a device with enough voices all nine are different voices.
const TUNING = new Map([
  [1, { slot: 0, pitch: 1.0, rate: 1.0 }],
  [2, { slot: 0, pitch: 0.92, rate: 0.96 }],
  [3, { slot: 1, pitch: 1.06, rate: 0.98 }],
  [4, { slot: 1, pitch: 0.88, rate: 0.94 }],
  [5, { slot: 2, pitch: 0.98, rate: 1.06 }],
  [6, { slot: 2, pitch: 0.98, rate: 1.04 }],
  [7, { slot: 3, pitch: 0.94, rate: 0.97 }],
  [8, { slot: 3, pitch: 1.04, rate: 1.02 }],
  [9, { slot: 4, pitch: 0.93, rate: 0.95 }],
])

/** { characterId, gender: 'female'|'male', slot, pitch, rate } for interviewer 1-9, else null.
 * Only the exact integer ids of the roster are accepted ('3' is not 3). */
export function voiceProfileForCharacter(id) {
  if (!Number.isInteger(id)) return null
  const tuning = TUNING.get(id)
  const character = getCharacterById(id)
  if (!tuning || !character) return null
  return {
    characterId: id,
    gender: character.visual?.genderPresentation === 'woman' ? 'female' : 'male',
    slot: tuning.slot,
    pitch: tuning.pitch,
    rate: tuning.rate,
  }
}
