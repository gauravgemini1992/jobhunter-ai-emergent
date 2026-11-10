#!/usr/bin/env node
// Oct 2026 production-OOM + bandwidth fix -- regression tests for the code-level
// changes made so that notcookedjobs-production stops being OOM-killed every few
// hours during the hourly company-source ingestion run, and stops re-uploading
// every job to Atlas on every run:
//
//   1. Bounded per-job detail concurrency in the Workday + SmartRecruiters
//      adapters (previously `Promise.all` over up to 100 jobs at once).
//   2. The backend memory guard (services/jobs/sources/memory-guard.js):
//      normal below the soft ceiling, SERIALIZED between the soft and hard
//      ceilings, STOP DISPATCHING only when even an idle process is above the
//      hard ceiling (or in-flight work is stuck past the wait budget).
//   3. ingestAll()'s use of that guard: every admitted slot is released, skipped
//      companies are reported but never written to sync-state, and the response
//      carries `memory` and `writes` blocks.
//   4. Change-only writes (services/jobs/sources/job-fingerprint.js + ingestOne):
//      new/changed jobs are upserted in full, unchanged jobs only have their
//      timestamps touched, and every failure mode falls back to the old
//      behaviour (full upsert).
//
// Evidence for the incident itself (Render events: server_failed / oomKilled /
// memoryLimit 512Mi at :01 past the hour; metrics: RSS stepping up on every
// run and never coming back down; a flat ~2GB/day of outbound traffic) lives in
// the commit messages and in the incident comments in
// services/jobs/sources/company-source.service.js and job-fingerprint.js.
//
// Fully offline: every network call is a stubbed global.fetch, every Mongo
// call is an in-memory fake, and the memory guard is driven by injected
// readers/sleepers -- no real memory pressure, no real waiting.
//
// Run with: node tests/jobs/company-source-memory-guard.mjs

// MUST be set before the adapters are imported -- DETAIL_FETCH_CONCURRENCY is
// read once at module load. 3 (not the production default) keeps the test
// cheap while still proving the cap is enforced and actually used.
process.env.COMPANY_SOURCE_DETAIL_CONCURRENCY = '3'
// Release 17: the per-host limiter (services/jobs/sources/http-retry.js) also spaces requests to one host (100 ms for a
// Workday shard, 40 ms for SmartRecruiters). With the instant fakes below that spacing would keep the pool at one request
// at a time and this section could no longer see its own cap, so it is off here (tests/jobs/http-retry.mjs tests it).
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
// Nov 2026: these tests are about memory and concurrency limits. The region rule (only India, Australia, the UK and the UAE) has its own suites, so it is switched off here.
process.env.JOB_REGIONS = 'ALL'

const { mapWithConcurrencyLimit, mapLimit, DETAIL_FETCH_CONCURRENCY } = await import('../../services/jobs/sources/concurrency.js')
const { workdayAdapter } = await import('../../services/jobs/sources/adapters/workday.adapter.js')
const { smartrecruitersAdapter } = await import('../../services/jobs/sources/adapters/smartrecruiters.adapter.js')
const { createMemoryGuard, resolveMemoryLimitBytes, readMemoryMb, startPeakSampler } = await import('../../services/jobs/sources/memory-guard.js')
const { jobContentHash, approxJobBytes, hasFallbackPostedAt } = await import('../../services/jobs/sources/job-fingerprint.js')
const { toCanonicalJob } = await import('../../services/jobs/sources/canonical-job.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const { matchesQuery } = await import('../_support/fake-mongo.mjs')

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const originalFetch = global.fetch
const MiB = 1024 * 1024

// ---------------------------------------------------------------- 1. helper
{
  assert(DETAIL_FETCH_CONCURRENCY === 3, 'COMPANY_SOURCE_DETAIL_CONCURRENCY env override is honoured (3 here)')

  let inFlight = 0, maxInFlight = 0
  const items = Array.from({ length: 25 }, (_, i) => i)
  const settled = await mapWithConcurrencyLimit(items, 4, async (i) => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight)
    await sleep(2 + (i % 3))
    inFlight--
    if (i === 7) throw new Error('boom-7')
    return i * 2
  })
  assert(maxInFlight === 4, `mapWithConcurrencyLimit never exceeds its limit and actually reaches it (max in flight = ${maxInFlight}, limit 4)`)
  assert(settled.length === 25 && settled[3].status === 'fulfilled' && settled[3].value === 6, 'results keep input order (allSettled-shaped)')
  assert(settled[7].status === 'rejected' && settled[7].reason.message === 'boom-7', 'a rejection is captured per item, never thrown out of the pool')

  const values = await mapLimit([1, 2, 3, 4, 5], 2, async x => x + 1)
  assert(JSON.stringify(values) === '[2,3,4,5,6]', 'mapLimit returns plain values in input order, like Promise.all')
  let threw = false
  try { await mapLimit([1, 2], 2, async x => { if (x === 2) throw new Error('x'); return x }) } catch { threw = true }
  assert(threw, 'mapLimit re-throws a rejection (matches Promise.all -- a programming error is never silently swallowed)')
}

// ------------------------------------------------- 2. adapters: bounded fan-out
{
  // ---- Workday: list endpoint (POST) + per-job detail endpoint (GET) ----
  let inFlight = 0, maxInFlight = 0, detailCalls = 0
  global.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST') { // list page
      const { offset, limit } = JSON.parse(opts.body)
      return { ok: true, status: 200, json: async () => ({ total: 100, jobPostings: Array.from({ length: limit }, (_, i) => ({ title: `Role ${offset + i}`, externalPath: `/job/Loc/Role_${offset + i}`, locationsText: 'NYC', bulletFields: [`R${offset + i}`] })) }) }
    }
    detailCalls++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight)
    await sleep(3)
    inFlight--
    const n = Number(String(url).split('_').pop())
    return { ok: true, status: 200, json: async () => ({ jobPostingInfo: { title: `Role ${n}`, jobDescription: `<p>desc ${n}</p>`, jobReqId: `R${n}`, location: 'NYC', timeType: 'Full time' } }) }
  }
  const company = { company: 'WdCo', tenant: 'wdco', wd_shard: 'wd5', site_name: 'Careers', careers_url: 'https://wdco.example/careers' }
  // Release 17: the Workday and SmartRecruiters adapters page the whole list and return { jobs, meta } (listing-window.js).
  // The date the fakes below carry is judged against a pinned "now", so this section needs no wall clock.
  const NOW17 = Date.parse('2026-09-15T00:00:00Z')
  const jobs = (await workdayAdapter.fetchJobs({ companyName: 'WdCo', careersUrl: company.careers_url, company, ctx: { nowMs: NOW17 } })).jobs
  assert(jobs.length === 100 && detailCalls === 100, `Workday: all 100 jobs fetched with one detail call each (${jobs.length} jobs, ${detailCalls} detail calls)`)
  assert(maxInFlight <= 3 && maxInFlight >= 2, `Workday: per-job detail requests are capped at the configured 3 in flight, and the pool is genuinely used (max observed = ${maxInFlight}) -- previously all 100 at once`)
  assert(jobs[0].source_job_id === 'R0' && jobs[57].source_job_id === 'R57' && jobs[99].source_job_id === 'R99', 'Workday: output order still matches the list order despite the bounded pool')
  assert(jobs[57].description === '<p>desc 57</p>', 'Workday: each job still gets ITS OWN detail description (no cross-wiring)')

  // a failed detail call still degrades gracefully to a list-only job (unchanged contract)
  global.fetch = async (url, opts = {}) => {
    if (opts.method === 'POST') return { ok: true, status: 200, json: async () => ({ total: 4, jobPostings: [0, 1, 2, 3].map(i => ({ title: `Role ${i}`, externalPath: `/job/Loc/Role_${i}`, locationsText: 'NYC', bulletFields: [`R${i}`] })) }) }
    if (String(url).endsWith('Role_2')) throw new Error('network down')
    return { ok: true, status: 200, json: async () => ({ jobPostingInfo: { title: 'T', jobDescription: 'd', jobReqId: 'RX' } }) }
  }
  const partial = (await workdayAdapter.fetchJobs({ companyName: 'WdCo', careersUrl: company.careers_url, company, ctx: { nowMs: NOW17 } })).jobs
  assert(partial.length === 4 && partial[2].description === '' && partial[2].title === 'Role 2', 'Workday: one failing detail call yields a description-less job from the list data and never drops the company')

  // ---- SmartRecruiters: list (GET .../postings?limit=100) + detail (GET .../postings/<id>) ----
  inFlight = 0; maxInFlight = 0; detailCalls = 0
  global.fetch = async (url) => {
    const u = String(url)
    if (u.includes('/postings?limit=')) {
      return { ok: true, status: 200, json: async () => ({ content: Array.from({ length: 100 }, (_, i) => ({ id: `sr-${i}`, name: `Role ${i}`, location: { city: 'Berlin' }, releasedDate: '2026-09-01T00:00:00Z' })) }) }
    }
    detailCalls++; inFlight++; maxInFlight = Math.max(maxInFlight, inFlight)
    await sleep(3)
    inFlight--
    const id = u.split('/').pop()
    return { ok: true, status: 200, json: async () => ({ id, name: `Role ${id}`, location: { city: 'Berlin', fullLocation: 'Berlin, DE' }, jobAd: { sections: { jobDescription: { text: `desc ${id}` }, qualifications: { text: 'quals' } } }, applyUrl: `https://x/${id}` }) }
  }
  const srJobs = (await smartrecruitersAdapter.fetchJobs({ sourceIdentifier: 'SrCo', companyName: 'SrCo', careersUrl: 'https://srco.example', ctx: { nowMs: NOW17 } })).jobs
  assert(srJobs.length === 100 && detailCalls === 100, `SmartRecruiters: all 100 jobs fetched with one detail call each (${srJobs.length} jobs, ${detailCalls} detail calls)`)
  assert(maxInFlight <= 3 && maxInFlight >= 2, `SmartRecruiters: per-job detail requests are capped at the configured 3 in flight (max observed = ${maxInFlight}) -- previously all 100 at once`)
  assert(srJobs[0].source_job_id === 'sr-0' && srJobs[88].source_job_id === 'sr-88', 'SmartRecruiters: output order matches the list order')
  assert(srJobs[88].description.startsWith('desc sr-88'), 'SmartRecruiters: each job still gets ITS OWN detail description')
}

// ------------------------------------------------------------ 3. memory guard
{
  const noSleep = () => { throw new Error('sleep must not be called here') }

  // 3a. unknown limit => inert, no matter how large rss is
  const inert = createMemoryGuard({ limitBytes: null, readRss: () => 10 ** 12, sleep: noSleep })
  const r0 = await inert.admit()
  assert(inert.enabled === false && r0.ok === true && typeof r0.release === 'function' && inert.limitMb === null && inert.softCeilingMb === null && inert.hardCeilingMb === null,
    'guard is inert (never throttles or skips) when no container memory limit can be determined, e.g. local development')
  r0.release() // must be callable

  // 3b. below the soft ceiling => admitted immediately, any number at once; release() is idempotent
  const low = createMemoryGuard({ limitBytes: 512 * MiB, readRss: () => 200 * MiB, sleep: noSleep })
  assert(low.enabled && low.limitMb === 512 && low.softCeilingMb === 358.4 && low.hardCeilingMb === 450.6, 'ceilings default to 70% (358.4MB) and 88% (450.6MB) of a 512MB container')
  const s1 = await low.admit(), s2 = await low.admit(), s3 = await low.admit()
  assert(s1.ok && s2.ok && s3.ok && low.inFlight === 3 && low.throttled === 0, 'below the soft ceiling every company is admitted at once, with no waiting (normal operation)')
  s1.release(); s1.release()
  assert(low.inFlight === 2, 'release() is idempotent -- a double release cannot drive the in-flight count below the truth')
  s2.release(); s3.release()
  assert(low.inFlight === 0, 'in-flight returns to zero once everything is released')

  // 3c. above the soft ceiling with other work in flight => wait (serialize), then run alone
  let rssC = 200 * MiB, pollsC = 0, first = null
  const gC = createMemoryGuard({
    limitBytes: 512 * MiB, readRss: () => rssC, pollMs: 500, waitMs: 60_000,
    sleep: async () => { pollsC++; if (pollsC === 3) first.release() },
  })
  first = await gC.admit()
  rssC = 400 * MiB // between soft (358.4) and hard (450.6)
  const second = await gC.admit()
  assert(second.ok === true && pollsC === 3 && gC.throttled === 1 && gC.skipped === 0 && gC.tripped === false && gC.inFlight === 1,
    'above the soft ceiling a new company waits for the run\'s in-flight company to finish (3 polls), then runs ALONE -- nothing skipped, circuit closed')

  // 3d. in-flight work that never finishes => wait budget exhausted => trip, then instant skips
  let rssD = 200 * MiB, pollsD = 0
  const gD = createMemoryGuard({ limitBytes: 512 * MiB, readRss: () => rssD, waitMs: 1500, pollMs: 500, sleep: async () => { pollsD++ } })
  const held = await gD.admit() // never released: a stuck company
  rssD = 400 * MiB
  const refused = await gD.admit()
  assert(refused.ok === false && refused.reason === 'wait_budget_exhausted' && pollsD === 3 && gD.tripped === true && gD.skipped === 1,
    'guard gives up after exactly its wait budget (1500ms / 500ms = 3 polls) when in-flight work is stuck, and trips')
  const afterTrip = await gD.admit()
  assert(afterTrip.ok === false && afterTrip.reason === 'circuit_open' && pollsD === 3 && gD.skipped === 2,
    'once tripped, every later company is skipped immediately with NO further waiting (a tripped run cannot stall past the cron timeout)')
  assert(refused.rss_mb === 400 && refused.ceiling_mb === 358.4, 'a skip reports the reading that caused it and the ceiling it was measured against')
  held.release()

  // 3e. nothing in flight and rss ABOVE the hard ceiling => stop dispatching at once
  let pollsE = 0
  const gE = createMemoryGuard({ limitBytes: 512 * MiB, readRss: () => 470 * MiB, sleep: async () => { pollsE++ } })
  const rE = await gE.admit()
  assert(rE.ok === false && rE.reason === 'hard_ceiling' && rE.rss_mb === 470 && rE.ceiling_mb === 450.6 && pollsE === 0 && gE.tripped,
    'an otherwise idle process above the hard ceiling (88%) stops dispatching immediately -- there is nothing left to wait for')
  assert((await gE.admit()).reason === 'circuit_open', 'and the rest of that run is skipped via the open circuit')

  // 3f. "sticky" RSS: idle but above the SOFT ceiling => still makes progress, one company at a time
  let pollsF = 0
  const gF = createMemoryGuard({ limitBytes: 512 * MiB, readRss: () => 400 * MiB, sleep: async () => { pollsF++ } })
  const rF = await gF.admit()
  assert(rF.ok === true && pollsF === 0 && gF.throttled === 1 && gF.skipped === 0,
    'RSS is sticky (V8/glibc keep freed pages), so an idle process sitting between the soft and hard ceilings must STILL be admitted -- otherwise ingestion could halt forever')

  // 3g. under pressure a real worker pool is reduced to ONE company at a time; with headroom it runs at full width
  const runPool = async (rssBytes) => {
    const g = createMemoryGuard({ limitBytes: 512 * MiB, readRss: () => rssBytes, pollMs: 1, sleep: () => sleep(1) })
    let running = 0, maxRunning = 0, ran = 0
    await mapWithConcurrencyLimit(Array.from({ length: 8 }, (_, i) => i), 4, async () => {
      const slot = await g.admit()
      if (!slot.ok) return
      try { running++; maxRunning = Math.max(maxRunning, running); await sleep(2); ran++ } finally { running--; slot.release() }
    })
    return { g, maxRunning, ran }
  }
  const pressured = await runPool(400 * MiB)
  assert(pressured.ran === 8 && pressured.maxRunning === 1 && pressured.g.skipped === 0 && pressured.g.throttled === 8,
    `under memory pressure the pool of 4 is serialized to ${pressured.maxRunning} company at a time, and all 8 still complete`)
  const roomy = await runPool(200 * MiB)
  assert(roomy.ran === 8 && roomy.maxRunning === 4 && roomy.g.throttled === 0, `with headroom the same pool runs at its full width (max in flight = ${roomy.maxRunning})`)

  // 3h. ratio configuration stays ordered
  const clamped = createMemoryGuard({ limitBytes: 512 * MiB, softRatio: 0.9, hardRatio: 0.5, readRss: () => 0, sleep: noSleep })
  assert(clamped.softCeilingMb === 460.8 && clamped.hardCeilingMb === 460.8, 'a hard ratio configured below the soft ratio is clamped up to it (the tiers can never invert)')

  // 3i. limit resolution
  assert(resolveMemoryLimitBytes({ COMPANY_SOURCE_MEMORY_LIMIT_MB: '1024' }, { constrainedMemory: () => 512 * MiB }) === 1024 * MiB, 'explicit COMPANY_SOURCE_MEMORY_LIMIT_MB override wins over the cgroup value')
  assert(resolveMemoryLimitBytes({}, { constrainedMemory: () => 512 * MiB }) === 512 * MiB, 'container limit comes from process.constrainedMemory() (cgroup) when no override is set')
  assert(resolveMemoryLimitBytes({}, { constrainedMemory: () => 0 }) === null, 'a cgroup "no limit" value of 0 is treated as unknown (guard inert)')
  assert(resolveMemoryLimitBytes({}, { constrainedMemory: () => 2 ** 62 }) === null, 'an absurdly large cgroup "unlimited" sentinel is treated as unknown')
  assert(resolveMemoryLimitBytes({}, {}) === null, 'a Node build without process.constrainedMemory() is treated as unknown')

  // 3j. telemetry helpers return real, well-formed numbers
  const mem = readMemoryMb()
  assert(['rss_mb', 'heap_used_mb', 'heap_total_mb', 'external_mb', 'array_buffers_mb'].every(k => typeof mem[k] === 'number' && mem[k] >= 0) && mem.rss_mb > 0, 'readMemoryMb() reports rss/heap/external/arrayBuffers in MiB')
  const sampler = startPeakSampler({ intervalMs: 5 })
  const junk = Buffer.alloc(8 * MiB, 1) // make sure at least one sample sees it
  await sleep(30)
  const peak = sampler.stop()
  assert(peak.peak_rss_mb > 0 && peak.peak_heap_used_mb > 0 && junk.length === 8 * MiB, 'startPeakSampler() reports peak rss and heap and stops cleanly')
}

// ----------------------------------------------- 4. ingestAll() uses the guard
{
  const synced = []
  class Col {
    async updateOne(filter) { synced.push(filter.source_identifier) }
    async findOne() { return null }
    async bulkWrite() { return { ok: 1 } }
    async updateMany() { return { modifiedCount: 0 } }
    find() { return { limit: () => ({ toArray: async () => [] }), toArray: async () => [] } }
  }
  const col = new Col()
  const getDb = async () => ({ collection: () => col })
  // Every adapter, whatever its shape, gets an empty-but-valid board back.
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: [], content: [], jobPostings: [], total: 0 }) })

  // 4a. the guard refuses some companies: they are reported, not recorded as failures, and every admitted slot is released
  const logged = []
  const ADMIT_FIRST = 10
  let admits = 0, released = 0
  const fakeGuard = {
    limitMb: 512, softCeilingMb: 358.4, hardCeilingMb: 450.6, throttled: 2,
    get skipped() { return Math.max(0, admits - ADMIT_FIRST) },
    async admit() { admits++; return admits <= ADMIT_FIRST ? { ok: true, release() { released++ } } : { ok: false, reason: 'hard_ceiling', rss_mb: 480, ceiling_mb: 450.6 } },
  }
  const svc = createCompanySourceService({ getDb, createGuard: () => fakeGuard, log: line => logged.push(line) })
  const total = svc.listRegistry().filter(c => c.enabled).length
  const result = await svc.ingestAll()

  const skipped = result.companies.filter(c => c.skipped)
  assert(result.companies.length === total, `ingestAll() still returns exactly one result per enabled company (${total}) even when the guard skips some`)
  assert(skipped.length === total - ADMIT_FIRST && skipped.every(c => c.ok === false && c.error === 'skipped_memory_pressure' && c.reason === 'hard_ceiling' && c.rss_mb === 480 && c.ceiling_mb === 450.6),
    `once the guard stops dispatching, the remaining ${total - ADMIT_FIRST} companies are reported as skipped_memory_pressure with the reason and the offending reading`)
  assert(synced.length === ADMIT_FIRST, `skipped companies write NOTHING to sync-state (only the ${ADMIT_FIRST} ingested ones did) -- a skip is never recorded as a source failure`)
  assert(released === ADMIT_FIRST, 'every admitted slot is released when its company finishes')
  assert(typeof result.ran_at === 'string' && Array.isArray(result.companies), 'response keeps its original ran_at / companies shape (cron + coverage consumers unaffected)')
  assert(result.memory && result.memory.container_limit_mb === 512 && result.memory.guard_soft_ceiling_mb === 358.4 && result.memory.guard_hard_ceiling_mb === 450.6
    && result.memory.skipped_for_memory === total - ADMIT_FIRST && result.memory.throttled === 2, 'response carries a memory block with the container limit, both ceilings, and the throttle/skip counts')
  assert(['before', 'after'].every(k => result.memory[k]?.rss_mb > 0) && result.memory.peak_rss_mb > 0 && result.memory.peak_heap_used_mb > 0 && typeof result.memory.heap_size_limit_mb === 'number',
    'memory block includes before/after/peak readings and the effective V8 heap limit')
  assert(result.writes && result.writes.jobs_total === 0 && result.writes.jobs_rewritten === 0 && result.writes.jobs_unchanged === 0 && result.writes.approx_upload_mb === 0, 'response carries a writes block (all zero for empty boards)')
  // Release 17: a fifth line, `paging`, is added whenever a paging adapter (Workday / SmartRecruiters) ran in this run.
  const paged = result.paging && result.paging.companies > 0
  const scopeLogged = !!result.paging && result.paging.scope.applied + result.paging.scope.empty + result.paging.scope.fallback > 0 // Release 25: a sixth line, `scope`, when a Workday board was asked about the country filter
  assert(logged.length === (paged ? 5 : 4) + (scopeLogged ? 1 : 0) + 1 && logged[0].includes('[company-source] ingestion memory') && logged[0].includes('MEMORY GUARD SKIPPED') && logged[1].includes('[company-source] ingestion writes') && logged[2].includes('[company-source] ingestion roles') && logged[3].includes('[company-source] ingestion http') && (!paged || logged[4].includes('[company-source] ingestion paging')) && (!scopeLogged || logged[5].includes('[company-source] ingestion scope')) && logged[logged.length - 1].startsWith('[company-source] ingestion heap '),
    'greppable log lines are emitted (memory, writes, roles, http, paging when a paging adapter ran -- Release 17 --, scope when a Workday board was asked about the country filter -- Release 25 --, and the heap line last -- push40), and the memory line loudly flags that the guard skipped companies')
  // Which companies the guard admits first depends on the 3-hour queue rotation (ingestAll shifts the queue by Date.now()), so in some slots none of the
  // ten admitted is a paging company. The block must be there either way; its per-company numbers are checked when a paging company did run.
  assert(!!result.paging && typeof result.paging.store.cap === 'number' && result.paging.run_deadline.skipped_companies === 0
    && (!paged || (result.paging.complete === result.paging.companies && result.paging.partial === 0 && result.paging.details_fetched === 0)),
    'the response carries a paging block (every paging company complete on an empty board, nothing fetched, nobody skipped for the deadline)')
  assert(result.roles && result.roles.window_days === 60 && result.roles.jobs_on_board === 0 && result.roles.jobs_skipped_too_old === 0 && result.roles.jobs_closed === 0 && result.roles.backstop_closed === 0 && result.roles.closure_errors === 0
    && JSON.stringify(result.roles.closure_skipped) === '{}', 'response carries a roles block (60-day window, nothing on any board, nothing skipped or closed) -- Release 16')

  // 4b. a company that blows up unexpectedly still releases its slot (finally), and is reported, not dropped
  let releasedB = 0
  const grantAll = { limitMb: 512, softCeilingMb: 358.4, hardCeilingMb: 450.6, throttled: 0, skipped: 0, async admit() { return { ok: true, release() { releasedB++ } } } }
  const svcB = createCompanySourceService({ getDb, createGuard: () => grantAll, log: () => {} })
  svcB.ingestOne = async () => { throw new Error('boom') }
  const resB = await svcB.ingestAll()
  assert(resB.companies.length === total && resB.companies.every(c => c.ok === false && c.error === 'boom'), 'an unexpected exception inside a company is reported per company and never aborts the run')
  assert(releasedB === total, `the guard slot is released even when a company throws (${releasedB}/${total}) -- a crashed company can never wedge the guard`)

  // 4c. the REAL guard under memory pressure, end to end: the run is serialized but completes, nothing skipped
  synced.length = 0
  const loggedC = []
  const realPressured = () => createMemoryGuard({ limitBytes: 512 * MiB, readRss: () => 400 * MiB, pollMs: 1, sleep: () => sleep(1) })
  const svcC = createCompanySourceService({ getDb, createGuard: realPressured, log: line => loggedC.push(line) })
  const origIngestOne = svcC.ingestOne.bind(svcC)
  let running = 0, maxRunning = 0
  svcC.ingestOne = async (c) => { running++; maxRunning = Math.max(maxRunning, running); try { await sleep(1); return await origIngestOne(c) } finally { running-- } }
  const resC = await svcC.ingestAll()
  assert(resC.companies.length === total && resC.companies.every(c => c.ok && !c.skipped) && synced.length === total, 'under pressure the run still ingests EVERY company (serialized, not skipped)')
  assert(maxRunning === 1, `the ingestion pool is reduced to ${maxRunning} company at a time while memory is above the soft ceiling (configured concurrency is higher)`)
  assert(resC.memory.throttled === total && resC.memory.skipped_for_memory === 0 && loggedC[0].includes('serialized') && !loggedC[0].includes('SKIPPED'),
    'the response and log say the guard serialized the run (but did not skip anything)')

  // 4d. the writes block sums the per-company counters
  const svcD = createCompanySourceService({ getDb, createGuard: () => createMemoryGuard({ limitBytes: null }), log: () => {} })
  svcD.ingestOne = async (c) => ({ company: c.company, ok: true, job_count: 10, jobs_rewritten: 2, jobs_unchanged: 8, approx_upload_kb: 512 })
  const resD = await svcD.ingestAll()
  svcD.ingestOne = async (c) => ({ company: c.company, ok: true, job_count: 10, jobs_on_board: 14, jobs_skipped_too_old: 3, jobs_undated: 1, jobs_closed: 2, closure_skipped: 'sharp_drop', jobs_rewritten: 2, jobs_unchanged: 8, approx_upload_kb: 512 })
  const resD2 = await svcD.ingestAll()
  assert(resD2.roles.jobs_on_board === 14 * total && resD2.roles.jobs_skipped_too_old === 3 * total && resD2.roles.jobs_undated === total && resD2.roles.jobs_closed === 2 * total && JSON.stringify(resD2.roles.closure_skipped) === JSON.stringify({ sharp_drop: total }),
    'the roles block sums jobs_on_board / jobs_skipped_too_old / jobs_undated / jobs_closed and counts why closures were skipped (Release 16)')
  assert(resD.writes.jobs_total === 10 * total && resD.writes.jobs_rewritten === 2 * total && resD.writes.jobs_unchanged === 8 * total
    && resD.writes.approx_upload_mb === Math.round(total * 512 / 1024 * 10) / 10, 'the writes block sums jobs_total / jobs_rewritten / jobs_unchanged / approx_upload_mb across companies')

  // 4e. inert guard: nothing skipped, memory block still present (so the limit being unknown is visible, not silent)
  synced.length = 0
  const loggedE = []
  const svcE = createCompanySourceService({ getDb, createGuard: () => createMemoryGuard({ limitBytes: null }), log: line => loggedE.push(line) })
  const resE = await svcE.ingestAll()
  assert(resE.companies.every(c => c.ok && !c.skipped) && synced.length === total, 'with an inert guard every company is ingested exactly as before')
  assert(resE.memory.container_limit_mb === null && resE.memory.skipped_for_memory === 0 && resE.memory.throttled === 0 && !loggedE[0].includes('SKIPPED') && !loggedE[0].includes('serialized'),
    'an unknown container limit shows up as container_limit_mb: null in the response (visible, not silent)')

  // 4f. Release 17: how long the guard may wait for the companies already in flight. A paging company can be in flight for its
  // whole 120 s budget, so the wait is the company budget plus 15 s (it was a flat 60 s, which opened the circuit -- and skipped
  // the rest of the run -- in the middle of a healthy slow company).
  const seenOpts = []
  const rec = o => { seenOpts.push(o); return grantAll }
  await createCompanySourceService({ getDb, createGuard: rec, log: () => {} }).ingestAll()
  assert(seenOpts.length === 1 && seenOpts[0].waitMs === 135_000, 'ingestAll() builds its guard with a wait of 135 s by default (company budget 120 s + 15 s)')
  const saved = { b: process.env.COMPANY_SOURCE_COMPANY_BUDGET_MS, w: process.env.COMPANY_SOURCE_MEMORY_WAIT_MS }
  try {
    process.env.COMPANY_SOURCE_COMPANY_BUDGET_MS = '20000'
    await createCompanySourceService({ getDb, createGuard: rec, log: () => {} }).ingestAll()
    process.env.COMPANY_SOURCE_MEMORY_WAIT_MS = '90000'
    await createCompanySourceService({ getDb, createGuard: rec, log: () => {} }).ingestAll()
  } finally {
    for (const [k, v] of [['COMPANY_SOURCE_COMPANY_BUDGET_MS', saved.b], ['COMPANY_SOURCE_MEMORY_WAIT_MS', saved.w]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  }
  assert(seenOpts[1].waitMs === 60_000 && seenOpts[2].waitMs === 90_000, 'a shorter company budget never lowers it under 60 s, and COMPANY_SOURCE_MEMORY_WAIT_MS overrides it')

  // The real guard on virtual time: the process is above the soft ceiling (400 of 512 MiB), so companies run one at a time; the first
  // company stays in flight for 100 s (a healthy Workday tenant) while the next one asks to start.
  const slowCompany = async waitMs => {
    let sleeps = 0
    let first
    const g = createMemoryGuard({
      limitBytes: 512 * MiB, readRss: () => 400 * MiB, pollMs: 250, waitMs,
      sleep: async () => { sleeps++; if (sleeps === 400) first.release() }, // 400 polls x 250 ms = 100 s later the first company is done
    })
    first = await g.admit()
    const second = await g.admit()
    return { first, second, tripped: g.tripped, skipped: g.skipped }
  }
  const oldWait = await slowCompany(60_000)
  assert(oldWait.second.ok === false && oldWait.second.reason === 'wait_budget_exhausted' && oldWait.tripped, 'with the old flat 60 s a company that needs 100 s ends the run for everybody who was waiting (wait_budget_exhausted)')
  const newWait = await slowCompany(135_000)
  assert(newWait.second.ok === true && !newWait.tripped && newWait.skipped === 0, 'with 135 s the same company finishes, the waiting company is admitted and the circuit stays closed')
}

// -------------------------------------------------- 5. job content fingerprint
{
  const mk = (over = {}) => toCanonicalJob({
    title: 'Engineer', company: 'Acme', description: '<p>Build things</p>', location: 'Remote', workplaceType: 'remote', employmentType: 'full_time',
    source: 'direct:greenhouse:acme', sourceJobId: 1, applicationUrl: 'https://x/1', companyCareersUrl: 'https://acme.example',
    postedAt: '2026-09-01T00:00:00.000Z', sourceMetadata: { platform: 'greenhouse', board: 'acme', requisition_id: 'R1' }, ...over,
  })
  const a = mk()
  await sleep(5) // toCanonicalJob stamps last_verified_at = now
  const b = mk()
  assert(a.last_verified_at !== b.last_verified_at, 'precondition: two fetches of the same job carry different last_verified_at')
  assert(/^[0-9a-f]{40}$/.test(jobContentHash(a)), 'the fingerprint is a 40-char hex SHA-1')
  assert(jobContentHash(a) === jobContentHash(b), 'the same job fetched twice has the same fingerprint despite a different last_verified_at (that is what makes change-only writes possible)')
  assert(jobContentHash({ ...a, first_seen_at: 'x', last_seen_at: 'y', last_verified_at: 'z', status: 'stale' }) === jobContentHash(a), 'first_seen_at / last_seen_at / last_verified_at / status are not content')
  assert(jobContentHash({ ...a, description: '<p>Build more things</p>' }) !== jobContentHash(a), 'a changed description changes the fingerprint')
  assert(jobContentHash({ ...a, title: 'Staff Engineer' }) !== jobContentHash(a), 'a changed title changes the fingerprint')
  assert(jobContentHash({ ...a, location: 'Berlin' }) !== jobContentHash(a), 'a changed location changes the fingerprint')
  assert(jobContentHash({ ...a, application_url: 'https://x/2' }) !== jobContentHash(a), 'a changed application URL changes the fingerprint')
  assert(jobContentHash({ ...a, source_metadata: { ...a.source_metadata, requisition_id: 'R2' } }) !== jobContentHash(a), 'a change inside nested source_metadata changes the fingerprint')
  assert(jobContentHash({ ...a, some_future_field: 1 }) !== jobContentHash(a), 'a field an adapter adds in future is automatically part of the fingerprint (a change can never be silently skipped)')
  assert(jobContentHash({ ...a, description: 'null' }) !== jobContentHash({ ...a, description: null }), 'the string "null" and the value null can never collide')
  assert(jobContentHash({ ...a, posted_at: '2026-09-02T00:00:00.000Z' }) !== jobContentHash(a), 'a changed ATS posting date changes the fingerprint')

  // undated jobs: toCanonicalJob() stamps posted_at = last_verified_at = now
  const u1 = mk({ postedAt: null })
  await sleep(5)
  const u2 = mk({ postedAt: null })
  assert(hasFallbackPostedAt(u1) && hasFallbackPostedAt(u2) && !hasFallbackPostedAt(a), 'an undated job is recognised by posted_at === last_verified_at; a dated one is not')
  assert(u1.posted_at !== u2.posted_at && jobContentHash(u1) === jobContentHash(u2), 'the run-time posted_at of an undated job is NOT content (it moves on every run), so it does not defeat change detection')
  assert(jobContentHash(u1) !== jobContentHash(a), 'but an undated job and a dated one are different content')
  assert(jobContentHash({ ...u1, description: 'changed' }) !== jobContentHash(u1), 'an undated job still detects real changes')

  assert(approxJobBytes({ description: 'x'.repeat(1000), title: 'abcd', location: 'ab', application_url: 'abc' }) === 1000 + 4 + 2 + 3 + 700, 'approxJobBytes() = description + title + location + url + a fixed allowance')
  assert(approxJobBytes({}) === 700, 'approxJobBytes() tolerates missing fields')
}

// -------------------------------------------------------- 6. change-only writes
{
  class JobsCol {
    constructor() { this.docs = new Map(); this.bulkCalls = []; this.findLookups = 0; this.failLookup = false }
    find(query, opts) {
      if (query && query.dedup_key && query.dedup_key.$in) {
        this.findLookups++
        if (this.failLookup) return { toArray: async () => { throw new Error('lookup boom') } }
        const hits = query.dedup_key.$in.filter(k => this.docs.has(k)).map(k => {
          const d = this.docs.get(k)
          if (!(opts && opts.projection)) return { ...d }
          const o = {}
          for (const f of Object.keys(opts.projection)) if (opts.projection[f] && f in d) o[f] = d[f] // exactly the fields asked for
          return o
        })
        return { toArray: async () => hits }
      }
      const docs = [...this.docs.values()].filter(d => matchesQuery(d, query || {})).map(d => ({ _id: `id-${d.dedup_key}`, ...d }))
      return { limit: () => ({ toArray: async () => docs }), toArray: async () => docs }
    }
    async bulkWrite(ops) {
      this.bulkCalls.push(ops)
      for (const op of ops) {
        const { filter, update, upsert } = op.updateOne
        let doc = this.docs.get(filter.dedup_key)
        if (!doc) {
          if (!upsert) continue // a touch of a document that does not exist matches nothing, exactly like Mongo
          doc = { dedup_key: filter.dedup_key, ...(update.$setOnInsert || {}) }
          this.docs.set(filter.dedup_key, doc)
        }
        Object.assign(doc, update.$set || {})
      }
      return { ok: 1 }
    }
    async updateMany() { return { modifiedCount: 0 } }
    async updateOne() { return {} }
    async findOne() { return null }
  }
  const makeEnv = () => {
    const jobs = new JobsCol(), sync = new JobsCol()
    const svc = createCompanySourceService({ getDb: async () => ({ collection: n => (n === 'ingested_company_jobs' ? jobs : sync) }), log: () => {} })
    return { jobs, svc }
  }
  const company = { company: 'Acme', domain: 'acme.example', careers_url: 'https://acme.example/careers', ats_provider: 'greenhouse', source_identifier: 'acme', ingestion_adapter: 'greenhouse', enabled: true }
  // Release 16 keeps only roles posted in the last 60 days, so the posting date is relative to now (and fixed
  // for the whole test: a date that changed between calls would look like a content change every run).
  const POSTED = new Date(Date.now() - 20 * 86400e3).toISOString()
  const gh = (id, over = {}) => ({ id, title: `Role ${id}`, location: { name: 'Remote' }, absolute_url: `https://acme.example/${id}`, content: `<p>${'description '.repeat(400)} #${id}</p>`, first_published: POSTED, ...over })
  const serve = (list) => { global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ jobs: list }) }) }
  const keyOf = id => `direct:greenhouse:acme:${id}`
  const bytes = ops => JSON.stringify(ops).length

  // run 1: everything is new => full upserts carrying a content_hash
  const { jobs: col, svc } = makeEnv()
  serve([gh(1), gh(2), gh(3, { first_published: undefined })]) // job 3 is undated
  const r1 = await svc.ingestOne(company)
  assert(r1.ok && r1.job_count === 3 && r1.jobs_rewritten === 3 && r1.jobs_unchanged === 0 && r1.approx_upload_kb > 0 && !('hash_lookup_failed' in r1), 'run 1 (empty collection): all 3 jobs are written in full, and the result says so')
  assert(col.bulkCalls.length === 1 && col.bulkCalls[0].length === 3 && col.bulkCalls[0].every(o => o.updateOne.upsert === true && o.updateOne.update.$setOnInsert && o.updateOne.update.$set.content_hash), 'run 1: one bulkWrite of full upserts, each carrying $setOnInsert and a content_hash')
  const d1 = col.docs.get(keyOf(1)), d3 = col.docs.get(keyOf(3))
  assert(col.docs.size === 3 && /^[0-9a-f]{40}$/.test(d1.content_hash) && d1.first_seen_at === d1.last_seen_at && d1.status === 'active', 'run 1: stored documents have a content_hash, first_seen_at === last_seen_at, status active')
  const run1 = { firstSeen: d1.first_seen_at, lastSeen: d1.last_seen_at, hash: d1.content_hash, d3Posted: d3.posted_at, size: bytes(col.bulkCalls[0]) }

  // run 2: identical board => only timestamps are sent
  await sleep(5)
  serve([gh(1), gh(2), gh(3, { first_published: undefined })])
  const r2 = await svc.ingestOne(company)
  const ops2 = col.bulkCalls[1]
  assert(r2.ok && r2.job_count === 3 && r2.jobs_rewritten === 0 && r2.jobs_unchanged === 3 && r2.approx_upload_kb === 0, 'run 2 (identical board): 0 rewritten, 3 unchanged, ~0KB of job content uploaded')
  assert(ops2.length === 3 && ops2.every(o => !o.updateOne.upsert && !o.updateOne.update.$setOnInsert), 'run 2: every op is a plain touch -- no upsert, no $setOnInsert')
  assert(ops2.every(o => Object.keys(o.updateOne.update.$set).sort().join() === 'last_seen_at,last_verified_at,status'),
    'run 2: every touch -- dated or undated -- sets exactly last_seen_at, last_verified_at and status')
  assert(bytes(ops2) < run1.size * 0.15, `run 2: the payload shrinks from ${run1.size} to ${bytes(ops2)} bytes (${Math.round(bytes(ops2) / run1.size * 100)}%)`)
  const d1b = col.docs.get(keyOf(1)), d3b = col.docs.get(keyOf(3))
  assert(d1b.first_seen_at === run1.firstSeen && d1b.last_seen_at > run1.lastSeen && d1b.last_seen_at === d1b.last_verified_at && d1b.content_hash === run1.hash && d1b.description.includes('description'),
    'run 2: first_seen_at is preserved, last_seen_at/last_verified_at advance, content and hash are untouched')
  assert(d3b.posted_at === run1.d3Posted && d3b.posted_at === d3b.first_seen_at && d3b.date_unknown === true && d3b.last_verified_at > d3b.posted_at,
    'run 2: an undated job\'s posted_at is NO LONGER re-stamped every run (Release 16): it stays the moment we first listed it, flagged date_unknown')
  assert(d1b.date_unknown === false && d1b.posted_at === POSTED, 'run 2: a dated job keeps its real posting date (canonical UTC text) and is flagged date_unknown: false')

  // run 3: job 1 edited, job 2 withdrawn, job 4 new, job 3 unchanged
  await sleep(5)
  const d2Before = { ...col.docs.get(keyOf(2)) }
  serve([gh(1, { content: '<p>completely new text</p>' }), gh(3, { first_published: undefined }), gh(4)])
  const r3 = await svc.ingestOne(company)
  assert(r3.jobs_rewritten === 2 && r3.jobs_unchanged === 1 && r3.job_count === 3, 'run 3: the edited job and the new job are rewritten, the untouched one is not')
  const d1c = col.docs.get(keyOf(1)), d4 = col.docs.get(keyOf(4))
  assert(d1c.description === '<p>completely new text</p>' && d1c.content_hash !== run1.hash && d1c.first_seen_at === run1.firstSeen, 'run 3: an edited job gets its new content and hash, and KEEPS its original first_seen_at ($setOnInsert only)')
  assert(d4 && d4.first_seen_at === d4.last_seen_at && /^[0-9a-f]{40}$/.test(d4.content_hash), 'run 3: a brand-new job is inserted in full with first_seen_at === last_seen_at')
  assert(col.docs.get(keyOf(2)).last_seen_at === d2Before.last_seen_at, 'run 3: a job withdrawn from the board is not touched (it will age out to "stale" as before)')

  // run 4: a job that had gone stale and reappears unchanged becomes active again
  await sleep(5)
  col.docs.get(keyOf(3)).status = 'stale'
  serve([gh(1, { content: '<p>completely new text</p>' }), gh(3, { first_published: undefined }), gh(4)])
  const r4 = await svc.ingestOne(company)
  assert(r4.jobs_unchanged === 3 && col.docs.get(keyOf(3)).status === 'active', 'run 4: an unchanged job that was "stale" is revived to "active" by the touch')

  // read path never leaks internals
  const active = await svc.getActiveJobs({})
  assert(active.length >= 3 && active.every(j => !('content_hash' in j) && !('dedup_key' in j) && !('_id' in j) && !('created_at' in j)), 'getActiveJobs() strips content_hash (and the existing _id/dedup_key/created_at) -- it never reaches an API response')

  // fallback 1: the fingerprint lookup fails => every job is written in full (the pre-change behaviour)
  col.failLookup = true
  await sleep(5)
  const r5 = await svc.ingestOne(company)
  assert(r5.ok && r5.hash_lookup_failed === true && r5.jobs_rewritten === 3 && r5.jobs_unchanged === 0, 'if the fingerprint lookup throws, the run still succeeds and falls back to full upserts (flagged hash_lookup_failed)')
  assert(col.bulkCalls[col.bulkCalls.length - 1].every(o => o.updateOne.upsert === true), 'fallback ops are the original full upserts')
  col.failLookup = false

  // fallback 2: documents written before this change have no content_hash => rewritten once, then fingerprinted
  const legacy = makeEnv()
  legacy.jobs.docs.set(keyOf(1), { dedup_key: keyOf(1), title: 'Role 1', description: 'OLD', first_seen_at: '2026-01-01T00:00:00.000Z', last_seen_at: '2026-01-02T00:00:00.000Z', status: 'active' })
  serve([gh(1)])
  const rl = await legacy.svc.ingestOne(company)
  const dl = legacy.jobs.docs.get(keyOf(1))
  assert(rl.jobs_rewritten === 1 && rl.jobs_unchanged === 0 && dl.description.includes('description') && /^[0-9a-f]{40}$/.test(dl.content_hash) && dl.first_seen_at === '2026-01-01T00:00:00.000Z',
    'a pre-existing document with no content_hash is rewritten in full once (picking up the hash) and keeps its first_seen_at')

  // chunking: still exactly one bulkWrite and one fingerprint lookup per 500 jobs
  const big = makeEnv()
  const many = Array.from({ length: 1200 }, (_, i) => gh(i + 1))
  serve(many)
  await big.svc.ingestOne(company)
  assert(big.jobs.bulkCalls.map(c => c.length).join() === '500,500,200' && big.jobs.findLookups === 3, 'run 1 of a 1,200-job board: three bulkWrites (500/500/200) and three fingerprint lookups')
  await sleep(5)
  serve(many)
  const rBig = await big.svc.ingestOne(company)
  assert(rBig.jobs_unchanged === 1200 && rBig.jobs_rewritten === 0 && big.jobs.bulkCalls.length === 6 && big.jobs.bulkCalls.slice(3).every(c => c.every(o => !o.updateOne.upsert)),
    'run 2 of the same board: still three bulkWrites, every op a touch')
  assert(bytes(big.jobs.bulkCalls.slice(3)) < bytes(big.jobs.bulkCalls.slice(0, 3)) * 0.1, `run 2 sends under 10% of run 1's bytes (${bytes(big.jobs.bulkCalls.slice(3))} vs ${bytes(big.jobs.bulkCalls.slice(0, 3))})`)

  // an empty board writes nothing and does no lookups
  const empty = makeEnv()
  serve([])
  const rEmpty = await empty.svc.ingestOne(company)
  assert(rEmpty.ok && rEmpty.job_count === 0 && empty.jobs.bulkCalls.length === 0 && empty.jobs.findLookups === 0, 'an empty board does no lookups and no bulkWrite')

  // kill switch: changeOnlyWrites:false (COMPANY_SOURCE_CHANGE_ONLY_WRITES=0) restores the pre-fix behaviour
  const off = new JobsCol(), offSync = new JobsCol()
  const getOffDb = async () => ({ collection: n => (n === 'ingested_company_jobs' ? off : offSync) })
  const svcOff = createCompanySourceService({ getDb: getOffDb, log: () => {}, changeOnlyWrites: false })
  serve([gh(1), gh(2)])
  await svcOff.ingestOne(company)
  await sleep(5)
  const rOff = await svcOff.ingestOne(company)
  assert(rOff.ok && rOff.jobs_rewritten === 2 && rOff.jobs_unchanged === 0 && !('hash_lookup_failed' in rOff) && off.findLookups === 0 && off.bulkCalls.length === 2
    && off.bulkCalls[1].every(o => o.updateOne.upsert === true && o.updateOne.update.$setOnInsert && /^[0-9a-f]{40}$/.test(o.updateOne.update.$set.content_hash)),
  'kill switch off: every job is upserted in full on every run, no fingerprint lookups are made, and the content_hash is still stored')
  // ...and it is read from the environment when no option is passed
  const prevEnv = process.env.COMPANY_SOURCE_CHANGE_ONLY_WRITES
  process.env.COMPANY_SOURCE_CHANGE_ONLY_WRITES = '0'
  const envOff = new JobsCol()
  await createCompanySourceService({ getDb: async () => ({ collection: n => (n === 'ingested_company_jobs' ? envOff : offSync) }), log: () => {} }).ingestOne(company)
  const rEnvOff = await createCompanySourceService({ getDb: async () => ({ collection: n => (n === 'ingested_company_jobs' ? envOff : offSync) }), log: () => {} }).ingestOne(company)
  if (prevEnv === undefined) delete process.env.COMPANY_SOURCE_CHANGE_ONLY_WRITES; else process.env.COMPANY_SOURCE_CHANGE_ONLY_WRITES = prevEnv
  assert(rEnvOff.jobs_rewritten === 2 && envOff.findLookups === 0, 'COMPANY_SOURCE_CHANGE_ONLY_WRITES=0 in the environment switches change-only writes off')
  const svcOn = createCompanySourceService({ getDb: getOffDb, log: () => {} })
  await sleep(5)
  const rOn = await svcOn.ingestOne(company)
  assert(rOn.jobs_unchanged === 2 && rOn.jobs_rewritten === 0, 'switching it back on needs no migration: the hashes stored while it was off are used straight away')
}

global.fetch = originalFetch
if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll company-source-memory-guard assertions passed.')
