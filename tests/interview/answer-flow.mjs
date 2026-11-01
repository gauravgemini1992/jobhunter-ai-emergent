// How an interview answer is captured and submitted, tested as plain functions (no browser needed).
//
// Background: after the first question a candidate could not move on. Audio mode had no Submit button at
// all and relied on a "pause for 2.5 seconds" timer, and that timer was cancelled by every page re-render
// (the live mic meter re-renders the page about ten times a second), so it practically never fired. Text mode
// only had a tiny link. These tests pin the rules the page now follows.
import { createSuite } from './internal-avatar-test-kit.mjs'
import {
  SILENCE_SUBMIT_MS, MIN_AUTO_SUBMIT_CHARS,
  composeDraft, createSilenceSubmitter, answerControls, interpretTurn, shouldResyncAfterError,
} from '../../lib/interview/answer-flow.js'

const t = createSuite('answer-flow')

// A fake clock: timers only run when the test advances time.
function fakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  return {
    now: () => now,
    setTimer(fn, ms) { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id },
    clearTimer(id) { timers.delete(id) },
    advance(ms) {
      const end = now + ms
      for (;;) {
        let nextId2 = null; let nextAt = Infinity
        for (const [id, tm] of timers) if (tm.at <= end && tm.at < nextAt) { nextAt = tm.at; nextId2 = id }
        if (nextId2 === null) break
        const tm = timers.get(nextId2); timers.delete(nextId2); now = tm.at; tm.fn()
      }
      now = end
    },
    pending: () => timers.size,
  }
}
function submitter(extra = {}) {
  const clock = fakeClock()
  const fired = []
  const ticks = []
  const s = createSilenceSubmitter({
    onFire: (draft) => fired.push(draft),
    onCountdown: (n) => ticks.push(n),
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    ...extra,
  })
  return { clock, fired, ticks, s }
}

t.section('constants')
t.eq(SILENCE_SUBMIT_MS, 4000, 'a thinking pause is allowed for four seconds before auto-submit')
t.ok(MIN_AUTO_SUBMIT_CHARS >= 8, 'a few stray words never auto-submit')

t.section('composeDraft: finalised words plus the interim words still being recognised')
t.eq(composeDraft('hello there', ''), 'hello there', 'final only')
t.eq(composeDraft('', 'still being said'), 'still being said', 'interim only is a real answer too (final result not delivered yet)')
t.eq(composeDraft('first part', 'second part'), 'first part second part', 'final + interim are joined')
t.eq(composeDraft('  padded  ', '  words  '), 'padded words', 'whitespace trimmed')
t.eq(composeDraft('abc def', 'def'), 'abc def', 'an interim result that repeats the end of the final text is not doubled')
t.eq(composeDraft(null, undefined), '', 'null/undefined are safe')

t.section('silence submitter: fires once, after the pause, with what was said')
{
  const { clock, fired, s } = submitter()
  s.touch('I led the migration of the billing system')
  clock.advance(SILENCE_SUBMIT_MS - 1)
  t.eq(fired.length, 0, 'does not fire before the pause is over')
  clock.advance(1)
  t.eq(fired, ['I led the migration of the billing system'], 'fires exactly at the end of the pause with the latest draft')
  clock.advance(60000)
  t.eq(fired.length, 1, 'never fires twice for one question')
  s.touch('I led the migration of the billing system and more')
  clock.advance(60000)
  t.eq(fired.length, 1, 'new speech after it fired does not fire again until reset()')
  s.reset()
  s.touch('A fresh answer to the next question')
  clock.advance(SILENCE_SUBMIT_MS)
  t.eq(fired.length, 2, 'after reset() (new question) it can fire again')
}

t.section('silence submitter: more speech pushes the deadline back')
{
  const { clock, fired, s } = submitter()
  s.touch('I led the migration')
  clock.advance(3000)
  s.touch('I led the migration and then I rolled back')
  clock.advance(SILENCE_SUBMIT_MS - 1)
  t.eq(fired.length, 0, 'speech heard at 3s restarts the full pause')
  clock.advance(1)
  t.eq(fired, ['I led the migration and then I rolled back'], 'fires one full pause after the last words')
}

t.section('silence submitter: page re-renders must not cancel or postpone it (the actual bug)')
{
  const { clock, fired, s } = submitter()
  s.touch('I owned the incident and rolled back the release')
  for (let i = 0; i < 30; i++) { clock.advance(100); s.touch('I owned the incident and rolled back the release') } // 3s of re-renders with the same text
  t.eq(fired.length, 0, 'not fired yet at 3s')
  clock.advance(SILENCE_SUBMIT_MS - 3000)
  t.eq(fired.length, 1, 'repeated touches with the same text neither cancel nor postpone the deadline')
}

t.section('silence submitter: short drafts, cancel, reset')
{
  const { clock, fired, s } = submitter()
  s.touch('uh yes')
  clock.advance(60000)
  t.eq(fired.length, 0, 'a handful of characters never auto-submits')
  s.touch('I led the migration')
  s.touch('uh')
  clock.advance(60000)
  t.eq(fired.length, 0, 'a draft that shrinks below the minimum disarms a pending timer')
  s.touch('I led the migration again')
  s.cancel()
  clock.advance(60000)
  t.eq(fired.length, 0, 'cancel() stops a pending submit (paused / mic stopped / already submitting)')
  t.eq(clock.pending(), 0, 'no timers left behind after cancel()')
  s.cancel(); s.cancel()
  t.ok(true, 'cancel() is idempotent')
}

t.section('silence submitter: visible countdown')
{
  const { clock, ticks, fired, s } = submitter()
  s.touch('I led the migration of the billing system')
  t.eq(ticks[0], 4, 'countdown starts at four seconds')
  clock.advance(1000); t.eq(ticks[ticks.length - 1], 3, '3')
  clock.advance(1000); t.eq(ticks[ticks.length - 1], 2, '2')
  clock.advance(1000); t.eq(ticks[ticks.length - 1], 1, '1')
  clock.advance(1000)
  t.eq(fired.length, 1, 'fires at zero')
  t.eq(ticks[ticks.length - 1], null, 'countdown clears when it fires')
}
{
  const { clock, ticks, s } = submitter()
  s.touch('I led the migration of the billing system')
  clock.advance(2000)
  s.touch('I led the migration of the billing system and the rollback')
  t.eq(ticks[ticks.length - 1], 4, 'more speech resets the countdown to the full pause')
  s.cancel()
  t.eq(ticks[ticks.length - 1], null, 'cancel clears the countdown')
}
{
  const { s } = submitter({ onCountdown: undefined })
  s.touch('I led the migration of the billing system')
  t.ok(true, 'works without a countdown callback')
}

t.section('silence submitter: delayMs and minChars may be functions of the draft (video mode waits longer after "and then...")')
{
  // a pause that depends on what was said: 2.3 s after a finished sentence, 4 s after one that trails off
  const delayFor = (d) => (/\b(and|then|so)$/i.test(d) ? 4000 : 2300)
  const { clock, fired, ticks, s } = submitter({ delayMs: delayFor })
  s.touch('I led the migration of the billing system.')
  t.eq(ticks[0], 3, 'the countdown starts from the draft\'s own pause (2.3 s -> 3)')
  clock.advance(2299)
  t.eq(fired.length, 0, 'not before its own pause is over')
  clock.advance(1)
  t.eq(fired, ['I led the migration of the billing system.'], 'fires after the short pause for a finished sentence')
}
{
  const delayFor = (d) => (/\b(and|then|so)$/i.test(d) ? 4000 : 2300)
  const { clock, fired, s } = submitter({ delayMs: delayFor })
  s.touch('I led the migration of the billing system and')
  clock.advance(3999)
  t.eq(fired.length, 0, 'a trailing "and" waits the longer pause')
  clock.advance(1)
  t.eq(fired.length, 1, 'and then fires')
}
{
  const delayFor = (d) => (/\b(and|then|so)$/i.test(d) ? 4000 : 2300)
  const { clock, fired, s } = submitter({ delayMs: delayFor })
  s.touch('I led the migration of the billing system and')
  clock.advance(1000)
  s.touch('I led the migration of the billing system and then I rolled it back.')
  clock.advance(2299)
  t.eq(fired.length, 0, 'new words re-arm with the pause that fits the NEW draft, counted from the new words')
  clock.advance(1)
  t.eq(fired, ['I led the migration of the billing system and then I rolled it back.'], 'fires 2.3 s after the finished sentence')
}
{
  let calls = 0
  const { clock, fired, s } = submitter({ delayMs: () => { calls++; return 2300 } })
  s.touch('I led the migration of the billing system.')
  for (let i = 0; i < 20; i++) { clock.advance(50); s.touch('I led the migration of the billing system.') }
  t.eq(calls, 1, 're-renders with the same text do not even ask the delay function again (no postponing, no cost)')
  clock.advance(2300)
  t.eq(fired.length, 1, 'and the deadline is untouched')
}
{
  // "not worth sending yet": Infinity / NaN-free refusal from the rule
  const never = (d) => (/^(um+|uh+|erm)\b/i.test(d) ? Infinity : 2300)
  const { clock, fired, ticks, s } = submitter({ delayMs: never, minChars: 3 })
  s.touch('um okay')
  t.eq(clock.pending(), 0, 'Infinity arms nothing (no timers at all)')
  clock.advance(60000)
  t.eq(fired.length, 0, 'and never fires')
  s.touch('I think the answer is idempotency keys.')
  t.eq(clock.pending() > 0, true, 'a later, real draft arms normally')
  clock.advance(2300)
  t.eq(fired, ['I think the answer is idempotency keys.'], 'and fires with the real draft')
  void ticks
}
{
  const never = (d) => (d.startsWith('um') ? Infinity : 2300)
  const { clock, fired, ticks, s } = submitter({ delayMs: never, minChars: 3 })
  s.touch('I think the answer is idempotency keys')
  clock.advance(1000)
  s.touch('um')
  t.eq(clock.pending(), 0, 'a draft that turns into "not worth sending" disarms a running timer')
  t.eq(ticks[ticks.length - 1], null, 'and clears the countdown')
  clock.advance(60000)
  t.eq(fired.length, 0, 'nothing fires')
}
{
  const { clock, fired, s } = submitter({ delayMs: () => { throw new Error('rule bug') } })
  s.touch('I led the migration of the billing system.')
  clock.advance(SILENCE_SUBMIT_MS - 1)
  t.eq(fired.length, 0, 'a delay function that throws falls back to the default pause (not instantly, not never)')
  clock.advance(1)
  t.eq(fired.length, 1, 'and the answer is still sent after the default pause')
}
{
  const { clock, fired, s } = submitter({ delayMs: () => Number.NaN })
  s.touch('I led the migration of the billing system.')
  clock.advance(SILENCE_SUBMIT_MS)
  t.eq(fired.length, 1, 'NaN means "use the default pause"')
}
{
  const { clock, fired, s } = submitter({ delayMs: () => -500 })
  s.touch('I led the migration of the billing system.')
  clock.advance(0)
  t.eq(fired.length, 1, 'a negative delay is treated as zero, not as an error')
}
{
  const seen = []
  const clock = fakeClock()
  const s = createSilenceSubmitter({ onFire: () => {}, delayMs: () => 1e15, setTimer: (fn, ms) => { seen.push(ms); return clock.setTimer(fn, ms) }, clearTimer: clock.clearTimer, now: clock.now })
  s.touch('I led the migration of the billing system.')
  t.ok(seen.length > 0 && seen[0] <= 2147483647, 'a huge delay is clamped below the setTimeout overflow limit (which would fire at once)')
}
{
  const { clock, fired, s } = submitter({ minChars: () => 3 })
  s.touch('Yes.')
  clock.advance(SILENCE_SUBMIT_MS)
  t.eq(fired, ['Yes.'], 'minChars as a function: a 4-character "Yes." is a real answer in a conversation')
}
{
  const { clock, fired, s } = submitter({ minChars: () => Infinity })
  s.touch('I led the migration of the billing system.')
  clock.advance(60000)
  t.eq(fired.length, 0, 'minChars of Infinity never arms')
}
{
  const { clock, fired, s } = submitter({ minChars: () => { throw new Error('rule bug') } })
  s.touch('uh yes')
  clock.advance(60000)
  t.eq(fired.length, 0, 'a minChars function that throws falls back to the default minimum (a few stray words still never submit)')
  s.touch('I led the migration of the billing system.')
  clock.advance(SILENCE_SUBMIT_MS)
  t.eq(fired.length, 1, 'while a real answer still goes')
}
{
  const { clock, fired, s } = submitter({ delayMs: 1500, minChars: 3 })
  s.touch('Yes.')
  clock.advance(1500)
  t.eq(fired, ['Yes.'], 'plain numbers still work exactly as before (backwards compatible)')
}

t.section('answerControls: there is always a way to submit once there is something to submit')
{
  const text = answerControls({ textMode: true, listening: false, evaluating: false, completing: false, paused: false, draft: 'My answer' })
  t.ok(text.canSubmit, 'text mode with a typed answer can submit')
  t.eq(text.submitLabel, 'Submit answer', 'text mode label')
  t.ok(!text.showStopMic, 'no stop button in text mode')

  const listening = answerControls({ textMode: false, listening: true, evaluating: false, completing: false, paused: false, draft: 'I owned the incident' })
  t.ok(listening.canSubmit, 'audio mode can submit while still listening (stops the mic and submits)')
  t.eq(listening.submitLabel, 'Done — submit answer', 'audio listening label')
  t.ok(listening.showStopMic, 'audio mode shows a stop button while listening')

  const stopped = answerControls({ textMode: false, listening: false, evaluating: false, completing: false, paused: false, draft: 'I owned the incident' })
  t.ok(stopped.canSubmit, 'audio mode can submit after stopping the mic (the old page had no button here at all)')

  const nothing = answerControls({ textMode: false, listening: true, evaluating: false, completing: false, paused: false, draft: '   ' })
  t.ok(!nothing.canSubmit, 'nothing said yet: nothing to submit')

  const busy = answerControls({ textMode: true, listening: false, evaluating: true, completing: false, paused: false, draft: 'My answer' })
  t.ok(!busy.canSubmit, 'cannot double-submit while evaluating')
  t.eq(busy.submitLabel, 'Submitting…', 'label while evaluating')

  t.ok(!answerControls({ textMode: true, listening: false, evaluating: false, completing: true, paused: false, draft: 'x y z' }).canSubmit, 'cannot submit while the interview is completing')
  t.ok(!answerControls({ textMode: false, listening: false, evaluating: false, completing: false, paused: true, draft: 'My answer' }).canSubmit, 'cannot submit while paused')
  for (const s of [text, listening, stopped, nothing, busy]) t.ok(typeof s.hint === 'string' && s.hint.length > 0, 'every state has a helper hint')
}

t.section('interpretTurn: what to do with the server reply after an answer')
{
  const q = { id: 'q2', question: 'You mentioned a rollback. What did you roll back?', is_follow_up: true }
  t.eq(interpretTurn({ is_complete: false, next_question: q }), { kind: 'next', question: q }, 'next question present: show it')
  t.eq(interpretTurn({ is_complete: true, next_question: null }).kind, 'complete', 'server says complete: complete')
  t.eq(interpretTurn({ is_complete: true, next_question: q }).kind, 'complete', 'the server wins when it says complete')
  t.eq(interpretTurn({ is_complete: false, next_question: null }).kind, 'resync', 'not complete but no question: re-read the session instead of ending or hanging')
  t.eq(interpretTurn({ is_complete: false }).kind, 'resync', 'next_question missing: resync')
  t.eq(interpretTurn({ is_complete: false, next_question: { question: 'No id here' } }).kind, 'resync', 'question without an id cannot be answered later: resync')
  t.eq(interpretTurn({ is_complete: false, next_question: { id: 'x', question: '   ' } }).kind, 'resync', 'blank question text: resync')
  t.eq(interpretTurn(null).kind, 'resync', 'empty reply: resync')
  t.eq(interpretTurn(undefined).kind, 'resync', 'undefined reply: resync')
}

t.section('shouldResyncAfterError: when the page thinks it is on a question the server has moved past')
t.ok(shouldResyncAfterError('Question not found'), 'stale question id -> resync')
t.ok(shouldResyncAfterError('question NOT found (got q1)'), 'case-insensitive')
t.ok(!shouldResyncAfterError('Session not found'), 'a missing session is not recoverable by resync')
t.ok(!shouldResyncAfterError('Answer required'), 'empty answer is not a sync problem')
t.ok(!shouldResyncAfterError('Evaluation failed'), 'a generic failure just offers Retry')
t.ok(!shouldResyncAfterError(undefined), 'no message -> no resync')

t.finish()
