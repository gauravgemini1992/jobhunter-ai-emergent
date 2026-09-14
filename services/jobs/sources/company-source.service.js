// Round 23 — direct company career-source ingestion orchestration.
//
// Unlike the aggregator pipeline (services/jobs/providers/*), which
// live-fetches from Adzuna/Reed/etc. on every user search (subject to a
// 1-hour in-memory TTL cache — see jobs.service.js), direct-source jobs are
// ingested on a SCHEDULE (see the /cron/ingest-company-jobs route and the
// hourly-company-source-ingestion GitHub Action) into a persistent Mongo
// collection. This is what makes firstSeenAt/lastSeenAt/lastVerifiedAt/
// status genuinely meaningful (Part 7 of the audit): they describe a real
// ingestion history, not a value invented at read time.
//
// This also directly answers Part 8's finding that no persistent job
// inventory exists anywhere in this codebase — this is the first one, and
// it is intentionally scoped to the verified company registry only (see
// registry.json), not the aggregator pipeline, so the existing, already-
// live search path is not touched or put at risk.
import fs from 'fs'
import path from 'path'
// Relative (not "@/") imports here deliberately — this file needs to run
// under plain `node` for tests/jobs/company-source-ingestion.mjs, and the
// "@/" alias only resolves under the Next.js/webpack build (see
// jsconfig.json), not plain Node module resolution.
import { getDb as realGetDb } from '../../../repositories/mongo/mongo.client.js'
import { COLLECTIONS } from '../../../packages/config/constants.js'
import { greenhouseAdapter } from './adapters/greenhouse.adapter.js'
import { leverAdapter } from './adapters/lever.adapter.js'
import { ashbyAdapter } from './adapters/ashby.adapter.js'
import { workdayAdapter } from './adapters/workday.adapter.js'
import { smartrecruitersAdapter } from './adapters/smartrecruiters.adapter.js'
import { canonicalDedupKey } from './canonical-job.js'

// A job not re-confirmed by any ingestion run for this long is marked
// 'stale' rather than deleted outright — deleting could destroy a job a
// user has already favorited/applied to; 'stale' just stops it from
// appearing in new search results (see getActiveJobs below).
const STALE_AFTER_MS = 26 * 60 * 60 * 1000 // ~1 day + buffer past a missed hourly run

// Sept 2026 Emergent-shutdown-readiness-audit fix: bound how many companies'
// ingestOne() calls (fetch + JSON parse + Mongo bulkWrite + sync-state
// update) run AT ONCE. Live production evidence (Render logs on
// notcookedjobs-production-company-ingestion, every hourly run from
// 2026-09-13T07:01Z through the run immediately before this fix): 100% of
// runs failing with HTTP_STATUS:502 after ~50-60s server response time,
// starting almost exactly one cron tick after commit d4188d8 expanded the
// registry from 13 to 66 companies. Root cause: `ingestAll()` previously
// dispatched all 66 `ingestOne()` calls at once with zero cap (see below);
// each one can bulkWrite hundreds of job documents (a single company has
// live-confirmed as many as ~800 -- see the bulkWrite comment in ingestOne),
// so 66 companies firing their fetch+parse+bulkWrite concurrently is enough
// simultaneous CPU/Mongo-write pressure on this service's single 0.5
// CPU/512MB instance to make it stop responding to Render's proxy long
// enough to 502 -- consistent with the responseTimeMS values logged for
// every failing run. A worker-pool (below) keeps genuine concurrency (still
// nowhere near the pre-b90e74e sequential-sum-of-66 case) while capping how
// many companies are mid-flight at once. Env-overridable, matching this
// file's existing COMPANY_SOURCE_FETCH_TIMEOUT_MS convention, so this can be
// tuned without a code change if live evidence after deploy says otherwise.
const COMPANY_SOURCE_INGEST_CONCURRENCY = Number(process.env.COMPANY_SOURCE_INGEST_CONCURRENCY) || 8

/** Bounded-concurrency drop-in replacement for
 * `Promise.allSettled(items.map(fn))`: at most `limit` calls to `fn` are
 * in flight at once. Unlike naive sequential batching (await a batch of N,
 * THEN start the next N), this is a real worker pool -- the moment any
 * in-flight call settles, the next queued item starts immediately, so fast
 * items are never held up waiting on an unrelated slow item that happened
 * to land in an earlier "batch". Preserves input order in the returned
 * array (each entry shaped exactly like a Promise.allSettled result), and
 * never throws itself -- a rejection from `fn` is captured per-item, same
 * contract as Promise.allSettled. */
async function mapWithConcurrencyLimit(items, limit, fn) {
  const results = new Array(items.length)
  let nextIndex = 0
  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++
      try {
        results[i] = { status: 'fulfilled', value: await fn(items[i], i) }
      } catch (reason) {
        results[i] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return results
}

// Sept 2026 — Directive #2 Step 3 added workday + smartrecruiters (both
// verified live against real employer boards this round — see
// registry.json). iCIMS was deliberately NOT added: it has no self-service
// public API (Talent Cloud API and the Standard XML Feed both require a
// per-customer partner agreement), and the one undocumented technique found
// to work (scraping a sitemap.xml + a schema.org JSON-LD block) is
// unstable, non-generalizable across iCIMS customers, and explicitly against
// this feature's own "no aggressive scraping, no bypassing employer
// protections" requirement — so it stays out rather than shipping a fake or
// silently-empty adapter. Revisit only if iCIMS ever ships a genuine public
// syndication API, or a specific employer grants direct access.
const ADAPTERS = {
  greenhouse: greenhouseAdapter,
  lever: leverAdapter,
  ashby: ashbyAdapter,
  workday: workdayAdapter,
  smartrecruiters: smartrecruitersAdapter,
}

/** Pure, unit-testable source-health classifier (Directive #2 Step 3, Part
 * 11): Healthy / Warning / Failed / Disabled — computed from real sync
 * state only, never invented or inferred from the registry's static claims.
 *  - disabled: the registry entry itself is turned off.
 *  - unknown: enabled, but no ingestion run has ever been attempted yet
 *    (e.g. a company added to the registry since the last hourly cron).
 *  - failed: the most recent attempt errored, and this source has NEVER
 *    once succeeded.
 *  - warning: either the most recent attempt errored but the source HAS
 *    succeeded before (a real regression, not a source that never worked),
 *    or the most recent attempt succeeded with zero jobs (technically not
 *    an error, but a live board returning nothing is itself suspicious).
 *  - healthy: the most recent attempt succeeded with at least one job.
 */
// Exported so tests/jobs/company-source-registry.mjs can validate every
// registry.json entry's `ingestion_adapter` against the SAME set this file
// actually dispatches on, instead of a hardcoded copy that could drift.
export const ADAPTER_NAMES = Object.keys(ADAPTERS)

export function computeSourceHealth({ enabled, hasAttempted, hasError, hasEverSucceeded, lastJobCount }) {
  if (!enabled) return 'disabled'
  if (!hasAttempted) return 'unknown'
  if (hasError) return hasEverSucceeded ? 'warning' : 'failed'
  if (!lastJobCount) return 'warning'
  return 'healthy'
}

let _registryCache = null
function loadRegistry() {
  if (_registryCache) return _registryCache
  const file = path.join(process.cwd(), 'services/jobs/sources/registry.json')
  const raw = fs.readFileSync(file, 'utf8')
  _registryCache = JSON.parse(raw)
  return _registryCache
}

// Factory, not a bare singleton — takes an injectable `getDb` so
// tests/jobs/company-source-ingestion.mjs can exercise the real upsert/
// staleness/coverage logic against a lightweight in-memory fake collection
// instead of requiring a live MongoDB instance. Production code uses the
// default export below, which is unchanged from a plain singleton.
export function createCompanySourceService({ getDb = realGetDb } = {}) {
  async function jobsCol() { return (await getDb()).collection(COLLECTIONS.INGESTED_COMPANY_JOBS) }
  async function syncCol() { return (await getDb()).collection(COLLECTIONS.COMPANY_SOURCE_SYNC_STATE) }

  return {
  listRegistry() { return loadRegistry().companies },

  /** Ingest every enabled registry entry once. Safe to call repeatedly
   * (e.g. hourly) — each run upserts by canonical dedup key, updating
   * last_seen_at/last_verified_at on jobs still posted and leaving
   * first_seen_at untouched once set. Never touches any other collection.
   *
   * Sept 2026 cron-timeout fix: companies are ingested CONCURRENTLY, not
   * sequentially. Before this fix, a plain `for (const company of companies)
   * { await this.ingestOne(company) }` made total wall-clock time the SUM of
   * every company's fetch time; combined with zero per-adapter timeout (see
   * fetch-with-timeout.js), a single slow/unresponsive ATS could make the
   * whole run exceed the production cron's 280s client-side limit
   * (scripts/cron/ingest-company-jobs-production.mjs) -- which is exactly
   * what happened on commit 89c1f87. Running concurrently makes the worst
   * case ~max(per-company time) instead of sum(per-company time); each
   * adapter's own bounded fetch timeout now caps that max. Safe to do:
   * canonicalDedupKey() is `${job.source}:${job.source_job_id}` (source
   * embeds the company's own source_identifier), and the sync-state
   * collection is keyed by {source_identifier, ats_provider} per company —
   * concurrent companies never write the same document.
   *
   * ingestOne() already never throws (its own try/catch always returns a
   * {company, ok, ...} result), so the allSettled-shaped result from
   * mapWithConcurrencyLimit below is a defensive belt-and-suspenders, not a
   * strict requirement -- either way, this always returns exactly one
   * result per enabled company, never fewer, so a timed-out or failed
   * source is reported, never silently dropped.
   *
   * Concurrency is capped at COMPANY_SOURCE_INGEST_CONCURRENCY (see that
   * constant's comment for the live production incident this addresses) --
   * still fully concurrent dispatch relative to any one worker's queue
   * position, just bounded in how many companies are mid-flight at once. */
  async ingestAll() {
    const companies = loadRegistry().companies.filter(c => c.enabled)
    const settled = await mapWithConcurrencyLimit(companies, COMPANY_SOURCE_INGEST_CONCURRENCY, c => this.ingestOne(c))
    const results = settled.map((r, i) =>
      r.status === 'fulfilled'
        ? r.value
        : { company: companies[i].company, ok: false, error: r.reason?.message || 'unknown error' }
    )
    await this.markStaleJobs()
    return { ran_at: new Date().toISOString(), companies: results }
  },

  async ingestOne(company) {
    const adapter = ADAPTERS[company.ingestion_adapter]
    const sync = await syncCol()
    const now = new Date().toISOString()
    const syncKey = { source_identifier: company.source_identifier, ats_provider: company.ats_provider }
    if (!adapter) {
      const health = computeSourceHealth({ enabled: company.enabled, hasAttempted: true, hasError: true, hasEverSucceeded: false, lastJobCount: 0 })
      await sync.updateOne(
        syncKey,
        {
          $set: { company: company.company, last_attempted_sync: now, last_error: `no adapter registered for "${company.ingestion_adapter}"`, health, response_time_ms: 0, updated_at: now },
          $setOnInsert: { created_at: now },
        },
        { upsert: true }
      )
      return { company: company.company, ok: false, error: 'no_adapter' }
    }
    const startedAt = Date.now()
    try {
      const jobs = await adapter.fetchJobs({
        sourceIdentifier: company.source_identifier,
        companyName: company.company,
        careersUrl: company.careers_url,
        domain: company.domain,
        // Full registry record, additive-only -- greenhouse/lever/ashby
        // ignore it; workday needs the extra tenant/wd_shard/site_name
        // fields a single sourceIdentifier string can't carry (Directive
        // #2 Step 3).
        company,
      })
      const responseTimeMs = Date.now() - startedAt
      const col = await jobsCol()
      // Sept 2026 fix: bulkWrite instead of a sequential per-job findOne +
      // updateOne loop. Root cause of a real production 502 at ~183s (after
      // the earlier cross-company concurrency fix removed the sum-of-13-
      // companies bottleneck): a single company can return hundreds of
      // jobs -- live-confirmed this round: OpenAI 796, Stripe 634, Palantir
      // 311, Coinbase 218, Ramp 145, Notion 127, Pinterest 184, Robinhood
      // 125, Vanta 105, Asana 103, Airbnb 164, Dropbox 41, Linear 30 (2,983
      // total) -- and 2 sequential Mongo round-trips per job compounds fast
      // even at optimistic per-round-trip latency; that per-company cost was
      // always there, just masked by the far larger sequential-companies
      // cost before that fix.
      //
      // first_seen_at moves into $setOnInsert (set-once-ever, exactly like
      // created_at already was) instead of being computed from a prior
      // findOne -- MongoDB's own upsert semantics already give "preserve if
      // the doc exists, set it if new" for free, atomically, with zero
      // reads. (This also removes a pre-existing read-then-write race: two
      // overlapping runs of the same company could previously both read
      // "no existing doc" and both set first_seen_at from their own run.)
      // $set and $setOnInsert must never target the same field in one
      // operation, so first_seen_at is stripped from the job spread before
      // it goes into $set.
      const ops = jobs.map(job => {
        const key = canonicalDedupKey(job)
        const jobFields = { ...job }
        delete jobFields.first_seen_at
        return {
          updateOne: {
            filter: { dedup_key: key },
            update: {
              $set: { ...jobFields, dedup_key: key, last_seen_at: job.last_verified_at, status: 'active' },
              $setOnInsert: { created_at: now, first_seen_at: job.last_verified_at },
            },
            upsert: true,
          },
        }
      })
      // Chunked defensively -- realistic board sizes are in the hundreds
      // (largest seen live: ~800), well under one chunk, but this keeps any
      // single bulkWrite call's payload bounded regardless of registry growth.
      const CHUNK_SIZE = 500
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const chunk = ops.slice(i, i + CHUNK_SIZE)
        if (chunk.length) await col.bulkWrite(chunk, { ordered: false })
      }
      const upserts = jobs.length
      const health = computeSourceHealth({ enabled: company.enabled, hasAttempted: true, hasError: false, hasEverSucceeded: true, lastJobCount: upserts })
      await sync.updateOne(
        syncKey,
        {
          $set: { company: company.company, last_successful_sync: now, last_attempted_sync: now, last_error: null, job_count: upserts, response_time_ms: responseTimeMs, health, updated_at: now },
          $setOnInsert: { created_at: now },
        },
        { upsert: true }
      )
      return { company: company.company, ok: true, job_count: upserts, response_time_ms: responseTimeMs }
    } catch (e) {
      const responseTimeMs = Date.now() - startedAt
      // One extra read, ONLY on the failure path of ONE company (never
      // per-job, never on the success path) -- needed to tell "this source
      // has regressed" (warning) apart from "this source has never once
      // worked" (failed). Negligible cost, real operational signal.
      const prior = await sync.findOne(syncKey)
      const health = computeSourceHealth({ enabled: company.enabled, hasAttempted: true, hasError: true, hasEverSucceeded: !!prior?.last_successful_sync, lastJobCount: 0 })
      await sync.updateOne(
        syncKey,
        {
          $set: { company: company.company, last_attempted_sync: now, last_error: e?.message || 'unknown error', response_time_ms: responseTimeMs, health, updated_at: now },
          $setOnInsert: { created_at: now },
        },
        { upsert: true }
      )
      return { company: company.company, ok: false, error: e?.message || 'unknown error', response_time_ms: responseTimeMs }
    }
  },

  /** Marks any ingested job not re-seen within STALE_AFTER_MS as 'stale' so
   * it stops surfacing in new searches without being deleted outright. */
  async markStaleJobs() {
    const col = await jobsCol()
    const cutoff = new Date(Date.now() - STALE_AFTER_MS).toISOString()
    const r = await col.updateMany({ status: 'active', last_seen_at: { $lt: cutoff } }, { $set: { status: 'stale' } })
    return r.modifiedCount || 0
  },

  /** Read path used by jobs.service.js at search time — a plain Mongo read
   * against already-ingested data, never a live fetch, so a user search
   * never waits on (or fails because of) a company's ATS being slow/down. */
  async getActiveJobs({ location = '', country = null } = {}) {
    const col = await jobsCol()
    const docs = await col.find({ status: 'active' }).limit(1000).toArray()
    let jobs = docs.map(({ _id, dedup_key, created_at, ...rest }) => rest)
    // Same lightweight free-text location narrowing the frontend already
    // applies via `filters.location` for aggregator results (jobs.service.js
    // applyFilters) — kept intentionally simple and honest: a substring
    // match against the job's own location string, never a guess.
    if (location) {
      const q = location.toLowerCase()
      jobs = jobs.filter(j => String(j.location || '').toLowerCase().includes(q) || j.workplace_type === 'remote')
    }
    return jobs
  },

  /** Honest coverage summary for Part 5/9/13 reporting and the
   * GET /jobs/sources/coverage endpoint — computed from real sync state,
   * never from the registry's static claims alone. */
  async coverageReport() {
    const registry = loadRegistry().companies
    const sync = await syncCol()
    const syncDocs = await sync.find({}).toArray()
    const syncByKey = new Map(syncDocs.map(d => [`${d.ats_provider}:${d.source_identifier}`, d]))
    const items = registry.map(c => {
      const s = syncByKey.get(`${c.ats_provider}:${c.source_identifier}`)
      // Recomputed here (not just read off the stored doc) so a company
      // whose `enabled` flag changed in registry.json since its last
      // ingestion run always reports a health value consistent with the
      // CURRENT registry, not a stale one baked in at sync time.
      const health = computeSourceHealth({
        enabled: c.enabled,
        hasAttempted: !!s?.last_attempted_sync,
        hasError: !!s?.last_error,
        hasEverSucceeded: !!s?.last_successful_sync,
        lastJobCount: s?.job_count || 0,
      })
      return {
        company: c.company,
        ats_provider: c.ats_provider,
        source_type: c.source_type,
        country: c.country || null,
        industry: c.industry || null,
        fortune500_verified: !!c.fortune500?.verified,
        startup: !!c.startup,
        enabled: c.enabled,
        health,
        last_successful_sync: s?.last_successful_sync || null,
        last_attempted_sync: s?.last_attempted_sync || null,
        last_error: s?.last_error || null,
        job_count: s?.job_count || 0,
        response_time_ms: s?.response_time_ms ?? null,
      }
    })
    const everSynced = items.filter(i => i.last_successful_sync)
    return {
      total_registry_entries: registry.length,
      ever_successfully_synced: everSynced.length,
      fortune500_verified_and_synced: items.filter(i => i.fortune500_verified && i.last_successful_sync).length,
      total_jobs_ingested: everSynced.reduce((sum, i) => sum + (i.job_count || 0), 0),
      adapters_implemented: Object.keys(ADAPTERS),
      // iCIMS is the one ATS this feature deliberately does not implement a
      // generic adapter for -- see the ADAPTERS comment above for why.
      adapters_not_implemented: ['icims', 'other_ats'],
      health_summary: {
        healthy: items.filter(i => i.health === 'healthy').length,
        warning: items.filter(i => i.health === 'warning').length,
        failed: items.filter(i => i.health === 'failed').length,
        disabled: items.filter(i => i.health === 'disabled').length,
        unknown: items.filter(i => i.health === 'unknown').length,
      },
      items,
    }
    },
  }
}

export const companySourceService = createCompanySourceService()
