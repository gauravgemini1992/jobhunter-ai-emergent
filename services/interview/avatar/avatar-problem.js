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
