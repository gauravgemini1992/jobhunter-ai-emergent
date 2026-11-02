// How each interviewer SOUNDS when a photoreal (video) avatar speaks: which voice, and how it is
// delivered at this moment of the interview. Presentation only, like everything in this folder: it
// reads who the interviewer is and how the last answer went, it never decides what is asked and
// nothing here is ever read by the scoring engine.
//
// Why this matters. A video avatar's mouth is driven by the audio, and the avatar service itself has no
// "look concerned" or "smile" control (Simli's docs list playing animations on command as "coming
// soon"). So the warmth a candidate perceives has to be in the voice. gpt-4o-mini-tts accepts a short
// `instructions` text for delivery, and that is what this file writes: a stable personality per
// interviewer (from the roster's own communication style) plus a tone for the moment:
//
//   opening       welcoming and relaxed
//   after_strong  genuinely appreciative, a little brighter
//   after_weak    gentle, patient, reassuring (never disappointed)
//   steady        attentive and curious
//   closing       the goodbye: warm and unhurried, never announcing a result
//   ack           the quick "mm-hm, thank you" said the moment an answer ends
//
// (There used to be a seventh moment, "give me just a moment", for when the next question was slow. The interviewer does not
// ask the candidate to wait any more, so the moment and its tone are gone.)
//
// CLARITY. The lips follow the voice, so a voice that is hard to make out is a face that looks out of sync. Every line is
// therefore asked to be delivered with crisp consonants, full word endings and an even level, at a steady 150 to 160 words a
// minute (CLARITY_LINE). gpt-4o-mini-tts has no speed or sample-rate switch we control from here (the speech step passes the
// text, the voice and these instructions), so the instructions are how pace and diction are asked for.
//
// OPERATOR SWITCHES (all optional; unset means exactly the behaviour described above and below):
//   INTERVIEW_TTS_VOICE_MAP      JSON such as {"1":"marin","3":"cedar"}: another OpenAI voice for individual interviewers
//   INTERVIEW_TTS_VOICE          the voice for an interviewer who has none in the roster (default alloy)
//   INTERVIEW_TTS_INSTRUCTIONS   a sentence or two of extra delivery guidance, added to every line ("Speak slightly slower.")
//   INTERVIEW_TTS_MODEL          read by the OpenAI provider (default gpt-4o-mini-tts)
//
// The moment comes from the previous answer's verdict, which is already stored on the session, so no
// extra AI call is made. It mirrors interviewer-persona.js's rule that a weak answer is met with
// support, never with a cold or sceptical delivery.
import { getCharacterById, suggestExpression } from '../interviewer-persona.js'

// One OpenAI voice per interviewer, chosen to match each roster entry's presented gender and manner.
// Only long-standing voice names are used so every account and model accepts them. Two interviewers of
// the same gender never share a voice.
export const AVATAR_VOICES = Object.freeze({
  1: 'coral',   // Amara  - warm, conversational
  2: 'echo',    // Rajiv  - measured, precise
  3: 'sage',    // Yuki   - calm, structured
  4: 'onyx',    // Peter  - relaxed, encouraging, the most mature voice
  5: 'nova',    // Camila - direct, efficient
  6: 'verse',   // Jamal  - energetic, approachable
  7: 'shimmer', // Leila  - formal, rigorous
  8: 'ash',     // Daniel - thoughtful, curious
  9: 'alloy',   // Susan  - polished, even-handed
})

export const FALLBACK_VOICE = 'alloy'

const VOICE_NAME = /^[a-z][a-z0-9_-]{1,31}$/i

/**
 * INTERVIEW_TTS_VOICE_MAP as a plain { characterId: voice } object. Anything that is not a JSON object of whole-number
 * interviewer ids and plain voice names is ignored, entry by entry, so a typo in the setting can never take the interviewer's
 * voice away: it just does nothing. (A well-formed name that OpenAI does not know makes the speech call fail visibly, and the
 * question is then shown as text; see docs/interview-realism.md.)
 * @returns {Record<string, string>}
 */
export function voiceMapFromEnv(env = process.env) {
  const raw = typeof env?.INTERVIEW_TTS_VOICE_MAP === 'string' ? env.INTERVIEW_TTS_VOICE_MAP.trim() : ''
  if (!raw) return {}
  let parsed
  try { parsed = JSON.parse(raw) } catch { return {} }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out = {}
  for (const [id, voice] of Object.entries(parsed)) {
    if (/^[1-9]\d{0,3}$/.test(id) && typeof voice === 'string' && VOICE_NAME.test(voice.trim())) out[id] = voice.trim().toLowerCase()
  }
  return out
}

/**
 * INTERVIEW_TTS_INSTRUCTIONS: extra delivery guidance the operator adds to every line. Plain text only, one line, at most 300
 * characters; '' when unset. It is added before the closing "say exactly the words given" line, which always stays last.
 */
export function extraInstructionsFromEnv(env = process.env) {
  const raw = typeof env?.INTERVIEW_TTS_INSTRUCTIONS === 'string' ? env.INTERVIEW_TTS_INSTRUCTIONS : ''
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
}

/** @param {number} characterId */
export function voiceForCharacter(characterId, env = process.env) {
  return voiceMapFromEnv(env)[characterId] || AVATAR_VOICES[characterId] || String(env?.INTERVIEW_TTS_VOICE || '').trim() || FALLBACK_VOICE
}

const MOMENT_TONE = Object.freeze({
  opening: 'Tone: welcoming and relaxed, with a smile in the voice. Put the candidate at ease.',
  after_strong: 'Tone: genuinely appreciative and a little brighter than usual, as if pleased by what you just heard, then curious about what comes next.',
  after_weak: 'Tone: gentle, patient and reassuring. Slow down slightly and invite the candidate to think. Never sound disappointed or critical.',
  steady: 'Tone: attentive, warm and curious.',
  closing: 'Tone: warm, appreciative and unhurried, like someone wrapping up a good conversation. Never sound like you are announcing a result.',
  ack: 'Tone: a light, quiet, natural acknowledgement, like a nod while someone finishes a thought. Relaxed and warm, spoken softly and briefly. Never enthusiastic, and never sounding as if you are judging what was said.',
})

/** How every line is spoken, whatever the moment: easy to follow, which is also what makes the lips easy to follow. */
export const CLARITY_LINE = 'Diction: clear and easy to follow, with crisp consonants, full word endings and an even volume; a steady 150 to 160 words a minute, neither rushed nor dragging.'

/** The persona-file expression each moment corresponds to (single source of truth for the names). */
export function expressionForMoment(moment) {
  if (moment === 'after_strong') return suggestExpression({ kind: 'answer_strong' })
  if (moment === 'after_weak') return suggestExpression({ kind: 'answer_weak' })
  if (moment === 'opening') return 'ENGAGED'
  if (moment === 'closing') return suggestExpression({ kind: 'conversation_ending' })
  return suggestExpression({ kind: 'interviewer_speaking' })
}

/**
 * Which moment of the interview this is, from the stored session. (The goodbye, 'closing', is never read off a
 * session: the caller asks for it by name when the interview has ended.)
 * @param {{ answers?: Array<{ evaluation?: { verdict?: string, overall_score?: number } }> } | null | undefined} session
 * @returns {'opening' | 'after_strong' | 'after_weak' | 'steady'}
 */
export function momentForSession(session) {
  const answers = Array.isArray(session?.answers) ? session.answers : []
  if (answers.length === 0) return 'opening'
  const ev = answers[answers.length - 1]?.evaluation
  const verdict = String(ev?.verdict || '').toLowerCase()
  if (verdict === 'excellent' || verdict === 'strong') return 'after_strong'
  if (verdict === 'weak' || verdict === 'needs_improvement') return 'after_weak'
  const score = Number(ev?.overall_score)
  if (Number.isFinite(score)) {
    if (score >= 75) return 'after_strong'
    if (score < 50) return 'after_weak'
  }
  return 'steady'
}

function personalityLine(character) {
  const style = String(character?.personality?.baseCommunicationStyle || '').replace(/\s+[—–-]\s+/g, ': ').trim()
  return style ? `Personality: ${style}.` : ''
}

function warmthLine(warmth) {
  const w = Number(warmth)
  if (!Number.isFinite(w)) return ''
  if (w >= 4) return 'Warmth: high; friendly and encouraging without gushing.'
  if (w <= 2) return 'Warmth: composed and professional; polite rather than effusive.'
  return ''
}

/**
 * @param {{ characterId: number, moment?: string, warmth?: number }} p
 * @returns {{ voice: string, instructions: string, expression: string, moment: string }}
 */
export function speechInstructions({ characterId, moment = 'steady', warmth } = {}, env = process.env) {
  const character = getCharacterById(characterId)
  const m = Object.prototype.hasOwnProperty.call(MOMENT_TONE, moment) ? moment : 'steady'
  const lines = [
    'Voice affect: a real, composed human interviewer on a live video call, never an announcer or a voice assistant.',
    personalityLine(character),
    warmthLine(warmth),
    MOMENT_TONE[m],
    'Pacing: natural, unhurried conversation with short pauses at commas and between sentences.',
    CLARITY_LINE,
    extraInstructionsFromEnv(env),
    'Say exactly the words given; do not add, skip or read out punctuation.',
  ].filter(Boolean)
  return { voice: voiceForCharacter(characterId, env), instructions: lines.join(' '), expression: expressionForMoment(m), moment: m }
}

/**
 * Everything the speech step needs for one spoken line of this session.
 * @param {{ persona?: { character?: { id?: number }, warmth?: number }, answers?: Array<unknown> } | null | undefined} session
 */
export function avatarSpeechDelivery(session) {
  const characterId = session?.persona?.character?.id
  return speechInstructions({ characterId, moment: momentForSession(session), warmth: session?.persona?.warmth })
}
