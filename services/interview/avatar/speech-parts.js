// Cutting one spoken line into a few short parts, so the interviewer can start talking sooner.
//
// Making speech takes about half a second plus a little for every word, and a whole question (or the greeting and the
// first question together) used to be made in one piece before a single sound could be played: two to four seconds of
// silence after the candidate stopped talking. If the first part is short, the interviewer starts after about a second,
// and the rest is made while the first part is being said.
//
// Cut at the ends of sentences, because a voice finishes a sentence in a natural way, and only when a single sentence is
// too long on its own, at a comma. The first part is kept short on purpose; the others can be longer, because they are
// made while something else is playing. The text is only ever cut, never changed: the parts, joined with a space, are the
// original words.
//
// Pure function, no imports beyond one helper: tested in plain node (tests/interview/speech-parts.mjs).
import { sentencesOf } from '../text-utils.js'

export const FIRST_PART_MAX_CHARS = 110
export const LATER_PART_MAX_CHARS = 280
export const MAX_SPEECH_PARTS = 5
const MIN_TAIL_CHARS = 30
const MAX_FIRST_SHARE = 0.7

const BREAK_MARKS = [', ', '; ', ': ', ' — ', ' – ', ' - ']
// A piece may run a little past the limit when that lets it end on a comma: "...turned out to be wrong," is a far
// better place to pause than "...the data you were" (a voice that stops mid-phrase sounds broken).
const SOFT_OVERFLOW = 1.35

/** Breaks one over-long sentence at commas (or, failing that, at a space) into pieces of about `max` characters or less. */
function breakLongSentence(sentence, max) {
  const pieces = []
  let rest = sentence.trim()
  const minPiece = Math.floor(max * 0.4)
  while (rest.length > max) {
    const hard = rest.slice(0, max + 1)
    const soft = rest.slice(0, Math.floor(max * SOFT_OVERFLOW) + 1)
    let cut = -1
    // 1. the last mark inside the limit (but not so early that the piece is tiny)
    for (const mark of BREAK_MARKS) {
      const at = hard.lastIndexOf(mark)
      if (at >= minPiece && at + mark.trimEnd().length > cut) cut = at + mark.trimEnd().length
    }
    // 2. none: the first mark a little past the limit
    if (cut < 0) {
      for (const mark of BREAK_MARKS) {
        const at = soft.indexOf(mark, max)
        if (at >= 0 && (cut < 0 || at + mark.trimEnd().length < cut)) cut = at + mark.trimEnd().length
      }
    }
    // 3. none: the last space inside the limit
    if (cut < 0) cut = hard.lastIndexOf(' ')
    // 4. one huge word: cut it where it stands rather than loop forever
    if (cut < minPiece) cut = max
    pieces.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) pieces.push(rest)
  return pieces
}

/**
 * @param {string} text what the interviewer says
 * @param {{ firstMax?: number, laterMax?: number, maxParts?: number }} [options]
 * @returns {string[]} one to `maxParts` pieces; [] when there is nothing to say
 */
export function splitSpeech(text, { firstMax = FIRST_PART_MAX_CHARS, laterMax = LATER_PART_MAX_CHARS, maxParts = MAX_SPEECH_PARTS } = {}) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const first = Math.max(20, Math.floor(Number(firstMax)) || FIRST_PART_MAX_CHARS)
  const later = Math.max(first, Math.floor(Number(laterMax)) || LATER_PART_MAX_CHARS)
  const limitParts = Math.max(1, Math.floor(Number(maxParts)) || MAX_SPEECH_PARTS)

  // Units: whole sentences, with any sentence that is too long for even a later part broken at commas.
  const units = []
  for (const sentence of sentencesOf(clean)) {
    if (sentence.length > later) units.push(...breakLongSentence(sentence, later))
    else units.push(sentence)
  }
  // The very first unit may itself be longer than the short first part: break it so the interviewer starts quickly.
  if (units.length && units[0].length > first) {
    const [head, ...tail] = breakLongSentence(units[0], first)
    units.splice(0, 1, head, ...tail)
  }

  const parts = []
  let current = ''
  for (const unit of units) {
    const limit = parts.length === 0 ? first : later
    if (!current) { current = unit; continue }
    if (`${current} ${unit}`.length <= limit) current = `${current} ${unit}`
    else { parts.push(current); current = unit }
  }
  if (current) parts.push(current)

  // Too many pieces: the last ones are joined, so the number of requests for one line stays small.
  while (parts.length > limitParts) {
    const last = parts.pop()
    parts[parts.length - 1] = `${parts[parts.length - 1]} ${last}`
  }
  // A tiny last piece ("and what you did about it.") is not worth a request of its own, and said on its own it sounds odd.
  while (parts.length > 1 && parts[parts.length - 1].length < MIN_TAIL_CHARS) {
    const last = parts.pop()
    parts[parts.length - 1] = `${parts[parts.length - 1]} ${last}`
  }
  // Two pieces help only when the first one is clearly shorter than the whole: otherwise the saving is a few tenths of a
  // second and the join is audible, so the line is made in one piece.
  if (parts.length === 2 && parts[0].length > clean.length * MAX_FIRST_SHARE) return [clean]
  return parts
}
