// How the interviewer shows up on a call, as far as that can be shown HONESTLY. Plain functions, no React, no browser
// globals (tested in plain node: tests/interview/presence.mjs).
//
// What this does NOT do, on purpose: it does not move the interviewer's eyes, head or hands. The picture service (Simli)
// gives the client no gaze, nod or idle-action control (simli-client 3.0.1; see docs/interview-realism.md, section 5), and
// we do not fake a person with a canned loop or a made-up "looking at notes" overlay. The candidate is told, before the
// call starts, that it is an AI-led interview (the welcome screen, which stays as it is); the call itself, as on any video call,
// shows a name and a role and says nothing more about what is behind the picture.
//
// What it does do:
//   interviewerIdentity()  the name and the role label the call shows ("Amara O." and "Interviewer")
//   presenceMark()         the quiet mark for each moment of the turn: speaking, listening, noting the answer, paused. A pen
//                          while the answer is being noted; never a spinner, never a request to wait.
//   mayAcknowledge()       when the interviewer may say "Mm-hm, thank you" at the end of an answer: only to an answer that has
//                          ended (the microphone and the recogniser no longer hear the candidate), never while the interviewer
//                          is in the middle of a line of its own, never muted, once per question
//   candidateStillSpeaking()  the microphone-and-recogniser check that stands behind "never over the candidate"
//   ackBeatMs()            the beat between that acknowledgement and the next thing the interviewer says. A little different
//                          each time (250 to 400 ms), the way a person's timing is, and the same for the same seed.
//   openingSettleMs()      the beat before the greeting: the picture is on the screen first and the interviewer starts to speak a moment
//                          later, the way a person who has just joined a call looks up before they say hello (700 ms; the first
//                          question of an interview only, because that is the one that carries the greeting)
//   There is deliberately no function for filling a silence with words: the interviewer says an acknowledgement when an
//   answer ends and then the next question, and nothing in between ("give me a moment" is what made it feel like a queue).

/**
 * The role label on the call: what the person on the screen does in this call. Plain and true; no human job title ("Senior
 * Recruiter") is invented for the interviewer. (That the interview is AI-led is told to the candidate before the call starts.)
 */
export const ROLE_LABEL = 'Interviewer'
export const ACK_BEAT_MIN_MS = 250
export const ACK_BEAT_MAX_MS = 400
export const OPENING_SETTLE_MS = 700

const clean = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/**
 * @param {unknown} name  the interviewer's name as the session gives it (may be empty)
 * @returns {{ name: string, role: string, display: string }}  `name` is '' when there is none: the call then shows the role alone
 */
export function interviewerIdentity(name) {
  const n = clean(name, 60)
  return { name: n, role: ROLE_LABEL, display: n ? `${n} · ${ROLE_LABEL}` : ROLE_LABEL }
}

/**
 * The quiet mark for the current moment of the turn, from a conversationStatus() result.
 *   speaking   the interviewer is asking or answering
 *   listening  the candidate's turn (the microphone is open)
 *   noting     the answer has been heard and is being noted before the next question
 *   paused     the interview is paused
 *   idle       anything else (getting ready, typing, trouble with the microphone)
 * `animated` is true only for the two live states (speaking, listening): the noting mark is still, a pen and three words.
 * @param {{ indicator?: string }|null|undefined} status
 * @returns {{ kind: 'speaking'|'listening'|'noting'|'paused'|'idle', animated: boolean }}
 */
export function presenceMark(status) {
  const indicator = status && typeof status === 'object' ? status.indicator : undefined
  switch (indicator) {
    case 'speaking': return { kind: 'speaking', animated: true }
    case 'listening': return { kind: 'listening', animated: true }
    case 'noting': return { kind: 'noting', animated: false }
    case 'paused': return { kind: 'paused', animated: false }
    case 'thinking': return { kind: 'noting', animated: false }   // (a status written before the pen replaced the dots reads the same)
    default: return { kind: 'idle', animated: false }
  }
}

/**
 * May the interviewer say its short acknowledgement now? Only when the answer has ended and sending it has begun, the
 * interviewer is connected and is not muted, is not in the middle of a line of its own (`interviewerBusy`: something is being
 * spoken or is waiting its turn; the picture service's own "speaking" status lags for a moment after the last word, so it is
 * not what decides that), and has not already acknowledged this question (a retried send does not say it twice). Never over the
 * candidate: `candidateSpeaking` says the microphone and the recogniser both still hear them (see `candidateStillSpeaking`).
 * @param {{ conversational?: boolean, videoMode?: boolean, avatarAvailable?: boolean, avatarStatus?: string, muted?: boolean,
 *           candidateSpeaking?: boolean, interviewerBusy?: boolean, alreadyAcknowledged?: boolean }} s
 */
export function mayAcknowledge(s) {
  const o = s && typeof s === 'object' ? s : {}
  if (o.conversational !== true || o.videoMode !== true || o.avatarAvailable !== true) return false
  if (o.muted === true || o.candidateSpeaking === true || o.interviewerBusy === true || o.alreadyAcknowledged === true) return false
  return o.avatarStatus === 'ready' || o.avatarStatus === 'speaking'
}

/**
 * Is the candidate still talking as their answer goes out? Both signals have to agree: the microphone is picking up sound AND the
 * recogniser holds words it has not finished with. Either alone is common without any speech (room noise; an interim result that a
 * recogniser leaves unfinished after the candidate has stopped), and skipping the acknowledgement on a false alarm would cost the
 * interview its quick reply in a noisy room. `micActivity` is the microphone's own 'active' | 'ready' | 'inactive'
 * (hooks/useMediaController.js: a volume signal, never a speech detector).
 * @param {{ micActivity?: string, partial?: string }} s
 */
export function candidateStillSpeaking(s) {
  const o = s && typeof s === 'object' ? s : {}
  return o.micActivity === 'active' && typeof o.partial === 'string' && o.partial.trim().length > 0
}

/**
 * The beat between the acknowledgement and what comes next, in ms: 250 to 400, different from one question to the next but
 * always the same for the same seed (so a test, and a replay of a log, see the same number).
 * @param {unknown} seed  anything that tells one question from another (its id)
 */
export function ackBeatMs(seed) {
  const text = typeof seed === 'string' || typeof seed === 'number' ? String(seed) : ''
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) }
  const span = ACK_BEAT_MAX_MS - ACK_BEAT_MIN_MS + 1
  return ACK_BEAT_MIN_MS + ((h >>> 0) % span)
}

/**
 * The beat before the greeting, in ms: OPENING_SETTLE_MS for the first question of an interview (the one that comes with the greeting),
 * nothing for any other. The interviewer is on the screen first; the hello follows a moment later instead of at the very instant the
 * picture appears, which reads as a recording that was started.
 * @param {{ firstQuestion?: boolean }} [s]
 */
export function openingSettleMs(s) {
  return s && typeof s === 'object' && s.firstQuestion === true ? OPENING_SETTLE_MS : 0
}
