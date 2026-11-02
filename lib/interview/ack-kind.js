// Which acknowledgement the interviewer says the moment an answer ends: a plain one, a longer thanks for a long answer, or a
// kind one when the candidate said they are not sure. Plain function, no React and no browser globals (tested in plain node:
// tests/interview/ack-kind.mjs); the page calls it with what the candidate has said so far, both while they talk (so the right
// line can be fetched ahead of time) and when the answer is sent.
//
// It reads the SHAPE of the answer only, never whether it was good. That is deliberate: an acknowledgement that varied with
// quality would be praise or a verdict, and the interviewer says neither while the answer is still being scored. The kind
// goes to the server as one of three fixed words; the server picks the line (services/interview/opening.js).
export const ACK_LONG_WORDS = 45          // about twenty seconds of speech
// An answer is "unsure" only when the hedge IS the answer. A candidate who says they cannot recall one detail and then gives a good
// answer must get the plain acknowledgement: the kind line ("That's okay, thanks for being upfront") said after a real answer would
// sound like a verdict on it. So all of these hold:
export const ACK_UNSURE_MAX_WORDS = 22        // the whole answer is short
export const ACK_UNSURE_MAX_LEAD_WORDS = 3    // the hedge opens it: at most this many words (a filler such as "um, honestly") come before
export const ACK_UNSURE_MAX_OTHER_WORDS = 6   // and it is most of it: at most this many words besides the hedge itself
export const ACK_ATTEMPT_MIN_WORDS = 3        // and it is not followed by "but ..." and an attempt of at least this many words

// Speech recognisers and phones write curly apostrophes; the patterns below are written with straight ones.
const normalise = (text) => text.toLowerCase().replace(/[‘’ʼ`´]/g, "'").replace(/\s+/g, ' ').trim()
const wordList = (text) => text.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w))
const countWords = (text) => wordList(text).length
// Words that carry nothing of the answer: "Um, honestly, I have no idea" is a hedge and nothing else. They do not count against
// "the hedge opens the answer" or "the hedge is most of it".
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'er', 'hmm', 'hm', 'well', 'so', 'okay', 'ok', 'yeah', 'honestly', 'sorry', 'actually', 'frankly', 'basically'])
const countMeaningful = (text) => wordList(text).filter((w) => !FILLERS.has(w.replace(/[^\p{L}\p{N}']/gu, ''))).length
const CONTRAST = /\b(?:but|however|although|though|yet)\b/

const UNSURE = [
  /\bi (?:really |just )?(?:do not|don't|dont) (?:really )?know\b/,
  /\b(?:i'm|i am|im) (?:really |honestly |quite |entirely |completely |totally |very )?not (?:really |entirely |completely |totally |very )?(?:sure|certain)\b/,
  /^(?:honestly,? |um,? |uh,? )?not (?:really )?sure\b/,
  /\bno idea\b/,
  /\b(?:i have not|i haven't|i havent|i never|i have never|i've never|ive never) (?:really |actually )?(?:done|worked|used|had|handled|dealt|faced|come across|encountered|tried|touched)\b/,
  /\bi can(?:not|'t|t) (?:really )?(?:remember|recall|think of)\b/,
  /\bi(?:'m| am|m) not (?:really )?(?:familiar|aware)\b/,
  /\bno (?:real |direct |hands-on |practical |prior )?experience\b/,
  /\bi (?:do not|don't|dont) (?:really )?(?:have (?:an? |any )?(?:example|experience)|remember|recall)\b/,
  /^(?:um,? |uh,? |okay,? |sorry,? )?(?:pass|skip)\b/,
  /\b(?:skip|pass on) (?:this|that|it)\b/,
  /\bcan we (?:skip|pass)\b/,
]

/** True when the answer IS "I'm not sure": a hedge that opens a short answer, is most of it, and is not followed by an attempt. */
function isUnsure(text, words) {
  if (words > ACK_UNSURE_MAX_WORDS) return false
  for (const re of UNSURE) {
    const match = re.exec(text)
    if (!match) continue
    const before = countMeaningful(text.slice(0, match.index))
    const rest = text.slice(match.index + match[0].length)
    if (before > ACK_UNSURE_MAX_LEAD_WORDS) continue                                  // a real statement came first
    if (before + countMeaningful(rest) > ACK_UNSURE_MAX_OTHER_WORDS) continue         // the hedge is a small part of the answer
    const contrast = CONTRAST.exec(rest)
    if (contrast && countMeaningful(rest.slice(contrast.index + contrast[0].length)) >= ACK_ATTEMPT_MIN_WORDS) continue   // "I'm not sure, but ..." and then an attempt
    return true
  }
  return false
}

/**
 * @param {unknown} answer what the candidate has said so far (anything else counts as nothing)
 * @returns {'default'|'long'|'unsure'}
 */
export function ackKindFor(answer) {
  let text = ''
  try { text = typeof answer === 'string' ? normalise(answer.slice(0, 20000)) : '' } catch { text = '' }
  if (!text) return 'default'
  const words = countWords(text)
  if (words >= ACK_LONG_WORDS) return 'long'
  if (isUnsure(text, words)) return 'unsure'
  return 'default'
}
