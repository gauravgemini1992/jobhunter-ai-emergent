#!/usr/bin/env node
// Release 24 -- the "heavy lane": the registry's few very large boards (`heavy: true`, an answer of about 5.5 MB or more) are read
// into memory whole and parsed at once (6-18 MB of JSON is 25-110 MB of RSS while it is held). The memory guard only looks at the
// process when a company STARTS, so four heavy boards started within the same second were all admitted and grew together. Of the
// heavy boards only one (COMPANY_SOURCE_HEAVY_LANE) is in flight at a time; every other company still runs four at a time.
//
// The first version of the lane was a gate the worker WAITED at. A review showed that three heavy boards at the head of the queue
// parked three of the four workers, and a heavy board whose answer stalled halfway parked them for as long as it stalled (with the real
// registry and the first heavy board never finishing, only 6 to 130 of the 183 companies started, median 76, over 31 rotations of the run
// order; with the lane off all 183 did). The lane is now a first-fit pool (mapWithHeavyLane in concurrency.js): a worker
// that finds a heavy board at the front of the queue and the lane full takes the next company that may start, and the heavy board goes
// as soon as a worker AND a lane place are free. Sections 1, 4 and 5 below pin exactly that.
//
// Fully offline: ingestOne is a stub, the database is an in-memory fake, and the registries are either a small file in a temporary
// directory (loadRegistry() reads services/jobs/sources/registry.json from the working directory, once per module instance, so the test
// moves there first) or the real one.
//
// Run with: node tests/jobs/company-source-heavy-lane.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const repo = process.cwd()
const realRegistry = JSON.parse(fs.readFileSync(path.join(repo, 'services/jobs/sources/registry.json'), 'utf8')).companies

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const tick = () => new Promise(r => setImmediate(r))
const ticks = async (n = 4) => { for (let i = 0; i < n; i++) await tick() }
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
function rng(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 }
/** 'pending' while `p` has not settled after a few turns of the event loop, else 'settled'. */
const settledState = async (p) => { let done = false; p.then(() => { done = true }, () => { done = true }); await ticks(6); return done ? 'settled' : 'pending' }

const { mapWithConcurrencyLimit, mapWithHeavyLane, resolveHeavyLaneLimit, HEAVY_LANE_DEFAULT } = await import('../../services/jobs/sources/concurrency.js')
const isH = x => typeof x === 'string' && x.startsWith('H')

// ------------------------------------------------------------ 1. the pool (mapWithHeavyLane)
{
  // 1a. results line up with the items, every item runs once, fn gets (item, index), a failure stays with its own item
  const items = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  const ran = []
  const { results, lane } = await mapWithHeavyLane(items, 3, { laneLimit: 1, isHeavy: x => x % 3 === 0 }, async (x, i) => {
    ran.push(x); await sleep(x % 4); if (x === 5) throw new Error('five failed'); return x * 100 + i
  })
  assert(results.length === 10 && results.every((r, i) => i === 5 ? (r.status === 'rejected' && r.reason.message === 'five failed') : (r.status === 'fulfilled' && r.value === i * 100 + i)),
    'results are shaped like Promise.allSettled, line up with the items, and fn is given (item, index); a throwing item is captured on its own')
  assert([...ran].sort((a, b) => a - b).join() === items.join(), 'every item ran exactly once')
  assert(lane.boards === 4, `the heavy items (0, 3, 6, 9) are counted (${lane.boards})`)

  // 1b. widths: never more than `limit` in flight, never more than `laneLimit` heavy ones, and the pool really is that wide
  //     (the first six items are heavy, so the lane is full from the first moment and the other workers have to pass heavy items over)
  for (const [limit, laneLimit] of [[4, 1], [4, 2], [3, 1], [2, 1], [1, 1]]) {
    const r = rng(100 + limit * 10 + laneLimit)
    const list = Array.from({ length: 60 }, (_, i) => ({ i, heavy: i < 6 || r() < 0.25, ms: i < 6 ? 5 : 1 + Math.floor(r() * 4) }))
    let inFlight = 0, maxInFlight = 0, heavyIn = 0, maxHeavy = 0
    const out = await mapWithHeavyLane(list, limit, { laneLimit, isHeavy: x => x.heavy }, async x => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); if (x.heavy) { heavyIn++; maxHeavy = Math.max(maxHeavy, heavyIn) }
      await sleep(x.ms); inFlight--; if (x.heavy) heavyIn--; return x.i
    })
    assert(out.results.every((x, k) => x.status === 'fulfilled' && x.value === k), `limit ${limit}, lane ${laneLimit}: all 60 items done, in line with the input`)
    assert(maxInFlight === limit, `limit ${limit}, lane ${laneLimit}: exactly ${limit} in flight at the widest, never more (max ${maxInFlight}) -- heavy items at the front do not park the other workers`)
    assert(maxHeavy === Math.min(laneLimit, limit), `limit ${limit}, lane ${laneLimit}: ${Math.min(laneLimit, limit)} heavy ones in flight at the widest, never more (max ${maxHeavy})`)
  }

  // 1c. a heavy item that is stuck holds up the heavy items behind it and NOTHING else
  {
    const items2 = ['H0', 'H1', 'H2', 'a', 'b', 'c', 'd', 'e', 'f', 'g']
    const gates = { H0: deferred(), H1: deferred(), H2: deferred() }
    const started = []
    const p = mapWithHeavyLane(items2, 4, { laneLimit: 1, isHeavy: isH }, async x => { started.push(x); return isH(x) ? gates[x].promise : x })
    await ticks()
    assert(['a', 'b', 'c', 'd', 'e', 'f', 'g'].every(x => started.includes(x)), `with H0 stuck, all seven ordinary items still start (started: ${started.join(' ')})`)
    assert(started.includes('H0') && !started.includes('H1') && !started.includes('H2'), 'the heavy items behind the stuck one have not started (the lane holds one)')
    assert(await settledState(p) === 'pending', 'the run waits for the stuck heavy item (nothing is dropped)')
    await sleep(8)
    gates.H0.resolve('h0'); await ticks()
    assert(started.includes('H1') && !started.includes('H2'), 'when the stuck one finishes the next heavy item goes, and only that one')
    await sleep(8)
    gates.H1.resolve('h1'); await ticks()
    assert(started.includes('H2'), 'and then the next')
    gates.H2.resolve('h2')
    const out = await p
    assert(out.results.every(r => r.status === 'fulfilled') && out.results[0].value === 'h0' && out.results[2].value === 'h2' && out.results[3].value === 'a', 'every item finishes with its own result once the heavy ones are released')
    assert(out.lane.boards === 3 && out.lane.passed_over === 2 && out.lane.waited_ms >= 10, `stats: 3 heavy items handed to a worker, 2 of them passed over, and they waited (${JSON.stringify(out.lane)})`)
  }

  // 1d. a heavy item that was passed over keeps its place: it starts BEFORE the ordinary items that come after it, as soon as the lane frees
  {
    const items3 = ['H0', 'H1', 'n0', 'n1', 'n2', 'n3']
    const gates = {}
    const started = []
    const p = mapWithHeavyLane(items3, 2, { laneLimit: 1, isHeavy: isH }, x => { started.push(x); gates[x] = deferred(); return gates[x].promise })
    await ticks()
    assert(started.join() === 'H0,n0', `two workers: one takes H0, the other passes H1 over and takes n0 (${started.join()})`)
    gates.n0.resolve(); await ticks()
    assert(started.join() === 'H0,n0,n1', `H1 is still passed over while H0 holds the lane: n1 goes next (${started.join()})`)
    gates.H0.resolve(); await ticks()
    assert(started.join() === 'H0,n0,n1,H1', `the lane is free: H1 goes BEFORE n2 and n3, which come after it in the queue (${started.join()})`)
    gates.n1.resolve(); await ticks()
    gates.H1.resolve(); gates.n2.resolve(); await ticks()
    gates.n3.resolve()
    const out = await p
    assert(started.join() === 'H0,n0,n1,H1,n2,n3' && out.results.every(r => r.status === 'fulfilled'), 'everything ran once, the ordinary ones in their own order and the heavy ones in theirs')
    assert(out.lane.boards === 2 && out.lane.passed_over === 1, `stats: 2 heavy items, 1 passed over (${JSON.stringify(out.lane)})`)
  }

  // 1e. the caller's own deadline check lives in fn: a heavy item whose turn comes late is handed to fn like any other, and fn answers at once
  {
    let late = false
    const gate = deferred()
    const started = []
    const p = mapWithHeavyLane(['H0', 'H1', 'H2', 'a'], 2, { laneLimit: 1, isHeavy: isH }, async x => {
      started.push(x)
      if (late && isH(x)) return 'skipped'
      return x === 'H0' ? gate.promise : x
    })
    await ticks()
    assert(started.join() === 'H0,a', `H1 and H2 wait behind the stuck H0 (${started.join()})`)
    late = true // the run deadline passes while H0 is still running
    gate.resolve('done')
    const out = await p
    assert(started.join() === 'H0,a,H1,H2' && out.results.map(r => r.value).join() === 'done,skipped,skipped,a',
      `once H0 is done H1 and H2 are handed to fn, which skips them at once, and the run ends (${out.results.map(r => r.value).join()})`)
  }

  // 1f. a heavy item that throws gives its place back; an error stays with its item whether fn is async or not
  {
    const started = []
    const out = await mapWithHeavyLane(['H0', 'H1', 'H2', 'a', 'b'], 3, { laneLimit: 1, isHeavy: isH }, x => {
      started.push(x)
      if (x === 'H0') return sleep(5).then(() => { throw new Error('H0 failed') })
      if (x === 'H1') throw new Error('H1 failed (thrown before any promise)')
      return Promise.resolve(x)
    })
    assert(out.results[0].status === 'rejected' && out.results[0].reason.message === 'H0 failed' && out.results[1].status === 'rejected' && out.results[1].reason.message.startsWith('H1 failed'),
      'a rejection and a plain throw are both captured on their own items')
    assert(out.results[2].status === 'fulfilled' && out.results[3].value === 'a' && out.results[4].value === 'b' && started.length === 5, 'the heavy item behind the failures and the ordinary ones still ran (the lane is never wedged)')
  }

  // 1g. with no heavy item (or no usable isHeavy) it is exactly mapWithConcurrencyLimit
  {
    const list = Array.from({ length: 25 }, (_, i) => i)
    const runWith = async (runner) => {
      let inFlight = 0, maxIn = 0
      const started = []
      const raw = await runner(async x => { started.push(x); inFlight++; maxIn = Math.max(maxIn, inFlight); await sleep(1 + (x % 3)); inFlight--; if (x === 7) throw new Error('seven'); return x * 2 })
      return { out: raw.results || raw, maxIn, started }
    }
    const a = await runWith(fn => mapWithConcurrencyLimit(list, 4, fn))
    const b = await runWith(fn => mapWithHeavyLane(list, 4, { laneLimit: 1, isHeavy: () => false }, fn))
    const c = await runWith(fn => mapWithHeavyLane(list, 4, { laneLimit: 1 }, fn))
    const d = await runWith(fn => mapWithHeavyLane(list, 4, { laneLimit: 1, isHeavy: () => { throw new Error('bad predicate') } }, fn))
    const e = await runWith(fn => mapWithHeavyLane(list, 4, { laneLimit: 1, isHeavy: () => 'yes' }, fn))
    const shape = o => JSON.stringify(o.out.map(r => r.status === 'fulfilled' ? r.value : `rejected:${r.reason.message}`))
    assert([b, c, d, e].every(o => shape(o) === shape(a)), 'with no heavy items, no isHeavy, a throwing isHeavy, or a truthy-but-not-true answer the results are the same as mapWithConcurrencyLimit')
    assert([a, b, c, d, e].every(o => o.maxIn === 4) && [b, c, d, e].every(o => o.started.slice(0, 4).join() === '0,1,2,3'), 'and so is the width (4) and the order in which the first ones start')
    const o = await mapWithHeavyLane(list, 4, { laneLimit: 1, isHeavy: () => false }, async x => x)
    assert(o.lane.boards === 0 && o.lane.passed_over === 0 && o.lane.waited_ms === 0, 'the lane statistics stay at zero')
  }

  // 1h. edges
  {
    const empty = await mapWithHeavyLane([], 4, { laneLimit: 1, isHeavy: () => true }, async () => { throw new Error('must not run') })
    assert(empty.results.length === 0 && empty.lane.boards === 0, 'an empty list gives an empty result')
    const widthOf = async (laneLimit) => {
      let inHeavy = 0, maxHeavy = 0
      const out = await mapWithHeavyLane(['H0', 'H1', 'H2', 'H3'], 4, { laneLimit, isHeavy: isH }, async x => { inHeavy++; maxHeavy = Math.max(maxHeavy, inHeavy); await sleep(3); inHeavy--; return x })
      return { maxHeavy, done: out.results.length === 4 && out.results.every(r => r && r.status === 'fulfilled') }
    }
    const odd = await Promise.all([0, -2, NaN, 'x', undefined, 1.9].map(widthOf))
    assert(odd.every(o => o.done && o.maxHeavy === 1), `a lane width that is not a positive whole number becomes 1: all four heavy items run, one at a time (0, -2, NaN, "x", none, 1.9 -> widest ${odd.map(o => o.maxHeavy).join()}, all done ${odd.every(o => o.done)})`)
    const two = await widthOf(2.9)
    assert(two.done && two.maxHeavy === 2, `a width of 2.9 is 2 (${two.maxHeavy})`)
    // a heavy item that is the only one left still waits for a lane place
    {
      const gate = deferred()
      const startedLone = []
      const p = mapWithHeavyLane(['H0', 'H1'], 2, { laneLimit: 1, isHeavy: isH }, x => { startedLone.push(x); return x === 'H0' ? gate.promise : Promise.resolve(x) })
      await ticks()
      assert(startedLone.join() === 'H0', `a heavy item that is the only one left still waits while the lane is held (started: ${startedLone.join()})`)
      gate.resolve('h0')
      const lone = await p
      assert(startedLone.join() === 'H0,H1' && lone.results.every(r => r.status === 'fulfilled') && lone.lane.boards === 2 && lone.lane.passed_over === 1, `...and runs as soon as the lane is free (${JSON.stringify(lone.lane)})`)
    }
    const one = await mapWithHeavyLane(['H0', 'H1', 'a', 'H2'], 1, { laneLimit: 1, isHeavy: isH }, async x => x)
    assert(one.results.map(r => r.value).join() === 'H0,H1,a,H2' && one.lane.passed_over === 0, 'with one worker the items simply run in order (a lone worker is never waiting for itself)')
  }
}

// ------------------------------------------------------------ 2. the setting
{
  const r = v => resolveHeavyLaneLimit(v === undefined ? {} : { COMPANY_SOURCE_HEAVY_LANE: v })
  assert(HEAVY_LANE_DEFAULT === 1 && r(undefined) === 1 && r('') === 1, 'by default one heavy board is in flight at a time')
  assert(['off', 'OFF', '0', 'false', 'no', ' Off '].every(v => r(v) === 0), 'off / 0 / false / no switch the lane off (case and spaces do not matter)')
  assert(r('2') === 2 && r('3') === 3 && r('4') === 4 && r('9') === 4, 'a number from 1 to 4 sets the width of the lane (more than 4 is held at 4)')
  assert(r('abc') === 1 && r('-2') === 1 && r('1.9') === 1, 'an unreadable value falls back to the default of 1')
}

// ------------------------------------------------- 3. the registry data (static)
{
  const heavy = realRegistry.filter(c => c.heavy !== undefined)
  assert(heavy.every(c => c.heavy === true), 'the heavy flag is only ever true or absent (never a string, never false)')
  const enabledHeavy = heavy.filter(c => c.enabled)
  assert(enabledHeavy.length >= 8, `at least the large boards measured on 6 Nov 2026 carry the flag (${enabledHeavy.length} enabled heavy boards)`)
  const names = new Set(realRegistry.filter(c => c.heavy).map(c => c.company))
  assert(['OpenAI', 'Stripe', 'Paytm Payments Services', 'WPP Media', 'Capco', 'Databricks', 'Anthropic'].every(n => names.has(n)), 'the biggest boards (13 MB OpenAI, 13 MB Paytm Payments, 12 MB WPP Media, 9.6 MB Databricks, ...) are flagged heavy')
  const disabled = realRegistry.filter(c => !c.enabled)
  assert(disabled.length >= 2 && disabled.every(c => typeof c.disabled_reason === 'string' && c.disabled_reason.length > 30), 'every board that is switched off says why (and what would bring it back)')
  assert(['Carvana', 'DoorDash'].every(n => disabled.some(c => c.company === n)), 'the two big boards that were switched off in Release 24 (Carvana, DoorDash) are still off and still explain themselves')
  const keys = realRegistry.map(c => `${c.ats_provider}:${String(c.source_identifier).toLowerCase()}`)
  assert(new Set(keys).size === keys.length, 'no board is listed twice (same ATS and board name)')
}

// ------------------------------------------- 4. ingestAll() with the pool (stubbed), small registry
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-heavy-lane-'))
const PINNED_NOW = 1_800_000_000_000 // the rotation of the run order follows the clock in 3-hour steps: pinned, so the test does not depend on the hour it runs
try {
  const mk = (n, heavy, ats = 'greenhouse') => ({ company: `${heavy ? 'Big' : 'Small'} ${n}`, domain: `${heavy ? 'big' : 'small'}${n}.example`, careers_url: `https://${heavy ? 'big' : 'small'}${n}.example`, ats_provider: ats, source_type: 'direct', source_identifier: `${heavy ? 'big' : 'small'}${n}`, ingestion_adapter: ats, enabled: true, fortune500: null, country: 'US', industry: 'Test', startup: false, ...(heavy ? { heavy: true } : {}) })
  // six heavy boards in the registry and ten ordinary ones, plus one that is switched off
  const companies = [...Array.from({ length: 6 }, (_, i) => mk(i, true)), ...Array.from({ length: 10 }, (_, i) => mk(i, false)), { ...mk(99, true), enabled: false, disabled_reason: 'switched off for the test, not part of any run' }]
  fs.mkdirSync(path.join(tmp, 'services/jobs/sources'), { recursive: true })
  fs.writeFileSync(path.join(tmp, 'services/jobs/sources/registry.json'), JSON.stringify({ schema_version: 2, companies }))
  process.chdir(tmp) // loadRegistry() reads the registry from the working directory, once
  process.env.COMPANY_SOURCE_OVERDUE_FIRST = 'off' // keep the start order to the rotated registry order for this test

  const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
  const { createMemoryGuard } = await import('../../services/jobs/sources/memory-guard.js')
  class Col {
    async updateOne() {}
    async findOne() { return null }
    async bulkWrite() { return { ok: 1 } }
    async updateMany() { return { modifiedCount: 0 } }
    find() { return { limit: () => ({ toArray: async () => [] }), toArray: async () => [] } }
  }
  const col = new Col()
  const getDb = async () => ({ collection: () => col })
  const makeService = (extra = {}) => createCompanySourceService({ getDb, createGuard: () => createMemoryGuard({ limitBytes: null }), log: () => {}, windowNow: () => PINNED_NOW, ...extra })

  const withLane = async (env, fn) => {
    const saved = process.env.COMPANY_SOURCE_HEAVY_LANE
    if (env === undefined) delete process.env.COMPANY_SOURCE_HEAVY_LANE; else process.env.COMPANY_SOURCE_HEAVY_LANE = env
    try { return await fn() } finally { if (saved === undefined) delete process.env.COMPANY_SOURCE_HEAVY_LANE; else process.env.COMPANY_SOURCE_HEAVY_LANE = saved }
  }

  const runOnce = (env) => withLane(env, async () => {
    const svc = makeService()
    let running = 0, maxRunning = 0, heavyRunning = 0, maxHeavy = 0
    const started = []
    svc.ingestOne = async (c) => {
      const isHeavy = c.heavy === true
      running++; maxRunning = Math.max(maxRunning, running)
      if (isHeavy) { heavyRunning++; maxHeavy = Math.max(maxHeavy, heavyRunning) }
      started.push(c.company)
      try { await sleep(isHeavy ? 25 : 8); return { company: c.company, ok: true, job_count: 1 } } finally { running--; if (isHeavy) heavyRunning-- }
    }
    const res = await svc.ingestAll()
    return { res, maxRunning, maxHeavy, started }
  })

  // 4a. default: one heavy board at a time, the rest of the run is as wide as ever
  const a = await runOnce(undefined)
  assert(a.res.companies.length === 16 && a.res.companies.every(c => c.ok), 'every enabled company is ingested (16 of 16; the switched-off one is left alone)')
  assert(a.maxHeavy === 1, `with the lane at its default only ONE heavy board is in flight at a time (max = ${a.maxHeavy})`)
  assert(a.maxRunning >= 3, `the other companies run side by side with it, not behind it (max in flight = ${a.maxRunning})`)
  const lane = a.res.memory.heavy_lane
  assert(lane.limit === 1 && lane.boards === 6 && lane.passed_over >= 1 && lane.waited_ms > 0 && Object.keys(lane).sort().join() === 'boards,limit,passed_over,waited_ms',
    `the response reports the lane: { limit, boards, passed_over, waited_ms } = ${JSON.stringify(lane)}`)
  assert(!a.started.includes('Big 99'), 'a switched-off board is never started')
  assert(new Set(a.started).size === 16 && a.started.length === 16, 'every company started exactly once')

  // 4b. lane off: heavy boards run like any other (and the response says so)
  const b = await runOnce('off')
  assert(b.maxHeavy >= 2 && b.res.memory.heavy_lane.limit === 0 && b.res.memory.heavy_lane.boards === 0 && b.res.memory.heavy_lane.passed_over === 0 && b.res.memory.heavy_lane.waited_ms === 0,
    `with COMPANY_SOURCE_HEAVY_LANE=off heavy boards overlap again (max heavy in flight = ${b.maxHeavy}) and the response shows the lane off`)

  // 4c. a wider lane
  const c2 = await runOnce('2')
  assert(c2.maxHeavy === 2 && c2.res.memory.heavy_lane.limit === 2, `COMPANY_SOURCE_HEAVY_LANE=2 lets two heavy boards in together and no more (max = ${c2.maxHeavy})`)

  // 4d. a heavy board that fails frees the lane for the next one
  {
    const svc = makeService()
    let heavyRan = 0
    svc.ingestOne = async (c) => {
      if (c.heavy) { heavyRan++; if (c.company === 'Big 0') throw new Error('this board blew up') }
      return { company: c.company, ok: true, job_count: 1 }
    }
    const d = await svc.ingestAll()
    assert(heavyRan === 6 && d.companies.length === 16 && d.companies.filter(x => x.ok === false).length === 1 && d.companies.find(x => x.company === 'Big 0').error === 'this board blew up',
      'a heavy board that throws is reported on its own and the five behind it still run (the lane is never wedged)')
  }

  // 4e. the run deadline still applies to a heavy board waiting for the lane
  {
    const savedDeadline = process.env.COMPANY_SOURCE_RUN_DEADLINE_MS
    process.env.COMPANY_SOURCE_RUN_DEADLINE_MS = '1000' // the smallest the setting allows
    try {
      // six heavy boards of 400 ms one after the other need 2.4 s: the ones still waiting for the lane when the deadline is near are not started
      let admitCalls = 0
      const countingGuard = () => { const g = createMemoryGuard({ limitBytes: null }); const admit = g.admit.bind(g); g.admit = (...a2) => { admitCalls++; return admit(...a2) }; return g }
      const svcD = createCompanySourceService({ getDb, createGuard: countingGuard, log: () => {}, windowNow: () => PINNED_NOW })
      const startedD = []
      svcD.ingestOne = async (c) => { startedD.push(c.company); await sleep(c.heavy ? 400 : 5); return { company: c.company, ok: true, job_count: 1 } }
      const t0 = Date.now()
      const e = await svcD.ingestAll()
      const late = e.companies.filter(x => x.error === 'skipped_run_deadline')
      assert(e.companies.length === 16 && late.length >= 3 && late.every(x => x.skipped === true && x.ok === false && x.company.startsWith('Big') && !startedD.includes(x.company)),
        `a heavy board that waited for the lane past the run deadline is reported as skipped_run_deadline and was never started (${late.length} skipped of 16)`)
      assert(e.companies.filter(x => x.company.startsWith('Small')).every(x => x.ok === true), 'the ordinary companies were all ingested')
      // admit() can wait for memory (up to the guard's whole wait budget), so a company that is going to be skipped must not even ask. One spare for the
      // moment the deadline passes between the two checks.
      assert(admitCalls <= startedD.length + 1, `...and the memory guard was not asked about them either (${admitCalls} admissions asked for, ${startedD.length} companies started)`)
      assert(Date.now() - t0 < 2000, `the run did not wait for the skipped boards (${Date.now() - t0} ms)`)
    } finally { if (savedDeadline === undefined) delete process.env.COMPANY_SOURCE_RUN_DEADLINE_MS; else process.env.COMPANY_SOURCE_RUN_DEADLINE_MS = savedDeadline }
  }

  // 4e2. admit() can wait for memory: a company whose wait ends after the deadline is not started either (the deadline is checked again after the wait; this
  // check is older than Release 24 and had no test)
  {
    const savedDeadline = process.env.COMPANY_SOURCE_RUN_DEADLINE_MS
    process.env.COMPANY_SOURCE_RUN_DEADLINE_MS = '1000'
    try {
      let admitCalls = 0
      const slowGuard = () => { const g = createMemoryGuard({ limitBytes: null }); g.admit = async () => { admitCalls++; await sleep(1150); return { ok: true, release() {} } }; return g }
      const svcG = createCompanySourceService({ getDb, createGuard: slowGuard, log: () => {}, windowNow: () => PINNED_NOW })
      const startedG = []
      svcG.ingestOne = async (c) => { startedG.push(c.company); return { company: c.company, ok: true, job_count: 1 } }
      const g2 = await svcG.ingestAll()
      assert(startedG.length === 0 && g2.companies.length === 16 && g2.companies.every(x => x.error === 'skipped_run_deadline' && x.skipped === true),
        `a company whose wait for the memory guard ends after the run deadline is skipped, not started (${startedG.length} started, ${g2.companies.filter(x => x.error === 'skipped_run_deadline').length} of 16 skipped for the deadline)`)
      assert(admitCalls === 4, `...and the others, still queued when the deadline passed, never asked the guard (${admitCalls} admissions asked for: the four that were already running)`)
    } finally { if (savedDeadline === undefined) delete process.env.COMPANY_SOURCE_RUN_DEADLINE_MS; else process.env.COMPANY_SOURCE_RUN_DEADLINE_MS = savedDeadline }
  }

  // 4f. THE point of the redesign: a heavy board that stalls does not stop the ordinary companies from starting
  {
    const svc = makeService()
    const release = deferred()
    const started = []
    let holder = null
    svc.ingestOne = async (c) => {
      started.push(c.company)
      if (c.heavy === true && !holder) { holder = c.company; await release.promise; return { company: c.company, ok: true, job_count: 1 } }
      await sleep(2)
      return { company: c.company, ok: true, job_count: 1 }
    }
    const run = svc.ingestAll()
    await sleep(150)
    const ordinary = started.filter(n => n.startsWith('Small'))
    const heavyStarted = started.filter(n => n.startsWith('Big'))
    assert(ordinary.length === 10, `while one heavy board is stalled all ten ordinary companies start and finish (${ordinary.length} of 10; the first version of the lane parked workers behind the stalled board)`)
    assert(heavyStarted.length === 1 && heavyStarted[0] === holder, `...and no second heavy board starts while the lane is held (${heavyStarted.join(', ')})`)
    assert(await settledState(run) === 'pending', 'the run itself waits for the stalled board (it is not abandoned or marked failed behind its back)')
    release.resolve()
    const res = await run
    assert(res.companies.length === 16 && res.companies.every(x => x.ok) && new Set(started).size === 16, 'released, the five heavy boards behind it run one after another and everything is ingested exactly once')
    assert(res.memory.heavy_lane.boards === 6 && res.memory.heavy_lane.passed_over === 5, `the five boards that had to wait were counted (${JSON.stringify(res.memory.heavy_lane)})`)
  }
} finally {
  process.chdir(repo)
  fs.rmSync(tmp, { recursive: true, force: true })
}

// ------------------- 5. the same stall with the REAL registry, in many rotations of the run order (the reviewer's experiment)
// Three passes. (a) "stale state": the sync-state collection says that the very large boards were last attempted 30-40 hours ago (a cut run
// left them out) and that about a third of the ordinary boards are overdue too, so overdue-first puts all of the heavy boards at the HEAD of
// the queue -- the worst case for the pool. (b) the same state with the overdue-first rule switched off (the rotated order only). (c) no state
// at all (the very first run of a new instance; the order is the rotated one, as in (b)). The pass numbers in the failure messages are these.
{
  process.chdir(repo)
  const realEnabled = realRegistry.filter(c => c.enabled)
  const heavyNames = new Set(realEnabled.filter(c => c.heavy === true).map(c => c.company))
  const ordinaryNames = realEnabled.filter(c => c.heavy !== true).map(c => c.company)
  const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js?real-registry')
  const { createMemoryGuard } = await import('../../services/jobs/sources/memory-guard.js')
  const { COLLECTIONS } = await import('../../packages/config/constants.js')
  let syncDocs = []
  class Col {
    async updateOne() {}
    async findOne() { return null }
    async bulkWrite() { return { ok: 1 } }
    async updateMany() { return { modifiedCount: 0 } }
    find() { return { limit: () => ({ toArray: async () => [] }), toArray: async () => [] } }
  }
  class SyncCol extends Col { // what loadLastAttempts() reads: one document per company with the time of its last attempt
    find() { const docs = syncDocs; return { limit: () => ({ toArray: async () => docs }), toArray: async () => docs } }
  }
  const getDb = async () => ({ collection: name => (name === COLLECTIONS.COMPANY_SOURCE_SYNC_STATE ? new SyncCol() : new Col()) })
  const SLOT = 3 * 3600 * 1000
  const HOUR = 3600 * 1000
  const envKeys = ['COMPANY_SOURCE_OVERDUE_FIRST', 'COMPANY_SOURCE_OVERDUE_AFTER_MS', 'COMPANY_SOURCE_URGENT_AFTER_H', 'COMPANY_SOURCE_CHEAP_FIRST', 'COMPANY_SOURCE_HEAVY_LANE']
  const saved = Object.fromEntries(envKeys.map(k => [k, process.env[k]]))
  /** Last attempts for every enabled company, relative to the real clock (overdueFirstOrder is given Date.now()). */
  const staleState = (k) => {
    const r = rng(1000 + k)
    const now = Date.now()
    return realEnabled.map(c => {
      const hoursAgo = c.heavy === true ? 30 + r() * 10 // left out of a cut run: urgent, before everything
        : r() < 0.35 ? 5 + r() * 15 // overdue (more than 4.5 h) but not urgent
          : 0.5 + r() * 3 // attempted recently
      return { ats_provider: c.ats_provider, source_identifier: c.source_identifier, last_attempted_sync: new Date(now - hoursAgo * HOUR).toISOString() }
    })
  }
  const passes = [
    { name: 'a: stale state, overdue-first on', overdue: 'on', seeded: true, ks: [0, 1, 2, 3, 4, 5, 6, 7, 19, 44, 71, 103, 127, 171] },
    { name: 'b: stale state, overdue-first off', overdue: 'off', seeded: true, ks: [0, 1, 2, 3, 4, 5, 6, 7, 19, 44, 71, 103, 127, 171] },
    { name: 'c: no state at all', overdue: 'on', seeded: false, ks: [0, 1, 2, 3, 19, 71, 127] },
  ]
  assert(heavyNames.size >= 8 && ordinaryNames.length >= 150, `the real registry has ${realEnabled.length} enabled boards, ${heavyNames.size} of them heavy`)
  try {
    let worst = Infinity, tried = 0, allOk = true, laneStatsOk = true, reorderOk = true, headHeavy = 0
    for (const pass of passes) {
      for (const k of envKeys) delete process.env[k]
      if (pass.overdue === 'off') process.env.COMPANY_SOURCE_OVERDUE_FIRST = 'off'
      else process.env.COMPANY_SOURCE_OVERDUE_AFTER_MS = String(Math.round(4.5 * HOUR)) // pinned: the test does not depend on INGEST_EVERY_HOURS
      for (const k of pass.ks) {
        syncDocs = pass.seeded ? staleState(k) : []
        const svc = createCompanySourceService({ getDb, createGuard: () => createMemoryGuard({ limitBytes: null }), log: () => {}, windowNow: () => PINNED_NOW + k * SLOT })
        const release = deferred()
        const started = []
        let holder = null
        svc.ingestOne = async (c) => {
          started.push(c.company)
          if (c.heavy === true && !holder) { holder = c.company; await release.promise; return { company: c.company, ok: true, job_count: 1 } }
          await sleep(1)
          return { company: c.company, ok: true, job_count: 1 }
        }
        const run = svc.ingestAll()
        // wait until every ordinary company has started, or give up after 3 s
        const t0 = Date.now()
        while (Date.now() - t0 < 3000 && ordinaryNames.some(n => !started.includes(n))) await sleep(10)
        const startedOrdinary = started.filter(n => !heavyNames.has(n)).length
        const startedHeavy = started.filter(n => heavyNames.has(n))
        const firstStarted = started[0]
        worst = Math.min(worst, startedOrdinary)
        tried++
        if (startedOrdinary !== ordinaryNames.length || startedHeavy.length !== 1) { allOk = false; console.error(`  pass ${pass.name}, rotation ${k}: ${startedOrdinary} of ${ordinaryNames.length} ordinary started, heavy started: ${startedHeavy.length}`) }
        release.resolve()
        const res = await run
        if (res.companies.length !== realEnabled.length || !res.companies.every(x => x.ok) || new Set(started).size !== realEnabled.length) { allOk = false; console.error(`  pass ${pass.name}, rotation ${k}: after the release ${res.companies.length} results, ${new Set(started).size} started`) }
        const l = res.memory.heavy_lane
        if (!(l.limit === 1 && l.boards === heavyNames.size && l.passed_over === heavyNames.size - 1 && l.waited_ms > 0)) { laneStatsOk = false; console.error(`  pass ${pass.name}, rotation ${k}: lane stats ${JSON.stringify(l)}`) }
        // that the pass is what it says it is: the queue the run reports, and who really started first
        const q = res.queue
        if (pass.overdue === 'on' && pass.seeded) {
          if (heavyNames.has(firstStarted)) headHeavy++
          if (!(q.overdue >= heavyNames.size + 10 && q.urgent === heavyNames.size && q.never_attempted === 0 && heavyNames.has(firstStarted))) { reorderOk = false; console.error(`  pass ${pass.name}, rotation ${k}: queue ${JSON.stringify(q)}, first to start: ${firstStarted}`) }
        } else if (pass.overdue === 'off') {
          if (!(q.overdue === 0 && q.urgent === 0 && q.overdue_after_h === null)) { reorderOk = false; console.error(`  pass ${pass.name}, rotation ${k}: queue ${JSON.stringify(q)}`) }
        } else if (!(q.overdue === 0 && q.never_attempted === 0)) { reorderOk = false; console.error(`  pass ${pass.name}, rotation ${k}: queue ${JSON.stringify(q)}`) } // no state at all: nothing is read, nothing reordered
      }
    }
    assert(allOk, `real registry, ${tried} runs (3 passes over rotation windows of the run order: stale state with overdue-first on, the same state with it off, no state): while the first heavy board stalls, EVERY ordinary company (${ordinaryNames.length}) starts, no second heavy board does, and after the release all ${realEnabled.length} finish once (fewest ordinary companies started: ${worst})`)
    assert(laneStatsOk, `...and the lane statistics are the same in every run: all ${heavyNames.size} heavy boards handed to a worker, ${heavyNames.size - 1} of them passed over`)
    assert(reorderOk && headHeavy === passes[0].ks.length, `...and the passes are what they claim: with the stale state and the rule on, all ${heavyNames.size} heavy boards are urgent and the first company to start is a heavy one in all ${passes[0].ks.length} rotations (${headHeavy}); with the rule off or without any state nothing is overdue`)
  } finally {
    for (const k of envKeys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
  }
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll company-source heavy-lane assertions passed.')
