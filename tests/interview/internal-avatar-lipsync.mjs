// Internal (in-house, zero-cost) interviewer avatar -- lip-sync from TEXT.
// The browser's built-in voice gives us no audio samples, so the mouth is driven by a
// timeline derived from the words being spoken, re-synchronised by the browser's own
// start / boundary / end events. Pure logic: runs under plain `node`.
//
//   node tests/interview/internal-avatar-lipsync.mjs
import { createSuite, isFiniteNumber } from './internal-avatar-test-kit.mjs'
import {
  VISEME_SHAPES, VISEME_IDS, SYLLABLES_PER_SECOND,
  textToUnits, createTextLipSync, createSpeechSync, createCalibrationStore,
} from '../../services/interview/avatar/internal/lipsync.js'

const t = createSuite('internal-avatar-lipsync')
const SENTENCE = 'Tell me about a time you had to lead a project with a tight deadline, and how you kept the team aligned.'

t.section('1. viseme table')
t.ok(VISEME_IDS.length >= 10, 'at least 10 mouth shapes are defined')
for (const id of VISEME_IDS) {
  const s = VISEME_SHAPES[id]
  t.ok(isFiniteNumber(s.open) && s.open >= 0 && s.open <= 1, `shape "${id}": open is within 0..1`)
  t.ok(isFiniteNumber(s.wide) && s.wide >= -1 && s.wide <= 1, `shape "${id}": wide is within -1..1`)
  t.ok(isFiniteNumber(s.teeth) && s.teeth >= 0 && s.teeth <= 1, `shape "${id}": teeth is within 0..1`)
}
t.eq(VISEME_SHAPES.rest.open, 0, '"rest" is a closed mouth')
t.ok(VISEME_SHAPES.mm.open === 0 && VISEME_SHAPES.mm.press === 1, '"mm" is closed with the lips pressed together')
t.ok(VISEME_IDS.every(id => VISEME_SHAPES.aa.open >= VISEME_SHAPES[id].open), '"aa" is the widest opening')
t.ok(VISEME_SHAPES.oo.wide < 0 && VISEME_SHAPES.ee.wide > 0, '"oo" is rounded and "ee" is spread')
t.ok(Object.isFrozen(VISEME_SHAPES), 'the shape table cannot be mutated by accident')

t.section('2. text -> units')
{
  const u = textToUnits('Hello, world.')
  t.ok(u.length > 5, 'a short phrase yields several units')
  t.ok(u.every(x => VISEME_IDS.includes(x.v)), 'every unit uses a known viseme')
  const vowels = u.filter(x => x.kind === 'vowel')
  t.eq(vowels.map(x => x.v), ['eh', 'oh', 'oh'], '"hello world" has the vowel shapes eh, oh, oh')
  const pauses = u.filter(x => x.kind === 'pause')
  t.eq(pauses.length, 2, 'the comma and the full stop each give one pause')
  t.ok(pauses[1].ms > pauses[0].ms, 'a full stop pauses longer than a comma')
  const world = u.find(x => x.ch === 7)
  t.ok(!!world && world.v === 'oo', 'the word "world" starts at character 7 with a rounded "w"')
  t.eq(textToUnits('Hello, world.'), u, 'conversion is deterministic')
}
t.eq(textToUnits(''), [], 'empty text -> no units')
t.eq(textToUnits('   \n  '), [], 'whitespace -> no units')
t.eq(textToUnits(null), [], 'null -> no units, no throw')
t.eq(textToUnits(undefined), [], 'undefined -> no units, no throw')
t.ok(textToUnits('map').some(x => x.v === 'mm'), 'a "m" gives a closed-lip unit')
t.ok(textToUnits('very fine').filter(x => x.v === 'ff').length === 2, '"f" and "v" give the lip-to-teeth shape')
t.ok(textToUnits('three things').some(x => x.v === 'th'), '"th" shows the tongue shape')
t.ok(textToUnits('the cake').filter(x => x.kind === 'vowel').length === 2, 'a silent final "e" does not add a syllable ("cake" = 1)')
t.ok(textToUnits('route 66').length > textToUnits('route').length, 'digits are voiced, not skipped')
{
  const hindi = textToUnits('नमस्ते आप कैसे हैं')
  t.ok(hindi.length > 0, 'non-Latin text still produces animation (generic syllables), not silence')
  t.ok(hindi.every(x => VISEME_IDS.includes(x.v)), 'generic syllables use known visemes')
  const emoji = textToUnits('Great answer 🎉!')
  t.ok(emoji.length > 0, 'emoji in the text do not break the conversion')
}
{
  const long = ('word '.repeat(1000)).trim()
  const t0 = Date.now(); textToUnits(long); const ms = Date.now() - t0
  t.ok(ms < 100, `5,000 characters convert in under 100 ms (took ${ms} ms)`)
}

t.section('3. text timeline')
{
  const ls = createTextLipSync({ text: SENTENCE, rate: 1 })
  t.inRange(ls.durationMs, 3500, 9000, 'a 20-word sentence at normal rate lasts 3.5-9 s')
  const fast = createTextLipSync({ text: SENTENCE, rate: 2 })
  t.near(fast.durationMs / ls.durationMs, 0.5, 0.08, 'double rate takes about half the time')
  const slow = createTextLipSync({ text: SENTENCE, rate: 0.5 })
  t.near(slow.durationMs / ls.durationMs, 2, 0.3, 'half rate takes about twice the time')
  const cal = createTextLipSync({ text: SENTENCE, rate: 1, calibration: 2 })
  t.near(cal.durationMs / ls.durationMs, 0.5, 0.08, 'a calibration of 2 (voice twice as fast as assumed) halves the estimate')
  t.ok(SYLLABLES_PER_SECOND > 3 && SYLLABLES_PER_SECOND < 6, 'the base speaking rate is a plausible syllables-per-second')

  let prevStart = -1; let ok = true
  for (const s of ls.segments) { if (!(s.start >= prevStart && s.end >= s.start)) ok = false; prevStart = s.start }
  t.ok(ok, 'segments are in time order')
  t.near(ls.segments[ls.segments.length - 1].end, ls.durationMs, 1, 'the last segment ends at the total duration')

  let finite = true; let maxOpen = 0; let openCount = 0; let closedCount = 0; let n = 0
  for (let ms = 0; ms <= ls.durationMs; ms += 10) {
    const m = ls.sample(ms); n++
    for (const k of ['open', 'wide', 'teeth', 'press', 'tuck', 'tongue']) if (!isFiniteNumber(m[k])) finite = false
    if (m.open < 0 || m.open > 1 || m.wide < -1 || m.wide > 1) finite = false
    maxOpen = Math.max(maxOpen, m.open)
    if (m.open > 0.3) openCount++
    if (m.open < 0.1) closedCount++
  }
  t.ok(finite, 'every sampled value is finite and inside its range')
  t.ok(maxOpen > 0.7, `the mouth opens wide on vowels (max open ${maxOpen.toFixed(2)})`)
  t.ok(openCount / n > 0.25, 'the mouth is clearly open for at least a quarter of the time')
  t.ok(closedCount / n > 0.05, 'the mouth is closed or nearly closed at least 5% of the time (pauses, "m/b/p")')
  t.eq(ls.sample(-50).open, 0, 'before the start the mouth is closed')
  t.eq(ls.sample(ls.durationMs + 500).open, 0, 'after the end the mouth is closed')

  const comma = ls.segments.find(s => s.kind === 'pause')
  t.ok(!!comma, 'the sentence contains a pause')
  const mid = (comma.start + comma.end) / 2
  t.eq(ls.sample(mid).open, 0, 'the mouth is closed in the middle of a pause')

  const maybe = createTextLipSync({ text: 'maybe', rate: 1 })
  const mmSeg = maybe.segments.find(s => s.v === 'mm')
  t.ok(!!mmSeg, '"maybe" has a closed-lip segment')
  t.ok(maybe.sample((mmSeg.start + mmSeg.end) / 2).open < 0.05, 'the lips are closed in the middle of the "m"')

  t.eq(ls.timeAtChar(0), 0, 'character 0 is at time 0')
  const i1 = SENTENCE.indexOf('lead'); const i2 = SENTENCE.indexOf('deadline')
  t.ok(ls.timeAtChar(i1) < ls.timeAtChar(i2), 'later words map to later times')
  t.ok(ls.timeAtChar(i2) < ls.durationMs, 'every word maps inside the duration')
  t.eq(ls.timeAtChar(99999), null, 'a character index past the end has no time')
  t.eq(ls.timeAtChar(NaN), null, 'NaN has no time')
}
{
  const empty = createTextLipSync({ text: '', rate: 1 })
  t.eq(empty.durationMs, 0, 'empty text has zero duration')
  t.eq(empty.sample(100).open, 0, 'empty text keeps the mouth closed')
  const weird = createTextLipSync({ text: SENTENCE, rate: NaN, calibration: -3 })
  t.ok(isFiniteNumber(weird.durationMs) && weird.durationMs > 0, 'a nonsense rate/calibration falls back to safe defaults')
}

t.section('4. speech sync controller (fake clock)')
{
  let clock = 1000
  const now = () => clock
  const sync = createSpeechSync({ now, calibration: createCalibrationStore() })
  t.eq(sync.sample().active, false, 'nothing is active before the first utterance')
  t.eq(sync.sample().open, 0, 'the mouth is closed before the first utterance')

  t.eq(sync.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'v1' }), true, 'beginSpeech starts a new utterance')
  t.eq(sync.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'v1' }), false, 'the same utterance started again straight away is ignored (start event + page effect)')
  t.eq(sync.active, true, 'the controller reports active')

  let moved = false; let maxOpen = 0
  for (let i = 0; i < 300; i++) { clock += 10; const m = sync.sample(); if (m.open > 0.05) moved = true; maxOpen = Math.max(maxOpen, m.open); if (!m.active) break }
  t.ok(moved && maxOpen > 0.5, 'the mouth moves while the utterance plays')

  // overrun: the voice talks longer than estimated -> keep moving instead of freezing
  clock += 60000
  const over = sync.sample()
  t.ok(over.active && isFiniteNumber(over.open), 'when the voice outlasts the estimate the controller keeps animating')
  let overMoves = false
  for (let i = 0; i < 400; i++) { clock += 10; if (sync.sample().open > 0.2) overMoves = true }
  t.ok(overMoves, 'overrun animation does not freeze on a single frame')

  sync.endSpeech()
  t.eq(sync.active, false, 'endSpeech makes it inactive')
  t.eq(sync.sample().open, 0, 'the mouth is closed after the utterance ends')

  sync.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'v1' })
  sync.cancel()
  t.eq(sync.sample().active, false, 'cancel stops it immediately')
}
{
  // calibration: a voice that is 1.5x slower than the estimate teaches the next estimate
  let clock = 0
  const store = createCalibrationStore()
  const sync = createSpeechSync({ now: () => clock, calibration: store })
  sync.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'slow-voice' })
  const first = sync.estimateMs
  clock += first * 1.5
  sync.endSpeech()
  const learned = store.get('slow-voice')
  t.ok(learned < 1, `a slow voice lowers its calibration factor (${learned.toFixed(2)})`)
  clock += 2000
  sync.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'slow-voice' })
  t.ok(sync.estimateMs > first * 1.1, 'the next estimate for that voice is longer')
  sync.cancel()
  t.eq(store.get('never-seen'), 1, 'an unseen voice starts uncalibrated')
  // garbage never poisons the store
  const s2 = createSpeechSync({ now: () => clock, calibration: store })
  s2.beginSpeech({ text: 'Hi', rate: 1, voiceKey: 'tiny' }); clock += 5; s2.endSpeech()
  t.eq(store.get('tiny'), 1, 'very short utterances are not used for calibration')
  s2.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'wild' }); clock += 400000; s2.endSpeech()
  t.inRange(store.get('wild'), 0.5, 2, 'an absurdly long utterance cannot push calibration out of its safe range')
}
{
  // boundary events pull the timeline back into line with the real voice
  let clock = 0
  const sync = createSpeechSync({ now: () => clock, calibration: createCalibrationStore() })
  sync.beginSpeech({ text: SENTENCE, rate: 1, voiceKey: 'b' })
  const idx = SENTENCE.indexOf('deadline')
  const scheduled = sync.timeAtChar(idx)
  clock = scheduled * 1.6 // the real voice is much slower than the estimate
  const before = sync.timelineMs()
  sync.boundary(idx)
  const after = sync.timelineMs()
  t.ok(Math.abs(after - scheduled) < Math.abs(before - scheduled), 'a boundary event moves the timeline toward where that word should be')
  t.inRange(after, scheduled * 0.7, scheduled * 1.1, 'the corrected timeline lands close to the word\'s scheduled time')
  sync.boundary(NaN); sync.boundary(-5); sync.boundary(1e9); sync.boundary(undefined)
  t.ok(isFiniteNumber(sync.timelineMs()), 'bad boundary indexes are ignored')
  sync.endSpeech(); sync.boundary(3)
  t.eq(sync.active, false, 'boundary events after the end are ignored')
  const s3 = createSpeechSync({ now: () => clock })
  t.eq(s3.beginSpeech({}), false, 'beginSpeech with no text does nothing')
  t.eq(s3.beginSpeech(), false, 'beginSpeech with no arguments does nothing')
  t.ok(isFiniteNumber(s3.sample().open), 'sampling an idle controller is safe')
}

t.finish()
