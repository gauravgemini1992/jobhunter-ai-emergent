// The clock of one turn of a video interview and the report built from it (lib/interview/turn-report.js).
// Plain node: node --no-warnings tests/interview/turn-report.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { startTurnMarks, noteSpeechStart, noteFetched, turnReport, turnMarksExpired, TURN_MARKS_MAX_AGE_MS } from '../../lib/interview/turn-report.js'

const t = createSuite('turn-report')

t.section('1. a turn with everything measured')
{
  const m = startTurnMarks({ sessionId: 's1', answer: 'We moved the billing job to a queue and it worked', sentAt: 1000, eotMs: 1500, end: 'complete', ack: 'long' })
  t.eq(m.words, 11, 'the answer is counted in words, never kept')
  t.ok(!JSON.stringify(m).includes('billing'), 'and none of its text is in the marks')
  t.eq(noteSpeechStart(m, { kind: 'ack', at: 1800 }), false, 'the acknowledgement begins: not yet the moment to report')
  noteFetched(m, 6400)
  t.eq(noteSpeechStart(m, { kind: 'question', at: 7900 }), true, 'the next question begins: that is the moment to report')
  t.eq(turnReport(m), { eot_ms: 1500, ack_ms: 800, fetch_ms: 5400, question_ms: 6900, answer_words: 11, ack: 'long', end: 'complete', total_ms: 8400 }, 'the report is a handful of subtractions on one clock')
  t.eq(noteSpeechStart(m, { kind: 'question', at: 9000 }), false, 'a second line of the same question does not report again')
  t.eq(turnReport(m).question_ms, 6900, 'and does not move the numbers')
}

t.section('2. what could not be measured is left out, not guessed')
{
  const m = startTurnMarks({ sessionId: 's1', answer: 'Yes', sentAt: 50 })
  t.eq(turnReport(m), null, 'before the next question is heard there is nothing to report')
  noteSpeechStart(m, { kind: 'question', at: 5050 })
  t.eq(turnReport(m), { question_ms: 5000, answer_words: 1, ack: 'none' }, 'no acknowledgement was said: "none"; no end-of-turn figure, no server figure: left out')
}
{
  const m = startTurnMarks({ sessionId: 's1', answer: 'No', sentAt: 0, eotMs: 1700, ack: 'unsure' })
  noteSpeechStart(m, { kind: 'closing', at: 100 })
  t.eq(turnReport(m), null, 'a goodbye is not a next question')
  noteSpeechStart(m, { kind: 'ack', at: 600 })
  noteSpeechStart(m, { kind: 'ack', at: 9999 })
  t.eq(m.ackAt, 600, 'the first sound of the acknowledgement is the one that counts')
  noteSpeechStart(m, { kind: 'question', at: 4000 })
  t.eq(turnReport(m).ack, 'unsure', 'the bank that was said is reported')
  t.eq(turnReport(m).total_ms, 5700, 'the total runs from the candidate\'s last word (the silence waited, then the time until the next question)')
}

t.section('3. junk in, nothing out')
for (const junk of [undefined, null, 42, 'x', {}, [], { sentAt: 'a', questionAt: 5 }, { sentAt: 1 }]) t.eq(turnReport(junk), null, `${JSON.stringify(junk) ?? 'undefined'} -> no report`)
{
  const m = startTurnMarks({ sessionId: 's1', answer: 'ok', sentAt: 10 })
  for (const bad of [undefined, null, {}, { kind: 'question' }, { kind: 'question', at: NaN }, { kind: 'question', at: 'soon' }, { at: 5 }, { kind: 'bridge', at: 5 }]) t.eq(noteSpeechStart(m, bad), false, `${JSON.stringify(bad) ?? 'undefined'} is ignored`)
  t.eq(noteSpeechStart(null, { kind: 'question', at: 5 }), false, 'no marks, no report')
  noteFetched(null, 5); noteFetched(m, NaN); noteFetched(m, undefined)
  t.eq(m.fetchMs, null, 'a bad clock reading is ignored')
  noteFetched(m, 5)
  t.eq(m.fetchMs, 0, 'a reply "before" the send is 0, never negative')
}
t.eq(startTurnMarks().words, 0, 'no input at all is an empty set of marks')
t.eq(startTurnMarks({ answer: 42 }).words, 0, 'a non-text answer counts as no words')

t.section('4. a question said again is not the next question, and an old turn is not timed')
{
  const m = startTurnMarks({ sessionId: 's1', answer: 'We used a queue', sentAt: 1000, eotMs: 1500 })
  t.eq(noteSpeechStart(m, { kind: 'question', at: 9000, repeat: true }), false, 'a question said again on request (Repeat) is not the reply to this answer')
  t.eq(m.questionAt, null, 'and leaves the marks alone')
  t.eq(noteSpeechStart(m, { kind: 'question', at: 7000, repeat: false }), true, 'the real next question still reports')
  t.eq(turnReport(m).question_ms, 6000, 'with its own time')
}
{
  const m = startTurnMarks({ sessionId: 's1', answer: 'ok', sentAt: 1000 })
  t.eq(turnMarksExpired(m, 1000 + TURN_MARKS_MAX_AGE_MS), false, 'right up to the limit the turn is still being timed')
  t.eq(turnMarksExpired(m, 1000 + TURN_MARKS_MAX_AGE_MS + 1), true, 'past it, the question these marks were waiting for is never coming (muted, a failed speech, a long wait)')
  t.ok(TURN_MARKS_MAX_AGE_MS >= 30_000 && TURN_MARKS_MAX_AGE_MS <= 120_000, `and the limit is about a minute (${TURN_MARKS_MAX_AGE_MS} ms): longer than the slowest real turn, shorter than the candidate noticing`)
  for (const [marks, now] of [[null, 5], [undefined, 5], [{}, 5], [{ sentAt: 'a' }, 5], [m, NaN], [m, undefined], [m, 'now']]) t.eq(turnMarksExpired(marks, now), false, `junk (${JSON.stringify(marks) ?? 'undefined'}, ${String(now)}) is never "expired"`)
}

t.finish()
