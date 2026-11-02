// The clock of one turn of a video interview, and the report the page sends when the next question is first heard. Plain
// functions, no React and no browser globals (tested in plain node: tests/interview/turn-report.mjs).
//
// A turn starts when the candidate's last word is followed by enough silence for the page to decide the answer is over; the
// page sends the answer at that moment (`sentAt`), the interviewer says a short acknowledgement (`ackAt`, the first sound of
// it), the server replies (`fetchMs` later), and the next question begins (`questionAt`, the first sound of it). Everything is
// kept as plain numbers on the same clock (performance.now()), so the report is a few subtractions.
//
// What the report holds is numbers and a few fixed words, nothing the candidate said or was asked: the server cleans it again
// (services/interview/avatar/avatar-problem.js, avatarTurnFields) and writes it as `[turn-latency] page`.

const finite = (v) => typeof v === 'number' && Number.isFinite(v)
const wordCount = (text) => (typeof text === 'string' ? text.trim().split(/\s+/).filter(Boolean).length : 0)

// A turn whose next question has not begun within this long is not timed. The question may never come (the interviewer was muted, the
// speech failed and the question is on the screen as text), and when it is spoken much later it must not be reported as the reply to
// that answer, with minutes of "waiting".
export const TURN_MARKS_MAX_AGE_MS = 60_000

/**
 * True when the marks are too old to mean anything. Junk is never "expired".
 * @param {object|null|undefined} marks
 * @param {number} now performance.now()
 */
export function turnMarksExpired(marks, now) {
  return !!marks && finite(marks.sentAt) && finite(now) && now - marks.sentAt > TURN_MARKS_MAX_AGE_MS
}

/**
 * Starts the clock for a turn.
 * @param {{ sessionId: string, answer: string, sentAt: number, eotMs?: number, end?: string, ack?: string }} p
 */
export function startTurnMarks({ sessionId, answer, sentAt, eotMs, end, ack } = {}) {
  return {
    sessionId, sentAt, eotMs: finite(eotMs) ? Math.max(0, eotMs) : undefined, end: typeof end === 'string' ? end : undefined,
    words: wordCount(answer), ack: typeof ack === 'string' ? ack : 'none', ackAt: null, questionAt: null, fetchMs: null,
  }
}

/**
 * Notes the first sound of a line (the hook says "this line has begun to be spoken"). Returns true when this was the first
 * sound of the NEXT QUESTION, which is the moment to send the report.
 * A question said again on request (`repeat`) is never the next question.
 * @param {object|null} marks
 * @param {{ kind?: string, at?: number, repeat?: boolean }} info
 */
export function noteSpeechStart(marks, info) {
  if (!marks || !info || !finite(info.at)) return false
  if (info.repeat === true) return false
  if (info.kind === 'ack') { if (marks.ackAt == null) marks.ackAt = info.at; return false }
  if (info.kind === 'question' && marks.questionAt == null) { marks.questionAt = info.at; return true }
  return false
}

/** Notes how long the server took to reply. */
export function noteFetched(marks, now) {
  if (marks && finite(now) && finite(marks.sentAt)) marks.fetchMs = Math.max(0, now - marks.sentAt)
}

/**
 * The report for a finished turn (the next question has begun to be spoken), or null when there is nothing to report.
 * Fields that could not be measured are left out.
 * @param {object|null} marks
 */
export function turnReport(marks) {
  if (!marks || !finite(marks.sentAt) || !finite(marks.questionAt)) return null
  const since = (at) => (finite(at) ? Math.max(0, Math.round(at - marks.sentAt)) : undefined)
  const out = {
    eot_ms: finite(marks.eotMs) ? Math.round(marks.eotMs) : undefined,
    ack_ms: since(marks.ackAt),
    fetch_ms: finite(marks.fetchMs) ? Math.round(marks.fetchMs) : undefined,
    question_ms: since(marks.questionAt),
    answer_words: marks.words,
    ack: marks.ackAt == null ? 'none' : marks.ack || 'default',
    end: marks.end,
  }
  if (finite(out.eot_ms) && finite(out.question_ms)) out.total_ms = out.eot_ms + out.question_ms
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined))
}
