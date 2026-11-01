// How an interview answer is captured and submitted. Plain functions only (no React, no browser globals), so the
// rules can be tested in plain node and the interview page stays thin.
//
// Why this exists: after the first question a candidate could not move on. Audio mode had no Submit button at all
// and relied on a "pause for 2.5 seconds" timer that lived inside a React effect. That effect listed the page's
// submit function as a dependency, which is a new function on every render, and the live mic meter re-renders the
// page about ten times a second, so the timer was cancelled again and again and practically never fired. Text mode
// only had a tiny link. Everything below is the replacement.

export const SILENCE_SUBMIT_MS = 4000
export const MIN_AUTO_SUBMIT_CHARS = 8

/**
 * Everything the candidate has said or typed so far for this question: the words the recogniser has finalised plus
 * the words it is still working on. Submitting only the finalised part would drop the last sentence.
 */
export function composeDraft(transcript, partial) {
  const a = String(transcript || '').trim()
  const b = String(partial || '').trim()
  if (a && b) return a.endsWith(b) ? a : `${a} ${b}`
  return a || b
}

/**
 * Submits the answer by itself after the candidate has been quiet for a while.
 *
 * It is a small state machine that lives OUTSIDE React's render cycle: call touch(draft) whenever the draft text
 * changes and it handles the rest. Touching it again with the same text (which is what a re-render looks like from
 * here) changes nothing, so renders can no longer cancel or postpone the deadline. New speech pushes the deadline
 * back by a full pause. It fires at most once per question until reset().
 *
 * `delayMs` and `minChars` are either a number or a function of the current draft. Voice mode passes numbers (a fixed
 * 4 s pause). Video mode passes functions, because a conversation waits longer after "and then..." than after a full
 * stop (see endOfTurnDelayMs in conversation-turns.js). A delay function that returns something that is not a finite
 * number (Infinity, NaN) means "this text is not worth sending yet": nothing is armed. A function that throws falls
 * back to the defaults, so a bug in a rule can delay an answer but never swallow it.
 *
 * @param {object} o
 * @param {(draft: string) => void} o.onFire              called once, with the latest draft, when the pause is over
 * @param {(secondsLeft: number|null) => void} [o.onCountdown]  whole seconds left (4,3,2,1) or null when idle/fired/cancelled
 * @param {number|((draft: string) => number)} [o.delayMs]
 * @param {number|((draft: string) => number)} [o.minChars]
 * @param {Function} [o.setTimer] [o.clearTimer] [o.now]  injectable for tests
 */
export function createSilenceSubmitter({
  onFire,
  onCountdown,
  delayMs = SILENCE_SUBMIT_MS,
  minChars = MIN_AUTO_SUBMIT_CHARS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  now = () => Date.now(),
} = {}) {
  let lastDraft = ''
  let deadline = 0
  let fireTimer = null
  let tickTimer = null
  let fired = false
  let lastShown // last countdown value reported, so identical values are not re-reported

  const report = (n) => { if (n !== lastShown) { lastShown = n; try { onCountdown?.(n) } catch { /* a UI bug must not stop the interview */ } } }
  const clearTimers = () => {
    if (fireTimer !== null) { clearTimer(fireTimer); fireTimer = null }
    if (tickTimer !== null) { clearTimer(tickTimer); tickTimer = null }
  }
  const secondsLeft = () => Math.max(1, Math.ceil((deadline - now()) / 1000))
  const tick = () => {
    tickTimer = null
    if (fireTimer === null) return
    report(secondsLeft())
    tickTimer = setTimer(tick, 1000)
  }
  const disarm = () => { clearTimers(); report(null) }
  // A number is used as is; a function is asked about the current text. A throwing function, or a NaN, means "default".
  const resolveNumber = (value, text, fallback) => {
    let v = value
    if (typeof value === 'function') {
      try { v = value(text) } catch { return fallback }
    }
    v = Number(v)
    return Number.isNaN(v) ? fallback : v
  }

  return {
    touch(draft) {
      const text = String(draft || '').trim()
      if (text === lastDraft) return          // same text again (a re-render): leave the running deadline alone
      lastDraft = text
      if (fired) return                        // already submitted for this question
      if (text.length < resolveNumber(minChars, text, MIN_AUTO_SUBMIT_CHARS)) { disarm(); return }
      const wait = resolveNumber(delayMs, text, SILENCE_SUBMIT_MS)
      if (!Number.isFinite(wait)) { disarm(); return }   // "not worth sending yet" (too short, only filler): nothing armed
      const delay = Math.min(Math.max(0, wait), 2147483647) // setTimeout overflows (fires at once) above 2^31-1 ms
      clearTimers()
      deadline = now() + delay
      report(secondsLeft())
      fireTimer = setTimer(() => {
        fireTimer = null
        if (tickTimer !== null) { clearTimer(tickTimer); tickTimer = null }
        fired = true
        report(null)
        try { onFire?.(lastDraft) } catch { /* submitting is the page's job; never throw out of a timer */ }
      }, delay)
      tickTimer = setTimer(tick, 1000)
    },
    /** Stop a pending submit (paused, mic stopped by hand, already submitting). Safe to call any time. */
    cancel() { disarm() },
    /** A new question (or a failed submit being retried): forget the last draft and allow firing again. */
    reset() { disarm(); fired = false; lastDraft = '' },
    get armed() { return fireTimer !== null },
  }
}

/**
 * What the answer controls should look like right now. One place decides it, so the text box, the microphone and the
 * Submit button can never disagree about whether the candidate is able to move on.
 */
export function answerControls({ textMode = false, listening = false, evaluating = false, completing = false, paused = false, draft = '' } = {}) {
  const hasDraft = String(draft || '').trim().length > 0
  const busy = !!(evaluating || completing)
  const canSubmit = hasDraft && !busy && !paused
  const submitLabel = evaluating ? 'Submitting…' : (listening && !textMode) ? 'Done — submit answer' : 'Submit answer'
  let hint
  if (evaluating) hint = 'Reading your answer and preparing the next question…'
  else if (completing) hint = 'Wrapping up your interview report…'
  else if (paused) hint = 'Interview paused. Resume to continue.'
  else if (textMode) hint = hasDraft ? 'Press Submit when you are happy with your answer (Enter also works).' : 'Type your answer, then press Submit.'
  else if (listening) hint = hasDraft ? 'Pause for a few seconds and I will submit it for you, or press Submit now.' : 'Start speaking. I am listening.'
  else hint = hasDraft ? 'Press Submit to send your answer, or tap the mic to add more.' : 'Tap the mic and answer out loud, or switch to typing.'
  return { canSubmit, submitLabel, showStopMic: !textMode && !!listening, hint }
}

/**
 * What to do with the server's reply after an answer was scored. The old page treated "no next question" as
 * "the interview is over", so one malformed reply ended the interview early.
 *   next     -> show the next question
 *   complete -> finish the interview and show the report
 *   resync   -> the reply was unusable; re-read the session from the server and carry on from there
 */
export function interpretTurn(response) {
  if (!response || typeof response !== 'object') return { kind: 'resync', reason: 'empty-response' }
  if (response.is_complete) return { kind: 'complete' }
  const q = response.next_question
  const usable = !!(q && typeof q === 'object' && typeof q.id === 'string' && q.id && typeof q.question === 'string' && q.question.trim())
  if (usable) return { kind: 'next', question: q }
  return { kind: 'resync', reason: 'no-usable-next-question' }
}

/** The server said the question we sent is not its current one: our copy is stale, so re-read the session. */
export function shouldResyncAfterError(message) {
  return /question not found/i.test(String(message || ''))
}
