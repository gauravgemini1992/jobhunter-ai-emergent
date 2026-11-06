#!/usr/bin/env node
// Release 17 -- who starts first in a pull (services/jobs/sources/run-order.js, wired into ingestAll()).
//
// Why it exists: when the memory guard, the detail budget or the run deadline stops a pull partway, the companies at the BACK
// of the queue go without. The rotation of the queue (every 3 hours) knows nothing about who actually got pulled. A benchmark of
// the production-sized run on a 512 MiB instance showed pulls reaching only about half of the 140 companies once the web
// process was large. The rule under test: a company whose last attempt is older than 1.5 pull intervals goes first, the
// longest-waiting first; a company that was skipped (nothing is written for it) therefore goes first next time.
//
//   A. resolveOverdueAfterMs: the default (1.5 pull intervals), INGEST_EVERY_HOURS, the override, the off switch
//   B. overdueFirstOrder, a pure function: the rule, its edges, host spreading, and a randomized property check
//   C. loadLastAttempts: what is read from the sync state, and how little
//   D. ingestAll() on the real registry (in-memory database): the production default threshold with seeded ages, the sync state is
//      read once, results still come back in registry order, nothing is written for ordering, every failure path keeps the old order
//   E. starvation: a run that always stops after 60% of the companies, with and without the rule
//   F. Release 19 -- quick boards first: the two switches, the four blocks (urgent, lead, quick, paging) of the pure rule, a randomized
//      property check, ingestAll() on the real registry (default on, the switches), and a model of whole pulls (4 workers, slot-seconds)
//
// A to E pin the order of Release 17 (COMPANY_SOURCE_CHEAP_FIRST=off while they run); F runs with the Release 19 defaults.
// Fully offline: global.fetch is stubbed (every board is empty), the database is the in-memory stand-in, the guard is a stub.
// Run with: node tests/jobs/company-source-run-order.mjs

process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
delete process.env.COMPANY_SOURCE_OVERDUE_FIRST
delete process.env.COMPANY_SOURCE_OVERDUE_AFTER_MS
delete process.env.INGEST_EVERY_HOURS
delete process.env.COMPANY_SOURCE_CHEAP_FIRST
delete process.env.COMPANY_SOURCE_URGENT_AFTER_H
// Release 24: the registry marks its very large boards `heavy` and the service lets those through a gate one at a time. A heavy board that
// waits for its turn starts later than its place in the order, which would blur the places counted below, so this file runs with the lane off;
// the lane has its own test (tests/jobs/company-source-heavy-lane.mjs).
process.env.COMPANY_SOURCE_HEAVY_LANE = 'off'

const { overdueFirstOrder, spreadByHost, resolveOverdueAfterMs, resolveCheapFirst, resolveUrgentAfterMs, URGENT_AFTER_HOURS, loadLastAttempts, syncKeyOfCompany, OVERDUE_FACTOR, DEFAULT_AVOID_LAST } = await import('../../services/jobs/sources/run-order.js')
const { interleavedOrder, hostGroupOfCompany } = await import('../../services/jobs/sources/http-retry.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const { FakeDb, FakeCollection } = await import('../_support/fake-mongo.mjs')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const HOUR = 3_600_000
const sleep = ms => new Promise(r => setTimeout(r, ms))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const isPermutation = (order, n) => order.length === n && new Set(order).size === n && order.every(i => Number.isInteger(i) && i >= 0 && i < n)

// ------------------------------------------------------------------------------------------------ A. the threshold
{
  assert(OVERDUE_FACTOR === 1.5, 'A1: the factor is one and a half pull intervals')
  assert(resolveOverdueAfterMs({}) === 4.5 * HOUR, 'A1: by default (3-hourly pull) a company is overdue after 4.5 hours')
  assert(resolveOverdueAfterMs({ INGEST_EVERY_HOURS: '1' }) === 1.5 * HOUR && resolveOverdueAfterMs({ INGEST_EVERY_HOURS: '6' }) === 9 * HOUR && resolveOverdueAfterMs({ INGEST_EVERY_HOURS: '1.5' }) === 2.25 * HOUR,
    'A2: it follows INGEST_EVERY_HOURS (1 h -> 1.5 h, 6 h -> 9 h, 1.5 h -> 2.25 h)')
  assert(resolveOverdueAfterMs({ INGEST_EVERY_HOURS: 'abc' }) === 4.5 * HOUR && resolveOverdueAfterMs({ INGEST_EVERY_HOURS: '99' }) === 36 * HOUR, 'A2: an unreadable INGEST_EVERY_HOURS falls back to 3 h, a huge one is clamped to 24 h like the pull gate itself')
  assert(resolveOverdueAfterMs({ COMPANY_SOURCE_OVERDUE_AFTER_MS: '1000' }) === 1000 && resolveOverdueAfterMs({ COMPANY_SOURCE_OVERDUE_AFTER_MS: '2.5' }) === 2.5, 'A3: COMPANY_SOURCE_OVERDUE_AFTER_MS replaces the default (milliseconds)')
  assert(['abc', '-5', '0', '', ' ', '1e3', 'NaN'].every(v => resolveOverdueAfterMs({ COMPANY_SOURCE_OVERDUE_AFTER_MS: v }) === 4.5 * HOUR), 'A3: a garbage, zero or negative override is ignored (default)')
  assert(['off', 'OFF', ' Off ', '0', 'false', 'FALSE'].every(v => resolveOverdueAfterMs({ COMPANY_SOURCE_OVERDUE_FIRST: v }) === 0), 'A4: COMPANY_SOURCE_OVERDUE_FIRST=off|0|false switches the rule off (0)')
  assert(resolveOverdueAfterMs({ COMPANY_SOURCE_OVERDUE_FIRST: 'off', COMPANY_SOURCE_OVERDUE_AFTER_MS: '1000' }) === 0, 'A4: the off switch wins over an override')
  assert(['on', '1', 'true', 'yes', ''].every(v => resolveOverdueAfterMs({ COMPANY_SOURCE_OVERDUE_FIRST: v }) === 4.5 * HOUR), 'A4: any other value of the switch leaves the rule on')
  assert(resolveOverdueAfterMs(undefined) === 4.5 * HOUR && resolveOverdueAfterMs(null) === 4.5 * HOUR, 'A5: a missing env object is the default')
}

// ------------------------------------------------------------------------------------------ B. the pure ordering rule
// 12 companies in 4 host groups: wd1 = 0..3, wd5 = 4..6, sr = 7..8, gh = 9..11
const GROUPS = ['wd1', 'wd1', 'wd1', 'wd1', 'wd5', 'wd5', 'wd5', 'sr', 'sr', 'gh', 'gh', 'gh']
const companies12 = GROUPS.map((g, i) => ({ company: `C${i}`, group: g }))
const groupOf = c => c.group
const base12 = interleavedOrder(companies12, groupOf) // how the service would spread them
const NOW = 1_800_000_000_000
const AFTER = 4.5 * HOUR
const agoH = h => NOW - h * HOUR
const run = (times, over = {}) => overdueFirstOrder({ companies: companies12, baseOrder: base12, attemptedAtMs: i => times[i] ?? null, nowMs: NOW, overdueAfterMs: AFTER, groupOf, ...over })

{
  const allFresh = Object.fromEntries(base12.map(i => [i, agoH(3)]))
  const r0 = run(allFresh)
  assert(same(r0.order, base12) && r0.overdue === 0 && r0.never_attempted === 0, 'B1: nobody overdue -> exactly the order that was passed in')

  // 3, 8 and 10 were last attempted 7 h, 30 h and 5 h ago; everyone else 3 h ago
  const t1 = { ...allFresh, 3: agoH(7), 8: agoH(30), 10: agoH(5) }
  const r1 = run(t1)
  assert(isPermutation(r1.order, 12) && r1.overdue === 3 && r1.never_attempted === 0, 'B2: three overdue companies -> a permutation, three counted, none "never attempted"')
  assert(same(r1.order.slice(0, 3).sort((a, b) => a - b), [3, 8, 10]), 'B2: the three overdue companies start first')
  const groups1 = r1.order.slice(0, 3).map(i => GROUPS[i])
  assert(new Set(groups1).size === 3, `B2: and they are spread over three different hosts (${groups1.join(',')})`)
  const rest = r1.order.slice(3)
  assert(same(rest, base12.filter(i => ![3, 8, 10].includes(i))), 'B2: everybody else keeps the order they had')

  // same host group: longest waiting first
  const t2 = { ...allFresh, 1: agoH(10), 2: agoH(20), 3: agoH(15) }
  const r2 = run(t2)
  const wd1Order = r2.order.filter(i => i <= 3)
  assert(same(r2.order.slice(0, 3), [2, 3, 1]), `B3: three overdue companies of ONE host start longest-waiting first (20 h, 15 h, 10 h): ${r2.order.slice(0, 3).join(',')}`)
  assert(wd1Order[0] === 2 && wd1Order[1] === 3 && wd1Order[2] === 1, 'B3: and that is also their order among all wd1 companies')

  // hosts are still spread inside the overdue group
  const t3 = { ...allFresh, 0: agoH(40), 1: agoH(39), 2: agoH(38), 3: agoH(37), 4: agoH(10), 7: agoH(9), 9: agoH(8) }
  const r3 = run(t3)
  const firstFour = r3.order.slice(0, 4).map(i => GROUPS[i])
  assert(r3.overdue === 7 && new Set(firstFour).size === 4, `B4: seven overdue companies, four of them wd1 and the stalest: the first four to start are on four different hosts (${firstFour.join(',')}), not four wd1 tenants together`)
  const wd1InOrder = r3.order.filter(i => i <= 3)
  assert(same(wd1InOrder, [0, 1, 2, 3]), 'B4: within wd1 the longest-waiting still goes first (0, 1, 2, 3)')

  // never attempted (null, undefined, missing) counts as the longest waiting; ties keep the base order
  const t4 = { ...allFresh, 4: null, 7: undefined, 0: agoH(6) }
  delete t4[9] // missing entirely
  t4[11] = agoH(100)
  const r4 = run(t4)
  assert(r4.never_attempted === 3 && r4.overdue === 5, 'B5: three never-attempted (null, undefined, missing) + two old = five overdue')
  assert(same(r4.order.slice(0, 3), [4, 7, 9]), `B5: the three never-attempted ones come first, in the base order: ${r4.order.slice(0, 3).join(',')}`)
  // 11 (100 h, host gh) would be fourth, but 9 (gh) has just started: the 6-hour-old company of another host (0, wd1) goes ahead of it by ONE place
  assert(same(r4.order.slice(3, 5), [0, 11]), `B5: then the 100-hour-old company -- except that it shares its host (gh) with the company that has just started, so the 6-hour-old one of another host overtakes it by one place: ${r4.order.slice(3, 5).join(',')}`)

  // edges: strictly older than the threshold, the future, equal times
  const edge = { ...allFresh, 3: NOW - AFTER, 8: NOW - AFTER - 1, 10: NOW + 5 * HOUR }
  const r5 = run(edge)
  assert(r5.overdue === 1 && r5.order[0] === 8, 'B6: exactly 4.5 h is not overdue, 4.5 h and one millisecond is; a timestamp in the future (clock step) is not')
  const eq = Object.fromEntries(base12.map(i => [i, agoH(9)]))
  const r6 = run(eq)
  assert(same(r6.order, base12) && r6.overdue === 12, 'B7: everybody equally overdue -> the order is unchanged (no needless reshuffle) and all twelve are counted')
  const r7 = run(Object.fromEntries(base12.map(i => [i, null])))
  assert(same(r7.order, base12) && r7.overdue === 12 && r7.never_attempted === 12, 'B7: nobody ever attempted (first run) -> the order is unchanged')
  const varied = Object.fromEntries(base12.map((i, k) => [i, agoH(5 + k)]))
  const r8 = run(varied)
  assert(isPermutation(r8.order, 12) && r8.overdue === 12, 'B8: all overdue with different ages -> still a permutation')
  const byGroup = g => r8.order.filter(i => GROUPS[i] === g).map(i => agoH(0) - varied[i])
  assert(['wd1', 'wd5', 'sr', 'gh'].every(g => byGroup(g).every((v, k, a) => k === 0 || a[k - 1] >= v)), 'B8: inside every host group the longest-waiting goes first')

  // refusals: the rule leaves the order alone
  assert(same(run(t1, { overdueAfterMs: 0 }).order, base12) && run(t1, { overdueAfterMs: 0 }).overdue === 0, 'B9: threshold 0 (switched off) -> unchanged')
  assert(same(run(t1, { overdueAfterMs: -1 }).order, base12) && same(run(t1, { overdueAfterMs: NaN }).order, base12) && same(run(t1, { overdueAfterMs: undefined }).order, base12), 'B9: a negative, NaN or missing threshold -> unchanged')
  assert(same(run(t1, { nowMs: NaN }).order, base12) && same(run(t1, { attemptedAtMs: null }).order, base12), 'B9: an unreadable clock or no way to look up attempts -> unchanged')
  assert(same(overdueFirstOrder({ companies: [], baseOrder: [], attemptedAtMs: () => null, nowMs: NOW, overdueAfterMs: AFTER }).order, []), 'B9: an empty queue -> empty')
  const thrower = overdueFirstOrder({ companies: companies12, baseOrder: base12, nowMs: NOW, overdueAfterMs: AFTER, groupOf, attemptedAtMs: i => { if (i === 4) throw new Error('boom'); return agoH(3) } })
  assert(thrower.overdue === 1 && thrower.never_attempted === 1 && thrower.order[0] === 4 && isPermutation(thrower.order, 12), 'B9: a lookup that throws for one company counts that company as never attempted; nothing else changes')
  const noGroup = overdueFirstOrder({ companies: companies12, baseOrder: base12, nowMs: NOW, overdueAfterMs: AFTER, attemptedAtMs: i => t3[i] ?? agoH(3) })
  assert(noGroup.overdue === 7 && isPermutation(noGroup.order, 12) && same(noGroup.order.slice(0, 7), [0, 1, 2, 3, 4, 7, 9]), 'B9: without a host-group function the overdue companies are simply longest-waiting first (strict)')

  // no mutation, determinism
  const baseCopy = base12.slice()
  const t5 = { ...allFresh, 3: agoH(7), 8: agoH(30) }
  const a1 = run(t5); const a2 = run(t5)
  assert(same(base12, baseCopy) && same(a1.order, a2.order) && a1.order !== base12, 'B10: the passed-in order is never mutated, and the same input gives the same output')
}

// the spreading step on its own
{
  const host = i => GROUPS[i]
  assert(same(spreadByHost([], host), []) && same(spreadByHost([5], host), [5]), 'B11: nothing or one item -> unchanged')
  assert(same(spreadByHost([0, 1, 2, 3], host), [0, 1, 2, 3]), 'B11: four companies of one host cannot be spread -> kept in order')
  assert(same(spreadByHost([0, 1, 4, 7], host), [0, 4, 7, 1]), 'B11: the next company of another host goes before a second wd1 company (wd1, wd5, sr, then wd1)')
  // a look-ahead of 3: after 0 and 1 the window is [2, 3, 4] and the first company of another host (4) is pulled forward by two places; 7 follows it
  assert(same(spreadByHost([0, 1, 2, 3, 4, 7], host, 3, 3), [0, 1, 4, 7, 2, 3]), 'B11: a company of another host is pulled forward only when it is inside the look-ahead (2 places with a look-ahead of 3)')
  assert(same(spreadByHost([0, 1, 2, 3, 4, 7], host, 3, 1), [0, 1, 2, 3, 4, 7]), 'B11: a look-ahead of 1 means no reordering at all')
  assert(same(spreadByHost([0, 1, 4, 5, 7], host, 0), [0, 1, 4, 5, 7]), 'B11: avoidLast 0 -> no spreading at all')
  assert(DEFAULT_AVOID_LAST === 3, 'B11: the default is "differ from the last three starts" (a pool of four companies)')
}

// a randomized property check over many shapes: the rule holds whatever the data
{
  let seed = 424242
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
  let bad = 0
  let why = ''
  const trials = 400
  for (let t = 0; t < trials; t++) {
    const n = 1 + Math.floor(rnd() * 90)
    const nGroups = 1 + Math.floor(rnd() * 6)
    const cs = Array.from({ length: n }, (_, i) => ({ company: `P${i}`, group: `g${Math.floor(rnd() * nGroups)}` }))
    const base = interleavedOrder(cs, groupOf)
    const rot = Math.floor(rnd() * n)
    const baseOrder = [...base.slice(rot), ...base.slice(0, rot)]
    const times = cs.map(() => { const x = rnd(); return x < 0.15 ? null : x < 0.2 ? NOW + HOUR : NOW - rnd() * 12 * HOUR })
    const after = (0.5 + rnd() * 6) * HOUR
    const r = overdueFirstOrder({ companies: cs, baseOrder, attemptedAtMs: i => times[i], nowMs: NOW, overdueAfterMs: after, groupOf })
    const isLate = i => times[i] === null || NOW - times[i] > after
    const late = baseOrder.filter(isLate)
    const nLate = late.length
    const key = i => (times[i] === null ? Infinity : NOW - times[i]) // how long it has waited
    const strict = [...late].sort((a, b) => key(b) - key(a) || late.indexOf(a) - late.indexOf(b)) // the longest-waiting first, ties in base order
    const fail = m => { if (!why) why = `trial ${t}: ${m}`; bad++ }
    if (!isPermutation(r.order, n) || r.overdue !== nLate) { fail('not a permutation / wrong count'); continue }
    if (!(r.order.slice(0, nLate).every(isLate) && r.order.slice(nLate).every(i => !isLate(i)))) { fail('an overdue company is not ahead of every other one'); continue }
    if (!same(r.order.slice(nLate), baseOrder.filter(i => !isLate(i)))) { fail('the companies that are not overdue changed order'); continue }
    if (nLate === 0 && !same(r.order, baseOrder)) { fail('nothing overdue but the order changed'); continue }
    const head = r.order.slice(0, nLate)
    let hostOrderOk = true
    for (const g of new Set(cs.map(c => c.group))) {
      const inGroup = head.filter(i => cs[i].group === g).map(key)
      if (!inGroup.every((v, k) => k === 0 || inGroup[k - 1] >= v)) hostOrderOk = false
    }
    if (!hostOrderOk) { fail('inside one host a company that waited less went before one that waited longer'); continue }
    const reach = Math.max(8, 2 * (DEFAULT_AVOID_LAST + 1))
    const forwardMax = Math.max(0, ...head.map((i, pos) => strict.indexOf(i) - pos))
    if (forwardMax > reach - 1) { fail(`a company moved forward ${forwardMax} places (look-ahead ${reach})`); continue }
    if (nLate > 0 && head.indexOf(strict[0]) > DEFAULT_AVOID_LAST) fail(`the longest-waiting company started only at place ${head.indexOf(strict[0]) + 1}`)
  }
  assert(bad === 0, `B12: ${trials} random queues (1-90 companies, 1-6 hosts, never-attempted, future timestamps, any threshold): a permutation, every overdue company first, the rest in its old order, longest-waiting first inside a host, nobody moved forward more than the look-ahead, the longest-waiting among the first four starts (${bad} violations${why ? '; first: ' + why : ''})`)
}

// ------------------------------------------------------------------------------------------ C. reading the sync state
{
  const col = new FakeCollection([
    { _id: 'a', source_identifier: 'acme', ats_provider: 'greenhouse', last_attempted_sync: '2026-11-04T01:00:00.000Z', last_error: null, response_time_ms: 5 },
    { _id: 'b', source_identifier: 'beta', ats_provider: 'lever', last_attempted_sync: 'not a date' },
    { _id: 'c', source_identifier: 'gamma', ats_provider: 'ashby' },
    { _id: 'd', source_identifier: 'delta', ats_provider: 'workday', last_attempted_sync: null },
    { _id: 'e', source_identifier: 'eps', ats_provider: 'workday', last_attempted_sync: 12345 },
  ], { name: 'company_source_sync_state' })
  const m = await loadLastAttempts(col)
  assert(m.size === 1 && m.get('greenhouse:acme') === Date.parse('2026-11-04T01:00:00.000Z'), 'C1: only a readable last_attempted_sync text is kept; bad, null, missing and non-text values mean "never attempted"')
  assert(syncKeyOfCompany({ ats_provider: 'greenhouse', source_identifier: 'acme' }) === 'greenhouse:acme', 'C1: documents are keyed like the sync state is keyed (ats_provider:source_identifier)')
  const call = col.calls.find(c => c.op === 'find')
  assert(col.calls.length === 1 && same(call.filter, {}) && same(call.options.projection, { _id: 0, source_identifier: 1, ats_provider: 1, last_attempted_sync: 1 }), 'C2: ONE find over the whole (small) collection, reading only the three fields it needs')
  const failing = new FakeCollection([], { name: 'x' })
  failing.failNext = { op: 'find', error: new Error('atlas hiccup') }
  let msg = ''
  try { await loadLastAttempts(failing) } catch (e) { msg = e.message }
  assert(msg === 'atlas hiccup', 'C3: a failed read rejects (ingestAll catches it and keeps the plain order, see D)')
}

// ------------------------------------------------------------------------------------------ D + E. ingestAll(): real registry
process.env.COMPANY_SOURCE_CHEAP_FIRST = 'off' // D and E are about the order of Release 17; F below runs with the Release 19 defaults
global.fetch =async () => ({ ok: true, status: 200, headers: new Map(), json: async () => ({ jobs: [], content: [], jobPostings: [], total: 0 }), text: async () => '' })
const stopAfter = k => {
  let n = 0
  return {
    limitMb: 512, softCeilingMb: 358.4, hardCeilingMb: 450.6, throttled: 0,
    get skipped() { return Math.max(0, n - k) },
    async admit() { n++; return n <= k ? { ok: true, release() {} } : { ok: false, reason: n === k + 1 ? 'wait_budget_exhausted' : 'circuit_open', rss_mb: 400, ceiling_mb: 358.4 } },
  }
}
const PINNED = 1_800_000_000_000 // the rotation of the queue is judged against this clock (tests pin it)
const iso = ms => new Date(ms).toISOString()
const probe = svc => {
  const started = []
  const real = svc.ingestOne.bind(svc)
  svc.ingestOne = async (c, r) => { started.push(c.company); return real(c, r) }
  return started
}
const registryOf = svc => svc.listRegistry().filter(c => c.enabled)

{
  const registry = registryOf(createCompanySourceService({ getDb: async () => new FakeDb() }))
  const N = registry.length
  assert(N >= 100, `D0: the registry holds ${N} enabled companies`)
  const syncDoc = (c, at) => ({ company: c.company, source_identifier: c.source_identifier, ats_provider: c.ats_provider, last_attempted_sync: at })

  // ---- D1: the production default (4.5 h) with seeded ages. The guard stops the run after exactly as many companies as are overdue.
  const never = new Set(), invalid = new Set(), overdue = new Set(), fresh = new Set()
  const docs = []
  registry.forEach((c, i) => {
    if (i % 14 === 0) { never.add(c.company); return } // no document at all
    if (i % 14 === 1) { invalid.add(c.company); docs.push(syncDoc(c, 'not a date')); return }
    if (i % 7 === 2) { overdue.add(c.company); docs.push(syncDoc(c, iso(Date.now() - 7 * HOUR))); return }
    fresh.add(c.company); docs.push(syncDoc(c, iso(Date.now() - 3 * HOUR)))
  })
  const M = never.size + invalid.size + overdue.size
  const mustRun = new Set([...never, ...invalid, ...overdue])
  assert(never.size >= 5 && invalid.size >= 5 && overdue.size >= 10 && fresh.size > M, `D1: seeded ${never.size} never attempted, ${invalid.size} unreadable, ${overdue.size} 7 hours old, ${fresh.size} 3 hours old`)

  const logs = []
  const db = new FakeDb({ company_source_sync_state: docs })
  const svc = createCompanySourceService({ getDb: async () => db, createGuard: () => stopAfter(M), log: l => logs.push(l), windowNow: () => PINNED })
  const started = probe(svc)
  const res = await svc.ingestAll()
  const ran = new Set(started)
  assert(started.length === M && ran.size === M && [...mustRun].every(n => ran.has(n)), `D1: the guard let ${M} companies through and they are exactly the never-attempted, unreadable and 7-hour-old ones`)
  assert(res.companies.filter(c => c.skipped).length === N - M && res.companies.filter(c => c.skipped).every(c => fresh.has(c.company) && c.error === 'skipped_memory_pressure'), `D1: the ${N - M} that waited are all companies that were attempted 3 hours ago`)
  assert(same(res.companies.map(c => c.company), registry.map(c => c.company)), 'D1: results still come back in registry order whatever the start order was')
  assert(res.queue && res.queue.overdue === M && res.queue.never_attempted === never.size + invalid.size && res.queue.overdue_after_h === 4.5, 'D1: the run reports its queue: overdue, never attempted and the threshold in hours')
  const qLine = logs.find(l => l.includes('ingestion queue'))
  assert(qLine && qLine.includes(`"overdue":${M}`) && qLine.includes('started first'), 'D1: and prints one greppable "ingestion queue" line')
  const syncFinds = db.collection('company_source_sync_state').calls.filter(c => c.op === 'find')
  assert(syncFinds.length === 1, 'D1: the sync state is read once for the whole run')
  const unseen = n => never.has(n) || invalid.has(n)
  const hostOfName = n => hostGroupOfCompany(registry.find(c => c.company === n))
  assert(unseen(started[0]), 'D1: the first company to start is one that was never attempted')
  // A company attempted 7 hours ago may start ahead of a never-attempted one only to keep hosts apart (spreadByHost): the never-attempted
  // company at the head of the queue then has the host of one of the last three starts. How many places the last never-attempted company
  // takes depends on how many of them share a host (one host starts at most once in four places, and Greenhouse is 40 % of the registry), so
  // a fixed "within the first N places" bound would have to be changed every time the registry grows.
  let jumps = 0; let unexplained = 0
  started.forEach((n, p) => {
    if (unseen(n)) return
    const waiting = started.slice(p + 1).filter(unseen)
    if (!waiting.length) return
    jumps++
    const recent = started.slice(Math.max(0, p - DEFAULT_AVOID_LAST), p).map(hostOfName)
    if (!waiting.some(w => recent.includes(hostOfName(w)))) unexplained++
  })
  assert(unexplained === 0, `D1: a 7-hour-old company starts ahead of a never-attempted one only to keep hosts apart: each of the ${jumps} times, a never-attempted company that was still waiting had the host of one of the last ${DEFAULT_AVOID_LAST} starts (${unexplained} unexplained)`)
  const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]
  const placeOf = n => started.indexOf(n)
  assert(median([...never, ...invalid].map(placeOf)) < median([...overdue].map(placeOf)), 'D1: and, taken as a whole, the never-attempted ones go first: the middle one of them starts before the middle one of the 7-hour-old companies')

  // ---- D2: same data, the rule switched off: the old (rotated) order decides who runs
  const dbOff = new FakeDb({ company_source_sync_state: docs })
  const logsOff = []
  const svcOff = createCompanySourceService({ getDb: async () => dbOff, createGuard: () => stopAfter(M), log: l => logsOff.push(l), windowNow: () => PINNED, overdueAfterMs: 0 })
  const startedOff = probe(svcOff)
  const resOff = await svcOff.ingestAll()
  const ranOff = new Set(startedOff)
  assert(startedOff.length === M && ![...mustRun].every(n => ranOff.has(n)), 'D2: with the rule off the same guard lets through a different set: the overdue companies get no preference')
  assert(resOff.queue.overdue === 0 && resOff.queue.overdue_after_h === null && !logsOff.some(l => l.includes('ingestion queue')), 'D2: and the run reports no queue line')
  assert(dbOff.collection('company_source_sync_state').calls.filter(c => c.op === 'find').length === 0, 'D2: switched off, the sync state is not even read')

  // ---- D3: the env switch is the same as the option
  process.env.COMPANY_SOURCE_OVERDUE_FIRST = 'off'
  try {
    const dbEnv = new FakeDb({ company_source_sync_state: docs })
    const svcEnv = createCompanySourceService({ getDb: async () => dbEnv, createGuard: () => stopAfter(M), log: () => {}, windowNow: () => PINNED })
    const startedEnv = probe(svcEnv)
    const resEnv = await svcEnv.ingestAll()
    assert(same(startedEnv, startedOff) && resEnv.queue.overdue_after_h === null, 'D3: COMPANY_SOURCE_OVERDUE_FIRST=off gives exactly the plain order')
  } finally { delete process.env.COMPANY_SOURCE_OVERDUE_FIRST }

  // ---- D4: nothing is known (empty sync state) -> exactly the plain order, nothing counted, no sync read beyond the one
  const dbEmpty = new FakeDb()
  const svcEmpty = createCompanySourceService({ getDb: async () => dbEmpty, createGuard: () => stopAfter(M), log: () => {}, windowNow: () => PINNED })
  const startedEmpty = probe(svcEmpty)
  const resEmpty = await svcEmpty.ingestAll()
  const dbEmpty2 = new FakeDb()
  const svcEmpty2 = createCompanySourceService({ getDb: async () => dbEmpty2, createGuard: () => stopAfter(M), log: () => {}, windowNow: () => PINNED, overdueAfterMs: 0 })
  const startedEmpty2 = probe(svcEmpty2)
  await svcEmpty2.ingestAll()
  assert(same(startedEmpty, startedEmpty2) && resEmpty.queue.overdue === 0, 'D4: the first run ever (no sync state) starts in exactly the plain order, with or without the rule')

  // ---- D5: the sync state cannot be read -> the run goes on in the plain order
  const dbBroken = new FakeDb({ company_source_sync_state: docs })
  dbBroken.collection('company_source_sync_state').failNext = { op: 'find', error: new Error('sync read failed') }
  const svcBroken = createCompanySourceService({ getDb: async () => dbBroken, createGuard: () => stopAfter(M), log: () => {}, windowNow: () => PINNED })
  const startedBroken = probe(svcBroken)
  const resBroken = await svcBroken.ingestAll()
  assert(same(startedBroken, startedOff) && resBroken.companies.length === N && resBroken.queue.overdue === 0, 'D5: a failed sync-state read never fails the run: the plain order, every company reported')

  // ---- D6: a collection without find() at all (older fakes) is survived the same way
  const col = { async updateOne() {}, async findOne() { return null }, async bulkWrite() { return { ok: 1 } }, async updateMany() { return { modifiedCount: 0 } }, find() { return { limit: () => ({ toArray: async () => [] }), toArray: async () => [] } } }
  const svcPlain = createCompanySourceService({ getDb: async () => ({ collection: () => col }), createGuard: () => stopAfter(N), log: () => {}, windowNow: () => PINNED })
  const resPlain = await svcPlain.ingestAll()
  assert(resPlain.companies.length === N && resPlain.queue.overdue === 0, 'D6: against a bare collection stub the run completes and nothing is overdue')
}

// ---- E. starvation: a run that always stops after 60% of the companies
{
  const registry = registryOf(createCompanySourceService({ getDb: async () => new FakeDb() }))
  const N = registry.length
  const K = Math.ceil(N * 0.6)
  const RUNS = 6
  async function campaign(overdueAfterMs) {
    const db = new FakeDb()
    const attempts = new Map(registry.map(c => [c.company, []]))
    for (let r = 1; r <= RUNS; r++) {
      const svc = createCompanySourceService({ getDb: async () => db, createGuard: () => stopAfter(K), log: () => {}, windowNow: () => PINNED, overdueAfterMs })
      const started = probe(svc)
      await svc.ingestAll()
      for (const name of started) attempts.get(name).push(r)
      await sleep(6) // so that every attempt of this run is older than the 1 ms threshold used below when the next run starts
    }
    return attempts
  }
  const off = await campaign(0)
  const on = await campaign(1)
  const never = name => attempts => attempts.get(name).length === 0
  const starvedOff = registry.filter(c => never(c.company)(off)).length
  const starvedOn = registry.filter(c => never(c.company)(on)).length
  assert(starvedOff === N - K, `E1: WITHOUT the rule, with a rotation that stays put, the same ${N - K} companies are never pulled in ${RUNS} runs (${starvedOff}) -- the failure this fixes`)
  assert(starvedOn === 0, `E2: WITH the rule every company is pulled within ${RUNS} runs that each stop after ${K} of ${N} (${starvedOn} never pulled)`)
  const counts = registry.map(c => on.get(c.company).length)
  assert(Math.max(...counts) - Math.min(...counts) <= 1 && Math.min(...counts) >= Math.floor((RUNS * K) / N), `E3: and fairly: each company was pulled ${Math.min(...counts)}-${Math.max(...counts)} times in ${RUNS} runs (${RUNS * K} slots for ${N} companies)`)
  let worstGap = 0
  for (const c of registry) {
    const a = on.get(c.company)
    let prev = 0
    for (const r of [...a, RUNS + 1]) { worstGap = Math.max(worstGap, r - prev); prev = r }
  }
  const bound = Math.ceil(N / K) + 1
  assert(worstGap <= bound + 0, `E4: no company ever waited more than ${worstGap} runs between two pulls (bound ${bound}; ceil(${N}/${K}) = ${Math.ceil(N / K)} plus the first run)`)
}

// ------------------------------------------------------------------------------------------ F. Release 19: quick boards first
delete process.env.COMPANY_SOURCE_CHEAP_FIRST // the Release 19 defaults from here on

// F1/F2: the two switches
{
  assert(resolveCheapFirst({}) === true && ['on', '1', 'true', 'yes', ''].every(v => resolveCheapFirst({ COMPANY_SOURCE_CHEAP_FIRST: v }) === true), 'F1: the quick-first rule is on by default and for any value but off|0|false')
  assert(['off', 'OFF', ' Off ', '0', 'false', 'FALSE'].every(v => resolveCheapFirst({ COMPANY_SOURCE_CHEAP_FIRST: v }) === false), 'F1: COMPANY_SOURCE_CHEAP_FIRST=off|0|false switches it off')
  assert(resolveCheapFirst(undefined) === true && resolveCheapFirst(null) === true, 'F1: a missing env object is the default (on)')
  assert(URGENT_AFTER_HOURS === 24 && resolveUrgentAfterMs({}, 4.5 * HOUR) === 24 * HOUR && resolveUrgentAfterMs({}, 1.5 * HOUR) === 24 * HOUR, 'F2: the urgent age is 24 hours by default (for 3-hourly and hourly pulls alike)')
  assert(resolveUrgentAfterMs({}, 36 * HOUR) === 72 * HOUR && resolveUrgentAfterMs({ COMPANY_SOURCE_URGENT_AFTER_H: '2' }, 4.5 * HOUR) === 9 * HOUR, 'F2: it is never less than twice the overdue age (24-hour pull -> 72 h; "2" hours with a 4.5-hour overdue age -> 9 h)')
  assert(resolveUrgentAfterMs({ COMPANY_SOURCE_URGENT_AFTER_H: '12' }, 4.5 * HOUR) === 12 * HOUR && resolveUrgentAfterMs({ COMPANY_SOURCE_URGENT_AFTER_H: '30.5' }, 4.5 * HOUR) === 30.5 * HOUR, 'F2: COMPANY_SOURCE_URGENT_AFTER_H (hours) replaces the 24')
  assert(['abc', '-5', '', ' ', '1e3', 'NaN', 'yes'].every(v => resolveUrgentAfterMs({ COMPANY_SOURCE_URGENT_AFTER_H: v }, 4.5 * HOUR) === 24 * HOUR), 'F2: a garbage or negative value is ignored (24 h)')
  assert(['off', 'OFF', '0', 'false'].every(v => resolveUrgentAfterMs({ COMPANY_SOURCE_URGENT_AFTER_H: v }, 4.5 * HOUR) === 0), 'F2: off|0|false removes the urgent tier (0)')
  assert(resolveUrgentAfterMs({}, 0) === 0 && resolveUrgentAfterMs({}, undefined) === 0 && resolveUrgentAfterMs(undefined, 4.5 * HOUR) === 24 * HOUR, 'F2: with the overdue rule itself off there is no urgent tier; a missing env object is the default')
}

// F3-F6: the pure rule. Companies 0-6 page (wd1, wd5); 7-11 are quick (sr, gh).
{
  const PAGING = c => c.group === 'wd1' || c.group === 'wd5'
  const runF = (times, over = {}) => overdueFirstOrder({ companies: companies12, baseOrder: base12, attemptedAtMs: i => times[i] ?? null, nowMs: NOW, overdueAfterMs: AFTER, costOf: PAGING, ...over })
  const ages = h => Object.fromEntries(Object.entries(h).map(([i, v]) => [i, v === null ? null : agoH(v)]))
  const pagingOld = ages({ 0: 40, 1: 39, 2: 38, 3: 37, 4: 36, 5: 35, 6: 34, 7: 10, 8: 9, 9: 8, 10: 7, 11: 6 })

  const f3 = runF(pagingOld)
  assert(same(f3.order, [0, 7, 8, 9, 10, 11, 1, 2, 3, 4, 5, 6]) && f3.overdue === 12 && f3.urgent === 0 && f3.never_attempted === 0,
    `F3: all overdue, the paging ones 25+ hours older: the longest-waiting paging company (the lead) starts first, then ALL the quick ones (longest-waiting first), then the other paging ones: ${f3.order.join(',')}`)
  const f3old = runF(pagingOld, { costOf: undefined })
  assert(same(f3old.order, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) && f3old.urgent === 0, 'F3: without costOf the order is the one of Release 17 (longest-waiting first: all the paging ones, then the quick ones)')

  const f3b = runF({ ...pagingOld, 11: null, 5: null })
  assert(same(f3b.order, [5, 11, 7, 8, 9, 10, 0, 1, 2, 3, 4, 6]) && f3b.never_attempted === 2,
    `F3: a never-attempted company heads its own block: the never-attempted paging company is the lead, the never-attempted quick one is the first quick one: ${f3b.order.join(',')}`)
  const f3c = runF({ ...pagingOld, 2: agoH(3), 9: agoH(3) })
  assert(same(f3c.order.slice(0, 10), [0, 7, 8, 10, 11, 1, 3, 4, 5, 6]) && same(f3c.order.slice(10), base12.filter(i => i === 2 || i === 9)) && f3c.overdue === 10,
    'F3: companies that are not overdue stay behind all of them, in the order they had');

  // F4: the urgent block
  const mixed = ages({ 0: 12, 1: 14, 2: 16, 3: 30, 4: 26, 5: 18, 6: 20, 7: 10, 8: 9, 9: 8, 10: 7, 11: 6 })
  const u1 = runF(mixed, { urgentAfterMs: 24 * HOUR })
  assert(same(u1.order, [3, 4, 6, 7, 8, 9, 10, 11, 5, 2, 1, 0]) && u1.urgent === 2, `F4: the two paging companies that waited more than 24 h (30 h, 26 h) go before everything; then the lead (20 h), the quick ones, the other paging ones: ${u1.order.join(',')}`)
  const u0 = runF(mixed)
  assert(same(u0.order, [3, 7, 8, 9, 10, 11, 4, 6, 5, 2, 1, 0]) && u0.urgent === 0, 'F4: no urgentAfterMs -> no urgent block (the lead is simply the longest-waiting paging company)')
  const uNever = runF({ ...mixed, 0: null }, { urgentAfterMs: 24 * HOUR })
  assert(same(uNever.order, [3, 4, 0, 7, 8, 9, 10, 11, 6, 5, 2, 1]) && uNever.urgent === 2, 'F4: a never-attempted company has no age and is not urgent; it is the lead')
  const uQuick = runF({ ...mixed, 8: agoH(40) }, { urgentAfterMs: 24 * HOUR })
  assert(same(uQuick.order, [8, 3, 4, 6, 7, 9, 10, 11, 5, 2, 1, 0]) && uQuick.urgent === 3, 'F4: a QUICK company that waited more than 24 h is urgent too (longest-waiting first among the urgent ones)')
  const uEdge = runF({ ...mixed, 3: NOW - 24 * HOUR, 4: NOW - 24 * HOUR - 1 }, { urgentAfterMs: 24 * HOUR })
  assert(uEdge.urgent === 1 && uEdge.order[0] === 4 && uEdge.order[1] === 3, 'F4: exactly 24 h is not urgent, 24 h and one millisecond is (and the 24-hour one is then the lead)')
  const uClamp = runF(pagingOld, { urgentAfterMs: 1 * HOUR })
  assert(uClamp.urgent === 12 && same(uClamp.order, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), 'F4: an urgent age below the overdue age counts as the overdue age: every overdue company is urgent and the order is longest-waiting first')
  const uNoCost = runF(mixed, { costOf: undefined, urgentAfterMs: 24 * HOUR })
  assert(uNoCost.urgent === 0 && same(uNoCost.order, [3, 4, 6, 5, 2, 1, 0, 7, 8, 9, 10, 11]), 'F4: without costOf there is no urgent block either: the order of Release 17')
  const thrower = runF(pagingOld, { costOf: c => { if (c.company === 'C8') throw new Error('boom'); return PAGING(c) } })
  assert(same(thrower.order, [0, 7, 9, 10, 11, 1, 2, 3, 4, 5, 6, 8]), 'F4: a costOf that throws counts that company as paging (C8 goes to the end with the paging ones)')

  // F5: the lead only exists to get ahead of quick companies
  const onlyPaging = runF(ages({ 0: 40, 1: 39, 2: 38, 3: 37, 4: 36, 5: 35, 6: 34, 7: 3, 8: 3, 9: 3, 10: 3, 11: 3 }))
  assert(same(onlyPaging.order, [0, 1, 2, 3, 4, 5, 6, ...base12.filter(i => i >= 7)]) && onlyPaging.overdue === 7, 'F5: only paging companies overdue -> simply longest-waiting first')
  const onlyQuick = runF(ages({ 0: 3, 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3, 7: 10, 8: 9, 9: 8, 10: 7, 11: 6 }))
  assert(same(onlyQuick.order, [7, 8, 9, 10, 11, ...base12.filter(i => i <= 6)]) && onlyQuick.overdue === 5, 'F5: only quick companies overdue -> longest-waiting first, no lead')

  // F6: each block is spread by host on its own: the look-ahead does not reach across a border
  const withHosts = runF(pagingOld, { groupOf })
  assert(isPermutation(withHosts.order, 12) && PAGING(companies12[withHosts.order[0]]) && same([...withHosts.order.slice(1, 6)].sort((a, b) => a - b), [7, 8, 9, 10, 11]) && same([...withHosts.order.slice(6)].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]),
    `F6: with host spreading on, the lead is first, the five quick companies are still together right behind it, and the other paging ones follow: ${withHosts.order.join(',')}`)
  const tail = runF(ages({ 0: 40, 1: 39, 2: 38, 3: 37, 4: 36, 5: 35, 6: 34, 9: 10, 10: 9, 11: 8, 7: 3, 8: 3 }), { groupOf })
  assert(same(tail.order.slice(1, 4), [9, 10, 11]), `F6: three quick companies of ONE host (gh) are not interleaved with paging ones of other hosts (that would hold the last quick ones back for a minute each): ${tail.order.join(',')}`)
}

// F7: a randomized property check of the four blocks
{
  let seedF = 777
  const rndF = () => { seedF = (seedF * 1664525 + 1013904223) % 4294967296; return seedF / 4294967296 }
  let bad = 0
  let why = ''
  const trials = 500
  for (let t = 0; t < trials; t++) {
    const n = 1 + Math.floor(rndF() * 90)
    const nGroups = 1 + Math.floor(rndF() * 6)
    const cs = Array.from({ length: n }, (_, i) => ({ company: `R${i}`, group: `g${Math.floor(rndF() * nGroups)}`, pages: rndF() < 0.4 }))
    const base = interleavedOrder(cs, groupOf)
    const rot = Math.floor(rndF() * n)
    const baseOrder = [...base.slice(rot), ...base.slice(0, rot)]
    const times = cs.map(() => { const x = rndF(); return x < 0.15 ? null : x < 0.2 ? NOW + HOUR : NOW - rndF() * 60 * HOUR })
    const after = (0.5 + rndF() * 6) * HOUR
    const urgentMs = rndF() < 0.3 ? 0 : (1 + rndF() * 40) * HOUR
    const useGroups = rndF() < 0.5
    const r = overdueFirstOrder({ companies: cs, baseOrder, attemptedAtMs: i => times[i], nowMs: NOW, overdueAfterMs: after, urgentAfterMs: urgentMs, groupOf: useGroups ? groupOf : undefined, costOf: c => c.pages })
    const isLate = i => times[i] === null || NOW - times[i] > after
    const cut = urgentMs > 0 ? Math.max(urgentMs, after) : Infinity
    const isUrgent = i => times[i] !== null && NOW - times[i] > cut
    const age = i => (times[i] === null ? Infinity : NOW - times[i])
    const late = baseOrder.filter(isLate)
    const oldestFirst = (a, b) => age(b) - age(a) || late.indexOf(a) - late.indexOf(b) // (Infinity - Infinity is NaN: falls through to the base order)
    const urgentB = late.filter(isUrgent).sort(oldestFirst)
    const restL = late.filter(i => !isUrgent(i))
    const quickB = restL.filter(i => !cs[i].pages).sort(oldestFirst)
    const pagingAll = restL.filter(i => cs[i].pages).sort(oldestFirst)
    const hasLead = quickB.length > 0 && pagingAll.length > 0
    const leadB = hasLead ? [pagingAll[0]] : []
    const pagingB = hasLead ? pagingAll.slice(1) : pagingAll
    const blocks = [urgentB, leadB, quickB, pagingB]
    const fail = m => { if (!why) why = `trial ${t}: ${m}`; bad++ }
    if (!isPermutation(r.order, n)) { fail('not a permutation'); continue }
    if (r.overdue !== late.length || r.urgent !== urgentB.length || r.never_attempted !== late.filter(i => times[i] === null).length) { fail('wrong counts'); continue }
    if (!same(r.order.slice(late.length), baseOrder.filter(i => !isLate(i)))) { fail('the companies that are not overdue changed order or place'); continue }
    let pos = 0
    let blockOk = true
    for (const b of blocks) {
      const got = r.order.slice(pos, pos + b.length)
      pos += b.length
      if (!useGroups) { if (!same(got, b)) blockOk = false; continue }
      if (!same([...got].sort((x, y) => x - y), [...b].sort((x, y) => x - y))) { blockOk = false; continue }
      const reach = Math.max(8, 2 * (DEFAULT_AVOID_LAST + 1))
      if (Math.max(0, ...got.map((i, p) => b.indexOf(i) - p)) > reach - 1) blockOk = false
      for (const g of new Set(cs.map(c => c.group))) if (!same(got.filter(i => cs[i].group === g), b.filter(i => cs[i].group === g))) blockOk = false
    }
    if (!blockOk) fail(useGroups ? 'a block is not a host-spread permutation of its strict order' : 'the blocks are not exactly urgent, lead, quick, paging (longest-waiting first)')
  }
  assert(bad === 0, `F7: ${trials} random queues (1-90 companies, 1-6 hosts, 40% paging, never-attempted, future timestamps, any thresholds, host spreading on and off): counts right, the not-overdue ones untouched, and the head is exactly urgent / lead / quick / paging, longest-waiting first (host-spread inside each block: same-host order kept, nobody moved forward more than the look-ahead) (${bad} violations${why ? '; first: ' + why : ''})`)
}

// F8: ingestAll() on the real registry
{
  const registry = registryOf(createCompanySourceService({ getDb: async () => new FakeDb() }))
  const N = registry.length
  const isPaging = c => c.ats_provider === 'workday' || c.ats_provider === 'smartrecruiters'
  const paging = registry.filter(isPaging)
  const quick = registry.filter(c => !isPaging(c))
  const P = paging.length
  const Q = quick.length
  const pagingNames = new Set(paging.map(c => c.company))
  const quickNames = new Set(quick.map(c => c.company))
  assert(P >= 20 && Q >= 20 && P + Q === N, `F8: the registry holds ${Q} quick and ${P} paging companies`)
  const docsFor = (agePaging, ageQuick, skip = () => false) => registry.filter(c => !skip(c)).map(c => ({ company: c.company, source_identifier: c.source_identifier, ats_provider: c.ats_provider, last_attempted_sync: iso(Date.now() - (isPaging(c) ? agePaging : ageQuick) * HOUR) }))
  const go = async (docs, k, env = {}) => {
    const saved = {}
    for (const [key, v] of Object.entries(env)) { saved[key] = process.env[key]; process.env[key] = v }
    try {
      const logs = []
      const db = new FakeDb({ company_source_sync_state: docs })
      const svc = createCompanySourceService({ getDb: async () => db, createGuard: () => stopAfter(k), log: l => logs.push(l), windowNow: () => PINNED })
      const started = probe(svc)
      const res = await svc.ingestAll()
      return { started, res, logs }
    } finally { for (const [key, v] of Object.entries(saved)) { if (v === undefined) delete process.env[key]; else process.env[key] = v } }
  }

  // default: everybody overdue, the paging ones 12 hours older (the situation of 4 Nov)
  const s1 = await go(docsFor(20, 8), 1 + Q)
  assert(pagingNames.has(s1.started[0]) && s1.started.slice(1).every(n => quickNames.has(n)) && new Set(s1.started.slice(1)).size === Q && s1.started.length === 1 + Q,
    `F8: by default the lead (one paging company) starts first and then ALL ${Q} quick companies, although every paging company has waited 12 hours longer`)
  const q1 = s1.res.queue
  assert(q1.overdue === N && q1.never_attempted === 0 && q1.urgent === 0 && q1.cheap_first === true && q1.overdue_after_h === 4.5 && q1.urgent_after_h === 24, `F8: and the run reports it: ${JSON.stringify(q1)}`)
  const line1 = s1.logs.find(l => l.includes('ingestion queue'))
  assert(line1 && line1.includes('the quick boards before the paging ones') && !line1.includes('went before everything'), 'F8: the "ingestion queue" line says the quick boards go first (and nothing urgent)')

  // the switch: the order of Release 17 (the paging ones, being older, fill the first places)
  const sOff = await go(docsFor(20, 8), P, { COMPANY_SOURCE_CHEAP_FIRST: 'off' })
  const pagingInFirstP = sOff.started.filter(n => pagingNames.has(n)).length
  assert(pagingNames.has(sOff.started[0]) && pagingInFirstP >= P - 7 && sOff.started.length === P, `F8: COMPANY_SOURCE_CHEAP_FIRST=off: the first ${P} places are (nearly) all paging companies, as in Release 17 (${pagingInFirstP} of ${P}); the quick ones wait behind them`)
  assert(sOff.res.queue.cheap_first === false && sOff.res.queue.urgent === 0 && sOff.res.queue.urgent_after_h === null && !sOff.logs.some(l => l.includes('quick boards before')), 'F8: and the report says the rule is off, with no urgent tier')

  // urgent: the paging ones have waited 30 hours
  const s2 = await go(docsFor(30, 8), P)
  assert(s2.started.length === P && s2.started.every(n => pagingNames.has(n)) && s2.res.queue.urgent === P, `F8: paging companies that waited 30 hours (more than 24) are urgent and start before the quick ones: the first ${P} starts are exactly them`)
  assert(s2.logs.find(l => l.includes('ingestion queue'))?.includes('went before everything'), 'F8: and the line says so')
  const s3 = await go(docsFor(13, 8), P, { COMPANY_SOURCE_URGENT_AFTER_H: '12' })
  assert(s3.started.every(n => pagingNames.has(n)) && s3.res.queue.urgent === P && s3.res.queue.urgent_after_h === 12, 'F8: COMPANY_SOURCE_URGENT_AFTER_H=12 makes 13-hour-old paging companies urgent')
  const s4 = await go(docsFor(30, 8), 1 + Q, { COMPANY_SOURCE_URGENT_AFTER_H: 'off' })
  assert(pagingNames.has(s4.started[0]) && s4.started.slice(1).every(n => quickNames.has(n)) && s4.res.queue.urgent === 0 && s4.res.queue.urgent_after_h === null, 'F8: COMPANY_SOURCE_URGENT_AFTER_H=off: no urgent block (lead, then the quick ones), nothing counted')

  // never attempted paging companies (no sync document at all) are the lead and then wait behind the quick ones
  const s5 = await go(docsFor(0, 8, isPaging), 1 + Q)
  assert(pagingNames.has(s5.started[0]) && s5.started.slice(1).every(n => quickNames.has(n)) && s5.res.queue.never_attempted === P && s5.res.queue.urgent === 0, `F8: ${P} paging companies never attempted: one of them is the lead, the ${Q} overdue quick ones follow, the other never-attempted paging ones come after (not urgent: no age)`)
  assert(s1.res.companies.length === N && same(s1.res.companies.map(c => c.company), registry.map(c => c.company)), 'F8: results still come back in registry order')
}

// F9: a model of whole pulls: 4 workers, slot-seconds (a quick board 1.5 s, a paging board 65 s: the cost of a board being filled for the
// first time, kept for ever here, which is the worst case), the order of Release 17 against the order of Release 19
{
  function simulatePulls({ cadenceH, deadlineS, hours, mode, maxStarts = Infinity, workers = 4 }) {
    const cs = []
    const add = (count, group, pages) => { for (let i = 0; i < count; i++) cs.push({ company: `${group}-${i}`, group, pages }) }
    add(47, 'greenhouse', false); add(21, 'lever', false); add(18, 'ashby', false)
    add(15, 'wd5', true); add(8, 'wd1', true); add(6, 'wd3', true); add(2, 'wd12', true); add(2, 'wd108', true); add(21, 'smartrecruiters', true)
    const n = cs.length
    const spread = interleavedOrder(cs, groupOf)
    const t0 = 1_800_000_000_000
    const last = new Array(n).fill(null)
    const times = cs.map(() => [])
    const overdueAfterMs = Math.round(OVERDUE_FACTOR * cadenceH * HOUR)
    const urgentAfterMs = mode === 'r19' ? resolveUrgentAfterMs({}, overdueAfterMs) : 0
    const steps = Math.floor(hours / cadenceH)
    const perPull = []
    for (let p = 0; p < steps; p++) {
      const T = t0 + p * cadenceH * HOUR
      const shift = (p * 7) % n
      const rotated = [...spread.slice(shift), ...spread.slice(0, shift)]
      // like ingestAll(): with no attempt known at all (the very first pull) the rotated order is used as it is
      const order = last.every(x => x === null) ? rotated
        : overdueFirstOrder({ companies: cs, baseOrder: rotated, attemptedAtMs: i => last[i], nowMs: T, overdueAfterMs, urgentAfterMs, groupOf, costOf: mode === 'r19' ? (c => c.pages) : undefined, avoidLast: workers - 1 }).order
      const free = new Array(workers).fill(T)
      const deadlineAt = T + deadlineS * 1000
      const margin = Math.min(5000, Math.floor(deadlineS * 100))
      let started = 0
      for (const idx of order) {
        if (started >= maxStarts) break
        let w = 0
        for (let k = 1; k < workers; k++) if (free[k] < free[w]) w = k
        if (free[w] >= deadlineAt - margin) break
        last[idx] = free[w]
        times[idx].push(free[w])
        free[w] += (cs[idx].pages ? 65 : 1.5) * 1000
        started++
      }
      perPull.push(started)
    }
    const end = t0 + steps * cadenceH * HOUR
    const gapH = pred => { let g = 0; cs.forEach((c, i) => { if (!pred(c)) return; const ts = [...times[i], end]; for (let k = 1; k < ts.length; k++) g = Math.max(g, (ts[k] - ts[k - 1]) / HOUR) }); return g }
    const firstH = pred => { let g = 0; cs.forEach((c, i) => { if (pred(c)) g = Math.max(g, ((times[i][0] ?? end) - t0) / HOUR) }); return g }
    return { perPull, quickGap: gapH(c => !c.pages), pagingGap: gapH(c => c.pages), quickFirst: firstH(c => !c.pages), pagingFirst: firstH(c => c.pages), attempts: (pred) => cs.reduce((s, c, i) => s + (pred(c) ? times[i].length : 0), 0) }
  }
  const fmt = x => Math.round(x * 10) / 10
  const run = (mode, cadenceH, deadlineS, hours, maxStarts) => simulatePulls({ cadenceH, deadlineS, hours, mode, maxStarts })

  for (const [cadenceH, deadlineS, hours] of [[1, 240, 96], [3, 180, 144]]) {
    const off = run('off', cadenceH, deadlineS, hours)
    const r17 = run('r17', cadenceH, deadlineS, hours)
    const r19 = run('r19', cadenceH, deadlineS, hours)
    const label = `${cadenceH}-hourly pull, ${deadlineS} s deadline, ${hours} h`
    console.log(`   model (${label}): longest gap between two pulls -- Release 17 quick ${fmt(r17.quickGap)} h / paging ${fmt(r17.pagingGap)} h; Release 19 quick ${fmt(r19.quickGap)} h / paging ${fmt(r19.pagingGap)} h; companies started in pulls 2-7: R17 ${r17.perPull.slice(1, 7).join(',')} R19 ${r19.perPull.slice(1, 7).join(',')}`)
    assert(r19.quickGap <= 2 * cadenceH + 0.1, `F9: ${label}: with the new order no quick board goes more than two pull intervals without a pull (${fmt(r19.quickGap)} h <= ${2 * cadenceH} h)`)
    assert(r17.quickGap > 3 * cadenceH, `F9: ${label}: ...where the order of Release 17 leaves some quick board ${fmt(r17.quickGap)} h (more than three intervals)`)
    assert(r19.pagingGap <= r17.pagingGap + 1.5 * cadenceH, `F9: ${label}: the paging boards pay a bounded price: longest gap ${fmt(r19.pagingGap)} h against ${fmt(r17.pagingGap)} h (at most 1.5 intervals more)`)
    assert(r19.pagingGap < 48 && r19.quickGap < 48 && r17.pagingGap < 48 && off.quickGap >= 0, `F9: ${label}: nobody comes near the 48-hour backstop in either order (R19 paging ${fmt(r19.pagingGap)} h)`)
    assert(r19.quickFirst <= cadenceH * 2 && r19.pagingFirst <= r17.pagingFirst + 2 * cadenceH, `F9: ${label}: every board gets its first pull soon: quick within ${fmt(r19.quickFirst)} h, paging within ${fmt(r19.pagingFirst)} h (Release 17: ${fmt(r17.pagingFirst)} h)`)
    assert(r19.attempts(c => !c.pages) > 1.4 * r17.attempts(c => !c.pages) && r19.attempts(c => c.pages) > 0.85 * r17.attempts(c => c.pages), `F9: ${label}: the quick boards are pulled ${fmt(r19.attempts(c => !c.pages) / r17.attempts(c => !c.pages))} times as often, the paging boards at ${fmt(r19.attempts(c => c.pages) / r17.attempts(c => c.pages))} of their old rate`)
    assert(r19.perPull.slice(1).every(x => x >= 8), `F9: ${label}: no pull of the model starts fewer than 8 companies`)
    if (cadenceH === 1) assert(Math.min(...off.perPull.slice(1)) <= r19.perPull[1] + 100 && off.quickGap > 2 * r19.quickGap, `F9: ${label}: with the overdue rule off (the plain rotation) the longest gap is ${fmt(Math.max(off.quickGap, off.pagingGap))} h`)
  }

  // pulls that are cut very short: at most 30 companies per pull (the memory guard, a slow employer) at a 3-hour cadence
  const d17 = run('r17', 3, 180, 480, 30)
  const d19 = run('r19', 3, 180, 480, 30)
  console.log(`   model (pulls cut to 30 companies, 3-hourly, 20 days): Release 17 gaps quick ${fmt(d17.quickGap)} h / paging ${fmt(d17.pagingGap)} h; Release 19 quick ${fmt(d19.quickGap)} h / paging ${fmt(d19.pagingGap)} h, first pull of a paging board within ${fmt(d19.pagingFirst)} h`)
  assert(d19.pagingGap <= 24 + 3 * 5, `F9: pulls cut to 30 companies: a paging board that has been pulled before never waits much more than the 24-hour urgent age (${fmt(d19.pagingGap)} h gap between two pulls)`)
  assert(d19.pagingFirst <= (54 + 1) * 3, `F9: ...and the lead guarantees that even a paging board that has never been pulled is reached: within ${fmt(d19.pagingFirst)} h (54 paging boards, one lead per pull of 3 h)`)
  assert(d19.quickGap <= 24 + 3 * 5, `F9: ...while no quick board waits more than ${fmt(d19.quickGap)} h`)
}

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
