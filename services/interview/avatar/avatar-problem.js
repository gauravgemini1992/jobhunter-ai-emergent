// What the server writes to its log when the interviewer avatar does not start or breaks, whichever side
// noticed it: our own routes (the session or the speech could not be prepared) and the page, which reports
// what only a browser can see (a connection that never opened, a stream that ended).
//
// Why it exists: on 1 Nov 2026 the first real candidate got no avatar and the only trace on the server was an
// HTTP 503 line. A failure has to explain itself in the logs, within seconds, without asking anyone to open a
// browser console. The text of a report comes from the browser, so it is treated as untrusted: it is cleaned,
// anything that looks like a token or key is hidden, and it is cut short. It never carries the candidate's
// words, an answer or a question, only the stage, the error's own text and its code.
const STAGES = new Set(['session', 'connect', 'runtime', 'speech'])

/** One short line of free text that is safe to log: no control characters, token-like runs hidden, cut at `max`. */
export function cleanProblemText(value, max = 240) {
  let text
  try { text = String(value ?? '') } catch { text = '' }
  return text
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\bbearer\s+\S+/gi, 'bearer [hidden]')
    .replace(/\b(token|key|secret|authorization|password)\b(\s*[:=]\s*)\S+/gi, '$1=[hidden]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[hidden]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** An id as it appears in a URL (letters, digits, hyphen, underscore, at most 64) or undefined. Not free text: an id is long and looks like a token, so it must not go through cleanProblemText. */
export function cleanProblemId(value) {
  const text = typeof value === 'string' ? value : ''
  return /^[A-Za-z0-9_-]{1,64}$/.test(text) ? text : undefined
}

/** A short machine code ("avatar-unavailable", "budget_unknown") or undefined; anything else is dropped. */
export function cleanProblemCode(value) {
  const text = typeof value === 'string' ? value : ''
  return /^[A-Za-z0-9_.:-]{1,40}$/.test(text) ? text : undefined
}

// ---- The page's health report -----------------------------------------------------------------------------------
//
// The server can see that a picture was set up and that speech was requested, but not whether the candidate's browser
// actually played the picture and the voice: that is only known there. Once per interview (a few seconds after the
// interviewer first speaks) the page sends a handful of numbers and yes/no answers, and this keeps ONLY the known ones,
// so the log can say "the video played at 1366x768, the sound was not muted, the mouth moved" instead of guessing.
// Nothing here can carry text from the candidate: every field is a clamped number or a yes/no.
const HEALTH_NUMBERS = new Set([
  'connect_ms',        // from asking for the picture until the first picture frame was drawn
  'first_speech_ms',   // from the first frame until the first piece of speech was sent
  'video_w', 'video_h',
  'video_ready_state', 'audio_ready_state',   // the browser's own 0..4 readiness
  'video_tracks', 'audio_tracks',
  'chunks_sent', 'parts_played', 'acks_played',
  'speaking_events', 'silent_events',
  'early_events',      // how often the picture service spoke up BEFORE its first picture was drawn (it did on the first live calls)
])
const HEALTH_FLAGS = new Set([
  'video_playing',     // the picture element is playing, not paused
  'audio_paused',      // the sound element is paused (the browser may have blocked it until a tap)
  'audio_muted',
  'audio_blocked',     // the page tried to start the sound and the browser refused
  'speaking_seen',     // the picture service said the mouth was moving at least once
  'wide_picture',      // the picture is wider than tall (the 16:9 request was accepted)
  'tab_visible',
])
const HEALTH_MOMENTS = new Set(['first_speech', 'later'])
// What the interviewer said first, as one of three fixed words (never a line of text). A call whose first line is "ack" or that has none
// is a call where the greeting and the first question were not spoken.
const HEALTH_KINDS = new Set(['question', 'ack', 'closing'])

/**
 * The known fields of one health report, cleaned. Anything unknown, of the wrong type or out of range is dropped.
 * @param {{ interviewId?: unknown, health?: unknown }} [p]
 */
export function avatarHealthFields(p = {}) {
  const { interviewId, health } = p || {}
  const out = { interview: cleanProblemId(interviewId) }
  const h = health && typeof health === 'object' && !Array.isArray(health) ? health : {}
  for (const key of HEALTH_NUMBERS) {
    const v = h[key]
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.max(0, Math.min(Math.round(v), 10_000_000))
  }
  for (const key of HEALTH_FLAGS) {
    if (typeof h[key] === 'boolean') out[key] = h[key]
  }
  if (typeof h.first_kind === 'string' && HEALTH_KINDS.has(h.first_kind)) out.first_kind = h.first_kind
  out.moment = typeof h.moment === 'string' && HEALTH_MOMENTS.has(h.moment) ? h.moment : 'later'
  return out
}

// How long one turn of the conversation took, as the candidate's browser saw it: the numbers behind "it feels slow". One report
// per answer (a video interview with a live interviewer), written as `[turn-latency] page` next to the server's own
// `[turn-latency] server` line, so the two can be laid side by side. Only clamped numbers and a few fixed words: nothing the
// candidate said or was asked can be in it.
const TURN_NUMBERS = new Set([
  'eot_ms',        // how long the page waited in silence before deciding the answer was finished
  'ack_ms',        // from the answer being sent until the first sound of the acknowledgement
  'fetch_ms',      // from the answer being sent until the server's reply arrived
  'question_ms',   // from the answer being sent until the first sound of the next question
  'total_ms',      // from the candidate's last word until the first sound of the next question (eot_ms + question_ms)
  'answer_words',  // how long the answer was
])
const TURN_ACKS = new Set(['default', 'long', 'unsure', 'none'])   // which acknowledgement bank was said ('none': nothing was said)
const TURN_ENDS = new Set(['normal', 'complete', 'unfinished', 'thinking_aloud', 'long_answer'])   // why the page decided the answer was over

/**
 * The known fields of one turn-latency report, cleaned. Anything unknown, of the wrong type or out of range is dropped.
 * @param {{ interviewId?: unknown, turn?: unknown }} [p]
 */
export function avatarTurnFields(p = {}) {
  const { interviewId, turn } = p || {}
  const out = { interview: cleanProblemId(interviewId) }
  const h = turn && typeof turn === 'object' && !Array.isArray(turn) ? turn : {}
  const own = (key) => (Object.prototype.hasOwnProperty.call(h, key) ? h[key] : undefined)   // (never something inherited)
  for (const key of TURN_NUMBERS) {
    const v = own(key)
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.max(0, Math.min(Math.round(v), key === 'answer_words' ? 100_000 : 600_000))
  }
  const ack = own('ack')
  const end = own('end')
  out.ack = typeof ack === 'string' && TURN_ACKS.has(ack) ? ack : 'none'
  if (typeof end === 'string' && TURN_ENDS.has(end)) out.end = end
  return out
}

/**
 * The fields of one avatar problem as they go into a log line. Safe to call with anything.
 * @param {{ interviewId?: unknown, stage?: unknown, code?: unknown, reason?: unknown, status?: unknown, message?: unknown }} [p]
 */
export function avatarProblemFields(p = {}) {
  const { interviewId, stage, code, reason, status, message } = p || {}
  const httpStatus = Number(status)
  return {
    // (called `interview`, not `session`: the logger blanks any field called "session" as a possible login token)
    interview: cleanProblemId(interviewId),
    stage: typeof stage === 'string' && STAGES.has(stage) ? stage : 'other',
    code: cleanProblemCode(code),
    reason: cleanProblemCode(reason),
    status: Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : undefined,
    message: cleanProblemText(message),
  }
}
