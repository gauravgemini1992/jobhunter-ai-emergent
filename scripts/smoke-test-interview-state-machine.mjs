#!/usr/bin/env node
// Standalone smoke test for Part C's interview turn state machine
// (services/interview/interview-state-machine.js). No Next.js bundler,
// Mongo, or live AI keys required -- everything here is pure and
// synchronous by design. Run with:
//   node scripts/smoke-test-interview-state-machine.mjs

import {
  INTERVIEW_TURN_STATES, RECOVERABLE_FALLBACK_STATE,
  createInterviewTurnState, transition, canTransition, resumeInterviewTurnState,
  isValidState, isTerminal, describeState,
} from '../services/interview/interview-state-machine.js'

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ---- 1. Fresh state ----
let ts = createInterviewTurnState()
assert(ts.state === 'INTRO', 'a fresh turn-state starts at INTRO')
assert(ts.history.length === 1 && ts.history[0].state === 'INTRO', 'a fresh turn-state has a one-entry history')

// ---- 2. Full happy-path walk, including both FOLLOW_UP_DECISION branches ----
function step(state, event, meta) {
  const r = transition(state, event, meta)
  assert(r.ok, `"${event}" succeeds from ${state.state}`, JSON.stringify(r))
  return r.state
}
ts = step(ts, 'start')
assert(ts.state === 'READY', 'start: INTRO -> READY')
ts = step(ts, 'present_question', { questionId: 'q1' })
assert(ts.state === 'QUESTION_PRESENTED', 'present_question: READY -> QUESTION_PRESENTED')
assert(ts.history.at(-1).questionSource === 'primary', 'present_question stamps questionSource: primary')
ts = step(ts, 'begin_answering')
assert(ts.state === 'ANSWERING', 'begin_answering: QUESTION_PRESENTED -> ANSWERING')
ts = step(ts, 'capture_answer')
assert(ts.state === 'ANSWER_CAPTURED', 'capture_answer: ANSWERING -> ANSWER_CAPTURED')
ts = step(ts, 'start_processing')
assert(ts.state === 'PROCESSING', 'start_processing: ANSWER_CAPTURED -> PROCESSING')
ts = step(ts, 'analysis_complete')
assert(ts.state === 'ANSWER_ANALYZED', 'analysis_complete: PROCESSING -> ANSWER_ANALYZED')
ts = step(ts, 'decide_follow_up')
assert(ts.state === 'FOLLOW_UP_DECISION', 'decide_follow_up: ANSWER_ANALYZED -> FOLLOW_UP_DECISION')

// Branch 1: a follow-up question
const followUpResult = transition(ts, 'ask_follow_up', { questionId: 'q1-followup' })
assert(followUpResult.ok && followUpResult.state.state === 'QUESTION_PRESENTED', 'ask_follow_up: FOLLOW_UP_DECISION -> QUESTION_PRESENTED')
assert(followUpResult.questionSource === 'follow_up', 'ask_follow_up is tagged questionSource: follow_up')
assert(followUpResult.state.history.at(-1).questionSource === 'follow_up', 'the follow-up branch is distinguishable in history')

// Branch 2 (from the SAME FOLLOW_UP_DECISION state, unaffected by branch 1's dry-run above since transition() never mutates its input): the next primary competency question
const nextQResult = transition(ts, 'ask_next_question', { questionId: 'q2' })
assert(nextQResult.ok && nextQResult.state.state === 'QUESTION_PRESENTED', 'ask_next_question: FOLLOW_UP_DECISION -> QUESTION_PRESENTED')
assert(nextQResult.questionSource === 'primary', 'ask_next_question is tagged questionSource: primary')
assert(ts.state === 'FOLLOW_UP_DECISION', 'transition() never mutates the turn-state object passed in (both branches read the same original ts)')

// Continue the walk to completion via the "next question" branch, then loop the full cycle once more before finishing
ts = nextQResult.state
ts = step(ts, 'begin_answering')
ts = step(ts, 'capture_answer')
ts = step(ts, 'start_processing')
ts = step(ts, 'analysis_complete')
ts = step(ts, 'decide_follow_up')
ts = step(ts, 'complete')
assert(ts.state === 'COMPLETION', 'complete: FOLLOW_UP_DECISION -> COMPLETION')
ts = step(ts, 'show_results')
assert(ts.state === 'RESULTS', 'show_results: COMPLETION -> RESULTS')
assert(isTerminal(ts.state), 'RESULTS is a terminal state')

// ---- 3. Illegal transitions are reported, never thrown ----
const fresh = createInterviewTurnState()
const illegal = transition(fresh, 'capture_answer')
assert(illegal.ok === false && illegal.error === 'illegal-transition', 'capturing an answer from INTRO is rejected as an illegal transition, not thrown')
assert(illegal.state === fresh, 'a rejected transition returns the ORIGINAL unchanged state, never a corrupted one')

const unknownEvent = transition(fresh, 'this-event-does-not-exist')
assert(unknownEvent.ok === false && unknownEvent.error === 'unknown-event', 'an unrecognized event name is rejected gracefully, never thrown')

// ---- 4. Universal reconnect (idempotent, valid from every state) ----
for (const s of INTERVIEW_TURN_STATES) {
  const probe = { state: s, history: [{ state: s, enteredAt: new Date().toISOString() }], updatedAt: new Date().toISOString() }
  const r = transition(probe, 'reconnect')
  assert(r.ok && r.state.state === s, `reconnect is a valid no-op from ${s} (state unchanged)`)
}

// ---- 5. Universal end_early (valid from every NON-terminal state, always reaches COMPLETION) ----
for (const s of INTERVIEW_TURN_STATES) {
  const probe = { state: s, history: [{ state: s, enteredAt: new Date().toISOString() }], updatedAt: new Date().toISOString() }
  const r = transition(probe, 'end_early')
  if (s === 'RESULTS') {
    assert(r.ok === false && r.error === 'already-terminal', 'end_early from the terminal RESULTS state is rejected, not silently accepted')
  } else {
    // COMPLETION is deliberately NOT terminal (only RESULTS is) so a
    // double-fired end_early (e.g. a UI double-click, or a retried request
    // after a network blip) is idempotent rather than an error a caller
    // must special-case.
    assert(r.ok && r.state.state === 'COMPLETION', `end_early reaches (or idempotently stays at) COMPLETION from ${s}`)
  }
}

// ---- 6. canTransition dry-run matches real transition legality ----
for (const s of INTERVIEW_TURN_STATES) {
  for (const ev of ['start', 'present_question', 'begin_answering', 'capture_answer', 'start_processing', 'analysis_complete', 'decide_follow_up', 'ask_follow_up', 'ask_next_question', 'complete', 'show_results', 'reconnect', 'end_early', 'bogus-event']) {
    const probe = { state: s, history: [] }
    const predicted = canTransition(s, ev)
    const actual = transition(probe, ev).ok
    assert(predicted === actual, `canTransition(${s}, ${ev}) === ${predicted} matches the real transition() outcome (${actual})`)
  }
}

// ---- 7. Resume from every kind of persisted shape, never stuck ----
const validObj = { state: 'PROCESSING', history: [{ state: 'PROCESSING', enteredAt: new Date().toISOString() }], updatedAt: new Date().toISOString() }
assert(resumeInterviewTurnState(validObj).state === 'PROCESSING', 'resuming a well-formed persisted turn-state preserves its state')
assert(resumeInterviewTurnState('ANSWERING').state === 'ANSWERING', 'resuming a bare state-name string reconstructs a valid turn-state')
assert(resumeInterviewTurnState(null).state === RECOVERABLE_FALLBACK_STATE, 'resuming null (missing persisted state) recovers to the safe fallback, never stuck')
assert(resumeInterviewTurnState(undefined).state === RECOVERABLE_FALLBACK_STATE, 'resuming undefined recovers to the safe fallback')
assert(resumeInterviewTurnState({}).state === RECOVERABLE_FALLBACK_STATE, 'resuming a corrupted empty object recovers to the safe fallback')
assert(resumeInterviewTurnState({ state: 'NOT_A_REAL_STATE' }).state === RECOVERABLE_FALLBACK_STATE, 'resuming an unrecognized state value recovers to the safe fallback')
assert(resumeInterviewTurnState('also-not-a-real-state').state === RECOVERABLE_FALLBACK_STATE, 'resuming a garbage string recovers to the safe fallback')
assert(resumeInterviewTurnState({}).history[0].recovered === true, 'a recovered turn-state is explicitly flagged so callers/telemetry can tell it happened')
assert(isValidState(resumeInterviewTurnState({}).state), 'the recovered state is always a genuinely valid state')

// ---- 8. History is capped defensively ----
let hammered = createInterviewTurnState()
for (let i = 0; i < 400; i++) hammered = transition(hammered, 'reconnect').state
assert(hammered.history.length <= 300, 'history never grows unbounded across many reconnects', `length=${hammered.history.length}`)
assert(hammered.state === 'INTRO', 'reconnect never changes the state itself, even hammered 400 times')

// ---- 9. describeState never leaks scoring internals, always returns something ----
for (const s of INTERVIEW_TURN_STATES) {
  const d = describeState(s)
  assert(typeof d === 'string' && d.length > 0, `describeState(${s}) returns a non-empty human-readable label`)
  assert(!/score|rubric|evaluat|competenc/i.test(d), `describeState(${s}) never leaks scoring/evaluation internals`, d)
}
assert(describeState('NOT_A_REAL_STATE') === 'In progress', 'describeState on an unrecognized state degrades to a generic label, never throws')

// ---- 10. Never throws on garbage input ----
assert(transition(null, 'start').ok === false, 'transition() on a null turn-state is reported as invalid, never throws')
assert(transition({}, 'start').ok === false, 'transition() on a turn-state with no state field is reported as invalid, never throws')
assert(transition(undefined, undefined).ok === false, 'transition() with everything missing never throws')

console.log(`\n${failures === 0 ? 'ALL PASSED' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
