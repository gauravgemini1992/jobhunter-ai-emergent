// Which kind of acknowledgement the interviewer says the moment an answer ends (lib/interview/ack-kind.js).
// The kind depends on the SHAPE of the answer only: how long it was, and whether it was mostly "I'm not sure". It never
// depends on whether the answer was good, so it can never turn into praise or a verdict.
//
// Plain node: node --no-warnings tests/interview/ack-kind.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { ackKindFor, ACK_LONG_WORDS, ACK_UNSURE_MAX_WORDS, ACK_UNSURE_MAX_LEAD_WORDS, ACK_UNSURE_MAX_OTHER_WORDS, ACK_ATTEMPT_MIN_WORDS } from '../../lib/interview/ack-kind.js'
import { ACK_KINDS } from '../../services/interview/opening.js'

const t = createSuite('ack-kind')
const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')

t.section('1. the thresholds are real numbers')
t.ok(ACK_LONG_WORDS >= 35 && ACK_LONG_WORDS <= 80, `a long answer is a real paragraph, not a sentence (${ACK_LONG_WORDS} words)`)
t.ok(ACK_UNSURE_MAX_WORDS >= 12 && ACK_UNSURE_MAX_WORDS <= 30, `"I'm not sure" only counts in a short answer (${ACK_UNSURE_MAX_WORDS} words at most)`)
t.ok(ACK_UNSURE_MAX_LEAD_WORDS >= 1 && ACK_UNSURE_MAX_LEAD_WORDS <= 5, `and when it opens the answer (${ACK_UNSURE_MAX_LEAD_WORDS} words before it at most, not counting fillers like "um")`)
t.ok(ACK_UNSURE_MAX_OTHER_WORDS >= 3 && ACK_UNSURE_MAX_OTHER_WORDS <= 10, `and is most of it (${ACK_UNSURE_MAX_OTHER_WORDS} other words at most)`)
t.ok(ACK_ATTEMPT_MIN_WORDS >= 2 && ACK_ATTEMPT_MIN_WORDS <= 6, `and a "but" followed by ${ACK_ATTEMPT_MIN_WORDS} words or more is an attempt, not a hedge`)

t.section('2. most answers get the plain acknowledgement')
for (const a of [
  'Yes.', 'No', 'We used Kafka for the settlement pipeline and moved retries to a dead-letter queue.',
  'I led a team of five engineers on the migration and we shipped it in three months.',
  'Mostly Python, some Go for the services that needed lower latency.',
  words(ACK_LONG_WORDS - 1),
]) t.eq(ackKindFor(a), 'default', `"${a.slice(0, 60)}${a.length > 60 ? '...' : ''}" -> default`)

t.section('3. a long answer gets the longer thanks')
t.eq(ackKindFor(words(ACK_LONG_WORDS)), 'long', `${ACK_LONG_WORDS} words is long`)
t.eq(ackKindFor(words(ACK_LONG_WORDS + 120)), 'long', 'and so is a very long one')
t.eq(ackKindFor(`I'm not sure about the exact numbers, but ${words(ACK_LONG_WORDS + 10)}`), 'long', 'a long answer that starts with a hedge is still a long answer, not an "unsure" one')

t.section('4. an answer that is mostly "I do not know" gets the kind one')
for (const a of [
  "I don't know.", "I do not know", "Honestly I don't know that one.", "I'm not sure.", 'I am not sure about that.', "I'm not really sure", 'Not sure.',
  'I have no idea.', 'No idea', "I haven't worked with that.", "I haven't done that before", 'I have never used it.', "I've never worked on anything like that.",
  "I can't remember an example.", "I can't really recall.", "I can't think of one right now.", "I'm not familiar with that.", 'I am not familiar with it',
  'I have no experience with it.', "I don't have any experience with Kafka.", "I don't remember.", "I don't have an example for that.",
  'Pass.', 'Skip this one.', 'Can we skip that?', "I'd rather pass on this.",
]) t.eq(ackKindFor(a), 'unsure', `"${a}" -> unsure`)
t.eq(ackKindFor(`I don't know. ${words(ACK_UNSURE_MAX_WORDS)}`), 'default', 'but "I do not know" followed by a real attempt is a plain answer')
t.eq(ackKindFor(`I'm not sure ${words(ACK_UNSURE_MAX_OTHER_WORDS)}`), 'unsure', 'a hedge with a few words around it is still the answer (right up to the limit)')
t.eq(ackKindFor(`I'm not sure ${words(ACK_UNSURE_MAX_OTHER_WORDS + 1)}`), 'default', 'one word more and the hedge is no longer most of what was said')
t.eq(ackKindFor(`${words(ACK_UNSURE_MAX_LEAD_WORDS)} I don't know`), 'unsure', 'a few words before the hedge: it still opens the answer (right up to the limit)')
t.eq(ackKindFor(`${words(ACK_UNSURE_MAX_LEAD_WORDS + 1)} I don't know`), 'default', 'but a real statement before it, and the hedge is the end of an answer, not the answer')
t.eq(ackKindFor(`Um, uh, hmm, honestly, sorry, okay, yeah, ${words(ACK_UNSURE_MAX_LEAD_WORDS)} I don't know`), 'unsure', 'fillers (um, honestly, sorry...) are not counted against the hedge')
t.eq(ackKindFor(`I'm not sure, but ${words(ACK_ATTEMPT_MIN_WORDS - 1)}`), 'unsure', 'a "but" with less than an attempt after it is still a hedge')
t.eq(ackKindFor(`I'm not sure, but ${words(ACK_ATTEMPT_MIN_WORDS)}`), 'default', 'and with an attempt after it, it is an answer')

t.section('4b. a hedge in front of (or inside) a real answer does not make it an "unsure" answer')
// The kind line ("That's okay, thanks for being upfront") answers an answer that IS "I'm not sure". A candidate who says they cannot
// recall one detail and then gives a good answer gets the plain acknowledgement; a line meant for a non-answer, said after a good
// answer, would sound like a verdict on it, which the interviewer never gives.
for (const a of [
  "I don't remember the exact figure, but we cut p95 latency by about forty percent after adding a composite index.",
  'I have never used Redis in production, but I solved the same problem with Memcached by sharding keys across nodes.',
  "I can't recall the exact version, but it was Postgres 14 with logical replication and we tested failover monthly.",
  "I'm not sure, but I'd start with the logs.",
  "I haven't worked with Kafka directly but we used RabbitMQ",
  "I haven't worked with Kafka directly. We used RabbitMQ with dead-letter queues.",
  "I'm not sure of the exact number. We handled about two thousand requests a second at peak.",
  "We moved the retries to a queue and added backoff, though I'm not sure about the exact limits.",
  "We used RabbitMQ and I haven't used Kafka",
]) t.eq(ackKindFor(a), 'default', `"${a.slice(0, 70)}${a.length > 70 ? '...' : ''}" -> default`)
for (const a of ["I don't know, but thanks.", "I'm not sure, but maybe Kafka.", 'Um, honestly, I have no idea.', 'That one I do not know.', "Sorry, I'm not sure about that one."]) {
  t.eq(ackKindFor(a), 'unsure', `"${a}" -> unsure (the hedge is the answer; a "but" with nothing real after it, or a word or two of filler, changes nothing)`)
}

t.section('5. it reads the shape, never the quality')
for (const a of ['I am sure it was the right call.', 'We were certain about the root cause.', 'I know exactly how that works.', 'I have used it for years.', 'Definitely, I have done that many times.']) {
  t.eq(ackKindFor(a), 'default', `a confident "${a}" is not "unsure"`)
}
t.ok(ACK_KINDS.includes(ackKindFor('anything')), 'what comes back is always one of the banks that exist')

t.section('6. odd input never throws and never invents a kind')
for (const v of [undefined, null, '', '   ', 0, 42, NaN, {}, [], true, () => {}, { toString() { throw new Error('boom') } }, 'x'.repeat(100000), '\u0000\u0001', 'I’m not sure', "I’m not sure", 'I’ve never used it']) {
  let out
  try { out = ackKindFor(v) } catch (e) { out = `threw: ${e.message}` }
  const label = typeof v === 'string' ? JSON.stringify(v.slice(0, 20)) : (v && typeof v === 'object') || typeof v === 'function' ? `a ${typeof v}` : String(v)
  t.ok(ACK_KINDS.includes(out), `${label} -> ${out}`)
}
t.eq(ackKindFor('I’m not sure'), 'unsure', 'a curly apostrophe (what speech recognisers and phones produce) reads the same as a straight one')
t.eq(ackKindFor('I’ve never used it'), 'unsure', 'in every contraction')

t.finish()
