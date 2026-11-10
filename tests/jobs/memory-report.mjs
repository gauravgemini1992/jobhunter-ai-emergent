#!/usr/bin/env node
// Nov 2026 (push40) -- tests for services/jobs/sources/memory-report.js and for how ingestAll() uses it.
//
// What the change does (the header of memory-report.js has the long version): after the hourly pull the service takes ONE full
// garbage collection (only when the server runs with --expose-gc; COMPANY_SOURCE_POST_PULL_GC=off skips it) and logs one
// `ingestion heap` line with the memory before and after it, how many collections the pull itself caused, V8's heap spaces and the
// sizes of the in-process memories. These tests prove the pieces and the three promises that matter in production:
//   * reporting can never fail or change a run (every part swallows its own errors, and the response the cron prints is untouched);
//   * `memory.after` in that response is still read BEFORE the clean-up, so it stays comparable with the earlier hours;
//   * the memory guard's own gc() stays OFF (the service passes gc: null), so exposing gc changes nothing about what the guard does.
//
// Fully offline: every network call is a stubbed global.fetch, every Mongo call is an in-memory fake, and the memory guard is a fake.
//
// Run with: node tests/jobs/memory-report.mjs

// Same switches as company-source-memory-guard.mjs: no spacing between calls to one host, and the region rule (it has its own suites) off.
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
process.env.JOB_REGIONS = 'ALL'
delete process.env.COMPANY_SOURCE_POST_PULL_GC

import v8 from 'v8'
import vm from 'vm'

const { resolvePostPullGcSwitch, startGcWatch, runPostPullGc, heapPicture } = await import('../../services/jobs/sources/memory-report.js')
const { regionMemoSizes } = await import('../../services/jobs/sources/job-region-policy.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const MiB = 1024 * 1024

// A real gc() for the real-collection checks, without starting node with --expose-gc: the flag makes `gc` exist in NEW contexts.
const realGc = (() => {
  try {
    if (typeof globalThis.gc === 'function') return globalThis.gc
    v8.setFlagsFromString('--expose-gc')
    const fn = vm.runInNewContext('gc')
    return typeof fn === 'function' ? fn : null
  } catch { return null }
})()
if (!realGc) console.log('note: no real gc() could be obtained here -- the real-collection checks are skipped')
const garbageThenGc = () => { let junk = Array.from({ length: 60000 }, (_, i) => ({ i, s: 'x' + i })); junk = null; realGc() }

// ------------------------------------------------------------------ 1. the switch
{
  const sw = v => resolvePostPullGcSwitch(v === undefined ? {} : { COMPANY_SOURCE_POST_PULL_GC: v })
  assert([undefined, '', 'on', '1', 'yes', 'true', 'whatever'].every(v => sw(v) === true), 'the clean-up is on when COMPANY_SOURCE_POST_PULL_GC is unset, empty, or anything but an "off" word')
  assert(['off', 'OFF', ' Off ', '0', 'false', 'FALSE', 'no', 'No'].every(v => sw(v) === false), 'off, 0, false and no (any case, spaces ignored) switch it off')
  assert(resolvePostPullGcSwitch(null) === true && resolvePostPullGcSwitch({}) === true, 'a missing environment never switches it off')
}

// ------------------------------------------------------------------ 2. runPostPullGc
{
  let calls = 0
  const gc = () => { calls++ }
  const reads = [{ rss_mb: 300, heap_used_mb: 150 }, { rss_mb: 250, heap_used_mb: 90 }]
  const clock = [1000, 1012.34]
  const r = runPostPullGc({ enabled: true, gc, read: () => reads.shift(), now: () => clock.shift() })
  assert(r.ran === true && calls === 1 && r.gc_ms === 12.3 && r.before.rss_mb === 300 && r.after.rss_mb === 250 && r.after.heap_used_mb === 90,
    'runPostPullGc takes ONE collection and reports how long it took and the memory before and after it')

  calls = 0
  const off = runPostPullGc({ enabled: false, gc, read: () => { throw new Error('must not read memory when off') }, now: () => { throw new Error('must not read the clock when off') } })
  assert(same(off, { ran: false, reason: 'off' }) && calls === 0, 'switched off: nothing is collected and nothing is read')

  assert(same(runPostPullGc({ enabled: true, gc: null, read: () => ({}) }), { ran: false, reason: 'gc_not_exposed' }), 'without a gc() function the result says so (the server was not started with --expose-gc)')
  assert(same(runPostPullGc({ enabled: true, gc: () => { throw new Error('boom') }, read: () => ({ rss_mb: 1 }), now: () => 0 }), { ran: false, reason: 'gc_failed' }), 'a collection that throws is reported, never raised')
  assert(same(runPostPullGc({ enabled: true, gc: () => {}, read: () => { throw new Error('boom') }, now: () => 0 }), { ran: false, reason: 'gc_failed' }), 'a memory reader that throws is reported, never raised')

  const dflt = runPostPullGc({ enabled: true })
  assert(typeof globalThis.gc === 'function' ? dflt.ran === true : same(dflt, { ran: false, reason: 'gc_not_exposed' }), 'with no explicit gc it uses the one `node --expose-gc` provides, and says so when there is none')

  if (realGc) {
    garbageThenGc()
    const real = runPostPullGc({ enabled: true, gc: realGc })
    assert(real.ran === true && real.gc_ms >= 0 && real.before.rss_mb > 0 && real.after.rss_mb > 0 && typeof real.after.heap_used_mb === 'number' && real.after.heap_used_mb > 0,
      'a real collection reports real memory readings before and after it')
  }
}

// ------------------------------------------------------------------ 3. startGcWatch with a fake observer
{
  class FakeObserver {
    static last = null
    constructor(cb) { this.cb = cb; this.pending = []; this.connected = false; this.disconnected = false; FakeObserver.last = this }
    observe(opts) { this.opts = opts; this.connected = true }
    emit(entries) { if (this.connected) this.cb({ getEntries: () => entries }) } // handed to the callback, like Node does
    takeRecords() { const p = this.pending; this.pending = []; return p }
    disconnect() { this.connected = false; this.disconnected = true }
  }

  const w = startGcWatch({ Observer: FakeObserver })
  const obs = FakeObserver.last
  assert(w.watching === true && same(obs.opts, { entryTypes: ['gc'] }), 'the watch listens for garbage-collection entries')
  obs.emit([{ detail: { kind: 1 }, duration: 1.2 }, { detail: { kind: 1 }, duration: 0.4 }, { detail: { kind: 4 }, duration: 10.4 }])
  obs.emit([{ kind: 8, duration: 2 }, { detail: { kind: 16 }, duration: 0.5 }, { detail: { kind: 99 }, duration: 7 }, null, {}])
  obs.cb({ getEntries: () => { throw new Error('a delivery that fails') } }) // must not raise
  obs.pending.push({ detail: { kind: 4 }, duration: 5 }) // not handed to the callback yet: stop() collects it
  const out = w.stop()
  assert(out.minor.count === 2 && out.minor.ms === 1.6 && out.major.count === 2 && out.major.ms === 15.4 && out.incremental.count === 1 && out.incremental.ms === 2 && out.weak_callbacks.count === 1 && out.weak_callbacks.ms === 0.5,
    'collections are counted by kind (entry.detail.kind, or entry.kind on older Node) with their pause time; unknown kinds and junk entries are ignored; entries still waiting at stop() are included')
  assert(out.total_ms === 19.5, 'total_ms is the pause time of all counted collections')
  assert(obs.disconnected === true && w.watching === false, 'stop() disconnects the observer')
  assert(same(w.stop(), out), 'stop() can be called twice and gives the same answer')
  obs.connected = true // even an observer that kept delivering must not change a finished watch
  obs.emit([{ detail: { kind: 4 }, duration: 100 }])
  assert(same(w.stop(), out), 'collections that happen after stop() are not counted')

  class Broken { constructor() { throw new Error('perf_hooks is not available') } }
  const wb = startGcWatch({ Observer: Broken })
  const zero = wb.stop()
  assert(wb.watching === false && zero.total_ms === 0 && ['minor', 'major', 'incremental', 'weak_callbacks'].every(k => zero[k].count === 0 && zero[k].ms === 0), 'when the observer cannot be created the counts stay at zero and nothing is raised')
  class BrokenObserve extends FakeObserver { observe() { throw new Error('gc entries are not supported') } }
  const wo = startGcWatch({ Observer: BrokenObserve })
  assert(wo.watching === false && wo.stop().total_ms === 0, 'when observe() fails the counts stay at zero and nothing is raised')
  class BrokenTake extends FakeObserver { takeRecords() { throw new Error('boom') } }
  const wt = startGcWatch({ Observer: BrokenTake })
  const ot = FakeObserver.last
  wt.stop()
  assert(ot.disconnected === true, 'a takeRecords() that throws never leaves the observer connected')

  const a = startGcWatch({ Observer: FakeObserver })
  const oa = FakeObserver.last
  const b = startGcWatch({ Observer: FakeObserver })
  const ob = FakeObserver.last
  assert(oa.disconnected === true && ob.connected === true, 'starting a new watch closes one that never reached its stop() (a run that threw), so observers can never pile up')
  assert(a.stop().total_ms === 0 && b.stop().total_ms === 0, 'both watches can still be stopped afterwards')
}

// ------------------------------------------------------------------ 3b. startGcWatch with real collections
if (realGc) {
  const w = startGcWatch()
  assert(w.watching === true, 'a real watch starts')
  for (let i = 0; i < 4; i++) garbageThenGc()
  await sleep(60) // Node hands collection entries to observers on a later turn of the event loop
  const out = w.stop()
  assert(out.major.count >= 4 && out.major.ms > 0 && out.total_ms >= out.major.ms, `real full collections are counted as major with a real pause time (${out.major.count} major, ${out.major.ms} ms)`)
  assert(out.major.count <= 12, 'and are not double counted between the observer callback and takeRecords()')
  garbageThenGc(); garbageThenGc()
  await sleep(60)
  assert(same(w.stop(), out), 'real collections after stop() are not counted')
}

// ------------------------------------------------------------------ 4. heapPicture
{
  const caches = { old_roles: 3, search_index_rows: 10 }
  const p = heapPicture({ caches })
  const space = p.spaces || {}
  assert(!!space.old && Object.values(space).every(s => ['used', 'size', 'phys'].every(k => typeof s[k] === 'number' && s[k] >= 0)) && space.old.used > 0, 'heapPicture lists the V8 heap spaces that hold something (used / size / phys, in MiB)')
  assert(['physical_mb', 'malloced_mb', 'peak_malloced_mb', 'external_mb', 'detached_contexts', 'native_contexts'].every(k => typeof p.v8?.[k] === 'number' && p.v8[k] >= 0) && p.v8.physical_mb > 0, 'it reports V8 physical, malloc and external memory and the context counts')
  assert(p.process.max_rss_mb > 0 && p.process.uptime_s >= 0 && Number.isInteger(p.process.active_resources), 'it reports the highest RSS since the process started, the uptime and the number of active handles')
  assert(same(p.caches, caches) && same(heapPicture().caches, {}), 'the cache sizes passed in are echoed as given (an empty block when none are passed)')
  const line = JSON.stringify(p)
  assert(line.length < 2500 && same(JSON.parse(line), p), `it serialises to one short JSON line (${line.length} characters)`)

  const noUsage = heapPicture({ caches, proc: { resourceUsage() { throw new Error('boom') }, uptime: () => 5 } })
  assert(noUsage.process === undefined && !!noUsage.spaces && !!noUsage.v8 && same(noUsage.caches, caches), 'a part that cannot be read is left out without hiding the others')
  const oldNode = heapPicture({ proc: { resourceUsage: () => ({ maxRSS: 2048 }), uptime: () => 7.6 } })
  assert(oldNode.process.max_rss_mb === 2 && oldNode.process.uptime_s === 8 && oldNode.process.active_resources === null, 'a Node without getActiveResourcesInfo() reports null for it; maxRSS (kilobytes) becomes MiB')
}

// ------------------------------------------------------------------ 5. regionMemoSizes
{
  const m = regionMemoSizes()
  assert(Object.keys(m).sort().join() === 'region_configs,region_countries_memo' && Object.values(m).every(n => Number.isInteger(n) && n >= 0), 'regionMemoSizes() reports the sizes of the two location memos as whole numbers')
}

// ------------------------------------------------------------------ 6. ingestAll(): the clean-up, the heap line, and nothing else changed
{
  class Col {
    async updateOne() {}
    async findOne() { return null }
    async bulkWrite() { return { ok: 1 } }
    async updateMany() { return { modifiedCount: 0 } }
    find() { return { limit: () => ({ toArray: async () => [] }), toArray: async () => [] } }
  }
  const col = new Col()
  const getDb = async () => ({ collection: () => col })
  const originalFetch = global.fetch
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: [], content: [], jobPostings: [], total: 0 }) })
  const ADMIT_FIRST = 12
  const HEAP = '[company-source] ingestion heap '

  async function run() {
    const logged = []
    let guardOptions = null
    let admits = 0
    const guard = {
      limitMb: 512, softCeilingMb: 358.4, hardCeilingMb: 450.6, throttled: 0,
      get skipped() { return Math.max(0, admits - ADMIT_FIRST) },
      async admit() { admits++; return admits <= ADMIT_FIRST ? { ok: true, release() {} } : { ok: false, reason: 'hard_ceiling', rss_mb: 480, ceiling_mb: 450.6 } },
    }
    const svc = createCompanySourceService({ getDb, createGuard: o => { guardOptions = o; return guard }, log: line => logged.push(line) })
    const result = await svc.ingestAll()
    const heapLines = logged.filter(l => l.startsWith(HEAP))
    return { logged, result, guardOptions, heapLines, heap: heapLines.length ? JSON.parse(heapLines[0].slice(HEAP.length)) : null }
  }

  // 6a. a plain process: no gc() exists, so the clean-up reports that and the rest of the picture is there
  const a = await run()
  assert(a.heapLines.length === 1 && a.logged[a.logged.length - 1] === a.heapLines[0], 'one `ingestion heap` line per run, logged last (the lines before it keep their places)')
  assert(a.guardOptions && a.guardOptions.gc === null, "the memory guard is created with gc: null, so its own gc() stays off even when the server runs with --expose-gc")
  assert(a.heap && ['minor', 'major', 'incremental', 'weak_callbacks'].every(k => Number.isInteger(a.heap.gc_during_pull[k].count) && typeof a.heap.gc_during_pull[k].ms === 'number') && typeof a.heap.gc_during_pull.total_ms === 'number', 'the line says how many collections the pull itself caused and how long they paused the process')
  assert(a.heap && typeof globalThis.gc !== 'function' && same(a.heap.cleanup, { ran: false, reason: 'gc_not_exposed' }), 'without --expose-gc the clean-up says so and changes nothing')
  assert(a.heap && a.heap.spaces.old.used > 0 && a.heap.v8.physical_mb > 0 && a.heap.process.max_rss_mb > 0 && a.heap.process.uptime_s >= 0, 'the line carries the V8 heap spaces, native memory and the highest RSS')
  assert(a.heap && ['old_roles', 'dropped_roles', 'search_index_rows', 'search_index_mb', 'region_countries_memo', 'region_configs'].every(k => typeof a.heap.caches[k] === 'number' && a.heap.caches[k] >= 0), 'the line counts what the in-process memories hold (old roles, dropped roles, the search index, the two location memos)')
  assert(!('heap' in a.result) && !JSON.stringify(a.result).includes('gc_during_pull') && a.result.memory.after.rss_mb > 0 && a.result.memory.peak_rss_mb > 0 && Array.isArray(a.result.companies), 'the response the cron prints is untouched: the picture goes to the log only')

  // 6b. with a gc() available: one collection after the pull, and `memory.after` is still read BEFORE it
  const realMemoryUsage = process.memoryUsage
  let gcRan = 0
  process.memoryUsage = Object.assign(() => ({ ...realMemoryUsage.call(process), rss: (gcRan ? 50 : 100) * MiB }), { rss: realMemoryUsage.rss })
  globalThis.gc = () => { gcRan++ }
  let b
  try { b = await run() } finally { delete globalThis.gc; process.memoryUsage = realMemoryUsage }
  assert(gcRan === 1, 'exactly one collection per run (the guard never calls it: gc: null)')
  assert(b.heap && b.heap.cleanup.ran === true && typeof b.heap.cleanup.gc_ms === 'number' && b.heap.cleanup.before.rss_mb === 100 && b.heap.cleanup.after.rss_mb === 50, 'the line reports the memory just before and just after the collection')
  assert(b.result.memory.after.rss_mb === 100, 'memory.after in the response is read BEFORE the clean-up, so it stays comparable with the earlier hours')
  assert(b.heap && b.heap.gc_during_pull.total_ms >= 0 && b.result.companies.length === a.result.companies.length, 'the run returns the same companies as without the clean-up')

  // 6c. the switch: COMPANY_SOURCE_POST_PULL_GC=off collects nothing even when gc() exists
  process.env.COMPANY_SOURCE_POST_PULL_GC = 'off'
  let offCalls = 0
  globalThis.gc = () => { offCalls++ }
  let c
  try { c = await run() } finally { delete globalThis.gc; delete process.env.COMPANY_SOURCE_POST_PULL_GC }
  assert(offCalls === 0 && c.heap && same(c.heap.cleanup, { ran: false, reason: 'off' }), 'COMPANY_SOURCE_POST_PULL_GC=off collects nothing even when gc() exists, and the line says why')

  // 6d. a gc() that throws never fails the run
  globalThis.gc = () => { throw new Error('boom') }
  let d
  try { d = await run() } finally { delete globalThis.gc }
  assert(d.heap && same(d.heap.cleanup, { ran: false, reason: 'gc_failed' }) && d.result.companies.length === a.result.companies.length, 'a gc() that throws is reported in the line and the run still returns every company')

  // 6e. a real collection through the service (when a real gc() can be had)
  if (realGc) {
    globalThis.gc = realGc
    let e
    try { e = await run() } finally { delete globalThis.gc }
    assert(e.heap && e.heap.cleanup.ran === true && e.heap.cleanup.gc_ms >= 0 && e.heap.cleanup.before.heap_used_mb >= e.heap.cleanup.after.heap_used_mb - 5, 'a real collection after the pull: ran, timed, and the JS heap afterwards is not larger than before')
  }
  global.fetch = originalFetch
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll memory-report assertions passed.')
