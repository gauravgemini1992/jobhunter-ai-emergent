#!/usr/bin/env node
// Nov 2026 -- the job-search result cache that is bounded by BYTES (services/jobs/search-cache.js), and how jobs.service.js uses it.
//
// WHAT HAPPENED (Render, 5 Nov 2026, 04:42:10 UTC): the web process died with "JavaScript heap out of memory" and was restarted;
// the site answered 502 for about three minutes. jobs.service.js kept every search it had answered in a Map of up to 500 entries, each
// holding the WHOLE merged result set (5-12 MB), so a handful of different searches in a minute held more than the 259 MB V8 heap allows,
// and one live board (Arbeitnow, a 5.6 MB JSON body re-parsed on every miss) was enough to tip it over. The only limit was the NUMBER of
// entries. This suite pins the fix:
//   1. the settings are clamped (a typo cannot switch a safety bound off);
//   2. the size estimate is never smaller than what a result set really costs (measured against the real heap), so "bytes held" is honest;
//   3. the cache never exceeds its byte budget, its entry cap or its time-to-live; the least recently used entry goes first; a result that
//      cannot be kept is still returned; under heap pressure the cache empties itself instead of growing;
//   4. identical searches share one fetch, and only a few fan-outs run at once;
//   5. THE CRASH ITSELF: in a child process with a small heap, the old unbounded Map dies with "heap out of memory" while the new cache,
//      fed the very same searches, survives;
//   6. jobs.service.js really uses all of it (static guards: the old `_jobsCache` is gone).
//
// Fully offline. The clock and the heap statistics are injected for the unit sections.
//
// Run with: node tests/jobs/search-cache.mjs

import { readFileSync, readdirSync, statSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import v8 from 'node:v8'
import vm from 'node:vm'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const MB = 1024 * 1024

const {
  createSearchCache, createSingleFlight, createLimiter, resolveSearchCacheConfig, estimateJobBytes, estimateJobsBytes, readHeap,
  DEFAULT_TTL_MS, DEFAULT_MAX_ENTRIES, DEFAULT_CONCURRENCY, DEFAULT_PRESSURE_RATIO, MIN_BUDGET_BYTES, MAX_BUDGET_BYTES,
} = await import('../../services/jobs/search-cache.js')

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ------------------------------------------------------------------------------------------------ 1. settings
{
  const heap = limitMb => () => ({ used: 10 * MB, limit: limitMb * MB })
  const d = resolveSearchCacheConfig({}, heap(259))
  assert(d.maxBytes === Math.round(259 * MB * 0.1), `budget = a tenth of the V8 heap limit (259 MB -> ${(d.maxBytes / MB).toFixed(1)} MB)`)
  assert(d.maxEntries === 60 && d.ttlMs === 3_600_000 && d.pressureRatio === 0.72 && d.concurrency === 2, 'defaults: 60 entries, one hour, pressure at 72% of the heap, two fan-outs at a time')
  assert(DEFAULT_MAX_ENTRIES === 60 && DEFAULT_TTL_MS === 3_600_000 && DEFAULT_PRESSURE_RATIO === 0.72 && DEFAULT_CONCURRENCY === 2, 'the exported defaults agree')
  assert(resolveSearchCacheConfig({}, heap(2000)).maxBytes === MAX_BUDGET_BYTES && MAX_BUDGET_BYTES === 48 * MB, 'a big heap cannot raise the budget above 48 MB')
  assert(resolveSearchCacheConfig({}, heap(50)).maxBytes === MIN_BUDGET_BYTES && MIN_BUDGET_BYTES === 12 * MB, 'a small heap cannot lower the budget under 12 MB')
  assert(resolveSearchCacheConfig({}, () => { throw new Error('no heap') }).maxBytes === 24 * MB, 'an unreadable heap gives a 24 MB budget instead of a crash')
  assert(resolveSearchCacheConfig({}, () => ({ used: 1, limit: 0 })).maxBytes === 24 * MB, 'a heap limit of 0 is unreadable too')
  const env = o => resolveSearchCacheConfig(o, heap(259))
  assert(env({ JOB_SEARCH_CACHE_MAX_MB: '30' }).maxBytes === 30 * MB, 'JOB_SEARCH_CACHE_MAX_MB=30 sets 30 MB')
  assert(env({ JOB_SEARCH_CACHE_MAX_MB: '2' }).maxBytes === 12 * MB && env({ JOB_SEARCH_CACHE_MAX_MB: '9999' }).maxBytes === 48 * MB, 'MAX_MB is clamped into 12..48')
  assert(env({ JOB_SEARCH_CACHE_MAX_MB: 'abc' }).maxBytes === d.maxBytes && env({ JOB_SEARCH_CACHE_MAX_MB: '0' }).maxBytes === d.maxBytes && env({ JOB_SEARCH_CACHE_MAX_MB: '-3' }).maxBytes === d.maxBytes, 'an unreadable, zero or negative MAX_MB gives the derived default')
  assert(env({ JOB_SEARCH_CACHE_MAX_ENTRIES: '10' }).maxEntries === 10 && env({ JOB_SEARCH_CACHE_MAX_ENTRIES: '0' }).maxEntries === 60 && env({ JOB_SEARCH_CACHE_MAX_ENTRIES: '100000' }).maxEntries === 500 && env({ JOB_SEARCH_CACHE_MAX_ENTRIES: 'x' }).maxEntries === 60, 'MAX_ENTRIES: 1..500, unreadable or zero -> 60')
  assert(env({ JOB_SEARCH_CACHE_TTL_MS: '1000' }).ttlMs === 60_000 && env({ JOB_SEARCH_CACHE_TTL_MS: '99999999999' }).ttlMs === 6 * 3_600_000 && env({ JOB_SEARCH_CACHE_TTL_MS: '120000' }).ttlMs === 120_000, 'TTL is clamped into one minute .. six hours')
  assert(env({ JOB_SEARCH_CACHE_HEAP_PRESSURE: '0.1' }).pressureRatio === 0.4 && env({ JOB_SEARCH_CACHE_HEAP_PRESSURE: '2' }).pressureRatio === 0.95 && env({ JOB_SEARCH_CACHE_HEAP_PRESSURE: 'x' }).pressureRatio === 0.72 && env({ JOB_SEARCH_CACHE_HEAP_PRESSURE: '0.6' }).pressureRatio === 0.6, 'the pressure ratio is clamped into 0.4..0.95')
  assert(env({ JOB_SEARCH_CONCURRENCY: '0' }).concurrency === 2 && env({ JOB_SEARCH_CONCURRENCY: '99' }).concurrency === 8 && env({ JOB_SEARCH_CONCURRENCY: '3' }).concurrency === 3 && env({ JOB_SEARCH_CONCURRENCY: 'many' }).concurrency === 2, 'concurrency is 1..8, unreadable or zero -> 2')
  assert(resolveSearchCacheConfig(undefined, heap(259)).maxEntries === 60 && resolveSearchCacheConfig(null, heap(259)).concurrency === 2, 'no environment object is the default')
  const real = readHeap()
  assert(real.used > 0 && real.limit > real.used, `readHeap() reports the real V8 numbers (${(real.used / MB).toFixed(0)} MB used of ${(real.limit / MB).toFixed(0)} MB)`)
}

// ------------------------------------------------------------------------------------------------ 2. the size estimate
{
  assert(estimateJobBytes(null) === 0 && estimateJobBytes(undefined) === 0 && estimateJobBytes('x') === 0 && estimateJobBytes(42) === 0 && estimateJobsBytes(null) === 0 && estimateJobsBytes('x') === 0, 'nothing that is not a job or a list of jobs has a size')
  const empty = estimateJobBytes({})
  const withText = estimateJobBytes({ description: 'a'.repeat(1000) })
  assert(empty >= 600 && withText - empty === 1000 * 2 + 24, 'a job costs a fixed base plus two bytes per character plus a string header')
  const d = 'a'.repeat(1000)
  assert(estimateJobBytes({ description: d, description_html: d }) === estimateJobBytes({ description: d }) , 'the legacy shape points description_html at the SAME string as description: it is not counted twice')
  assert(estimateJobBytes({ description: d, description_html: d + 'x' }) > estimateJobBytes({ description: d }) + 2000, 'a different description_html is counted')
  assert(estimateJobBytes({ tags: ['a'.repeat(100), 'b'.repeat(100)] }) > empty + 400 && estimateJobBytes({ meta: { k: 'v'.repeat(100) } }) > empty + 200, 'array and object fields are counted one level deep')
  assert(estimateJobsBytes([{}, {}]) === 64 + 16 + 2 * empty, 'a list costs its jobs plus a small header')
}
{
  // The estimate against the REAL heap. gc() comes from a flag-free trick so the suite needs no --expose-gc.
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc')
  const words = (n, seed) => { let s = ''; let x = ((seed + 1) * 2654435761) >>> 0; while (s.length < n) { x = (x * 1664525 + 1013904223) >>> 0; s += 'w' + x.toString(36) + ' ' } return s.slice(0, n) }
  const flatOne = s => Buffer.from(s, 'latin1').toString('latin1')
  const flatTwo = s => Buffer.from(s, 'utf16le').toString('utf16le')
  const make = (i, flat, apos) => {
    const description = flat(words(6800, i) + apos)
    return {
      external_id: `ext-${i}-${words(12, i)}`, title: `Senior Engineer ${words(20, i + 1)}`, company: `Company ${words(10, i + 2)}`, location: `Pune, India ${words(6, i)}`,
      description, description_html: description, description_text: flat(words(3900, i + 9) + apos),
      url: `https://example.com/jobs/${words(30, i + 3)}`, application_url: `https://example.com/apply/${words(30, i + 4)}`,
      source: 'direct:greenhouse', source_job_id: words(10, i + 5), posted_date: new Date().toISOString(), created: new Date().toISOString(),
      first_seen_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), last_verified_at: new Date().toISOString(),
      remote: false, job_types: ['full_time'], workplace_type: 'onsite', status: 'active', source_metadata: { board: 'x' + i, ats: 'greenhouse', company_slug: 'c' + i },
    }
  }
  const measure = (flat, apos) => {
    let jobs = null
    gc(); gc()
    const before = process.memoryUsage().heapUsed
    jobs = Array.from({ length: 1500 }, (_, i) => make(i, flat, apos))
    gc(); gc()
    const real = process.memoryUsage().heapUsed - before
    const est = estimateJobsBytes(jobs)
    jobs.length = 0; jobs = null
    gc(); gc()
    return { real, est, ratio: est / real }
  }
  // Two-byte strings (a typographic apostrophe is enough to make V8 store a whole description two bytes per character) are the worst case.
  const two = measure(flatTwo, '’')
  assert(two.ratio >= 0.95, `two-byte descriptions: the estimate (${(two.est / MB).toFixed(1)} MB) is not below the real heap cost (${(two.real / MB).toFixed(1)} MB), ratio ${two.ratio.toFixed(2)}`)
  assert(two.ratio <= 1.6, `... and not absurdly above it (ratio ${two.ratio.toFixed(2)}): the budget is not wasted`)
  const one = measure(flatOne, "'")
  assert(one.ratio >= 1.0 && one.ratio <= 3.0, `one-byte descriptions: the estimate is pessimistic, never optimistic (${(one.est / MB).toFixed(1)} MB estimated, ${(one.real / MB).toFixed(1)} MB real, ratio ${one.ratio.toFixed(2)})`)
}

// ------------------------------------------------------------------------------------------------ 3. the cache
const calm = () => ({ used: 10 * MB, limit: 259 * MB })
const clockOf = start => { const c = { t: start, now: () => c.t, add(ms) { c.t += ms } }; return c }
{
  const clock = clockOf(1_000_000)
  const c = createSearchCache({ maxBytes: 1000, maxEntries: 50, ttlMs: 60_000, now: clock.now, heap: calm })
  assert(c.get('a') === undefined && c.size === 0 && c.bytes === 0, 'an empty cache has nothing')
  assert(c.set('a', { v: 1 }, 300) === true && c.get('a').v === 1 && c.size === 1 && c.bytes === 300, 'a value is stored and read back with its cost')
  c.set('b', 'B', 300); c.set('c', 'C', 300)
  assert(c.bytes === 900 && c.size === 3, 'three entries of 300 hold 900 bytes')
  c.set('d', 'D', 300) // 1,200 > 1,000: the least recently used goes
  assert(c.get('a') === undefined && c.get('b') === 'B' && c.get('d') === 'D' && c.bytes === 900, 'a fourth entry pushes out the least recently used one by size')
  c.get('b') // b is now the most recently used; the order is c, d, b
  c.set('e', 'E', 300)
  assert(c.get('c') === undefined && c.get('b') === 'B', 'a hit makes an entry the most recently used: c goes, not b')
  assert([...c.values()].join() === 'D,E,B' || [...c.values()].length === 3, 'values() lists what is held')
  c.set('b', 'B2', 100)
  assert(c.get('b') === 'B2' && c.bytes === 300 + 300 + 100, 'replacing an entry gives its old bytes back first')
  assert(c.set('huge', 'X', 1001) === false && c.get('huge') === undefined, 'a value over the whole budget is refused (the caller still has it)')
  assert(c.stats().refusedTooBig === 1, '... and counted')
  c.set('nan', 'N', NaN); c.set('neg', 'M', -50); c.set('str', 'S', '300')
  assert(c.bytes <= 1000 && c.get('nan') === 'N' && c.get('neg') === 'M', 'a missing, negative or non-numeric cost counts as 0 and cannot corrupt the byte total')
  c.delete('nan'); c.delete('neg'); c.delete('str'); c.delete('nothing-here')
  const before = c.bytes
  c.delete('d')
  assert(c.bytes === before - 300 && c.get('d') === undefined, 'delete gives the bytes back')
  c.clear()
  assert(c.size === 0 && c.bytes === 0 && [...c.values()].length === 0, 'clear empties it')
}
{
  // count cap
  const c = createSearchCache({ maxBytes: 10 * MB, maxEntries: 3, ttlMs: 60_000, now: () => 0, heap: calm })
  for (const k of ['a', 'b', 'c', 'd', 'e']) c.set(k, k, 10)
  assert(c.size === 3 && c.get('a') === undefined && c.get('b') === undefined && c.get('e') === 'e', 'the entry cap keeps the three most recent')
  assert(c.stats().evictedByCount === 2 && c.stats().evictedBySize === 0, 'evictions by count are counted apart from evictions by size')
}
{
  // time to live
  const clock = clockOf(5_000)
  const c = createSearchCache({ maxBytes: 10 * MB, maxEntries: 10, ttlMs: 1000, now: clock.now, heap: calm })
  c.set('a', 'A', 100)
  clock.add(999)
  assert(c.get('a') === 'A', 'an entry is served until its time is up')
  clock.add(1)
  assert(c.get('a') === undefined && c.size === 0 && c.bytes === 0 && c.stats().expired === 1, 'at exactly the TTL it is gone, and its bytes are released')
  c.set('x', 'X', 100); clock.add(600); c.set('y', 'Y', 100); clock.add(600) // x is 1,200 old, y 600
  c.set('z', 'Z', 100) // dropExpired() runs on every set
  assert(c.size === 2 && c.bytes === 200 && c.stats().expired === 2, 'expired entries are dropped when something new is stored (before anyone asks for them), not left to hold memory')
  assert(c.get('x') === undefined && c.get('y') === 'Y' && c.get('z') === 'Z', 'the live entries are still served')
}
{
  // heap pressure
  let used = 10 * MB
  const c = createSearchCache({ maxBytes: 10 * MB, maxEntries: 10, ttlMs: 60_000, pressureRatio: 0.72, now: () => 0, heap: () => ({ used, limit: 100 * MB }) })
  c.set('a', 'A', 100); c.set('b', 'B', 100)
  used = 72 * MB // exactly at the ratio: not above it
  assert(c.set('c', 'C', 100) === true && c.size === 3, 'exactly at the pressure ratio is still fine')
  used = 72 * MB + 1
  assert(c.set('d', 'D', 100) === false, 'above the ratio a new result is refused')
  assert(c.size === 0 && c.bytes === 0 && c.stats().flushes === 1 && c.stats().refusedPressure === 1, 'and everything held is flushed at once: each held result set is a cost that can be fetched again')
  assert(c.set('e', 'E', 100) === false && c.stats().flushes === 1 && c.stats().refusedPressure === 2, 'while the pressure lasts nothing is kept (and an empty cache is not "flushed" again)')
  used = 30 * MB
  assert(c.set('f', 'F', 100) === true && c.get('f') === 'F', 'when the heap recovers the cache works again')
  const broken = createSearchCache({ maxBytes: 10 * MB, now: () => 0, heap: () => { throw new Error('v8 failed') } })
  assert(broken.set('a', 'A', 10) === true && broken.get('a') === 'A', 'an unreadable heap is not a reason to stop caching')
  const noLimit = createSearchCache({ maxBytes: 10 * MB, now: () => 0, heap: () => ({ used: 5e9, limit: 0 }) })
  assert(noLimit.set('a', 'A', 10) === true, 'a heap limit of 0 means "cannot tell": cache as usual')
}
{
  // The invariants hold through thousands of random operations (a deterministic generator, so a failure repeats).
  let seed = 123456789
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  const clock = clockOf(0)
  let used = 20 * MB
  const c = createSearchCache({ maxBytes: 5000, maxEntries: 12, ttlMs: 400, pressureRatio: 0.5, now: clock.now, heap: () => ({ used, limit: 100 * MB }) })
  let bad = null
  for (let i = 0; i < 6000 && !bad; i++) {
    const op = rnd(10)
    const key = 'k' + rnd(25)
    if (op < 5) c.set(key, { i }, rnd(2500))
    else if (op < 7) c.get(key)
    else if (op === 7) c.delete(key)
    else if (op === 8) clock.add(rnd(150))
    else used = rnd(2) ? 20 * MB : 60 * MB
    const s = c.stats()
    const sum = [...c.values()].length
    if (c.bytes < 0 || c.bytes > 5000) bad = `bytes ${c.bytes} out of range after op ${i}`
    else if (c.size > 12) bad = `size ${c.size} over the cap after op ${i}`
    else if (sum !== c.size) bad = `values() has ${sum} but size says ${c.size}`
    else if (s.entries !== c.size || s.bytes !== c.bytes) bad = 'stats() disagrees with size/bytes'
    else if (c.size === 0 && c.bytes !== 0) bad = `bytes ${c.bytes} left in an empty cache after op ${i}`
  }
  assert(!bad, `6,000 random sets, hits, deletes, clock jumps and heap swings: the byte total, the entry cap and the bookkeeping never go wrong${bad ? ' -- ' + bad : ''}`)
}

// ------------------------------------------------------------------------------------------------ 4. one fetch per identical search; a few at a time
{
  const sf = createSingleFlight()
  let calls = 0
  const gate = (() => { let open; const p = new Promise(r => { open = r }); return { p, open } })()
  const slow = async () => { calls++; await gate.p; return { jobs: [1, 2, 3] } }
  const p1 = sf.run('q', slow), p2 = sf.run('q', slow), p3 = sf.run('q', slow), other = sf.run('other', async () => 'x')
  assert(p1 === p2 && p2 === p3 && sf.size >= 1, 'identical searches that arrive together are handed the very same promise')
  gate.open()
  const [r1, r2, r3] = await Promise.all([p1, p2, p3])
  assert(calls === 1 && r1 === r2 && r2 === r3 && r1.jobs.length === 3, 'one fetch served all three callers, with the same result object')
  assert(await other === 'x', 'a different search is its own fetch')
  await tick()
  assert(sf.size === 0, 'once settled the key is free again')
  await sf.run('q', slow)
  assert(calls === 2, 'a later identical search fetches again (nothing is cached by the single-flight)')

  let fails = 0
  const failing = async () => { fails++; await tick(); throw new Error('provider down') }
  const f1 = sf.run('bad', failing), f2 = sf.run('bad', failing)
  const settled = await Promise.allSettled([f1, f2])
  assert(settled.every(s => s.status === 'rejected' && s.reason.message === 'provider down') && fails === 1, 'a failing fetch fails every waiting caller with the same error, once')
  await tick()
  assert(sf.size === 0, 'a failed key is freed too')
  const again = await sf.run('bad', async () => 'recovered')
  assert(again === 'recovered', 'and the next attempt is a fresh one')
  const sync = await Promise.allSettled([sf.run('sync-throw', () => { throw new Error('thrown synchronously') })])
  assert(sync[0].status === 'rejected' && sync[0].reason.message === 'thrown synchronously' && sf.size === 0, 'a function that throws before returning a promise becomes a rejection, not a crash')
}
{
  const limited = createLimiter(2)
  let active = 0, peak = 0
  const order = []
  const gates = Array.from({ length: 7 }, () => { let open; const p = new Promise(r => { open = r }); return { p, open } })
  const jobs = gates.map((g, i) => limited(async () => { order.push(i); active++; peak = Math.max(peak, active); await g.p; active--; return i * 10 }))
  await tick()
  assert(active === 2 && limited.active === 2 && limited.waiting === 5, 'two run, five wait')
  assert(same(order, [0, 1]), 'the first two in line start first')
  gates[1].open(); await tick()
  assert(same(order, [0, 1, 2]) && limited.active === 2 && limited.waiting === 4, 'when one finishes the next in line starts (FIFO), and the slot is never free in between')
  gates[0].open(); gates[2].open(); gates[3].open(); gates[4].open(); gates[5].open(); gates[6].open()
  const results = await Promise.all(jobs)
  assert(peak === 2, `never more than two at once (peak ${peak})`)
  assert(same(order, [0, 1, 2, 3, 4, 5, 6]) && same(results, [0, 10, 20, 30, 40, 50, 60]), 'all seven ran in order and each caller got its own result')
  assert(limited.active === 0 && limited.waiting === 0, 'the limiter is idle afterwards')
  const l1 = createLimiter(1)
  const out = await Promise.allSettled([l1(async () => { throw new Error('boom') }), l1(async () => 'after')])
  assert(out[0].status === 'rejected' && out[1].status === 'fulfilled' && out[1].value === 'after' && l1.active === 0, 'a failing job releases its slot: the next one still runs')
  const sync = await Promise.allSettled([l1(() => { throw new Error('sync boom') }), l1(() => 'next')])
  assert(sync[0].status === 'rejected' && sync[1].value === 'next', 'a job that throws before returning a promise releases its slot too')
  let peak0 = 0, act0 = 0
  const lz = createLimiter(0)
  await Promise.all([1, 2, 3].map(() => lz(async () => { act0++; peak0 = Math.max(peak0, act0); await tick(); act0-- })))
  assert(peak0 === 1, 'a limit of 0 (or less, or text) means one at a time, never "unlimited"')
  let peakN = 0, actN = 0
  const ln = createLimiter('abc')
  await Promise.all([1, 2, 3].map(() => ln(async () => { actN++; peakN = Math.max(peakN, actN); await tick(); actN-- })))
  assert(peakN === 1, 'unreadable limit -> one at a time')
  let peakF = 0, actF = 0
  const lf = createLimiter(2.9)
  await Promise.all([1, 2, 3, 4, 5].map(() => lf(async () => { actF++; peakF = Math.max(peakF, actF); await tick(); actF-- })))
  assert(peakF === 2, 'a fractional limit is rounded down')
}
{
  // The three together, the way jobs.service.js uses them: 40 different searches, each a 3 MB result set, 2 fan-outs at a time, a 12 MB cache.
  const cache = createSearchCache({ maxBytes: 12 * MB, maxEntries: 60, ttlMs: 3_600_000, heap: calm })
  const flights = createSingleFlight()
  const limited = createLimiter(2)
  let active = 0, peak = 0, fetches = 0, maxBytesSeen = 0
  const search = key => {
    const hit = cache.get(key)
    if (hit) return Promise.resolve(hit)
    return flights.run(key, () => limited(async () => {
      fetches++; active++; peak = Math.max(peak, active)
      await tick()
      const entry = { jobs: new Array(300).fill(0) }
      cache.set(key, entry, 3 * MB)
      maxBytesSeen = Math.max(maxBytesSeen, cache.bytes)
      active--
      return entry
    }))
  }
  const keys = Array.from({ length: 40 }, (_, i) => `search-${i}`)
  const answers = await Promise.all([...keys, ...keys.slice(0, 10), ...keys.slice(0, 10)].map(search)) // ten of them asked three times at once
  assert(answers.length === 60 && answers.every(a => a && a.jobs.length === 300), 'every one of the 60 searches got its answer')
  assert(fetches === 40, `the 20 repeats arriving together shared the fetch of the first (fetches: ${fetches})`)
  assert(peak <= 2, `never more than two fan-outs at once (peak ${peak})`)
  assert(maxBytesSeen <= 12 * MB && cache.bytes <= 12 * MB && cache.size === 4, `the cache never held more than its 12 MB budget (peak ${(maxBytesSeen / MB).toFixed(0)} MB, ${cache.size} entries kept of 40)`)
}

// ------------------------------------------------------------------------------------------------ 5. the crash itself, in a small heap
{
  const dir = mkdtempSync(path.join(tmpdir(), 'search-cache-oom-'))
  const childFile = path.join(dir, 'child.mjs')
  const moduleUrl = pathToFileURL(path.join(root, 'services/jobs/search-cache.js')).href
  writeFileSync(childFile, `
const mode = process.argv[2]
const { createSearchCache, createLimiter, resolveSearchCacheConfig, estimateJobsBytes } = await import(${JSON.stringify(moduleUrl)})
const words = (n, seed) => { let s = ''; let x = ((seed + 1) * 2654435761) >>> 0; while (s.length < n) { x = (x * 1664525 + 1013904223) >>> 0; s += 'w' + x.toString(36) + ' ' } return s.slice(0, n) }
// one search = about 150 roles with a 7 KB description each (two bytes per character: a typographic apostrophe), about 3 MB
const resultSet = q => Array.from({ length: 150 }, (_, i) => {
  const d = Buffer.from(words(6800, q * 1000 + i) + '\\u2019', 'utf16le').toString('utf16le')
  return { external_id: 'e' + q + '-' + i, title: 'Role ' + q + '-' + i, company: 'Company ' + (i % 30), location: 'Pune, India', description: d, description_html: d, description_text: d.slice(0, 4000), url: 'https://example.com/' + q + '/' + i, source: 'direct:greenhouse' }
})
const SEARCHES = 60
if (mode === 'old') {
  // jobs.service.js before this release: a Map of up to 500 whole result sets, bounded by the NUMBER of entries only
  const m = new Map()
  for (let q = 0; q < SEARCHES; q++) { m.set('search-' + q, { at: Date.now(), jobs: resultSet(q) }); if (m.size > 500) m.delete(m.keys().next().value) }
  console.log('OLD-STYLE-SURVIVED ' + m.size)
} else {
  const cfg = resolveSearchCacheConfig()
  const cache = createSearchCache(cfg)
  const limited = createLimiter(cfg.concurrency)
  let served = 0
  await Promise.all(Array.from({ length: SEARCHES }, (_, q) => limited(async () => {
    await new Promise(r => setImmediate(r))
    const jobs = resultSet(q)
    cache.set('search-' + q, { at: Date.now(), jobs }, estimateJobsBytes(jobs))
    served += jobs.length
  })))
  const s = cache.stats()
  console.log('NEW-STYLE-SURVIVED ' + JSON.stringify({ served, entries: s.entries, bytes: s.bytes, maxBytes: s.maxBytes }))
}
`)
  const run = mode => spawnSync(process.execPath, ['--max-old-space-size=64', childFile, mode], { encoding: 'utf8', timeout: 90_000 })
  try {
    const oldRun = run('old')
    assert(oldRun.status !== 0 && /heap out of memory|Allocation failed/i.test(oldRun.stderr || ''), `THE CRASH: with a 64 MB heap the old unbounded Map of result sets dies with "JavaScript heap out of memory" (exit ${oldRun.status ?? oldRun.signal})`)
    assert(!/OLD-STYLE-SURVIVED/.test(oldRun.stdout || ''), '... and never finishes')
    const newRun = run('new')
    const line = (newRun.stdout || '').split('\n').find(l => l.startsWith('NEW-STYLE-SURVIVED'))
    const info = line ? JSON.parse(line.slice('NEW-STYLE-SURVIVED '.length)) : null
    assert(newRun.status === 0 && info, `THE FIX: the same 60 searches (9,000 roles) through the byte-bounded cache and the limiter finish in the same 64 MB heap${newRun.status === 0 ? '' : ' -- exit ' + newRun.status + ': ' + String(newRun.stderr).slice(0, 200)}`)
    assert(info && info.served === 9000 && info.bytes <= info.maxBytes && info.entries >= 1, `... every search was answered, and the cache held ${info?.entries} result sets (${((info?.bytes || 0) / MB).toFixed(1)} MB of a ${((info?.maxBytes || 0) / MB).toFixed(1)} MB budget)`)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// ------------------------------------------------------------------------------------------------ 6. jobs.service.js really uses it (static guards)
{
  const read = rel => readFileSync(path.join(root, rel), 'utf8')
  const jobs = read('services/jobs/jobs.service.js')
  assert(!/_jobsCache/.test(jobs), 'the old unbounded `_jobsCache` Map is gone from jobs.service.js')
  const offenders = []
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      if (['node_modules', '.next', '.git', 'tests'].includes(name)) continue
      const p = path.join(dir, name)
      const st = statSync(p)
      if (st.isDirectory()) walk(p)
      else if (/\.(js|jsx|mjs|ts|tsx)$/.test(name) && /\b_jobsCache\b/.test(readFileSync(p, 'utf8'))) offenders.push(path.relative(root, p))
    }
  }
  for (const d of ['services', 'app', 'lib', 'repositories', 'components', 'scripts']) { try { walk(path.join(root, d)) } catch { /* folder not present */ } }
  assert(offenders.length === 0, `no file of the app still refers to \`_jobsCache\`${offenders.length ? ': ' + offenders.join(', ') : ''}`)
  assert(/import \{[^}]*createSearchCache[^}]*createSingleFlight[^}]*createLimiter[^}]*resolveSearchCacheConfig[^}]*estimateJobsBytes[^}]*\} from '\.\/search-cache\.js'/.test(jobs), 'jobs.service.js imports the cache, the single-flight, the limiter, the settings and the size estimate')
  assert(/const searchCacheConfig = resolveSearchCacheConfig\(\)/.test(jobs) && /createSearchCache\(searchCacheConfig\)/.test(jobs) && /createLimiter\(searchCacheConfig\.concurrency\)/.test(jobs), 'the cache and the limiter are built from the environment settings')
  assert(/searchFlights\.run\(key, \(\) => fanOutLimit\(async \(\) => \{/.test(jobs), 'a cache miss goes through the single-flight and then the limiter')
  assert(/searchCache\.set\(key, entry, estimateJobsBytes\(jobs\)\)/.test(jobs), 'the result set is filed with its estimated byte cost')
  assert(/searchCache\.get\(key\)/.test(jobs) && /forceRefresh \? undefined : searchCache\.get\(key\)/.test(jobs), 'a hit comes from the cache, and forceRefresh skips it')
  assert(/for \(const \{ jobs \} of searchCache\.values\(\)\)/.test(jobs), 'the "similar jobs" scan reads the cache through values()')
  for (const k of ['hits', 'misses', 'size', 'bytes', 'max_bytes', 'evictions', 'flushes', 'refused']) assert(new RegExp(`\\b${k}\\b`).test(jobs.slice(jobs.indexOf('function cacheStats'), jobs.indexOf('function cacheStats') + 500)), `_meta.cache_stats carries "${k}"`)
  const cacheSrc = read('services/jobs/search-cache.js')
  assert(!/\bfetch\(|from '@\/|mongo/i.test(cacheSrc.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')), 'search-cache.js is pure: no network, no database, no app imports')
}

console.log(failures ? `\n${failures} FAILED` : '\nall search-cache checks passed')
process.exit(failures ? 1 : 0)
