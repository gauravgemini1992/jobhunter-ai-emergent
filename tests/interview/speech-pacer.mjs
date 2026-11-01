// Handing the interviewer's voice to the picture service at the pace it is spoken (lib/interview/speech-pacer.js).
//
// What must hold, because this is what keeps the voice smooth and keeps an interruption quick:
//   - every piece is sent in order, once, and the pieces put together are exactly the sound that was given;
//   - the pieces go out on a CLOCK (a due time for each), not "wait 20 ms, send, repeat": a timer that is always a little late
//     does not slow the voice down, and a page that was busy catches up without a hole in the sound;
//   - the service is never given much more than a tenth of a second of sound ahead (so a stop or an interruption has almost
//     nothing left to throw away);
//   - several lines in a row share one clock (no gap, no overlap), a pause between lines is part of that clock, and a line
//     that arrives only after the last one has been spoken starts afresh instead of "catching up";
//   - a page that was frozen for a long moment does not send everything it missed in one lump;
//   - a cancelled speech stops at once, and a send that fails is the caller's to handle.
//
// Pure module with a fake clock:  node --no-warnings tests/interview/speech-pacer.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { createPacer, BYTES_PER_MS, CHUNK_MS, CHUNK_BYTES, LEAD_MS, MAX_BEHIND_MS, YIELD_EVERY } from '../../lib/interview/speech-pacer.js'

const t = createSuite('speech-pacer')

/** A world with a clock that only moves when somebody sleeps (or the test moves it). */
function world({ late = () => 0 } = {}) {
  const w = {
    t: 0,
    sends: [],
    sleeps: [],
    now: () => w.t,
    sleep: async (ms) => { w.sleeps.push(ms); w.t += ms + late(ms); await Promise.resolve() },
    send: (chunk) => { w.sends.push({ at: w.t, len: chunk.length, chunk }) },
  }
  return w
}
/** `ms` of recognisable sound (16 kHz, 16-bit, mono). */
const pcm = (ms, seed = 0) => Uint8Array.from({ length: Math.round(ms * BYTES_PER_MS) }, (_, i) => (i * 7 + seed) % 251)
const joined = (sends) => Buffer.concat(sends.map((s) => Buffer.from(s.chunk)))
const ideal = (i, lead = LEAD_MS) => Math.max(0, i * CHUNK_MS - lead)   // when piece number i is due, with the clock starting at 0

// =========================================================================================================
t.section('1. the constants say what the comments say')
t.eq([BYTES_PER_MS, CHUNK_MS, CHUNK_BYTES], [32, 20, 640], '16 kHz x 2 bytes = 32 bytes a millisecond; a piece is 20 ms = 640 bytes')
t.ok(CHUNK_BYTES % 2 === 0, 'a piece always holds whole 16-bit samples')
t.ok(LEAD_MS >= CHUNK_MS && LEAD_MS <= 200, 'the lead is a few pieces (about a tenth of a second): enough to cover a late timer, short enough that an interruption has little to throw away', String(LEAD_MS))
t.ok(MAX_BEHIND_MS > LEAD_MS && YIELD_EVERY >= 2, 'a page counts as frozen only well past the lead, and a burst is broken into small groups')

// =========================================================================================================
t.section('2. one line: every piece once, in order, exactly the sound that was given')
{
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  const audio = pcm(1000)
  const done = await p.play(audio)
  t.eq(done, true, 'play says it handed everything over')
  t.eq(w.sends.length, 50, 'one second of speech is fifty pieces of 20 ms')
  t.ok(w.sends.every((s) => s.len === CHUNK_BYTES), 'every piece is 640 bytes')
  t.ok(Buffer.compare(joined(w.sends), Buffer.from(audio)) === 0, 'the pieces put together are exactly the sound given (nothing lost, nothing repeated, nothing changed)')
  t.eq(p.sentMs, 1000, 'the pacer counts what it handed over: 1000 ms')
}
{
  // a line that does not end on a piece boundary: the last piece is short and counts for what it holds
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  const audio = new Uint8Array(CHUNK_BYTES + 60).map((_, i) => i % 200)
  await p.play(audio)
  t.eq(w.sends.map((s) => s.len), [640, 60], 'a line of 700 bytes goes as 640 + 60')
  t.near(p.sentMs, 640 / 32 + 60 / 32, 1e-9, 'and the short piece counts for its own length (21.875 ms), not for a whole piece')
  t.ok(Buffer.compare(joined(w.sends), Buffer.from(audio)) === 0, 'and nothing is lost at the end')
}
{
  // nothing to play is not an error and does not start a run
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  t.eq(await p.play(new Uint8Array(0)), true, 'an empty line is "done" at once')
  t.eq(await p.play(null), true, 'no sound at all too')
  t.eq(await p.play(undefined), true, '...and undefined')
  t.eq([w.sends.length, p.active, p.sentMs, p.pendingMs], [0, false, 0, 0], 'and nothing was sent or started')
}

// =========================================================================================================
t.section('3. the clock: pieces go out when they are due, a little ahead of the speaking')
{
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(1000))
  const times = w.sends.map((s) => s.at)
  t.eq(times, times.map((_, i) => ideal(i)), 'piece i goes out at i x 20 ms minus the lead (and the first ones at once)')
  const burst = times.filter((x) => x === 0).length
  t.eq(burst, Math.floor(LEAD_MS / CHUNK_MS) + 1, 'so the service starts with the lead, in one small burst, and then gets one piece every 20 ms')
  const gaps = times.slice(burst - 1).map((x, i, a) => (i ? x - a[i - 1] : null)).slice(1)
  t.ok(gaps.every((g) => g === CHUNK_MS), 'after the burst: exactly 20 ms between pieces')
}
{
  // The service is never more than the lead (plus one piece) of sound ahead of the clock.
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  let worst = 0
  const send = (c) => { w.send(c) }
  const watched = createPacer({ send: (c) => { send(c); worst = Math.max(worst, watched.pendingMs) }, now: w.now, sleep: w.sleep })
  await watched.play(pcm(3000))
  t.ok(worst <= LEAD_MS + CHUNK_MS + 1e-9, `at most ${LEAD_MS + CHUNK_MS} ms of sound is ever waiting in the service (so an interruption throws away at most that much)`, String(worst))
  t.ok(worst >= LEAD_MS, 'and it does keep the lead (a late timer is not heard)', String(worst))
  void p
}
{
  // With the lead at zero the pieces go out exactly as they are due.
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep, leadMs: 0 })
  await p.play(pcm(200))
  t.eq(w.sends.map((s) => s.at), Array.from({ length: 10 }, (_, i) => i * CHUNK_MS), 'lead 0: piece i at i x 20 ms')
}
{
  // Bad settings fall back to sensible ones instead of breaking the voice.
  for (const [label, opts, expectedBurst] of [
    ['a lead that is not a number', { leadMs: Number.NaN }, Math.floor(LEAD_MS / CHUNK_MS) + 1],
    ['an undefined lead', { leadMs: undefined }, Math.floor(LEAD_MS / CHUNK_MS) + 1],
    ['a negative lead', { leadMs: -50 }, 1],
    ['a lead of Infinity', { leadMs: Number.POSITIVE_INFINITY }, Math.floor(LEAD_MS / CHUNK_MS) + 1],
  ]) {
    const w = world()
    const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep, ...opts })
    await p.play(pcm(300))
    t.eq(w.sends.filter((s) => s.at === 0).length, expectedBurst, `${label}: the opening burst is ${expectedBurst} piece(s)`)
  }
}

// =========================================================================================================
t.section('4. a timer that is always late does not slow the voice down')
{
  const w = world({ late: () => 3 })   // every wait takes 3 ms longer than asked, like a busy page
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(10_000))
  const last = w.sends.at(-1).at
  t.inRange(last, ideal(499), ideal(499) + 3.0001, 'ten seconds of speech with every timer 3 ms late: the last piece is still on time (the old way would have been 1.5 s behind)')
  t.eq(p.sentMs, 10_000, 'and all ten seconds were handed over')
  // never more than one timer's lateness off the schedule, at any point
  const worst = Math.max(...w.sends.map((s, i) => s.at - ideal(i)))
  t.ok(worst <= 3.0001, 'at no point is a piece more than one late timer behind its due time', String(worst))
}
{
  // a jittery page: lateness from 0 to 9 ms, pseudo-random but fixed
  let seed = 12345
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
  const w = world({ late: () => Math.floor(rnd() * 10) })
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(8000))
  const worst = Math.max(...w.sends.map((s, i) => s.at - ideal(i)))
  t.ok(worst <= 9.0001, 'with timers 0-9 ms late at random, no piece is more than 9 ms behind its due time', String(worst))
  t.inRange(w.sends.at(-1).at, ideal(399), ideal(399) + 9.0001, 'and the end of the line is on time')
}
{
  // The page is busy for 300 ms once (less than a frozen page): the missed pieces go out in small groups, the schedule is kept.
  const w = world()
  let count = 0
  const p = createPacer({ send: (c) => { w.send(c); count += 1; if (count === 50) w.t += 300 }, now: w.now, sleep: w.sleep })
  await p.play(pcm(6000))
  const zeroSleeps = w.sleeps.filter((ms) => ms === 0).length
  t.ok(zeroSleeps >= 1, 'catching up gives the page a turn between small groups of pieces (not one long run)', String(zeroSleeps))
  t.eq(w.sends.length, 300, 'every piece was still sent once')
  t.near(w.sends.at(-1).at, ideal(299), 1e-9, 'and after catching up, the line ends exactly on schedule (the 300 ms was made up, not added)')
  // no run of sends at one instant longer than the burst size allows between turns
  let run = 0; let maxRun = 0; let prev = null
  for (const s of w.sends) { run = s.at === prev ? run + 1 : 1; prev = s.at; maxRun = Math.max(maxRun, run) }
  t.ok(maxRun <= 15, 'and the biggest group sent at one instant is the catch-up (15 pieces = 300 ms), not more', String(maxRun))
}

// =========================================================================================================
t.section('5. a long burst gives the page a turn every few pieces')
{
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep, leadMs: 300 })   // a 16-piece opening burst
  await p.play(pcm(600))
  t.eq(w.sends.filter((s) => s.at === 0).length, 16, 'a 300 ms lead opens with sixteen pieces')
  t.eq(w.sleeps.filter((ms) => ms === 0).length, 2, 'with a turn for the page after the 8th and the 16th')
  t.eq(w.sleeps.slice(0, 3), [0, 0, 20], 'in that order: turn, turn, then the first real wait')
}

// =========================================================================================================
t.section('6. a frozen page does not send a flood')
{
  const w = world()
  let count = 0
  const p = createPacer({ send: (c) => { w.send(c); count += 1; if (count === 50) w.t += 2000 }, now: w.now, sleep: w.sleep })
  await p.play(pcm(6000))
  const freezeAt = w.sends[49].at + 2000
  const after = w.sends.slice(50)
  t.eq(after.length, 250, 'the other 250 pieces still go out')
  t.eq(w.sends.filter((s) => s.at === freezeAt).length, 1, 'but only ONE piece at the moment the page wakes up (the 2 s that were missed are not sent in one lump)')
  t.ok(after.slice(1).every((s, i) => s.at - after[i].at === CHUNK_MS), 'from there on the pieces go out 20 ms apart again, on a fresh clock')
  t.ok(Buffer.compare(joined(w.sends), Buffer.from(pcm(6000))) === 0, 'and the sound is still all there, in order')
}
{
  // "frozen" begins past the limit, not before it
  for (const [freeze, expectBurst] of [[MAX_BEHIND_MS - 150, true], [MAX_BEHIND_MS + 400, false]]) {
    const w = world()
    let count = 0
    const p = createPacer({ send: (c) => { w.send(c); count += 1; if (count === 40) w.t += freeze }, now: w.now, sleep: w.sleep })
    await p.play(pcm(3000))
    const atWake = w.sends.filter((s) => s.at === w.sends[39].at + freeze).length
    t.eq(atWake > 1, expectBurst, freeze < MAX_BEHIND_MS ? `a ${freeze} ms stall is made up in a burst` : `a ${freeze} ms stall starts the clock again from now`)
  }
}

// =========================================================================================================
t.section('7. lines in a row share one clock')
{
  // an acknowledgement, a short silence, then the two parts of a question, with the next part arriving while the last is still being spoken
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  const ack = pcm(400, 1); const q0 = pcm(1000, 2); const q1 = pcm(600, 3)
  t.eq(await p.play(ack), true, 'the acknowledgement is handed over')
  const ackEnd = w.t
  p.pause(250)
  t.eq(p.sentMs, 650, 'the silence after it is part of the clock (400 + 250)')
  await p.play(q0)
  await p.play(q1)
  const total = 400 + 250 + 1000 + 600
  t.eq(p.sentMs, total, 'everything is on one clock: 2250 ms')
  // the first piece of the question is due 650 ms after the start, minus the lead
  const firstQuestionPiece = w.sends[Math.round(400 / CHUNK_MS)]
  t.eq(firstQuestionPiece.at, Math.max(ackEnd, 650 - LEAD_MS), 'the question starts 250 ms after the acknowledgement ends (less the lead)')
  // from the first question piece on, pieces follow the single clock without any gap or overlap
  const qPieces = w.sends.slice(Math.round(400 / CHUNK_MS))
  t.eq(qPieces.length, (1000 + 600) / CHUNK_MS, '80 pieces of question')
  t.ok(qPieces.slice(1).every((s, i) => s.at - qPieces[i].at === CHUNK_MS || s.at === qPieces[i].at), 'and they never wait longer than 20 ms between pieces, nor go out faster than the clock')
  t.near(qPieces.at(-1).at, 650 + 1600 - CHUNK_MS - LEAD_MS, 1e-9, 'the last piece goes out one piece before the end, less the lead: the two parts joined without a gap')
  const ackPieces = w.sends.slice(0, Math.round(400 / CHUNK_MS))
  t.ok(Buffer.compare(joined(ackPieces), Buffer.from(ack)) === 0, 'the acknowledgement went out whole')
  t.ok(Buffer.compare(joined(qPieces), Buffer.concat([Buffer.from(q0), Buffer.from(q1)])) === 0, 'and the question after it, both parts, in order (the silence between them is time, not sound)')
}
{
  // two parts, the second handed over exactly when the first has gone out: continuous
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(1000, 1))
  const handedAt = w.t   // 860: 140 ms of the first part is still to be spoken
  t.near(p.pendingMs, 140, 1e-9, 'when the first part has been handed over, 140 ms of it is still to be spoken')
  t.eq(p.active, true, 'so the pacer is still "active"')
  await p.play(pcm(1000, 2))
  t.eq(w.sends[50].at, 1000 - LEAD_MS, 'the second part\'s first piece is due when the first part\'s last piece is (minus the lead): no gap')
  t.ok(w.sends[50].at >= handedAt, '(and never earlier than now)')
  t.eq(p.sentMs, 2000, 'two seconds on one clock')
}
{
  // The second part arrives only after the first has been spoken: a new run, and no attempt to "catch up".
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(500, 1))
  w.t += 3000   // the second part took three seconds to make
  const before = w.sends.length
  await p.play(pcm(500, 2))
  const second = w.sends.slice(before)
  t.eq(second[0].at, w.sends[before - 1].at + 3000, 'a part that arrives late starts when it arrives')
  t.eq(second.filter((s) => s.at === second[0].at).length, Math.floor(LEAD_MS / CHUNK_MS) + 1, 'with its own opening lead, like any new line')
  t.eq(p.sentMs, 500, 'on a fresh clock (the silence in between is real silence, not something to make up)')
}
{
  // A pause is a silence before the next line; with nothing pending it means nothing.
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  p.pause(500)
  t.eq(p.sentMs, 0, 'a pause before anything has been said does nothing')
  await p.play(pcm(200))
  w.t += 1000   // everything has been spoken by now
  p.pause(500)
  t.eq(p.sentMs, 200, 'a pause after everything has been spoken does nothing either (the next line is a new run anyway)')
  const w2 = world()
  const p2 = createPacer({ send: w2.send, now: w2.now, sleep: w2.sleep })
  await p2.play(pcm(1000))
  for (const bad of [-100, Number.NaN, undefined, null, 'x']) p2.pause(bad)
  t.eq(p2.sentMs, 1000, 'a pause that is negative or not a number is zero')
}
{
  // a gap between two lines is heard as a gap of that length
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(200, 1))     // handed over by t = 60; spoken by 200
  p.pause(300)
  const before = w.sends.length
  await p.play(pcm(100, 2))
  t.eq(w.sends[before].at, 200 + 300 - LEAD_MS, 'the next line\'s first piece goes out 300 ms after the first line is over (less the lead)')
}

// =========================================================================================================
t.section('8. "drain" waits until everything handed over has been spoken')
{
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(1000))
  t.eq(w.t, ideal(49), 'play returns as soon as the last piece is handed over (140 ms before the end)')
  t.eq(p.active, true, 'the pacer is active')
  const ok = await p.drain()
  t.eq(ok, true, 'drain says the speech finished')
  t.eq(w.t, 1000, 'and it waited exactly until the sound was over')
  t.eq([p.active, p.pendingMs, p.sentMs], [false, 0, 0], 'afterwards the pacer is idle with a fresh clock')
  const before = w.sends.length
  await p.play(pcm(200, 4))
  t.eq(w.sends[before].at, 1000, 'and the next line starts at once, on its own clock')
}
{
  t.eq(await createPacer({ send: () => {} }).drain(), true, 'draining a pacer that never played returns at once')
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(100))
  w.t += 5000
  const slept = w.sleeps.length
  t.eq(await p.drain(), true, 'draining after the sound is long over returns true...')
  t.eq(w.sleeps.length, slept, '...without waiting')
}
{
  // drain on a cancelled speech says so
  const w = world()
  let stale = false
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep, isStale: () => stale })
  await p.play(pcm(1000))
  stale = true
  t.eq(await p.drain(), false, 'drain on a cancelled speech returns false')
  t.eq([p.active, p.sentMs], [false, 0], 'and still leaves the pacer clean')
}

// =========================================================================================================
t.section('9. cancelling')
{
  // cancelled while sending: stops at the next piece
  const w = world()
  let stale = false
  let count = 0
  const p = createPacer({ send: (c) => { w.send(c); count += 1; if (count === 10) stale = true }, now: w.now, sleep: w.sleep, isStale: () => stale })
  t.eq(await p.play(pcm(2000)), false, 'play says it was cancelled')
  t.eq(w.sends.length, 10, 'and not a piece more was sent after the cancel')
}
{
  // cancelled during a wait: nothing is sent after the wait
  const w = world()
  let stale = false
  const sleep = async (ms) => { await w.sleep(ms); if (w.t > 500) stale = true }
  const p = createPacer({ send: w.send, now: w.now, sleep, isStale: () => stale })
  t.eq(await p.play(pcm(2000)), false, 'cancelled while waiting: false')
  const sentAfter = w.sends.filter((s) => s.at > 500).length
  t.eq(sentAfter, 0, 'and nothing is sent once the wait that crossed the cancel is over')
}
{
  // already cancelled before it began
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep, isStale: () => true })
  t.eq(await p.play(pcm(500)), false, 'a speech that was cancelled before it began is not played')
  t.eq(w.sends.length, 0, 'not a piece is sent')
  t.eq(p.active, false, 'and the pacer is not left "active"')
}
{
  // reset forgets the run (after an interruption: the service dropped what it had)
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  await p.play(pcm(2000))
  t.eq(p.active, true, 'before: active')
  p.reset()
  t.eq([p.active, p.pendingMs, p.sentMs, p.elapsed()], [false, 0, 0, 0], 'reset: nothing pending, a fresh clock')
  const before = w.sends.length
  await p.play(pcm(100))
  t.eq(w.sends[before].at, w.t, 'and the next line starts straight away')
}

// =========================================================================================================
t.section('10. a send that fails is the caller\'s to handle')
{
  const w = world()
  const boom = Object.assign(new Error('socket closed'), { code: 'socket-closed' })
  let count = 0
  const p = createPacer({ send: (c) => { count += 1; if (count === 4) throw boom; w.send(c) }, now: w.now, sleep: w.sleep })
  await t.rejects(() => p.play(pcm(1000)), 'play rejects with the error the send threw', 'socket-closed')
  t.eq(w.sends.length, 3, 'the pieces before the failure were sent')
  t.eq(p.sentMs, 60, 'and only they are counted (the failed piece is not)')
}
{
  const w = world()
  const p = createPacer({ send: () => { throw new Error('nope') }, now: w.now, sleep: w.sleep })
  await t.rejects(() => p.play(pcm(100)), 'a send that fails at once rejects at once')
  p.reset()
  t.eq([p.active, p.sentMs], [false, 0], 'and the caller can reset the pacer afterwards')
}
t.throws(() => createPacer(), 'a pacer needs somewhere to send to (no arguments)')
t.throws(() => createPacer({}), 'a pacer needs somewhere to send to (no function)')
t.throws(() => createPacer({ send: 'x' }), 'a pacer needs somewhere to send to (not a function)')
{
  let message = ''
  try { createPacer({}) } catch (e) { message = `${e?.name}: ${e?.message}` }
  t.ok(/TypeError.*send/i.test(message), 'and the mistake is named', message)
}

// =========================================================================================================
t.section('11. what the pacer reports')
{
  const w = world()
  const p = createPacer({ send: w.send, now: w.now, sleep: w.sleep })
  t.eq([p.active, p.pendingMs, p.sentMs, p.elapsed()], [false, 0, 0, 0], 'idle: nothing active, nothing pending')
  const playing = p.play(pcm(1000))
  await playing
  t.eq(p.sentMs, 1000, 'sentMs: what was handed over')
  t.near(p.pendingMs, 1000 - w.t, 1e-9, 'pendingMs: what is still to be spoken')
  t.near(p.elapsed(), w.t, 1e-9, 'elapsed: where the speaking clock is')
  w.t += 100
  t.near(p.pendingMs, 1000 - w.t, 1e-9, 'pendingMs goes down as the clock goes on (40 ms left)')
  w.t += 5000
  t.eq([p.active, p.pendingMs], [false, 0], 'and is zero (never negative) once it is all spoken')
}

// =========================================================================================================
t.section('12. the real clock (a quick check that the defaults work)')
{
  const sent = []
  const p = createPacer({ send: (c) => sent.push(c.length) })
  const started = performance.now()
  await p.play(pcm(120))               // six pieces: all inside the lead, so they go at once
  const handedOver = performance.now() - started
  t.eq(sent.length, 6, 'six pieces of 20 ms')
  t.ok(handedOver < 100, 'a line shorter than the lead is handed over at once, with the real clock too', `${handedOver.toFixed(1)} ms`)
  await p.drain()
  const spoken = performance.now() - started
  t.ok(spoken >= 100 && spoken < 1500, 'and drain returns when it has been spoken (about 120 ms)', `${spoken.toFixed(1)} ms`)
}

t.finish()
