#!/usr/bin/env node
// Oct 2026 "Atlas cluster full" follow-up -- regression tests for the two
// housekeeping jobs that now run at the start of every hourly ingestion cron:
//
//   1. services/maintenance/db-usage.service.js -- a READ-ONLY storage report
//      (dbStats + the biggest collections) logged as `[db-usage] ...`. Born from
//      the incident in which the production Atlas cluster hit 512/512 MB, every
//      write was blocked for 10+ days, and nobody could see which collection was
//      responsible without opening Atlas.
//   2. services/maintenance/retention.service.js (+ retention.policy.js) -- a
//      bounded, batched sweep that deletes ONLY old telemetry / cache rows and
//      two slices of the job inventory. The first production storage report (30 Oct
//      2026) showed ingested_company_jobs at 67,235 rows / 498 of the 506 MB in
//      use: nothing ever deleted a closed listing, nothing reads it (search reads
//      status 'active' only) and the migration runbook classes the table as
//      REGENERATE. So CLOSED ('stale') listings unseen for more than 2 days go
//      (Release 16, Nov 2026: was 14 days).
//      Release 16 added the second slice: roles posted before the age window (60 days
//      by default, JOB_MAX_AGE_DAYS) go whatever their status -- Gaurav's "keep only
//      live roles from the last 60 days". Nothing else in that table is ever
//      touched, and a row with no readable date is kept.
//      TTL indexes are not an option here: every timestamp in this codebase is
//      an ISO *string*, and MongoDB TTL indexes only expire real Date values.
//
// Safety properties these tests pin down (each one is an assertion below):
//   - only the 6 telemetry/cache collections and the two slices of
//     ingested_company_jobs (closed listings; roles older than the age window) are
//     ever touched; user-owned, billing, security-audit and sync-state collections
//     (job_pull_state, the 3-hour cadence bookkeeping, included) are never queried;
//   - rows with a missing / non-string timestamp are never deleted;
//   - an ACTIVE job listing is never deleted for being long UNSEEN (an ingestion
//     outage makes every row look old) -- only for being POSTED before the age
//     window -- and a listing revived or repaired between the id lookup and the
//     delete survives;
//   - audit_logs is limited to the noisy entitlement/quota events (payment and
//     subscription history is kept);
//   - deletes go through batched `_id` lists, are capped per run, and are
//     time-boxed; a write-blocked cluster (Atlas code 8000) stops the sweep
//     immediately instead of hammering every collection;
//   - modes: on | dry-run | off (unknown values fail SAFE to dry-run);
//   - neither job can throw into, or run past a budget inside, the ingestion
//     cron route, and the route calls them BEFORE ingestAll();
//   - the storage report's headline figure -- and so its 80% / 95% severity -- is the
//     LOGICAL size (data + index), which is what Atlas's 512 MB quota is enforced on.
//     The on-disk size WiredTiger keeps allocated (it does not shrink after deletes) is
//     reported separately as onDiskMb. Before 31 Oct 2026 the headline was the larger
//     of the two, so it read 52.8% for a cluster whose quota usage was 29.6% (151.4 MB
//     logical, 270.3 MB on disk).
//
// Fully offline: Mongo is an in-memory fake whose Proxy THROWS on any method the
// jobs are not supposed to use (drop, insert, update, ...).
//
// Run with: node tests/maintenance/retention-and-db-usage.mjs

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')

const { RETENTION_POLICIES, buildRetentionPolicies, resolveRetentionMode } = await import('../../services/maintenance/retention.policy.js')
const { matchesQuery } = await import('../_support/fake-mongo.mjs')
const { outsideWindowFilter, insideWindowFilter } = await import('../../services/jobs/sources/job-age-policy.js')
const { runRetentionSweep } = await import('../../services/maintenance/retention.service.js')
const { collectDbUsage, logDbUsage } = await import('../../services/maintenance/db-usage.service.js')
const { createMaintenanceService } = await import('../../services/maintenance/maintenance.service.js')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}

const DAY = 86400e3
const MiB = 1024 * 1024
const NOW = Date.parse('2026-10-30T07:00:00.000Z')
const iso = daysAgo => new Date(NOW - daysAgo * DAY).toISOString()
const noopSleep = async () => {}
const silentLog = { log() {}, warn() {}, error() {} }

// ------------------------------------------------------------ in-memory fake
// The shared matcher (tests/_support/fake-mongo.mjs): $lt/$gte only match the same BSON type, exactly like
// MongoDB (a Date value, a number or a missing field is never "less than" an ISO string), plus the $or / $ne
// the job age window needs.
const matches = matchesQuery

function guard(target, label) {
  return new Proxy(target, {
    get(t, p) {
      if (p in t) return t[p]
      if (typeof p === 'symbol' || p === 'then') return undefined
      throw new Error(`unexpected ${label} method: ${String(p)}`)
    },
  })
}

function makeFakeDb(seed = {}, cfg = {}) {
  const store = {}
  for (const [name, docs] of Object.entries(seed)) store[name] = docs.map(d => ({ ...d }))
  const calls = []
  const rec = (collection, op, extra = {}) => calls.push({ collection, op, ...extra })
  const injected = (collection, op) => (cfg.errors || []).find(e => e.collection === collection && e.op === op)

  const colApi = name => guard({
    find(filter, options = {}) {
      rec(name, 'find', { filter })
      const err = injected(name, 'find'); if (err) throw err.error
      let limit = Infinity
      const cursor = {
        limit(n) { limit = n; return cursor },
        async toArray() {
          const rows = (store[name] || []).filter(d => matches(d, filter)).slice(0, limit)
          if (!options.projection) return rows.map(d => ({ ...d }))
          return rows.map(d => { const o = {}; for (const k of Object.keys(options.projection)) if (options.projection[k]) o[k] = d[k]; return o })
        },
      }
      return cursor
    },
    async deleteMany(filter) {
      rec(name, 'deleteMany', { filter })
      const err = injected(name, 'deleteMany'); if (err) throw err.error
      // Test hook: mutate the store between the sweep's id lookup and its delete
      // (e.g. an ingestion run that revives a listing in the meantime).
      if (cfg.beforeDelete) cfg.beforeDelete(name, store)
      if (cfg.deleteNoop) return { deletedCount: 0 }
      const before = (store[name] || []).length
      store[name] = (store[name] || []).filter(d => !matches(d, filter))
      return { deletedCount: before - store[name].length }
    },
    async countDocuments(filter, options = {}) {
      rec(name, 'countDocuments', { filter, options })
      const n = (store[name] || []).filter(d => matches(d, filter)).length
      return options.limit ? Math.min(n, options.limit) : n
    },
    async estimatedDocumentCount() { rec(name, 'estimatedDocumentCount'); return (store[name] || []).length },
    aggregate(pipeline) {
      const first = Object.keys(pipeline[0])[0]
      rec(name, 'aggregate', { first })
      return {
        async toArray() {
          if (first === '$collStats') {
            if (cfg.noAggCollStats) throw new Error('$collStats is not supported')
            const s = cfg.aggStats?.[name]
            if (!s) throw new Error(`no stats for ${name}`)
            return [{ storageStats: s }]
          }
          if (first === '$sample') {
            const docs = store[name] || []
            if (!docs.length) return []
            const avg = docs.reduce((a, d) => a + Buffer.byteLength(JSON.stringify(d)), 0) / docs.length
            return [{ _id: null, avg }]
          }
          throw new Error(`unexpected pipeline stage ${first}`)
        },
      }
    },
  }, `collection(${name})`)

  const db = guard({
    collection: colApi,
    async command(cmd) {
      const op = Object.keys(cmd)[0]
      rec(null, 'command', { cmd: op })
      if (cmd.dbStats) { if (cfg.dbStatsError) throw cfg.dbStatsError; return cfg.dbStats }
      if (cmd.collStats) {
        if (cfg.noCollStats) throw new Error('collStats is not supported')
        const s = cfg.collStats?.[cmd.collStats]
        if (!s) throw new Error(`no stats for ${cmd.collStats}`)
        return s
      }
      throw new Error(`unexpected command ${JSON.stringify(cmd)}`)
    },
    listCollections() {
      rec(null, 'listCollections')
      return { async toArray() { return Object.keys(store).map(name => ({ name, type: 'collection' })) } }
    },
  }, 'db')
  return { db, store, calls }
}

const PROTECTED = [
  'users', 'resumes', 'resume_versions', 'ats_reports', 'applications', 'application_timeline',
  'application_reminders', 'application_documents', 'offers', 'subscriptions', 'payments',
  'payment_events', 'subscription_logs', 'admin_audit_log', 'encryption_audit', 'ai_feedback',
  'activity_log', 'activity', 'notifications', 'interview_sessions', 'coach_conversations',
  'career_profiles', 'company_source_sync_state', 'feature_usage',
  'usage_history', 'beta_waitlist', 'admin_users',
  'job_pull_state', // Release 16: when the last company-job pull started / finished (the 3-hour cadence gate)
]
// 30 Oct 2026: ingested_company_jobs used to be in the list above. It is now swept: closed ('stale')
// listings unseen for more than 2 days (Release 16; was 14) and, new in Release 16, roles posted before the
// 60-day age window -- see the seed rows and assertions for it below. company_source_sync_state and
// job_pull_state stay protected.

function seedAll() {
  const seed = {
    visits: [
      { _id: 'v1', createdAt: iso(130) }, { _id: 'v2', createdAt: iso(121) }, { _id: 'v3', createdAt: iso(200) },
      { _id: 'v4', createdAt: iso(119) }, { _id: 'v5', createdAt: iso(10) },
      { _id: 'v6' },                                           // no timestamp at all
      { _id: 'v7', createdAt: new Date(NOW - 500 * DAY) },     // a real Date, not an ISO string
    ],
    perf_samples: [
      { _id: 'p1', createdAt: iso(60) }, { _id: 'p2', createdAt: iso(46) },
      { _id: 'p3', createdAt: iso(44) }, { _id: 'p4', createdAt: iso(1) },
    ],
    client_errors: [{ _id: 'c1', createdAt: iso(100) }, { _id: 'c2', createdAt: iso(89) }],
    ai_usage: [{ _id: 'a1', createdAt: iso(200), userId: 'user_secret_1' }, { _id: 'a2', createdAt: iso(5), userId: 'user_secret_2' }],
    audit_logs: [
      { _id: 'l1', event: 'entitlement.decision', created_at: iso(130) },
      { _id: 'l2', event: 'quota.consumed', created_at: iso(130) },
      { _id: 'l3', event: 'quota.rejected', created_at: iso(121) },
      { _id: 'l4', event: 'payment.completed', created_at: iso(400) },
      { _id: 'l5', event: 'subscription.created', created_at: iso(400) },
      { _id: 'l6', event: 'quota.consumed', created_at: iso(5) },
      { _id: 'l7', event: 'entitlement.decision', created_at: iso(119) },
    ],
    ats_report_cache: [{ _id: 'k1', updated_at: iso(60) }, { _id: 'k2', updated_at: iso(46) }, { _id: 'k3', updated_at: iso(44) }],
    // The job inventory: closed ('stale') listings unseen for more than 2 days (j-rows), and roles posted before the
    // 60-day age window (w-rows) may go. Nothing else.
    ingested_company_jobs: [
      { _id: 'j1', status: 'stale', last_seen_at: iso(20) },                       // closed 20 days ago      -> deleted
      { _id: 'j2', status: 'stale', last_seen_at: iso(3) },                        // closed 3 days ago       -> deleted
      { _id: 'j3', status: 'stale', last_seen_at: iso(1) },                        // closed yesterday        -> kept (a wrongly closed role is revived by the next pull)
      { _id: 'j4', status: 'active', last_seen_at: iso(40) },                      // ACTIVE, long unseen     -> kept (an outage makes every row look unseen); no posted_at
      { _id: 'j5', status: 'stale' },                                              // no timestamp            -> kept
      { _id: 'j6', status: 'stale', last_seen_at: null },                          // null timestamp          -> kept
      { _id: 'j7', status: 'stale', last_seen_at: new Date(NOW - 100 * DAY) },     // a Date, not ISO string  -> kept
      { _id: 'j8', status: 'closed', last_seen_at: iso(100) },                     // any status but 'stale'  -> kept
      { _id: 'j9', status: 'stale', last_seen_at: iso(2) },                        // exactly on the cutoff   -> kept (strictly older only)
      // ---- the age window (60 days): judged by posted_at, or by first_seen_at when date_unknown ----
      { _id: 'w1', status: 'active', date_unknown: false, posted_at: iso(61), first_seen_at: iso(5), last_seen_at: iso(0) }, // posted 61 days ago -> deleted
      { _id: 'w2', status: 'active', date_unknown: false, posted_at: iso(60), last_seen_at: iso(0) },                         // exactly on the cutoff -> kept
      { _id: 'w3', status: 'active', date_unknown: false, posted_at: iso(59), last_seen_at: iso(0) },                         // inside -> kept
      { _id: 'w4', status: 'active', posted_at: iso(400), last_seen_at: iso(0) },                                             // a row from before the release (no date_unknown), 400 days old -> deleted
      { _id: 'w5', status: 'active', date_unknown: true, posted_at: iso(1), first_seen_at: iso(75), last_seen_at: iso(0) },    // undated, first listed 75 days ago -> deleted (the placeholder stamp is fresh, the first sighting is not)
      { _id: 'w6', status: 'active', date_unknown: true, posted_at: iso(300), first_seen_at: iso(10), last_seen_at: iso(0) },  // undated, first listed 10 days ago -> kept
      { _id: 'w7', status: 'stale', posted_at: iso(70), last_seen_at: iso(1) },                                               // closed AND old -> deleted (by the window rule)
      { _id: 'w8', status: 'active', posted_at: null, last_seen_at: iso(0) },                                                 // null date -> kept
      { _id: 'w9', status: 'active', last_seen_at: iso(0) },                                                                  // no date field -> kept
      { _id: 'w10', status: 'active', posted_at: new Date(NOW - 400 * DAY), last_seen_at: iso(0) },                           // a Date, not an ISO string -> kept
      { _id: 'w11', status: 'active', posted_at: '1970-01-01T00:00:00.000Z', last_seen_at: iso(0) },                          // a "zero date" is not a date -> kept
      { _id: 'w12', status: 'active', posted_at: iso(-30), last_seen_at: iso(0) },                                            // dated in the future -> kept
    ],
  }
  // Ancient rows in protected collections: must survive and must never be queried.
  for (const name of PROTECTED) seed[name] = [{ _id: `${name}-ancient`, createdAt: iso(900), created_at: iso(900), updated_at: iso(900), last_seen_at: iso(900) }]
  return seed
}
const ids = (store, name) => (store[name] || []).map(d => d._id).sort()
const EXPECTED_DELETED = 18 // 12 expired telemetry / cache rows + 6 job rows (2 closed listings j1 j2, 4 aged out w1 w4 w5 w7) in seedAll()

// ===================================================== 1. policy table (static)
{
  const names = RETENTION_POLICIES.map(p => p.collection)
  assert(names.length === 8 && ['ingested_company_jobs', 'perf_samples', 'client_errors', 'visits', 'ai_usage', 'audit_logs', 'ats_report_cache'].every(n => names.includes(n)) && names.filter(n => n === 'ingested_company_jobs').length === 2,
    'policy table covers exactly the 6 telemetry/cache collections plus the two slices of ingested_company_jobs (closed listings, aged-out roles)')
  assert(RETENTION_POLICIES.every(p => Number.isInteger(p.maxAgeDays) && p.maxAgeDays >= (p.collection === 'ingested_company_jobs' ? 2 : 30) && typeof p.field === 'string' && p.field.length > 0),
    'every policy has an integer window (30+ days; 2+ for the job slices) and a timestamp field')
  assert(PROTECTED.every(n => !names.includes(n)),
    'no user-owned, billing, security-audit or sync-state collection (job_pull_state included) is in the policy table')
  const closed = RETENTION_POLICIES.find(p => p.rule === 'closed_listings')
  const aged = RETENTION_POLICIES.find(p => p.rule === 'aged_out_of_window')
  assert(!!closed && closed.collection === 'ingested_company_jobs' && closed.field === 'last_seen_at' && closed.match?.status === 'stale' && Object.keys(closed.match).join() === 'status',
    'closed listings are only ever matched on status "stale", aged by last_seen_at')
  assert(closed?.maxAgeDays === 2, 'closed listings are kept for 2 days after they were last seen (was 14 before Release 16: the closure rule now closes a role within ~6 hours of it leaving the page, so a wrong closure is revived long before this)')
  assert(!!aged && aged.collection === 'ingested_company_jobs' && aged.maxAgeDays === 60 && typeof aged.filterFor === 'function' && !aged.match,
    'the age-window rule keeps roles for 60 days by default, applies to any status, and builds its filter from the shared job-age policy')
  assert(RETENTION_POLICIES[0] === aged && RETENTION_POLICIES[1] === closed, 'both job rules run first, so the run budget goes to the table that fills the cluster')
  assert(!!closed?.match && Object.isFrozen(closed.match), 'the status match clause is frozen')
  assert(buildRetentionPolicies({ JOB_MAX_AGE_DAYS: '30' })[0].maxAgeDays === 30 && buildRetentionPolicies({ JOB_MAX_AGE_DAYS: '365' })[0].maxAgeDays === 365, 'JOB_MAX_AGE_DAYS sets the window of the age rule')
  assert(buildRetentionPolicies({ JOB_MAX_AGE_DAYS: '3' })[0].maxAgeDays === 14 && buildRetentionPolicies({ JOB_MAX_AGE_DAYS: '9999' })[0].maxAgeDays === 365 && buildRetentionPolicies({ JOB_MAX_AGE_DAYS: 'banana' })[0].maxAgeDays === 60 && buildRetentionPolicies({})[0].maxAgeDays === 60,
    'a typo can never shrink the window below 14 days or grow it past 365; garbage and unset mean 60')
  assert(buildRetentionPolicies({}).slice(2).map(p => p.collection).join() === RETENTION_POLICIES.slice(2).map(p => p.collection).join(), 'the telemetry policies do not depend on the job setting')
  const win = n => RETENTION_POLICIES.find(p => p.collection === n)?.maxAgeDays
  assert(win('visits') >= 90 && win('ai_usage') >= 90, 'visits and ai_usage keep at least the 90-day window the admin analytics can ask for')
  assert(RETENTION_POLICIES.find(p => p.collection === 'ats_report_cache').field === 'updated_at', 'the ATS report cache is aged by updated_at')
  const audit = RETENTION_POLICIES.find(p => p.collection === 'audit_logs')
  assert(Array.isArray(audit.events) && audit.events.length >= 1 && audit.events.every(e => /^(entitlement\.decision|quota\.)/.test(e)),
    'audit_logs is limited to the noisy entitlement / quota events')
  assert(!audit.events.some(e => /^(payment|subscription|coupon|referral)\./.test(e)),
    'audit_logs payment / subscription / coupon / referral events are never swept')
}

// ===================================================== 2. mode resolution
{
  const cases = [
    [undefined, 'on'], ['', 'on'], ['on', 'on'], ['1', 'on'], ['true', 'on'],
    ['off', 'off'], ['0', 'off'], ['false', 'off'], ['OFF', 'off'],
    ['dry-run', 'dry-run'], ['dryrun', 'dry-run'], ['DRY-RUN', 'dry-run'],
    ['banana', 'dry-run'],
  ]
  for (const [input, expected] of cases) {
    assert(resolveRetentionMode(input) === expected, `RETENTION_SWEEP=${JSON.stringify(input)} -> ${expected}`)
  }
}

// ===================================================== 3. sweep deletes only expired telemetry
{
  const { db, store, calls } = makeFakeDb(seedAll())
  const summary = await runRetentionSweep({ db, now: NOW, mode: 'on', sleep: noopSleep, log: silentLog })
  assert(summary.mode === 'on' && summary.totalDeleted === EXPECTED_DELETED, `default sweep deletes exactly the ${EXPECTED_DELETED} expired rows (got ${summary.totalDeleted})`)
  assert(ids(store, 'ingested_company_jobs').join() === 'j3,j4,j5,j6,j7,j8,j9,w10,w11,w12,w2,w3,w6,w8,w9',
    'ingested_company_jobs: closed listings unseen for more than 2 days and roles older than the 60-day window go (dated, legacy, undated-by-first-seen, and a closed old one); everything else stays: recently closed, long-unseen but ACTIVE, exactly on a cutoff, no date / null / Date-typed / zero / future date')
  assert(ids(store, 'visits').join() === 'v4,v5,v6,v7', 'visits: only rows older than 120 days go; the 119-day row, fresh row, timestamp-less row and Date-typed row stay')
  assert(ids(store, 'perf_samples').join() === 'p3,p4', 'perf_samples: 45-day window (46 days deleted, 44 days kept)')
  assert(ids(store, 'client_errors').join() === 'c2', 'client_errors: 90-day window (100 days deleted, 89 days kept)')
  assert(ids(store, 'ai_usage').join() === 'a2', 'ai_usage: the 200-day-old row is deleted, the fresh one kept')
  assert(ids(store, 'audit_logs').join() === 'l4,l5,l6,l7', 'audit_logs: old entitlement/quota rows deleted; payment + subscription rows kept however old; fresh + 119-day rows kept')
  assert(ids(store, 'ats_report_cache').join() === 'k3', 'ats_report_cache: entries not rewritten for 45+ days are deleted')
  assert(calls.filter(c => PROTECTED.includes(c.collection)).length === 0, 'protected collections are never queried, counted or deleted from')
  assert(PROTECTED.every(n => store[n].length === 1), 'every protected collection still holds its ancient row')
  const deleteCalls = calls.filter(c => c.op === 'deleteMany')
  assert(deleteCalls.length > 0 && deleteCalls.every(c => Array.isArray(c.filter._id?.$in) && Object.keys(c.filter).length >= 2),
    'every delete is an explicit _id list that ALSO repeats the age filter (never a bare timestamp filter, never ids alone)')
  assert(calls.every(c => ['find', 'deleteMany', 'countDocuments'].includes(c.op)), 'the sweep only uses find / deleteMany / countDocuments')
  const jobCalls = calls.filter(c => c.collection === 'ingested_company_jobs')
  const isClosedRule = c => c.filter.status === 'stale' && typeof c.filter.last_seen_at?.$lt === 'string'
  const isWindowRule = c => Array.isArray(c.filter.$or) && c.filter.$or.length === 2 && !('status' in c.filter)
  assert(jobCalls.length > 0 && jobCalls.every(c => isClosedRule(c) || isWindowRule(c)),
    'every find and delete against the job listings is one of the two rules: status "stale" + a last_seen_at cutoff, or the two-branch age-window filter -- never a bare id list')
  const windowCalls = jobCalls.filter(isWindowRule)
  assert(windowCalls.length > 0 && JSON.stringify(windowCalls[0].filter.$or) === JSON.stringify(outsideWindowFilter(new Date(NOW - 60 * DAY).toISOString()).$or),
    'the age-window rule uses exactly the shared job-age policy filter at now - 60 days (so search and sweep cannot disagree)')
}

// ===================================================== 3b. closed job listings: races, backlog, quota
{
  const jobsOnly = RETENTION_POLICIES.filter(p => p.collection === 'ingested_company_jobs')
  const closed = (n, prefix = 's') => Array.from({ length: n }, (_, i) => ({ _id: `${prefix}${i}`, status: 'stale', last_seen_at: iso(30) }))

  // A listing that comes back (status active again) between the id lookup and the delete must survive:
  // the delete repeats the stale + age filter instead of trusting the ids alone.
  let f = makeFakeDb({ ingested_company_jobs: closed(3) }, {
    beforeDelete: (name, store) => { if (name === 'ingested_company_jobs') store[name].find(d => d._id === 's1').status = 'active' },
  })
  let s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, batchSize: 10, sleep: noopSleep, log: silentLog })
  assert(ids(f.store, 'ingested_company_jobs').join() === 's1' && s.totalDeleted === 2,
    'a listing revived between the id lookup and the delete is NOT deleted')

  // The same race for an age-based policy: a cache entry rewritten in the meantime survives.
  f = makeFakeDb({ ats_report_cache: [{ _id: 'k1', updated_at: iso(60) }, { _id: 'k2', updated_at: iso(60) }] }, {
    beforeDelete: (name, store) => { store[name].find(d => d._id === 'k2').updated_at = iso(0) },
  })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: RETENTION_POLICIES.filter(p => p.collection === 'ats_report_cache'), sleep: noopSleep, log: silentLog })
  assert(ids(f.store, 'ats_report_cache').join() === 'k2', 'a cache entry refreshed between lookup and delete is NOT deleted')

  // A backlog drains in default-size batches (the real table holds ~56,000 closed listings).
  f = makeFakeDb({ ingested_company_jobs: closed(1250, 'b') })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 1250 && f.store.ingested_company_jobs.length === 0 && f.calls.filter(c => c.op === 'deleteMany').length === 3,
    '1,250 closed listings drain in 3 default-size batches (500, 500, 250)')

  // The per-run cap bounds a huge backlog; the next hourly run carries on.
  f = makeFakeDb({ ingested_company_jobs: closed(1250, 'c') })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, maxPerRun: 700, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 700 && s.capped === true && f.store.ingested_company_jobs.length === 550, 'maxPerRun caps the closed-listings purge; the rest waits for the next hour')

  // Active listings are never deleted for being UNSEEN, even when every one of them looks ancient by last_seen_at (e.g. during an ingestion outage).
  const allActive = Array.from({ length: 6 }, (_, i) => ({ _id: `a${i}`, status: 'active', last_seen_at: iso(400) }))
  f = makeFakeDb({ ingested_company_jobs: allActive })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 0 && f.store.ingested_company_jobs.length === 6, 'a table of ACTIVE listings is left completely alone, however long ago they were last seen')

  // ...but an ACTIVE role POSTED before the window does go -- that is the Release 16 rule.
  const oldActive = Array.from({ length: 6 }, (_, i) => ({ _id: `o${i}`, status: 'active', posted_at: iso(400), last_seen_at: iso(0) }))
  f = makeFakeDb({ ingested_company_jobs: [...oldActive, { _id: 'fresh', status: 'active', posted_at: iso(5), last_seen_at: iso(0) }] })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 6 && ids(f.store, 'ingested_company_jobs').join() === 'fresh', 'active roles posted 400 days ago are deleted; the 5-day-old one stays')
  assert(s.collections[0].rule === 'aged_out_of_window' && s.collections[0].deleted === 6 && s.collections[1].rule === 'closed_listings' && s.collections[1].deleted === 0, 'the summary names the rule that deleted them')

  // A role whose date was repaired between the id lookup and the delete survives: the delete repeats the window filter.
  f = makeFakeDb({ ingested_company_jobs: [{ _id: 'r1', status: 'active', posted_at: iso(100) }, { _id: 'r2', status: 'active', posted_at: iso(100) }] }, {
    beforeDelete: (name, store) => { const d = store[name].find(x => x._id === 'r2'); d.date_unknown = true; d.first_seen_at = iso(3) }, // r2 was just re-classified as undated, first listed 3 days ago
  })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, batchSize: 10, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 1 && ids(f.store, 'ingested_company_jobs').join() === 'r2', 'a role whose date changed between the lookup and the delete is NOT deleted (the age-window filter is repeated in the delete)')

  // The first run after the release: a big backlog of old roles drains in bounded batches, the per-run cap bounds it, and the next run carries on.
  const backlog = n => Array.from({ length: n }, (_, i) => ({ _id: `old${i}`, status: 'active', posted_at: iso(200), last_seen_at: iso(0) }))
  f = makeFakeDb({ ingested_company_jobs: backlog(4300) })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 4300 && s.capped === false && f.calls.filter(c => c.op === 'deleteMany').length === 9 && f.store.ingested_company_jobs.length === 0, 'the first run after release: ~4,300 aged-out roles (about 4 in 10 of the live board) drain in 9 batches of 500, well inside the cap')
  f = makeFakeDb({ ingested_company_jobs: backlog(1250) })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, maxPerRun: 700, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 700 && s.capped === true && f.store.ingested_company_jobs.length === 550, 'maxPerRun also caps the aged-out purge')
  let t = 0
  f = makeFakeDb({ ingested_company_jobs: backlog(3000) })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: jobsOnly, batchSize: 100, timeBudgetMs: 10000, clock: () => (t += 4000), sleep: noopSleep, log: silentLog })
  assert(s.timeBudgetExhausted === true && s.totalDeleted > 0 && s.totalDeleted < 3000, 'the time box also stops a big first run part-way (the next hour continues)')

  // the sweep keeps what search shows: with the same clock, the rows the sweep selects are exactly the rows search hides
  const mixed = seedAll().ingested_company_jobs.filter(d => d._id.startsWith('w'))
  const cutoff = new Date(NOW - 60 * DAY).toISOString()
  const deletedByWindow = mixed.filter(d => matchesQuery(d, outsideWindowFilter(cutoff))).map(d => d._id).sort().join()
  const hiddenBySearch = mixed.filter(d => !matchesQuery(d, insideWindowFilter(cutoff))).map(d => d._id).sort().join()
  assert(deletedByWindow === hiddenBySearch && deletedByWindow === 'w1,w4,w5,w7', `search hides exactly what the sweep deletes (${deletedByWindow})`)

  // dry-run counts the rows of both rules without deleting
  f = makeFakeDb({ ingested_company_jobs: [...closed(4), ...allActive, ...oldActive.map((d, i) => ({ ...d, _id: `dry${i}` }))] })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'dry-run', policies: jobsOnly, sleep: noopSleep, log: silentLog })
  assert(s.totalWouldDelete === 10 && s.totalDeleted === 0 && f.calls.every(c => c.op === 'countDocuments') && s.collections.find(c => c.rule === 'closed_listings').wouldDelete === 4 && s.collections.find(c => c.rule === 'aged_out_of_window').wouldDelete === 6,
    'dry-run counts the closed listings (4) and the aged-out roles (6) separately and deletes nothing')

  // A full cluster refusing the delete stops the sweep at the job table (it runs first).
  const quotaErr = Object.assign(new Error('you are over your space quota'), { code: 8000 })
  f = makeFakeDb(seedAll(), { errors: [{ collection: 'ingested_company_jobs', op: 'deleteMany', error: quotaErr }] })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', sleep: noopSleep, log: silentLog })
  assert(s.blocked === true && s.totalDeleted === 0 && f.calls.every(c => c.collection === 'ingested_company_jobs'),
    'a write-blocked cluster stops the sweep at the first (job listings) delete without touching anything else')
}

// ===================================================== 4. batching
{
  const old = n => Array.from({ length: n }, (_, i) => ({ _id: `x${i}`, createdAt: iso(500) }))
  const only = [{ collection: 'visits', field: 'createdAt', maxAgeDays: 120 }]
  let f = makeFakeDb({ visits: old(5) })
  let s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: only, batchSize: 2, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 5 && f.store.visits.length === 0, 'batch of 2 over 5 expired rows deletes all 5')
  assert(f.calls.filter(c => c.op === 'deleteMany').length === 3, '5 rows at batch size 2 -> exactly 3 delete calls (2, 2, 1)')
  f = makeFakeDb({ visits: old(4) })
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', policies: only, batchSize: 2, sleep: noopSleep, log: silentLog })
  assert(s.totalDeleted === 4 && f.store.visits.length === 0, 'an exact multiple of the batch size also drains completely')
}

// ===================================================== 5. per-run cap
{
  const old = Array.from({ length: 5 }, (_, i) => ({ _id: `x${i}`, createdAt: iso(500) }))
  const f = makeFakeDb({ visits: old })
  const s = await runRetentionSweep({
    db: f.db, now: NOW, mode: 'on', policies: [{ collection: 'visits', field: 'createdAt', maxAgeDays: 120 }],
    batchSize: 2, maxPerRun: 3, sleep: noopSleep, log: silentLog,
  })
  assert(s.totalDeleted === 3 && f.store.visits.length === 2, 'maxPerRun=3 deletes exactly 3 and leaves 2 for the next hour')
  assert(s.capped === true, 'the summary reports that the cap was hit')
}

// ===================================================== 6. dry-run and off
{
  let f = makeFakeDb(seedAll())
  let s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'dry-run', sleep: noopSleep, log: silentLog })
  assert(f.calls.filter(c => c.op === 'deleteMany').length === 0 && s.totalDeleted === 0, 'dry-run never deletes')
  assert(s.totalWouldDelete === EXPECTED_DELETED, `dry-run reports the ${EXPECTED_DELETED} rows it would delete (got ${s.totalWouldDelete})`)
  assert(s.collections.find(c => c.rule === 'closed_listings')?.wouldDelete === 2 && s.collections.find(c => c.rule === 'aged_out_of_window')?.wouldDelete === 4, 'dry-run reports the 2 closed job listings and the 4 aged-out roles it would delete')
  assert(ids(f.store, 'visits').length === 7, 'dry-run leaves every visits row in place')

  f = makeFakeDb(seedAll())
  s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'off', sleep: noopSleep, log: silentLog })
  assert(f.calls.length === 0 && s.skipped === true, 'mode off makes zero database calls')
}

// ===================================================== 7. write-blocked cluster (Atlas code 8000)
{
  const quotaErr = Object.assign(new Error('you are over your space quota, using 512 MB of 512 MB. Writes are blocked on your cluster.'), { code: 8000 })
  const f = makeFakeDb(seedAll(), { errors: [{ collection: 'perf_samples', op: 'deleteMany', error: quotaErr }] })
  let threw = false, s
  try { s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', sleep: noopSleep, log: silentLog }) } catch { threw = true }
  assert(!threw, 'a write-blocked cluster never throws out of the sweep')
  assert(s.blocked === true, 'the summary flags writes_blocked')
  assert(s.collections.find(c => c.collection === 'perf_samples')?.error === 'writes_blocked', 'the failing collection is labelled writes_blocked')
  assert(!f.calls.some(c => ['visits', 'client_errors', 'ai_usage', 'audit_logs', 'ats_report_cache'].includes(c.collection)),
    'after the first quota error no other collection is touched (no hammering a full cluster)')
}

// ===================================================== 8. ordinary error in one collection
{
  const f = makeFakeDb(seedAll(), { errors: [{ collection: 'visits', op: 'find', error: new Error('network timeout') }] })
  let threw = false, s
  try { s = await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', sleep: noopSleep, log: silentLog }) } catch { threw = true }
  assert(!threw, 'an ordinary error in one collection never throws out of the sweep')
  assert(/network timeout/.test(s.collections.find(c => c.collection === 'visits')?.error || ''), 'the error is recorded against that collection')
  assert(s.blocked === false && ids(f.store, 'ai_usage').join() === 'a2', 'the sweep carries on with the remaining collections')
}

// ===================================================== 9. time budget + stall guard
{
  const old = Array.from({ length: 10 }, (_, i) => ({ _id: `x${i}`, createdAt: iso(500) }))
  let t = 0
  const f = makeFakeDb({ visits: old })
  const s = await runRetentionSweep({
    db: f.db, now: NOW, mode: 'on', policies: [{ collection: 'visits', field: 'createdAt', maxAgeDays: 120 }],
    batchSize: 1, timeBudgetMs: 10000, clock: () => (t += 4000), sleep: noopSleep, log: silentLog,
  })
  assert(s.timeBudgetExhausted === true && s.totalDeleted >= 1 && s.totalDeleted < 10, `an exhausted time budget stops the sweep part-way (deleted ${s.totalDeleted} of 10)`)

  const g = makeFakeDb({ visits: old }, { deleteNoop: true })
  const s2 = await runRetentionSweep({
    db: g.db, now: NOW, mode: 'on', policies: [{ collection: 'visits', field: 'createdAt', maxAgeDays: 120 }],
    batchSize: 5, sleep: noopSleep, log: silentLog,
  })
  assert(g.calls.filter(c => c.op === 'deleteMany').length === 1, 'a delete that removes nothing is not retried in a loop')
  assert(s2.collections[0].stalled === true, 'the stalled collection is flagged')
}

// ===================================================== 10. logging never leaks row contents
{
  const lines = []
  const f = makeFakeDb(seedAll())
  await runRetentionSweep({ db: f.db, now: NOW, mode: 'on', sleep: noopSleep, log: { log: (...a) => lines.push(a.join(' ')), warn() {}, error() {} } })
  const sweepLines = lines.filter(l => l.startsWith('[retention] sweep'))
  assert(sweepLines.length === 1, 'exactly one [retention] sweep log line per run')
  assert(!/user_secret|"v1"|"a1"/.test(sweepLines[0]), 'the log line carries counts and collection names only, never row contents or ids')
}

// ===================================================== 11. db-usage report
const DB_STATS = { dataSize: 300 * MiB, storageSize: 320 * MiB, indexSize: 40 * MiB, totalSize: 360 * MiB, objects: 12000, collections: 4 }
const COLL_STATS = {
  ingested_company_jobs: { size: 200 * MiB, storageSize: 210 * MiB, totalIndexSize: 25 * MiB, count: 10347 },
  ats_report_cache: { size: 60 * MiB, storageSize: 62 * MiB, totalIndexSize: 2 * MiB, count: 900 },
  visits: { size: 5 * MiB, storageSize: 6 * MiB, totalIndexSize: 3 * MiB, count: 9000 },
  users: { size: 1 * MiB, storageSize: 1 * MiB, totalIndexSize: 0.1 * MiB, count: 40 },
}
const USAGE_SEED = { ingested_company_jobs: [], ats_report_cache: [], visits: [], users: [] }
{
  const f = makeFakeDb(USAGE_SEED, { dbStats: DB_STATS, collStats: COLL_STATS })
  const r = await collectDbUsage({ db: f.db, limitMb: 512, topN: 2 })
  assert(r.ok === true && r.dataMb === 300 && r.indexMb === 40 && r.storageMb === 320, 'dbStats are reported in MB')
  assert(r.usedMb === 340 && r.pctOfLimit === 66.4 && r.level === 'info', 'headline used = LOGICAL size (data + index): 340 of 512 MB = 66.4% -> info (not the 360 MB on disk = 70.3%)')
  assert(r.onDiskMb === 360 && r.totalMb === 360, 'the on-disk size (storage + index) is reported separately as onDiskMb; totalMb is unchanged')
  assert(r.collections.length === 2 && r.collections[0].name === 'ingested_company_jobs' && r.collections[1].name === 'ats_report_cache', 'top-N collections are sorted biggest first')
  assert(r.collections[0].count === 10347 && r.collections[0].dataMb === 200 && r.collections[0].storageMb === 210 && r.collections[0].indexMb === 25 && r.collections[0].source === 'collStats',
    'each collection row carries count, data / storage / index MB and where the number came from')
  assert(f.calls.every(c => ['command', 'listCollections', 'aggregate', 'estimatedDocumentCount'].includes(c.op)), 'the report is read-only (command / listCollections / aggregate only)')
}
{
  const hi = (data, idx) => makeFakeDb(USAGE_SEED, { dbStats: { dataSize: data * MiB, storageSize: data * MiB, indexSize: idx * MiB, totalSize: (data + idx) * MiB, objects: 1, collections: 4 }, collStats: COLL_STATS })
  let r = await collectDbUsage({ db: hi(420, 20).db, limitMb: 512 })
  assert(r.pctOfLimit === 85.9 && r.level === 'warn', '440 of 512 MB (85.9%) -> warn')
  r = await collectDbUsage({ db: hi(500, 10).db, limitMb: 512 })
  assert(r.pctOfLimit === 99.6 && r.level === 'error', '510 of 512 MB (99.6%) -> error')
  r = await collectDbUsage({ db: hi(420, 20).db, limitMb: 5120 })
  assert(r.pctOfLimit === 8.6 && r.level === 'info', 'the quota is configurable (5 GB tier: 440 MB = 8.6% -> info)')
}

// 31 Oct 2026: Atlas M0 enforces the 512 MB quota on LOGICAL size (data + index), not on the
// on-disk size WiredTiger keeps allocated after deletes. The figures reported for the
// production cluster: data 144.7 + index 6.7 = 151.4 MB logical (29.6%) but 270.3 MB on disk
// (storage 263.6 + index 6.7 = 52.8%) -- and the report headlined the larger, on-disk figure.
const diskVsLogical = (dataMb, storageMb, indexMb) => makeFakeDb(USAGE_SEED, {
  dbStats: {
    dataSize: Math.round(dataMb * MiB), storageSize: Math.round(storageMb * MiB), indexSize: Math.round(indexMb * MiB),
    totalSize: Math.round((storageMb + indexMb) * MiB), objects: 10347, collections: 4,
  },
  collStats: COLL_STATS,
})
{
  const r = await collectDbUsage({ db: diskVsLogical(144.7, 263.6, 6.7).db, limitMb: 512 })
  assert(r.usedMb === 151.4 && r.pctOfLimit === 29.6 && r.level === 'info',
    'after the purge the headline is the logical 151.4 MB = 29.6% of the 512 MB quota, not the 270.3 MB on-disk figure (52.8%)')
  assert(r.onDiskMb === 270.3, 'the on-disk figure (270.3 MB) is still reported, as its own field')
  assert(r.dataMb === 144.7 && r.storageMb === 263.6 && r.indexMb === 6.7 && r.totalMb === 270.3, 'data / storage / index / total MB keep their meaning')
}
{
  // severity thresholds use the logical figure: on-disk bloat alone must not raise an alarm...
  let r = await collectDbUsage({ db: diskVsLogical(200, 500, 10).db, limitMb: 512 })
  assert(r.usedMb === 210 && r.pctOfLimit === 41 && r.level === 'info' && r.onDiskMb === 510,
    '510 MB allocated on disk (99.6%) but only 210 MB logical (41%) -> info, not error')
  // ...and a logically full cluster is flagged even when compression keeps it small on disk
  r = await collectDbUsage({ db: diskVsLogical(480, 150, 20).db, limitMb: 512 })
  assert(r.usedMb === 500 && r.pctOfLimit === 97.7 && r.level === 'error' && r.onDiskMb === 170,
    '500 MB logical (97.7%) -> error even though only 170 MB is on disk')
  r = await collectDbUsage({ db: diskVsLogical(400, 100, 15).db, limitMb: 512 })
  assert(r.usedMb === 415 && r.pctOfLimit === 81.1 && r.level === 'warn' && r.onDiskMb === 115, '415 MB logical (81.1%) -> warn')
  r = await collectDbUsage({ db: diskVsLogical(200, 500, 10).db, limitMb: 5120 })
  assert(r.pctOfLimit === 4.1 && r.level === 'info', 'the logical percentage honours a configurable quota (5 GB tier: 210 MB = 4.1%)')
}
{
  // without dbStats.totalSize the on-disk figure is still storage + index, and the headline still logical
  const f = makeFakeDb(USAGE_SEED, { dbStats: { dataSize: 100 * MiB, storageSize: 120 * MiB, indexSize: 10 * MiB, objects: 1, collections: 4 }, collStats: COLL_STATS })
  const r = await collectDbUsage({ db: f.db, limitMb: 512 })
  assert(r.usedMb === 110 && r.onDiskMb === 130 && r.totalMb === 130, 'with no dbStats.totalSize: logical 110 MB, on-disk 130 MB (storage + index)')
}
{
  // the per-collection ranking follows the same measure: what a collection costs in quota (logical),
  // not the free space its file still holds after deletes. Both sizes stay visible in its row.
  const stats = {
    fragmented: { size: 10 * MiB, storageSize: 300 * MiB, totalIndexSize: 1 * MiB, count: 50 },
    dense: { size: 100 * MiB, storageSize: 100 * MiB, totalIndexSize: 5 * MiB, count: 5000 },
  }
  const f = makeFakeDb({ fragmented: [], dense: [] }, { dbStats: DB_STATS, collStats: stats })
  const r = await collectDbUsage({ db: f.db, limitMb: 512 })
  assert(r.collections.map(c => c.name).join() === 'dense,fragmented', 'collections are ranked by logical size (data + index): a mostly-empty file with 300 MB allocated does not outrank a 105 MB one')
  assert(r.collections[1].dataMb === 10 && r.collections[1].storageMb === 300, "each collection row still shows both its data and its allocated storage")
}
{
  // the log line: logical vs on-disk side by side, severity from the logical level, JSON kept
  const capture = () => {
    const out = []
    const mk = level => (...a) => out.push({ level, line: a.join(' ') })
    return { out, log: { log: mk('log'), warn: mk('warn'), error: mk('error') } }
  }
  const report = await collectDbUsage({ db: diskVsLogical(144.7, 263.6, 6.7).db, limitMb: 512 })
  let c = capture(); logDbUsage(report, c.log)
  assert(c.out.length === 1 && c.out[0].level === 'log', 'one info-level line for a healthy cluster')
  const line = c.out[0].line
  assert(line.startsWith('[db-usage] report '), 'the line keeps its "[db-usage] report" prefix, so existing log searches still find it')
  assert(line.includes('logical 151.4 MB / 29.6% of 512 MB quota; on-disk 270.3 MB'), `it says "logical 151.4 MB / 29.6% of 512 MB quota; on-disk 270.3 MB" (got: ${line.slice(0, 120)})`)
  let parsed = null
  try { parsed = JSON.parse(line.slice(line.indexOf('{'))) } catch { /* asserted below */ }
  assert(parsed?.usedMb === 151.4 && parsed?.onDiskMb === 270.3 && parsed?.pctOfLimit === 29.6 && Array.isArray(parsed?.collections), 'the full JSON report is still on the same line and parses')

  c = capture(); logDbUsage(await collectDbUsage({ db: diskVsLogical(400, 100, 15).db, limitMb: 512 }), c.log)
  assert(c.out.length === 1 && c.out[0].level === 'warn' && c.out[0].line.includes('logical 415.0 MB / 81.1% of 512 MB quota; on-disk 115.0 MB'), 'logical >= 80% logs at warn level')
  c = capture(); logDbUsage(await collectDbUsage({ db: diskVsLogical(480, 150, 20).db, limitMb: 512 }), c.log)
  assert(c.out.length === 1 && c.out[0].level === 'error' && c.out[0].line.includes('logical 500.0 MB / 97.7% of 512 MB quota; on-disk 170.0 MB'), 'logical >= 95% logs at error level')
  c = capture(); logDbUsage(await collectDbUsage({ db: diskVsLogical(200, 500, 10).db, limitMb: 512 }), c.log)
  assert(c.out.length === 1 && c.out[0].level === 'log', 'a big on-disk allocation with a small logical size stays at info level')

  c = capture(); logDbUsage({ ok: false, error: 'not authorized on admin to execute command dbStats', limitMb: 512, collections: [] }, c.log)
  assert(c.out.length === 1 && c.out[0].level === 'warn' && c.out[0].line.startsWith('[db-usage] report ') && /totals unavailable/.test(c.out[0].line) && /not authorized/.test(c.out[0].line),
    'a report without database totals says so in words (and logs at warn level)')
}

// ===================================================== 12. db-usage fallbacks and failure modes
{
  // collStats command unavailable -> $collStats aggregation
  let f = makeFakeDb({ visits: [] }, { dbStats: DB_STATS, noCollStats: true, aggStats: { visits: { size: 7 * MiB, storageSize: 8 * MiB, totalIndexSize: 1 * MiB, count: 123 } } })
  let r = await collectDbUsage({ db: f.db, limitMb: 512 })
  assert(r.collections[0].source === '$collStats' && r.collections[0].dataMb === 7 && r.collections[0].count === 123, 'falls back to the $collStats aggregation when the collStats command is refused')

  // both unavailable -> sampled estimate
  const docs = Array.from({ length: 3 }, (_, i) => ({ _id: i, path: '/x', email: 'secret@example.com' }))
  f = makeFakeDb({ visits: docs }, { dbStats: DB_STATS, noCollStats: true, noAggCollStats: true })
  r = await collectDbUsage({ db: f.db, limitMb: 512 })
  assert(r.collections[0].source === 'estimate' && r.collections[0].estimated === true && r.collections[0].count === 3, 'falls back to a sampled size estimate when neither stats API is available')
  assert(!JSON.stringify(r).includes('secret@example.com'), 'the report never contains document contents')

  // dbStats refused -> report still returns, never throws
  f = makeFakeDb(USAGE_SEED, { dbStatsError: new Error('not authorized on admin to execute command dbStats'), collStats: COLL_STATS })
  let threw = false
  try { r = await collectDbUsage({ db: f.db, limitMb: 512 }) } catch { threw = true }
  assert(!threw && r.ok === false && /not authorized/.test(r.error), 'a refused dbStats is reported, not thrown')
  assert(r.collections.length > 0, 'per-collection sizes are still reported when dbStats is refused')

  // one collection failing does not lose the others
  f = makeFakeDb(USAGE_SEED, { dbStats: DB_STATS, collStats: { ingested_company_jobs: COLL_STATS.ingested_company_jobs } , noAggCollStats: true })
  r = await collectDbUsage({ db: f.db, limitMb: 512, topN: 8 })
  assert(r.collections.some(c => c.name === 'ingested_company_jobs') && r.collections.some(c => c.name === 'visits' && c.source === 'estimate'), 'one collection with no stats degrades to an estimate without dropping the rest')

  // time budget
  let t = 0
  f = makeFakeDb(USAGE_SEED, { dbStats: DB_STATS, collStats: COLL_STATS })
  r = await collectDbUsage({ db: f.db, limitMb: 512, timeBudgetMs: 5000, clock: () => (t += 3000) })
  assert(r.partial === true, 'an exhausted time budget returns a partial report')
}

// ===================================================== 13. maintenance orchestration
function makeSvc({ seed = seedAll(), cfg = {}, env = {}, getDbImpl, clock } = {}) {
  const f = makeFakeDb(seed, { dbStats: DB_STATS, collStats: { ...COLL_STATS, perf_samples: { size: 1, storageSize: 1, totalIndexSize: 1, count: 4 } }, noAggCollStats: true, ...cfg })
  const lines = []
  const capture = level => (...a) => lines.push(`${level}:${a.join(' ')}`)
  let getDbCalls = 0
  const svc = createMaintenanceService({
    getDb: async () => { getDbCalls++; if (getDbImpl) return getDbImpl(f.db); return f.db },
    env, now: () => NOW, sleep: noopSleep, ...(clock ? { clock } : {}),
    log: { log: capture('log'), warn: capture('warn'), error: capture('error') },
  })
  return { svc, f, lines, getDbCalls: () => getDbCalls }
}
{
  const { svc, f, lines } = makeSvc()
  const res = await svc.runHourly()
  assert(res.usage?.ok === true && res.retention?.totalDeleted === EXPECTED_DELETED, 'runHourly returns the usage report and the sweep summary')
  const iUsage = lines.findIndex(l => l.includes('[db-usage]'))
  const iSweep = lines.findIndex(l => l.includes('[retention]'))
  assert(iUsage > -1 && iSweep > -1 && iUsage < iSweep, 'the read-only usage report is logged BEFORE the sweep deletes anything')
  assert(lines[iUsage]?.startsWith('log:[db-usage] report ') && lines[iUsage].includes('logical 340.0 MB / 66.4% of 512 MB quota; on-disk 360.0 MB'),
    'the hourly run logs the logical size and the on-disk size side by side')
  assert(res.usage?.usedMb === 340 && res.usage?.pctOfLimit === 66.4 && res.usage?.onDiskMb === 360, 'and returns the same figures in the usage result')
  assert(ids(f.store, 'visits').join() === 'v4,v5,v6,v7', 'the orchestrated run actually applied the retention policy')
}
{
  // usage failure does not stop the sweep
  let { svc, f } = makeSvc({ cfg: { dbStatsError: new Error('boom'), noCollStats: true } })
  let res = await svc.runHourly()
  assert(res.usage?.ok === false && res.retention?.totalDeleted === EXPECTED_DELETED, 'a failing usage report does not stop the retention sweep')

  // sweep failure does not throw
  ;({ svc, f } = makeSvc({ cfg: { errors: ['ingested_company_jobs', 'perf_samples', 'client_errors', 'visits', 'ai_usage', 'audit_logs', 'ats_report_cache'].map(c => ({ collection: c, op: 'find', error: new Error('mongo went away') })) } }))
  let threw = false
  try { res = await svc.runHourly() } catch { threw = true }
  assert(!threw && res.usage?.ok === true, 'a failing sweep never throws out of runHourly and the usage report is still returned')

  // getDb rejects
  const g = makeSvc({ getDbImpl: () => { throw new Error('MONGO_URL is not configured') } })
  threw = false
  try { res = await g.svc.runHourly() } catch { threw = true }
  assert(!threw && res.ok === false && /MONGO_URL/.test(res.error), 'an unavailable database is reported, not thrown')
  assert(g.lines.some(l => l.startsWith('warn:') && l.includes('[maintenance]')), 'an unavailable database logs a [maintenance] warning')
}
{
  // kill switches
  let r = makeSvc({ env: { MAINTENANCE_ENABLED: '0' } })
  let res = await r.svc.runHourly()
  assert(res.skipped === true && r.getDbCalls() === 0 && r.f.calls.length === 0, 'MAINTENANCE_ENABLED=0 skips everything and never opens the database')

  r = makeSvc({ env: { RETENTION_SWEEP: 'off' } })
  res = await r.svc.runHourly()
  assert(res.usage?.ok === true && res.retention?.skipped === true && r.f.calls.filter(c => c.op === 'deleteMany').length === 0, 'RETENTION_SWEEP=off keeps the usage report but deletes nothing')

  r = makeSvc({ env: { DB_USAGE_REPORT: '0' } })
  res = await r.svc.runHourly()
  assert(res.usage?.skipped === true && res.retention?.totalDeleted === EXPECTED_DELETED, 'DB_USAGE_REPORT=0 skips the report but still runs retention')

  r = makeSvc({ env: { RETENTION_SWEEP: 'dry-run' } })
  res = await r.svc.runHourly()
  assert(res.retention?.mode === 'dry-run' && res.retention?.totalDeleted === 0 && res.retention?.totalWouldDelete === EXPECTED_DELETED, 'RETENTION_SWEEP=dry-run reports but deletes nothing')

  r = makeSvc({ env: { ATLAS_STORAGE_LIMIT_MB: '5120' } })
  res = await r.svc.runHourly()
  assert(res.usage?.limitMb === 5120, 'ATLAS_STORAGE_LIMIT_MB sets the quota used for the percentage')
}
{
  // RETENTION_TIME_BUDGET_MS: the sweep's time box. Default 20 s; tunable from the Render dashboard
  // (no code deploy) so the one-off backlog of closed listings can be drained faster if needed.
  // A fake clock that advances 1,000 ms per reading makes the budget observable.
  const tick = () => { let t = 0; return () => (t += 1000) }
  let r = makeSvc({ clock: tick() })
  let res = await r.svc.runHourly()
  assert(res.retention?.timeBudgetExhausted === false && res.retention?.totalDeleted === EXPECTED_DELETED, 'by default the sweep has a 20 s budget (a full normal run fits)')

  r = makeSvc({ clock: tick(), env: { RETENTION_TIME_BUDGET_MS: '2500' } })
  res = await r.svc.runHourly()
  assert(res.retention?.timeBudgetExhausted === true && res.retention?.totalDeleted > 0 && res.retention?.totalDeleted < EXPECTED_DELETED,
    'RETENTION_TIME_BUDGET_MS shortens the budget (the sweep stops part-way)')

  r = makeSvc({ clock: tick(), env: { RETENTION_TIME_BUDGET_MS: 'banana' } })
  res = await r.svc.runHourly()
  assert(res.retention?.timeBudgetExhausted === false && res.retention?.totalDeleted === EXPECTED_DELETED, 'a garbage RETENTION_TIME_BUDGET_MS falls back to the default')

  r = makeSvc({ clock: tick(), env: { RETENTION_TIME_BUDGET_MS: '0' } })
  res = await r.svc.runHourly()
  assert(res.retention?.timeBudgetExhausted === false && res.retention?.totalDeleted === EXPECTED_DELETED, 'a zero RETENTION_TIME_BUDGET_MS falls back to the default instead of disabling the sweep')
}

// ===================================================== 14. static guards on the source
{
  const read = rel => readFileSync(path.join(root, rel), 'utf8')
  const files = {
    policy: 'services/maintenance/retention.policy.js',
    sweep: 'services/maintenance/retention.service.js',
    usage: 'services/maintenance/db-usage.service.js',
    orchestrator: 'services/maintenance/maintenance.service.js',
  }
  const src = Object.fromEntries(Object.entries(files).map(([k, rel]) => [k, read(rel)]))
  const writeVerbs = /\.(drop|dropDatabase|deleteOne|updateOne|updateMany|replaceOne|insertOne|insertMany|bulkWrite|createIndex|createIndexes|dropIndex|renameCollection|findOneAndDelete|findOneAndUpdate)\s*\(/
  assert(!writeVerbs.test(src.usage) && !writeVerbs.test(src.orchestrator) && !writeVerbs.test(src.policy), 'the usage report, orchestrator and policy files contain no write verbs')
  assert(!writeVerbs.test(src.sweep) && /\.deleteMany\(/.test(src.sweep), 'the sweep contains deleteMany and no other write verb')

  const route = read('app/api/[[...path]]/route.js')
  const start = route.indexOf("route === '/cron/ingest-company-jobs'")
  const end = route.indexOf("route === '/cron/process-reminders'")
  const block = route.slice(start, end)
  const iMaint = block.indexOf('runHourly')
  const iIngest = block.indexOf('ingestAll(')
  assert(start > -1 && end > start && iMaint > -1 && iIngest > -1 && iMaint < iIngest, 'the ingestion cron route calls the maintenance job BEFORE ingestAll()')
  assert(/try\s*\{[^{}]*runHourly[^{}]*\}\s*catch/.test(block), 'the maintenance call is wrapped in try/catch so it can never fail ingestion')
  assert(/CRON_SECRET/.test(block.slice(0, iMaint)), 'maintenance only runs after the CRON_SECRET bearer check')
}

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
