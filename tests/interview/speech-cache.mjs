// The short-lived memory of interviewer speech that has already been made (services/interview/avatar/speech-cache.js).
//
// What must hold, because the cache sits between a candidate and what the interviewer says:
//   - a cached line is returned only for exactly the same words, voice and delivery (the key can never mix two lines up);
//   - two requests for the same line at the same moment cost one job, not two;
//   - a failure is never kept (the next request tries again), and a failing job fails every caller that was waiting for it;
//   - memory is bounded in bytes and in age, and a job that is still running is never thrown away under its callers;
//   - but a job that never answers is given up on after a deadline, so it cannot make every later request for that line
//     wait for it for as long as the server runs.
//
// Pure module (node:crypto only):  node --no-warnings tests/interview/speech-cache.mjs
import { createSuite } from './internal-avatar-test-kit.mjs'
import { createSpeechCache, speechCacheKey, SPEECH_CACHE_MAX_BYTES, SPEECH_CACHE_TTL_MS, SPEECH_CACHE_PENDING_MS, SPEECH_CACHE_LASTING_TTL_MS } from '../../services/interview/avatar/speech-cache.js'

const t = createSuite('speech-cache')
const line = (n, bytes = 100) => ({ audioBase64: 'A'.repeat(bytes), sampleRate: 16000, format: 'pcm_s16le', channels: 1, durationMs: n })
const clock = (start = 1_000_000) => { let now = start; return { now: () => now, tick: (ms) => { now += ms } } }
const deferred = () => { let resolve; let reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej }); return { promise, resolve, reject } }
const tick = () => new Promise((r) => setImmediate(r))

// =========================================================================================================
t.section('1. the key: the same words in the same voice, and nothing else, share one')
{
  const base = { text: 'Tell me about yourself.', voice: 'sage', instructions: 'Speak calmly.' }
  const k = speechCacheKey(base)
  t.ok(/^[0-9a-f]{64}$/.test(k), 'a key is a fixed-length hash, not the words themselves (the words never sit in a map key)')
  t.eq(speechCacheKey({ ...base }), k, 'the same inputs give the same key')
  t.eq(speechCacheKey({ ...base, text: '  Tell me about yourself.  ' }), k, 'spaces around the text do not matter')
  t.ok(speechCacheKey({ ...base, text: 'Tell me about yourself!' }) !== k, 'different words, different key')
  t.ok(speechCacheKey({ ...base, voice: 'coral' }) !== k, 'a different voice, a different key (a line is never played in someone else\'s voice)')
  t.ok(speechCacheKey({ ...base, instructions: 'Speak warmly.' }) !== k, 'a different delivery, a different key')
  t.ok(speechCacheKey({ text: 'x', voice: 'a', instructions: 'bc' }) !== speechCacheKey({ text: 'x', voice: 'ab', instructions: 'c' }), 'the parts of a key cannot be shifted into each other')
  t.ok(speechCacheKey({ text: 'bc', voice: 'a', instructions: '' }) !== speechCacheKey({ text: 'c', voice: 'a', instructions: 'b' }), '...in any direction')
  t.eq(speechCacheKey({ text: 'x' }), speechCacheKey({ text: 'x', voice: '', instructions: '' }), 'a missing voice or delivery is the same as an empty one')
  t.eq(typeof speechCacheKey(), 'string', 'no input at all still gives a key rather than a crash')
  t.eq(typeof speechCacheKey(null), 'string', 'null too')
  t.ok(speechCacheKey({ text: null }) === speechCacheKey({ text: '' }) && speechCacheKey({ text: undefined }) === speechCacheKey({ text: '' }), 'no text is the same as empty text')
}

// =========================================================================================================
t.section('2. made once, remembered')
{
  const cache = createSpeechCache()
  let made = 0
  const make = async () => { made += 1; return line(made) }
  const a = await cache.getOrMake('k1', make)
  const b = await cache.getOrMake('k1', make)
  t.eq(made, 1, 'asking twice makes the line once')
  t.ok(a === b, 'and the second answer is the very same audio')
  const c = await cache.getOrMake('k2', make)
  t.eq([made, c.durationMs], [2, 2], 'a different line is made separately')
  t.eq(cache.stats(), { entries: 2, bytes: 200, hits: 1, joins: 0, misses: 2 }, 'the counters say what happened: one hit, two lines made')
  t.ok(cache.has('k1') && cache.has('k2') && !cache.has('k3'), '"has" says which lines are made or being made')
  cache.clear()
  t.eq(cache.stats().entries, 0, 'clear forgets everything')
  await cache.getOrMake('k1', make)
  t.eq(made, 3, 'and a line asked for after that is made again')
}

// =========================================================================================================
t.section('3. two requests at the same moment are one job')
{
  const cache = createSpeechCache()
  const gate = deferred()
  let made = 0
  const slow = () => { made += 1; return gate.promise }
  const first = cache.getOrMake('k', slow)
  const second = cache.getOrMake('k', slow)
  const third = cache.getOrMake('k', slow)
  t.ok(cache.has('k'), 'a line being made counts as made-or-being-made (so nobody starts a second job)')
  await tick()
  t.eq(made, 1, 'three callers, one job')
  gate.resolve(line(7))
  const results = await Promise.all([first, second, third])
  t.ok(results[0] === results[1] && results[1] === results[2] && results[0].durationMs === 7, 'all three get the same result')
  t.eq(cache.stats().joins, 2, 'two of them joined a job that was already running')
  t.eq(cache.stats().misses, 1, 'and one started it')
}

// =========================================================================================================
t.section('4. a failure is never kept')
{
  const cache = createSpeechCache()
  let calls = 0
  const flaky = async () => { calls += 1; if (calls === 1) throw Object.assign(new Error('the speech service is busy'), { code: 'busy' }); return line(calls) }
  await t.rejects(() => cache.getOrMake('k', flaky), 'the first request fails', 'busy')
  t.ok(!cache.has('k'), 'and nothing is kept for it')
  const ok = await cache.getOrMake('k', flaky)
  t.eq([calls, ok.durationMs], [2, 2], 'the next request tries again, and succeeds')
  t.ok(cache.has('k'), 'and that success is kept')
}
{
  // callers waiting for a job that fails all fail with it, and the next caller starts a fresh job
  const cache = createSpeechCache()
  const gate = deferred()
  let made = 0
  const make = () => { made += 1; return gate.promise }
  const waiting = [cache.getOrMake('k', make), cache.getOrMake('k', make)]
  const settled = Promise.allSettled(waiting)
  gate.reject(Object.assign(new Error('boom'), { code: 'boom' }))
  const results = await settled
  t.eq(results.map((r) => r.status), ['rejected', 'rejected'], 'every caller that was waiting is told it failed')
  t.eq(results.map((r) => r.reason?.code), ['boom', 'boom'], 'with the real error')
  t.ok(!cache.has('k'), 'and nothing is left behind')
  const fresh = await cache.getOrMake('k', async () => { made += 1; return line(99) })
  t.eq([made, fresh.durationMs], [2, 99], 'a later request makes the line afresh')
}
{
  // a maker that throws at once (not a rejected promise) behaves the same way
  const cache = createSpeechCache()
  await t.rejects(() => cache.getOrMake('k', () => { throw Object.assign(new Error('sync'), { code: 'sync' }) }), 'a maker that throws straight away is a rejection, not a crash', 'sync')
  t.ok(!cache.has('k'), 'and is not kept')
  await t.rejects(() => cache.getOrMake('k2', undefined), 'no maker at all is a rejection too')
  t.ok(!cache.has('k2'), 'and is not kept either')
}

// =========================================================================================================
t.section('5. old lines are forgotten')
{
  const c = clock()
  const cache = createSpeechCache({ ttlMs: 60_000, now: c.now })
  let made = 0
  const make = async () => { made += 1; return line(made) }
  await cache.getOrMake('k', make)
  c.tick(59_000)
  await cache.getOrMake('k', make)
  t.eq(made, 1, 'a line is still there just before its time is up')
  c.tick(2_000)
  t.ok(!cache.has('k'), 'and gone just after')
  await cache.getOrMake('k', make)
  t.eq(made, 2, 'so it is made again if it is asked for then')
  t.eq(cache.stats().entries, 1, 'without the old one lingering')
}
{
  // the clock starts when the line is FINISHED, and a job that is still running is never dropped for being old
  const c = clock()
  const cache = createSpeechCache({ ttlMs: 60_000, now: c.now })
  const gate = deferred()
  let made = 0
  const p = cache.getOrMake('slow', () => { made += 1; return gate.promise })
  await tick()
  c.tick(300_000)
  t.ok(cache.has('slow'), 'a job still running after the time limit is not thrown away under the people waiting for it')
  const joined = cache.getOrMake('slow', () => { made += 1; return Promise.resolve(line(0)) })
  await tick()
  t.eq(made, 1, 'and a new request still joins it')
  gate.resolve(line(5))
  await Promise.all([p, joined])
  c.tick(30_000)
  t.ok(cache.has('slow'), 'once finished, it lives for the full time from the moment it finished')
  c.tick(31_000)
  t.ok(!cache.has('slow'), 'and then goes')
}

// =========================================================================================================
t.section('6. memory is bounded')
{
  const c = clock()
  const cache = createSpeechCache({ maxBytes: 1000, ttlMs: 10 * 60_000, now: c.now })
  for (let i = 0; i < 8; i += 1) {
    await cache.getOrMake(`k${i}`, async () => line(i, 300))
    c.tick(10)
  }
  const s = cache.stats()
  t.ok(s.bytes <= 1000, 'after eight lines of 300 bytes the memory held is within the budget', String(s.bytes))
  t.ok(!cache.has('k0') && !cache.has('k1') && !cache.has('k2') && !cache.has('k3') && !cache.has('k4'), 'the oldest lines were let go first')
  t.ok(cache.has('k7') && cache.has('k6') && cache.has('k5'), 'and the newest lines are kept')
}
{
  // a line bigger than the whole budget is still returned to the caller; it just isn't kept
  const cache = createSpeechCache({ maxBytes: 100 })
  const big = await cache.getOrMake('big', async () => line(1, 5000))
  t.eq(big.audioBase64.length, 5000, 'a line larger than the whole budget is still delivered')
  t.ok(cache.stats().bytes <= 100, 'but the memory stays within budget')
}
{
  // a running job is never evicted to make room
  const cache = createSpeechCache({ maxBytes: 200 })
  const gate = deferred()
  let made = 0
  const running = cache.getOrMake('running', () => { made += 1; return gate.promise })
  await cache.getOrMake('a', async () => line(1, 150))
  await cache.getOrMake('b', async () => line(2, 150))
  t.ok(cache.has('running'), 'a job that is running stays, whatever the others do')
  gate.resolve(line(3, 50))
  await running
  t.eq(made, 1, '(and it was only made once)')
}
{
  // things that are not audio count as nothing, and cannot break the sums
  const cache = createSpeechCache({ maxBytes: 10 })
  for (const v of [null, undefined, 7, 'text', {}, { audioBase64: 5 }]) await cache.getOrMake(`weird-${String(v)}`, async () => v)
  t.eq(cache.stats().bytes, 0, 'results that carry no audio take no space in the sums')
}
t.eq([SPEECH_CACHE_MAX_BYTES, SPEECH_CACHE_TTL_MS], [24 * 1024 * 1024, 10 * 60 * 1000], 'the defaults: 24 MB and ten minutes (a candidate on the welcome screen)')
{
  // 24 MB holds a couple of dozen lines: check the claim in the file header against the real size of a line
  const bytesOfTenSeconds = Math.ceil(10 * 16000 * 2 * 4 / 3)   // 16 kHz, 16-bit, base64
  t.ok(SPEECH_CACHE_MAX_BYTES / bytesOfTenSeconds >= 20, 'at ten seconds of speech a line, the budget holds at least twenty lines', String(SPEECH_CACHE_MAX_BYTES / bytesOfTenSeconds))
}

// =========================================================================================================
t.section('7. different caches do not share anything')
{
  const a = createSpeechCache()
  const b = createSpeechCache()
  await a.getOrMake('k', async () => line(1))
  t.ok(a.has('k') && !b.has('k'), 'each cache holds its own lines')
  t.eq(a.stats().misses + b.stats().misses, 1, 'and counts its own requests')
}

// =========================================================================================================
t.section('7b. fixed lines (the "mm-hm, thank you" bank) are kept for hours, not minutes')
{
  // The acknowledgements are the same words for everyone, so a line made once is ready for every later interview in that voice
  // instead of being made again after ten minutes. Everything else about the cache (bounded memory, failures not kept, a
  // deadline for a stuck job) is unchanged.
  t.ok(SPEECH_CACHE_LASTING_TTL_MS >= 60 * 60_000 && SPEECH_CACHE_LASTING_TTL_MS <= 24 * 60 * 60_000, `a lasting line lives for hours (${SPEECH_CACHE_LASTING_TTL_MS / 3_600_000} h)`)
  t.ok(SPEECH_CACHE_LASTING_TTL_MS > SPEECH_CACHE_TTL_MS, 'much longer than an ordinary line')
  const c = clock()
  const cache = createSpeechCache({ ttlMs: 60_000, now: c.now })
  let made = 0
  const make = async () => { made += 1; return line(made) }
  await cache.getOrMake('plain', make)
  await cache.getOrMake('fixed', make, { lasting: true })
  t.eq(made, 2, 'both were made')
  c.tick(61_000)
  t.ok(!cache.has('plain'), 'the ordinary line is gone after its ten minutes (here: one)')
  t.ok(cache.has('fixed'), 'the fixed line is still there')
  c.tick(SPEECH_CACHE_LASTING_TTL_MS - 62_000)
  t.ok(cache.has('fixed'), 'and stays until just before its time is up')
  c.tick(2_000)
  t.ok(!cache.has('fixed'), 'and then goes')
  await cache.getOrMake('fixed', make, { lasting: true })
  t.eq(made, 3, 'so it is made again if it is asked for then')

  // a line asked for with and without the flag is one line: the first request decides how long it lives
  const c2 = clock()
  const cache2 = createSpeechCache({ ttlMs: 60_000, now: c2.now })
  let made2 = 0
  const make2 = async () => { made2 += 1; return line(made2) }
  await cache2.getOrMake('k', make2, { lasting: true })
  await cache2.getOrMake('k', make2)
  t.eq(made2, 1, 'asking for it again without the flag is a hit, not a second job')
  c2.tick(120_000)
  t.ok(cache2.has('k'), 'and it keeps the long life it was given')

  // odd options are ignored, never a crash
  for (const options of [undefined, null, 'lasting', 5, [], {}, { lasting: 'yes' }, { lasting: 0 }]) {
    const c3 = clock()
    const cache3 = createSpeechCache({ ttlMs: 60_000, now: c3.now })
    await cache3.getOrMake('k', async () => line(1), options)
    c3.tick(61_000)
    t.ok(!cache3.has('k'), `options ${JSON.stringify(options) ?? 'undefined'} give an ordinary line`)
  }

  // memory is still bounded: a lasting line is the oldest-first like any other when space runs out
  const c4 = clock()
  const cache4 = createSpeechCache({ maxBytes: 250, ttlMs: 60_000, now: c4.now })
  await cache4.getOrMake('a', async () => line(1, 100), { lasting: true })
  c4.tick(10)
  await cache4.getOrMake('b', async () => line(2, 100))
  c4.tick(10)
  await cache4.getOrMake('c', async () => line(3, 100))
  t.ok(cache4.stats().bytes <= 250, 'the byte limit holds with lasting lines in it')
  t.ok(!cache4.has('a') && cache4.has('b') && cache4.has('c'), 'and the oldest goes first, lasting or not')
}

// =========================================================================================================
t.section('8. a job that never answers is given up on, and does not block the line')
const unhandled = []
const onUnhandled = (reason) => { unhandled.push(reason) }
process.on('unhandledRejection', onUnhandled)
// (the cache's deadline timers are deliberately unref'd -- a server must never be held open by one -- so, with nothing else
// to keep this script's event loop going, it needs a handle of its own while it waits for them)
const keepAlive = setInterval(() => {}, 1000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
{
  const cache = createSpeechCache({ pendingMs: 40 })
  let made = 0
  const never = () => { made += 1; return new Promise(() => {}) }
  const first = cache.getOrMake('k', never)
  const second = cache.getOrMake('k', never)
  await tick()
  t.eq(made, 1, 'two callers, one stuck job')
  t.ok(cache.has('k'), 'while the job is within its time, the line counts as being made')
  const results = await Promise.allSettled([first, second])
  t.eq(results.map((r) => r.status), ['rejected', 'rejected'], 'when its time is up, everyone waiting for it is told it failed')
  t.eq(results.map((r) => r.reason?.code), ['speech-timeout', 'speech-timeout'], 'with a code that says why')
  t.ok(!cache.has('k'), 'and nothing is kept for it')
  t.eq(cache.stats().entries, 0, 'not even a trace of the stuck job')
  const fresh = await cache.getOrMake('k', async () => { made += 1; return line(5) })
  t.eq([made, fresh.durationMs], [2, 5], 'the next request makes the line afresh instead of waiting on the stuck job')
  t.ok(cache.has('k'), 'and that line is kept')
}
{
  // what the abandoned job says later is ignored: it must not replace the line made afterwards, nor be kept
  const cache = createSpeechCache({ pendingMs: 30 })
  const late = deferred()
  const stuck = cache.getOrMake('k', () => late.promise)
  await t.rejects(() => stuck, 'the stuck job is given up on', 'speech-timeout')
  const fresh = await cache.getOrMake('k', async () => line(2))
  late.resolve(line(99))
  await tick(); await tick()
  const again = await cache.getOrMake('k', async () => line(3))
  t.eq([fresh.durationMs, again.durationMs], [2, 2], 'a late answer from the abandoned job changes nothing: the line made afterwards stays')
  t.eq(cache.stats().entries, 1, 'and adds no entry')
}
{
  // ...and a late FAILURE of the abandoned job does not remove the line made afterwards, or crash anything
  const cache = createSpeechCache({ pendingMs: 30 })
  const late = deferred()
  await t.rejects(() => cache.getOrMake('k', () => late.promise), 'the stuck job is given up on', 'speech-timeout')
  await cache.getOrMake('k', async () => line(4))
  late.reject(Object.assign(new Error('too late'), { code: 'late' }))
  await sleep(10)
  t.ok(cache.has('k'), 'a late failure of the abandoned job does not take away the line made afterwards')
}
{
  // a job that answers in time is untouched by the deadline, and the deadline is for jobs, not for lines
  const cache = createSpeechCache({ pendingMs: 30 })
  const quick = await cache.getOrMake('k', async () => { await sleep(10); return line(1) })
  t.eq(quick.durationMs, 1, 'a job that answers within its time delivers its line')
  await sleep(60)
  t.ok(cache.has('k'), 'and the line is still there after the deadline would have passed (the deadline is for a job, not a made line)')
  // a failure that comes before the deadline is the real failure, not a timeout
  const failing = createSpeechCache({ pendingMs: 200 })
  const err = await failing.getOrMake('k', async () => { await sleep(5); throw Object.assign(new Error('boom'), { code: 'boom' }) }).catch((e) => e)
  t.eq(err.code, 'boom', 'a job that fails before its deadline reports its own error')
}
{
  // nonsense deadlines fall back to the default rather than failing every job at once (or never)
  for (const bad of [0, -5, NaN, Infinity, 'soon', null]) {
    const cache = createSpeechCache({ pendingMs: bad })
    const out = await cache.getOrMake('k', async () => { await sleep(15); return line(8) }).catch((e) => e)
    t.eq(out.durationMs, 8, `a deadline of ${String(bad)} does not make a healthy job fail`)
  }
  t.eq(SPEECH_CACHE_PENDING_MS, 25_000, 'the default deadline: 25 seconds (longer than a healthy line, and than the 20 s the page waits)')
}
{
  // a job that settles, either way, takes its deadline timer away with it (nothing is left ticking for 25 seconds per line)
  const realSet = globalThis.setTimeout
  const realClear = globalThis.clearTimeout
  const made = new Set()
  const cleared = new Set()
  globalThis.setTimeout = (fn, ms, ...rest) => { const handle = realSet(fn, ms, ...rest); if (ms === 12_345) made.add(handle); return handle }
  globalThis.clearTimeout = (handle) => { cleared.add(handle); return realClear(handle) }
  try {
    const cache = createSpeechCache({ pendingMs: 12_345 })
    await cache.getOrMake('ok', async () => line(1))
    await cache.getOrMake('bad', async () => { throw new Error('boom') }).catch(() => {})
    await tick()
    t.eq([made.size, [...made].every((handle) => cleared.has(handle))], [2, true], 'a job that settles, whether it works or fails, clears its deadline timer')
    const before = made.size
    void cache.getOrMake('pending', () => new Promise(() => {}))
    await tick()
    const waiting = [...made].slice(before)
    t.ok(waiting.length === 1 && waiting.every((handle) => typeof handle.hasRef === 'function' && handle.hasRef() === false), 'and the timer of a job that is still waiting does not keep the server process alive')
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear }
}
{
  // the deadline timer does not keep the process alive (a job that settles clears it, and a pending one is unref'd)
  const cache = createSpeechCache({ pendingMs: 60_000 })
  await cache.getOrMake('k', async () => line(1))
  void cache.getOrMake('stuck', () => new Promise(() => {}))
  await tick()
  t.ok(true, '(a stuck job with a long deadline is left pending here; the run ending on its own proves its timer does not hold the process open)')
}
await sleep(20)
clearInterval(keepAlive)
process.off('unhandledRejection', onUnhandled)
t.eq(unhandled.length, 0, 'none of this left a rejection nobody handled', unhandled.map((e) => String(e?.message || e)).join('; '))

t.finish()
