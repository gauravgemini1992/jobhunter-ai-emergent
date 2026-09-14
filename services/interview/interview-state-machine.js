// Interview Intelligence Rebuild (Part C, Sept 2026) — Interview Turn State
// Machine. Governing spec's explicit state list, verbatim: INTRO -> READY ->
// QUESTION_PRESENTED -> ANSWERING -> ANSWER_CAPTURED -> PROCESSING ->
// ANSWER_ANALYZED -> FOLLOW_UP_DECISION -> (FOLLOW_UP or
// NEXT_PRIMARY_QUESTION) -> ... -> COMPLETION -> RESULTS. Required to
// "survive refresh/reconnect" and "never get stuck."
//
// This is a TURN-level state machine — it tracks where a candidate is
// within one question/answer cycle. It is layered ON TOP OF, and does not
// replace, the existing coarse session-level SESSION_STATES in
// services/interview/config.js ('created'|'in_progress'|'paused'|
// 'completed'|'abandoned'), which still describes the overall session
// lifecycle (e.g. "paused" spans many turn-states underneath it).
//
// DESIGN NOTEs on satisfying "survive refresh/reconnect" and "never get
// stuck" concretely:
//   - transition() NEVER throws. Every call returns { ok, state, ...}; an
//     illegal transition is reported, not thrown, so a caller (a route
//     handler, a UI effect) can always safely call this without a
//     try/catch and always gets a valid state back.
//   - resumeInterviewTurnState() takes whatever was actually persisted
//     (which might be perfectly fine, might be a bare string, or might be
//     missing/corrupted after a crash mid-write) and ALWAYS returns a valid,
//     non-terminal, resumable turn-state — recovering to a known-safe
//     default rather than ever leaving the caller with nothing to render.
//   - a universal 'reconnect' event is valid from every state and is a
//     pure no-op (re-enters the SAME state) — a client that reconnects
//     mid-turn does not need special-case handling per state.
//   - a universal 'end_early' event is valid from every non-terminal state
//     and always reaches COMPLETION — there is exactly one exit path, from
//     anywhere, matching the existing endEarly() UI behavior (see the
//     Phase F.1 plan's call-site analysis in app/(dashboard)/interview/page.jsx).
//
// Zero `@/`-aliased imports, zero AI calls, pure and synchronous —
// smoke-testable with plain `node`
// (scripts/smoke-test-interview-state-machine.mjs).

export const INTERVIEW_TURN_STATES = [
  'INTRO', 'READY', 'QUESTION_PRESENTED', 'ANSWERING', 'ANSWER_CAPTURED',
  'PROCESSING', 'ANSWER_ANALYZED', 'FOLLOW_UP_DECISION', 'COMPLETION', 'RESULTS',
]

export const TERMINAL_STATES = new Set(['RESULTS'])

export const RECOVERABLE_FALLBACK_STATE = 'READY'

// event -> { from: [states this event is legal from], to: target state, questionSource?: stamped into meta when this event fires }
// FOLLOW_UP_DECISION's two branches ("FOLLOW_UP or NEXT_PRIMARY_QUESTION" in
// the governing spec) are modeled as two distinct events that both land on
// QUESTION_PRESENTED — the state enum stays exactly what the spec lists,
// while `questionSource` in the resulting history entry (and returned from
// transition()) tells the caller which branch was actually taken.
const TRANSITION_TABLE = {
  start: { from: ['INTRO'], to: 'READY' },
  present_question: { from: ['READY'], to: 'QUESTION_PRESENTED', questionSource: 'primary' },
  ask_follow_up: { from: ['FOLLOW_UP_DECISION'], to: 'QUESTION_PRESENTED', questionSource: 'follow_up' },
  ask_next_question: { from: ['FOLLOW_UP_DECISION'], to: 'QUESTION_PRESENTED', questionSource: 'primary' },
  begin_answering: { from: ['QUESTION_PRESENTED'], to: 'ANSWERING' },
  capture_answer: { from: ['ANSWERING'], to: 'ANSWER_CAPTURED' },
  start_processing: { from: ['ANSWER_CAPTURED'], to: 'PROCESSING' },
  analysis_complete: { from: ['PROCESSING'], to: 'ANSWER_ANALYZED' },
  decide_follow_up: { from: ['ANSWER_ANALYZED'], to: 'FOLLOW_UP_DECISION' },
  complete: { from: ['FOLLOW_UP_DECISION'], to: 'COMPLETION' },
  show_results: { from: ['COMPLETION'], to: 'RESULTS' },
}

const STATE_DESCRIPTIONS = {
  INTRO: 'Getting started',
  READY: 'Ready to begin',
  QUESTION_PRESENTED: 'Question presented',
  ANSWERING: 'Answering',
  ANSWER_CAPTURED: 'Answer captured',
  PROCESSING: 'Reviewing your answer',
  ANSWER_ANALYZED: 'Answer reviewed',
  FOLLOW_UP_DECISION: 'Deciding the next question',
  COMPLETION: 'Wrapping up',
  RESULTS: 'Results ready',
}

export function isValidState(state) { return INTERVIEW_TURN_STATES.includes(state) }
export function isTerminal(state) { return TERMINAL_STATES.has(state) }

// Deliberately vague, non-technical labels — never mentions a score,
// competency, or evaluation internal, matching the governing spec's UX
// requirement ("clear progress without leaking scoring internals").
export function describeState(state) { return STATE_DESCRIPTIONS[state] || 'In progress' }

export function createInterviewTurnState() {
  const now = new Date().toISOString()
  return { state: 'INTRO', history: [{ state: 'INTRO', enteredAt: now }], updatedAt: now }
}

function appendHistory(turnState, enteredState, meta) {
  const entry = { state: enteredState, enteredAt: new Date().toISOString(), ...meta }
  // Capped defensively so a very long-lived (paused-and-resumed-many-times)
  // session can never grow this array without bound.
  const history = [...(turnState.history || []), entry].slice(-300)
  return { ...turnState, state: enteredState, history, updatedAt: entry.enteredAt }
}

// Dry-run check — never mutates, useful for a UI to decide whether to show
// an action as available before actually calling transition().
export function canTransition(state, event) {
  if (event === 'reconnect') return isValidState(state)
  if (event === 'end_early') return isValidState(state) && !isTerminal(state)
  const def = TRANSITION_TABLE[event]
  return !!def && def.from.includes(state)
}

/**
 * The one function that actually advances (or safely refuses to advance)
 * the state machine. NEVER throws — every outcome, including an illegal
 * transition, comes back as a normal return value so callers never need a
 * try/catch around this to keep the interview moving.
 *
 * @param {object} turnState - as returned by createInterviewTurnState() / a previous transition() / resumeInterviewTurnState()
 * @param {string} event - one of the TRANSITION_TABLE keys, or the universal 'reconnect'/'end_early'
 * @param {object} [meta] - arbitrary caller metadata merged into the resulting history entry (e.g. { questionId })
 * @returns {{ok: boolean, state: object, error?: string, detail?: string, questionSource?: string}}
 */
export function transition(turnState, event, meta = {}) {
  const current = turnState?.state
  if (!isValidState(current)) {
    return { ok: false, error: 'invalid-current-state', state: resumeInterviewTurnState(turnState) }
  }

  if (event === 'reconnect') {
    return { ok: true, state: appendHistory(turnState, current, { event: 'reconnect', ...meta }) }
  }
  if (event === 'end_early') {
    if (isTerminal(current)) return { ok: false, error: 'already-terminal', state: turnState }
    return { ok: true, state: appendHistory(turnState, 'COMPLETION', { event: 'end_early', from: current, ...meta }) }
  }

  const def = TRANSITION_TABLE[event]
  if (!def) return { ok: false, error: 'unknown-event', state: turnState, detail: `no such event: ${event}` }
  if (!def.from.includes(current)) return { ok: false, error: 'illegal-transition', state: turnState, detail: `cannot "${event}" from ${current}` }

  const historyMeta = { event, ...(def.questionSource ? { questionSource: def.questionSource } : {}), ...meta }
  const nextState = appendHistory(turnState, def.to, historyMeta)
  return { ok: true, state: nextState, ...(def.questionSource ? { questionSource: def.questionSource } : {}) }
}

/**
 * Reconstructs a safe, resumable turn-state from whatever was actually
 * persisted — a well-formed turn-state object, a bare state-name string
 * (a minimal persistence shape some callers may choose), or something
 * missing/corrupted after an interrupted write. ALWAYS returns a valid,
 * non-throwing turn-state — this is what makes "survive refresh/reconnect"
 * and "never get stuck" true even in the worst case.
 */
export function resumeInterviewTurnState(persisted) {
  if (persisted && typeof persisted === 'object' && isValidState(persisted.state)) {
    return { state: persisted.state, history: Array.isArray(persisted.history) ? persisted.history : [], updatedAt: persisted.updatedAt || new Date().toISOString() }
  }
  if (typeof persisted === 'string' && isValidState(persisted)) {
    const now = new Date().toISOString()
    return { state: persisted, history: [{ state: persisted, enteredAt: now, event: 'resumed_from_string' }], updatedAt: now }
  }
  const now = new Date().toISOString()
  return {
    state: RECOVERABLE_FALLBACK_STATE,
    history: [{ state: RECOVERABLE_FALLBACK_STATE, enteredAt: now, event: 'recovered_from_invalid_state', recovered: true }],
    updatedAt: now,
  }
}
