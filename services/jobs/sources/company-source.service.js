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
import { mapWithConcurrencyLimit, mapWithHeavyLane, resolveHeavyLaneLimit } from './concurrency.js'
import { createHttpStats, interleavedOrder, hostGroupOfCompany, DeadlineExceededError } from './http-retry.js'
import { createMemoryGuard, readMemoryMb, startPeakSampler, heapSizeLimitMb } from './memory-guard.js'
import { startGcWatch, runPostPullGc, heapPicture } from './memory-report.js' // Nov 2026 (push40): the clean-up after a pull and the `ingestion heap` line
import { jobContentHash, approxJobBytes } from './job-fingerprint.js'
import { createJobSearchIndex, resolveSearchIndexConfig } from './job-search-index.js'
import { resolveRankingMode } from '../search-helpers.js'
import { makeLocationMatcher, placeCountryCodes } from '../place-match.js' // Release 23: the place test, for the fallback read (the index imports it too)
import { classifyIngestedJob, insideWindowFilter, resolveMaxAgeDays, windowCutoffIso, withHonestPostedDate } from './job-age-policy.js'
// Nov 2026: only India, Australia, the UK and the UAE for now. A role outside those places is treated like a role older than the window:
// counted, not stored, not refreshed. The rule and its reasons are at the top of job-region-policy.js.
import { resolveRegionConfig, jobRegionVerdict, regionMemoSizes } from './job-region-policy.js'
import { createDroppedRoleCache } from './region-dropped-cache.js' // roles dropped after their detail call are not fetched again for 24 hours
import { createOldRoleCache, resolveOldRoleMemorySwitch } from './old-role-cache.js' // Release 29: roles found older than the window are not fetched again for a week (COMPANY_SOURCE_OLD_ROLE_MEMORY=off turns it off)
import { BACKSTOP_STALE_AFTER_MS, shouldCloseForCompany, closureFilter } from './closure-rule.js'
import { createDetailBudget, resolveRunLimits } from './listing-window.js'
import { resolveWorkdayScopeSwitch } from './workday-region-scope.js' // Release 25: COMPANY_SOURCE_WORKDAY_SCOPE (on unless off)
import { overdueFirstOrder, resolveOverdueAfterMs, resolveCheapFirst, resolveUrgentAfterMs, loadLastAttempts, syncKeyOfCompany } from './run-order.js'

// Release 16 (Nov 2026): two rules decide that a role is no longer shown, and both live in their own
// small files so they can be tested without a database --
//   * job-age-policy.js: only roles posted in the last JOB_MAX_AGE_DAYS (default 60) are kept at all
//     (ingestOne() does not store older ones; search hides them the moment they age out; the retention
//     sweep deletes them);
//   * closure-rule.js: a role that has left its company's careers page is closed right after the second
//     successful pull that no longer lists it (per company, in ingestOne()). markStaleJobs() below is only
//     the global backstop for companies that are not being pulled at all: a role not re-confirmed by ANY
//     pull for 48 hours (it was 26 h while the pull was hourly) is marked 'stale' rather than deleted
//     outright -- deleting could destroy a job a user has already favorited/applied to; 'stale' just stops
//     it from appearing in new search results (see getActiveJobs below), and the retention sweep removes
//     stale rows two days later.
const STALE_AFTER_MS = BACKSTOP_STALE_AFTER_MS

// Sept 2026 Emergent-shutdown-readiness-audit fix: bound how many companies'
// ingestOne() calls (fetch + JSON parse + Mongo bulkWrite + sync-state
// update) run AT ONCE. Live production evidence (Render logs on
// notcookedjobs-production-company-ingestion, every hourly run from
// 2026-09-13T07:01Z through the run immediately before that fix): 100% of
// runs failing with HTTP_STATUS:502 after ~50-60s server response time,
// starting almost exactly one cron tick after commit d4188d8 expanded the
// registry from 13 to 66 companies. Root cause: `ingestAll()` previously
// dispatched all 66 `ingestOne()` calls at once with zero cap; a worker pool
// (mapWithConcurrencyLimit, services/jobs/sources/concurrency.js) now caps
// how many companies are mid-flight. Env-overridable so it can be tuned
// without a code change.
//
// Oct 2026 production-OOM fix -- default lowered 8 -> 4, and bounded one level
// further down (per-job detail calls, see concurrency.js). That Sept fix
// stopped the 502s but NOT the memory problem behind them.
//
// LIVE EVIDENCE (Render events + metrics, notcookedjobs-production, 512MiB
// instance, limit 536870900 B): the web process was OOM-killed ("server_failed",
// oomKilled) five times in 19 hours on 7-8 Oct -- 16:01, 19:01, 00:01, 03:01
// and 11:01 UTC -- always at :01 past the hour, i.e. the moment the hourly
// ingestion run starts. Between kills, memory only ever moved UP, one step per
// run, and never came back down: 124MiB right after the 03:01 restart ->
// 307MiB after the 04:00 run -> 350MiB after the 05:00 run -> 389MiB after the
// 07:00 run -> 405MiB at 11:00 (107MiB of headroom left) -> the 11:00 run
// peaked above 512MiB and the kernel killed the process, taking every
// in-flight user request with it.
//
// WHAT IT IS NOT: a JS-object leak, and not "no heap cap". Node 22 sizes its
// default V8 heap from the cgroup limit (measured: 259MiB on a 512MiB
// container), so the heap is already bounded -- and in the offline
// reproduction below, heapUsed after a forced GC was ~120MiB (of which ~100MiB
// is the ballast standing in for Next.js) while RSS was 313-454MiB. The growth
// is native / external memory -- TLS sockets, gzip inflate state, BSON
// buffers, buffered response bodies, glibc malloc arenas -- that the allocator
// keeps after the work is done ("sticky" RSS), driven by how many requests are
// in flight at the same moment.
//
// WHERE THE REQUESTS CAME FROM: 30 of the 66 registry companies are Workday or
// SmartRecruiters, which fire one detail request per job -- up to 100 at once
// per company, x8 companies at once (the old default) = up to ~800 sockets and
// response bodies live simultaneously. Greenhouse boards fetched with
// `?content=true` are multi-MB (Carvana ~1,800 jobs) and every job was also
// copied into an `ops` array for the whole board before the first write.
//
// HOW THE FIX WAS MEASURED (no production access to a profiler, so it was
// reproduced offline): synthetic 66-company / 10,628-job load with the real
// registry and payload sizes, served over TLS with gzip, pinned to one CPU,
// inside a mount-namespace-emulated 512MiB cgroup with Node's own default
// 259MiB heap (so process.constrainedMemory() reports 512MiB and this guard is
// live), 100MiB of ballast standing in for Next.js itself, four consecutive
// runs. Peak / resting RSS in MiB:
//     before (8 companies x 100 details, no chunking)   400-500 / 363-454
//     restructured only (chunked writes, same fan-out)  453-485 / 399-443
//     4 companies x 100 details                         394-424 / 350-388
//     8 companies x 20 details                          377-393 / 322-342
//     4 companies x 20 details                          374-381 / 321-337
//     + MALLOC_ARENA_MAX=2                              338-365 / 296-323
//     shipped config incl. memory guard                 349-359 / 301-319
// i.e. peak dropped ~20% and, more importantly, resting RSS stopped ratcheting
// (to ~300MiB instead of 450+). With 150MiB of ballast the guard serialized the
// run up to 5x and peak stayed 356-377. Absolute numbers on Render will differ
// -- the first deploy's `memory` log line (see ingestAll) is the real
// measurement. Detail concurrency 20 vs 10 was ~25% faster with no measurable
// peak difference, so 20 is the default (concurrency.js).
const COMPANY_SOURCE_INGEST_CONCURRENCY = Number(process.env.COMPANY_SOURCE_INGEST_CONCURRENCY) || 4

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

/** The `source` value of a company whose adapter pages the list and skips roles we already store (Workday,
 * SmartRecruiters), or null for every other adapter. */
function listAwareSourceOf(company) {
  const adapter = ADAPTERS[company.ingestion_adapter]
  return adapter?.supportsKnownJobs === true && typeof adapter.sourceKey === 'function'
    ? adapter.sourceKey({ company, sourceIdentifier: company.source_identifier })
    : null
}

/** Release 25: what became of a Workday board's country filter (meta.scope of the adapter), in the short form the run result carries:
 * { mode: 'country' | 'locations', ids, total, of } = the offered countries were asked for (ids ticked; the filtered list held `total` of the board's `of` roles),
 * { mode: 'empty', of } = every country the board lists is foreign (one request, nothing stored), { off: reason } = the filter was not used, the whole board was paged. */
export function scopeSummary(scope) {
  if (!scope || typeof scope !== 'object') return undefined
  if (scope.applied !== true) return { off: String(scope.reason || 'unknown') }
  if (scope.empty === true) return { mode: 'empty', of: scope.unscoped_total ?? null }
  return { mode: scope.mode, ids: scope.ids ?? null, total: scope.scoped_total ?? null, of: scope.unscoped_total ?? null }
}

/** Release 25: the run-level tally of scopeSummary()s: how many boards were asked for the offered countries only, how many hold none of ours, how many were paged
 * in full and why (the normal reasons are no_gain, too_many_ids and, in a run that reaches its deadline, scope_deadline, with scoped_total_low or scope_not_applied now and then
 * when a board changes between the facet counts and the filtered request; anything else is worth a look, see ops/runbook.md 5g). */
export function tallyScope(results, enabled) {
  const summaries = results.map(r => r?.scope).filter(Boolean)
  const reasons = {}
  let applied = 0
  let empty = 0
  let listed = 0
  let of = 0
  for (const s of summaries) {
    if (s.off) { reasons[s.off] = (reasons[s.off] || 0) + 1; continue }
    if (s.mode === 'empty') { empty++; continue }
    applied++
    listed += Number(s.total) || 0
    of += Number(s.of) || 0
  }
  return { enabled: !!enabled, applied, empty, fallback: summaries.length - applied - empty, fallback_reasons: reasons, filtered_roles: listed, of_roles: of }
}

/** Release 30: the companies a run could not read at all, in the short form the log carries. A company the run never started (the run's deadline, the memory guard)
 * is not a failure: it keeps its health and starts first next run. `count` is every failure; `companies` holds at most `max` of them, in registry order, each with the start of its
 * error. Before this line existed, a board that began answering "tenant not found" (NXP Semiconductors on Workday, seen on 7 Nov 2026 with 33 Workday boards in the registry and
 * 32 of them read) showed only in the admin source-health report, which nobody reads at night. */
export function summarizeFailures(results, { max = 20, maxLen = 140 } = {}) {
  const cap = Number.isInteger(max) && max > 0 ? max : 20
  const len = Number.isInteger(maxLen) && maxLen > 1 ? maxLen : 140
  const failed = (Array.isArray(results) ? results : []).filter(r => r && r.ok === false && r.skipped !== true)
  const companies = failed.slice(0, cap).map(r => {
    const flat = (typeof r.error === 'string' ? r.error : '').replace(/\s+/g, ' ').trim() || 'unknown error'
    return { company: String(r.company ?? ''), error: flat.length > len ? `${flat.slice(0, len - 1)}…` : flat }
  })
  return { count: failed.length, companies }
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

/** What an adapter hands back: a plain array of canonical jobs (every adapter before Release 17: the whole list it was
 * asked for, so the pull counts as complete) or { jobs, meta } (Release 17, the paging adapters): `meta` says which
 * roles were seen on the list without being re-fetched (seen_ids), which jobs were stored from the list alone because
 * their detail call failed (detail_failed_ids) and, above all, whether the WHOLE in-window list was seen (complete).
 * An object without `meta.complete === true` is an incomplete pull: it can store and refresh roles, never close any.
 * Exported for the tests. */
export function normalizeAdapterResult(out) {
  if (Array.isArray(out)) return { jobs: out, meta: null, listed: false }
  const meta = out && typeof out === 'object' && out.meta && typeof out.meta === 'object' ? out.meta : {}
  return { jobs: Array.isArray(out?.jobs) ? out.jobs : [], meta, listed: true }
}

// The few fields of a stored role the paging adapters compare with the list (title, location, date, whether its detail
// was read); nothing else is read (no description, no raw metadata): a stored row is ~7 KB, this is ~300 bytes.
const KNOWN_PROJECTION = { _id: 0, source: 1, source_job_id: 1, title: 1, location: 1, posted_at: 1, date_unknown: 1, detail_ok: 1 }

/** The roles we already store for each of `sources`, as Map(source -> Map(source_job_id -> row)). ONE query for the
 * whole run on purpose: `source` has no index, so a query per company would scan the whole collection 30 times.
 * Exported for the tests. */
export async function loadKnownBySource(col, sources) {
  const bySource = new Map(sources.map(source => [source, new Map()]))
  if (!sources.length) return bySource
  const rows = await col.find({ source: { $in: sources } }, { projection: KNOWN_PROJECTION }).toArray()
  for (const r of rows) bySource.get(r.source)?.set(String(r.source_job_id), r)
  return bySource
}

/** What every company of ONE run shares (Release 17): the limits, the time left, the detail budget, the storage guard
 * and (filled in by ingestAll) the roles we already store. A company ingested on its own gets a run of one. */
function createRunContext(limits) {
  const startedAt = Date.now()
  const store = { cap: limits.storeMaxRows, rows: 0, reserved: 0, refused: 0, counted: false }
  return {
    limits,
    startedAt,
    deadlineAt: limits.runDeadlineMs > 0 ? startedAt + limits.runDeadlineMs : Infinity,
    budget: createDetailBudget(limits.globalDetailBudget),
    knownBySource: null,
    store,
    // Called by an adapter once for every NEW role it is about to fetch. false at the storage cap: that role is not added.
    canAddNew() {
      if (!store.cap) return true
      if (store.rows + store.reserved >= store.cap) { store.refused++; return false }
      store.reserved++
      return true
    },
  }
}

/** How full the store is: counted once per run. A failed count switches the guard off for the run (it must never stop an ingestion). */
async function ensureStoreCount(run, col) {
  const store = run.store
  if (store.counted || !store.cap) return
  store.counted = true
  try { store.rows = typeof col.estimatedDocumentCount === 'function' ? await col.estimatedDocumentCount() : await col.countDocuments({}) } catch { store.cap = 0 }
}

// Where the start of the company queue moves to from one run to the next, so that when the shared detail budget or the
// run deadline stops a run, it is not always the same companies at the back of the queue that go without.
const ROTATE_SLOT_MS = 3 * 60 * 60 * 1000
const ROTATE_STRIDE = 7

/** Release 16: what must change on the STORED row of a role the ATS gave no date for, so that it looks
 * like a row this release would have written: date_unknown true, and posted_at (only a placeholder, never
 * shown) equal to first_seen_at. Returns the fields to $set, or null when the row is already right, is not
 * known (no stored copy was read), or already holds a REAL date written by this release
 * (date_unknown === false), which a later undated pull must never overwrite. Exported for the tests. */
export function undatedFix(stored) {
  if (!stored || stored.date_unknown === false) return null
  const first = stored.first_seen_at
  if (stored.date_unknown === true) return first && stored.posted_at !== first ? { posted_at: first } : null
  return first ? { date_unknown: true, posted_at: first } : { date_unknown: true }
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
//
// Oct 2026: also takes an injectable `memoryGuard` factory (and `log`) so
// tests/jobs/company-source-memory-guard.mjs can drive the memory guard
// deterministically; production uses the defaults.
//
// `changeOnlyWrites` is the kill switch for the Oct 2026 bandwidth fix (see
// job-fingerprint.js): set COMPANY_SOURCE_CHANGE_ONLY_WRITES=0 on the web
// service to go back to upserting every job in full on every run (the
// pre-fix behaviour) without a code revert. Stored documents keep carrying
// their content_hash either way, so turning it back on needs no migration.
//
// Oct 2026 job-search coverage fix: `searchIndexOptions` tunes (or, in tests,
// fakes the clock of) the in-process search index behind searchActiveJobs() --
// see job-search-index.js. Production passes nothing: the defaults come from
// JOB_SEARCH_INDEX / JOB_SEARCH_INDEX_TTL_MS / JOB_SEARCH_DIRECT_LIMIT /
// JOB_SEARCH_INDEX_MAX_ROWS (JOB_SEARCH_INDEX=off is the kill switch).
//
// Release 16: `maxAgeDays` pins the "keep only roles posted in the last N days" window (tests);
// production passes nothing and the window is JOB_MAX_AGE_DAYS (default 60), read again on every call so
// the setting takes effect without a restart of anything but the env var. `windowNow` is the clock the
// READ side (getActiveJobs, the search index) judges that window against (tests pin it; ingestion always
// uses the real clock, because the adapters stamp the real time into every role).
//
// Release 17: `overdueAfterMs` pins how long after its last attempt a company counts as overdue and starts
// first in the next run (run-order.js; 0 = off). Production passes nothing: the default is one and a half
// pull intervals, COMPANY_SOURCE_OVERDUE_FIRST=off switches the rule off.
export function createCompanySourceService({
  getDb = realGetDb,
  createGuard = createMemoryGuard,
  log = console.log,
  changeOnlyWrites = process.env.COMPANY_SOURCE_CHANGE_ONLY_WRITES !== '0',
  searchIndexOptions = {},
  maxAgeDays = undefined,
  windowNow = Date.now,
  overdueAfterMs = undefined,
  regionConfig = undefined, // Nov 2026: tests pass one; production passes nothing and the rule follows JOB_REGIONS (default IN, AU, GB, AE)
  regionDroppedOptions = {}, // Nov 2026: { ttlMs, max, now } of the memory of dropped roles (tests move its clock); production uses 24 h and 20,000 roles
  oldRoleOptions = {}, // Release 29: { ttlMs, max, now } of the memory of roles older than the window (tests move its clock); production uses 7 days and 20,000 roles
} = {}) {
  async function jobsCol() { return (await getDb()).collection(COLLECTIONS.INGESTED_COMPANY_JOBS) }
  async function syncCol() { return (await getDb()).collection(COLLECTIONS.COMPANY_SOURCE_SYNC_STATE) }
  const windowDays = () => maxAgeDays ?? resolveMaxAgeDays()
  const regionRule = () => regionConfig ?? resolveRegionConfig()
  // Nov 2026: roles the region rule dropped AFTER their detail call (a list entry like "2 Locations" cannot be judged, so the adapter fetched the
  // role and only then did the service see its real place). Never stored, so without this memory the next pull would fetch the same roles
  // again, every hour, and spend the detail budgets on them. See region-dropped-cache.js. Held in the memory of this process only.
  const droppedRoles = createDroppedRoleCache(regionDroppedOptions)
  // Release 29: the same idea for the roles that are older than the window. A paging adapter pays a detail call to learn a role's real date; an older role is
  // never stored, so without this memory the next pull (and the one after, every hour) would pay for it again. The Workday adapter writes what it learns (also
  // from its spot-check pages, whose roles never come back as jobs) and reads it before each detail call; this service only owns the memory and hands each
  // company its own view of it. See old-role-cache.js (held in this process only).
  const oldRoles = createOldRoleCache(oldRoleOptions)

  // Read-only, in-process, built lazily on the first search (nothing is read at construction).
  // regionOk: a stored role outside the regions is never indexed, so it leaves the search results at once (before the ingestion has closed and
  // deleted it); evaluated each time the index loads, so a change of JOB_REGIONS takes effect at the next reload.
  const searchIndex = createJobSearchIndex({ getCollection: jobsCol, log, now: windowNow, windowDays, regionOk: job => jobRegionVerdict(job, regionRule()).keep, ...resolveSearchIndexConfig(), ...searchIndexOptions })
  // Release 23: the refined place test (JOB_SEARCH_RANKING=legacy switches it off, here and in the index) -- also used by the fallback read below.
  const refinedPlaces = searchIndexOptions.ranking === 'refined'
  // Nov 2026 (push40): how many entries the in-process memories hold, for the `ingestion heap` line (read-only; each read is guarded on its own so one that fails never hides the rest).
  const cacheSizes = () => {
    const out = {}
    try { out.old_roles = oldRoles.size } catch { /* ignore */ }
    try { out.dropped_roles = droppedRoles.size } catch { /* ignore */ }
    try { const s = searchIndex.stats(); out.search_index_rows = s.rows; out.search_index_mb = Math.round((s.approxBytes || 0) / (1024 * 1024) * 10) / 10 } catch { /* ignore */ }
    try { Object.assign(out, regionMemoSizes()) } catch { /* ignore */ }
    return out
  }

  return {
  searchIndex,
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
   * position, just bounded in how many companies are mid-flight at once.
   *
   * Oct 2026 production-OOM fix: every run now
   *  (1) asks a memory guard for a slot before starting each company. Below the
   *      soft ceiling (70% of the container limit) companies run up to the
   *      concurrency cap as before; between the soft and hard ceilings (70-88%)
   *      they are admitted ONE AT A TIME (the run slows down but keeps making
   *      progress); and if the process is still above the hard ceiling with
   *      nothing of this run in flight, the rest of the run is SKIPPED
   *      (ok:false, skipped:true, reported, retried next hour) instead of
   *      letting the kernel OOM-kill the whole web server mid-request;
   *  (2) returns a `memory` block (container limit, guard ceilings, V8 heap
   *      limit, before/after/peak rss, how often the guard throttled or
   *      skipped) and prints it, so the cron's own log shows exactly how close
   *      each run came -- see memory-guard.js; and
   *  (3) writes only what changed: a `writes` block says how many jobs were
   *      sent to Atlas in full vs. only touched, and roughly how many MB went
   *      over the wire -- see job-fingerprint.js. */
  async ingestAll() {
    const companies = loadRegistry().companies.filter(c => c.enabled)
    // Release 17: what the whole run shares -- the limits (env, read again on every run), the clock it must finish by,
    // the detail-call budget, the storage guard and the roles we already store. See listing-window.js.
    const limits = resolveRunLimits()
    // The memory guard waits for the run's companies that are already in flight at most this long (a paging company can
    // be in flight for its whole budget, which is longer than the 60 s the guard was written for).
    // gc: null keeps the guard's own gc() call (made while it waits above its soft ceiling) OFF in production even though the server now starts with
    // --expose-gc (Dockerfile): the only collection this change adds is the one after the pull (memory-report.js).
    const guard = createGuard({ waitMs: limits.memoryWaitMs, gc: null })
    const before = readMemoryMb()
    const sampler = startPeakSampler()
    const gcWatch = startGcWatch() // Nov 2026 (push40): how many collections this pull caused and how long they paused the process
    const run = createRunContext(limits)
    try {
      const col = await jobsCol()
      const sources = [...new Set(companies.map(c => listAwareSourceOf(c)).filter(Boolean))]
      run.knownBySource = await loadKnownBySource(col, sources) // ONE query; a company that does not find its entry reads its own
      await ensureStoreCount(run, col)
    } catch { run.knownBySource = null } // never a reason not to ingest
    // Release 17: the registry lists all 15 Workday tenants in a row, so four companies in flight meant four
    // tenants of the same Workday shard hammering it together (the 429s, see http-retry.js). Companies now START
    // in an order that spreads the hosts (round-robin over Workday shard / platform); the results below are still
    // reported in registry order. The start of that order moves a few places every 3 hours (ROTATE_*), so a run that
    // is stopped by the detail budget or the deadline does not always leave the same companies for the next one.
    const spread = interleavedOrder(companies, hostGroupOfCompany)
    const shift = spread.length ? (Math.floor(windowNow() / ROTATE_SLOT_MS) * ROTATE_STRIDE) % spread.length : 0
    const rotated = shift ? [...spread.slice(shift), ...spread.slice(0, shift)] : spread
    // ...and the rotation alone cannot know who a stopped run left out. On an instance that is busy enough for the
    // memory guard or the deadline to stop every run partway, the same companies could go without again and again.
    // So the companies whose last attempt is older than one and a half pull intervals (never attempted counts as
    // oldest) go FIRST, the longest-waiting first; everyone else keeps the rotated order (run-order.js). Needs only the
    // sync state; with none, or if it cannot be read, the order is exactly the rotated one. Release 19: among the
    // overdue ones the quick boards (one request each) start before the paging ones (Workday, SmartRecruiters), which
    // can hold a worker for a minute or more: on 4 Nov the paging ones took the whole run and 129 of 140 never started.
    let order = rotated
    const afterMs = overdueAfterMs ?? resolveOverdueAfterMs()
    const cheapFirst = resolveCheapFirst()
    // ...and under that, a safety net for the paging ones: a company whose last attempt is known and older than a day goes
    // before everything (run-order.js), so short or degraded runs cannot leave them for the 48-hour backstop to close.
    const urgentAfterMs = cheapFirst ? resolveUrgentAfterMs(process.env, afterMs) : 0
    const queue = {
      overdue: 0, never_attempted: 0, urgent: 0,
      overdue_after_h: afterMs > 0 ? Math.round(afterMs / 360_000) / 10 : null,
      urgent_after_h: urgentAfterMs > 0 ? Math.round(urgentAfterMs / 360_000) / 10 : null,
      cheap_first: cheapFirst,
    }
    if (afterMs > 0) {
      try {
        const attempts = await loadLastAttempts(await syncCol())
        if (attempts.size) {
          const picked = overdueFirstOrder({
            companies, baseOrder: rotated, nowMs: Date.now(), overdueAfterMs: afterMs, urgentAfterMs, groupOf: hostGroupOfCompany,
            costOf: cheapFirst ? (c => !!listAwareSourceOf(c)) : undefined,
            avoidLast: Math.max(0, COMPANY_SOURCE_INGEST_CONCURRENCY - 1), // the others in flight while one starts
            attemptedAtMs: i => attempts.get(syncKeyOfCompany(companies[i])) ?? null,
          })
          order = picked.order
          queue.overdue = picked.overdue
          queue.never_attempted = picked.never_attempted
          queue.urgent = picked.urgent
        }
      } catch { order = rotated } // never a reason not to ingest
    }
    // A company needs a few seconds to get a first answer: past this point none is started (run_deadline).
    const startMarginMs = Math.min(5_000, Math.floor(limits.runDeadlineMs / 10))
    const pastDeadline = () => Date.now() >= run.deadlineAt - startMarginMs
    const skippedForDeadline = c => ({ company: c.company, ok: false, skipped: true, error: 'skipped_run_deadline', reason: 'run_deadline' })
    // Release 24: the registry marks its very large boards `heavy` (one answer of about 5.5 MB or more, read into memory and parsed at once,
    // up to ~110 MB of RSS each). The memory guard looks at the process only when a company STARTS, so four heavy boards started within the
    // same second were all admitted and grew together. Of the heavy ones only COMPANY_SOURCE_HEAVY_LANE (1 by default, off = no limit) are in
    // flight at a time. A heavy board that finds the lane full does not hold a worker: the free worker takes the next company that may start
    // and the heavy board goes as soon as a worker and a lane place are free (mapWithHeavyLane in concurrency.js).
    const heavyLimit = resolveHeavyLaneLimit()
    const runCompany = async (idx) => {
      const c = companies[idx]
      // No sync-state write for a skipped company (deadline or memory): it keeps its previous health/
      // last_successful_sync untouched rather than being falsely marked failed.
      if (pastDeadline()) return skippedForDeadline(c)
      const slot = await guard.admit()
      if (!slot.ok) {
        return { company: c.company, ok: false, skipped: true, error: 'skipped_memory_pressure', reason: slot.reason, rss_mb: slot.rss_mb, ceiling_mb: slot.ceiling_mb }
      }
      try {
        if (pastDeadline()) return skippedForDeadline(c) // admit() may have waited
        return await this.ingestOne(c, run)
      } finally { slot.release() }
    }
    let ranInOrder
    let heavyLane = { limit: 0, boards: 0, passed_over: 0, waited_ms: 0 }
    if (heavyLimit > 0) {
      const out = await mapWithHeavyLane(order, COMPANY_SOURCE_INGEST_CONCURRENCY,
        { laneLimit: heavyLimit, isHeavy: idx => companies[idx].heavy === true }, runCompany)
      ranInOrder = out.results
      heavyLane = { limit: heavyLimit, ...out.lane }
    } else {
      ranInOrder = await mapWithConcurrencyLimit(order, COMPANY_SOURCE_INGEST_CONCURRENCY, runCompany)
    }
    const settled = new Array(companies.length)
    ranInOrder.forEach((r, k) => { settled[order[k]] = r })
    const results = settled.map((r, i) =>
      r.status === 'fulfilled'
        ? r.value
        : { company: companies[i].company, ok: false, error: r.reason?.message || 'unknown error' }
    )
    const backstopClosed = await this.markStaleJobs()
    const peak = sampler.stop()
    const memory = {
      container_limit_mb: guard.limitMb,
      guard_soft_ceiling_mb: guard.softCeilingMb,
      guard_hard_ceiling_mb: guard.hardCeilingMb,
      heap_size_limit_mb: heapSizeLimitMb(),
      before,
      after: readMemoryMb(),
      peak_rss_mb: peak.peak_rss_mb,
      peak_heap_used_mb: peak.peak_heap_used_mb,
      throttled: guard.throttled,
      skipped_for_memory: guard.skipped,
      heavy_lane: heavyLane, // Release 24: { limit (0 = off), heavy boards handed to a worker, heavy boards passed over because the lane was full, ms they waited for their place }
    }
    // Nov 2026 (push40): ONE clean-up after the pull (a full garbage collection when the server runs with --expose-gc; COMPANY_SOURCE_POST_PULL_GC=off skips it)
    // and a picture of what the process keeps afterwards. `memory.after` above is read BEFORE the clean-up, so it stays comparable with the earlier hours. The
    // picture goes to the log as the `ingestion heap` line below, not into the response (the cron's own line is long enough already).
    let heapReport = null
    try {
      const gcDuringPull = gcWatch.stop()
      const cleanup = runPostPullGc()
      heapReport = { gc_during_pull: gcDuringPull, cleanup, ...heapPicture({ caches: cacheSizes() }) }
    } catch { /* reporting is never a reason to fail a run */ }
    // What the run actually put on the wire to Atlas (see job-fingerprint.js):
    // jobs_rewritten were new/changed and went up in full, jobs_unchanged only
    // had their last_seen/last_verified timestamps refreshed.
    const sum = key => results.reduce((n, r) => n + (r[key] || 0), 0)
    const writes = {
      jobs_total: sum('job_count'),
      jobs_rewritten: sum('jobs_rewritten'),
      jobs_unchanged: sum('jobs_unchanged'),
      approx_upload_mb: Math.round(sum('approx_upload_kb') / 1024 * 10) / 10,
    }
    // Release 16: what the age window and the closure rule did this run. jobs_total above is now "roles
    // kept (inside the window)"; jobs_on_board is what the careers pages listed before the window.
    const closureSkipped = {}
    for (const r of results) if (r.closure_skipped && r.closure_skipped !== 'first_successful_pull') closureSkipped[r.closure_skipped] = (closureSkipped[r.closure_skipped] || 0) + 1
    // Nov 2026: the region rule's share of the run: roles left out because they are in another country, and how many of those were left
    // out only because their place could not be read (a name job-region-places.js does not hold yet; samples go to the log line below).
    const regionRule_ = regionRule()
    const regionUnknownSamples = [...new Set(results.flatMap(r => r.region_unknown_samples || []))].slice(0, 10)
    const roles = {
      window_days: windowDays(),
      region: regionRule_.enabled ? regionRule_.regions.join(',') : 'off',
      jobs_on_board: sum('jobs_on_board'),
      jobs_skipped_too_old: sum('jobs_skipped_too_old'),
      jobs_skipped_out_of_region: sum('jobs_skipped_out_of_region'),
      jobs_region_unknown: sum('jobs_region_unknown'),
      jobs_undated: sum('jobs_undated'),
      jobs_closed: sum('jobs_closed'),
      backstop_closed: backstopClosed,
      closure_errors: results.filter(r => r.closure_error).length,
      closure_skipped: closureSkipped,
    }
    // Release 17: how gently and how reliably the employers' APIs were asked (http-retry.js). rate_limited counts
    // every HTTP 429 seen; retries are the extra attempts made because of 429/5xx/timeouts.
    const limited = results.filter(r => r.rate_limited).sort((a, b) => b.rate_limited - a.rate_limited)
    const http = {
      retries: sum('retries'),
      rate_limited: sum('rate_limited'),
      backoff_ms: sum('backoff_ms'),
      companies_rate_limited: limited.length,
      top_rate_limited: limited.slice(0, 5).map(r => ({ company: r.company, rate_limited: r.rate_limited })),
    }
    // Release 17: how the paging adapters (Workday, SmartRecruiters) did. A company is "partial" when its pull did not
    // see the whole in-window list (detail budget, deadline, 429 give-up, listing ceiling): it stored and refreshed
    // what it reached, closed nothing, and the next run carries on (known roles cost no detail call).
    const listedRuns = results.filter(r => r.ok && r.listings !== undefined)
    const partialReasons = {}
    for (const r of listedRuns) if (r.partial) partialReasons[r.partial] = (partialReasons[r.partial] || 0) + 1
    const paging = {
      companies: listedRuns.length,
      complete: listedRuns.filter(r => !r.partial).length,
      partial: listedRuns.filter(r => r.partial).length,
      partial_reasons: partialReasons,
      stopped_early: listedRuns.filter(r => r.stopped_early).length,
      list_pages: sum('list_pages'),
      details_fetched: sum('details_fetched'),
      details_skipped: sum('details_skipped'),
      details_old_skipped: sum('details_old_skipped'), // Release 29: detail calls NOT paid because an earlier pull had found the role older than the window
      details_deferred: sum('details_deferred'),
      detail_budget: { limit: limits.globalDetailBudget, used: run.budget.used },
      run_deadline: { limit_ms: limits.runDeadlineMs, elapsed_ms: Date.now() - run.startedAt, skipped_companies: results.filter(r => r.error === 'skipped_run_deadline').length },
      store: { rows: run.store.rows, cap: run.store.cap, new_roles_refused: sum('refused_storage_cap') },
      scope: tallyScope(listedRuns, resolveWorkdayScopeSwitch()), // Release 25: the Workday country filter (workday-region-scope.js)
    }
    const failures = summarizeFailures(results) // Release 30: the companies that could not be read at all (not the ones the run never started)
    // Greppable lines in the web service's own logs as well as in the response
    // body the cron job prints (the memory line says so if the guard had to act).
    try {
      const note = guard.skipped ? ` -- MEMORY GUARD SKIPPED ${guard.skipped} COMPANIES`
        : guard.throttled ? ` -- memory guard serialized the run ${guard.throttled}x` : ''
      log(`[company-source] ingestion memory ${JSON.stringify(memory)}${note}`)
      log(`[company-source] ingestion writes ${JSON.stringify(writes)}`)
      log(`[company-source] ingestion roles ${JSON.stringify(roles)}${roles.closure_errors ? ` -- ${roles.closure_errors} CLOSURE ERRORS (roles kept; see companies[].closure_error)` : ''}`)
      if (roles.jobs_region_unknown > 0) {
        log(`[company-source] ingestion region: ${roles.jobs_region_unknown} roles were left out because their place could not be read; examples: ${JSON.stringify(regionUnknownSamples)} -- add the names to services/jobs/sources/job-region-places.js if any of these is in ${regionRule_.label}`)
      }
      log(`[company-source] ingestion http ${JSON.stringify(http)}${http.rate_limited ? ` -- ${http.rate_limited} HTTP 429 from ${http.companies_rate_limited} companies` : ''}`)
      if (failures.count > 0) { // Release 30: which employers could not be read this run, and why (the admin source-health report holds the same reasons)
        log(`[company-source] ingestion failures ${JSON.stringify(failures)} -- ${failures.count} ${failures.count === 1 ? 'company' : 'companies'} could not be read this run${failures.count > failures.companies.length ? ` (the first ${failures.companies.length} are listed)` : ''}`)
      }
      if (queue.overdue > 0) {
        log(`[company-source] ingestion queue ${JSON.stringify(queue)} -- ${queue.overdue} companies had waited longer than ${queue.overdue_after_h} h since their last attempt (${queue.never_attempted} never) and started first${queue.cheap_first ? ', the quick boards before the paging ones' : ''}${queue.urgent ? `; ${queue.urgent} had waited longer than ${queue.urgent_after_h} h and went before everything` : ''}`)
      }
      if (paging.companies > 0 || paging.run_deadline.skipped_companies > 0) {
        const pnote = paging.run_deadline.skipped_companies ? ` -- RUN DEADLINE: ${paging.run_deadline.skipped_companies} COMPANIES NOT STARTED`
          : paging.partial ? ` -- ${paging.partial} of ${paging.companies} companies partial (they carry on next run)` : ''
        log(`[company-source] ingestion paging ${JSON.stringify(paging)}${pnote}`)
      }
      if (paging.scope.applied + paging.scope.empty + paging.scope.fallback > 0) {
        const s = paging.scope
        log(`[company-source] ingestion scope ${JSON.stringify(s)} -- ${s.applied} Workday boards asked for the offered countries only (${s.filtered_roles} of their ${s.of_roles} roles), ${s.empty} hold none of ours, ${s.fallback} paged in full`)
      }
      if (paging.store.new_roles_refused > 0) {
        log(`[company-source] STORAGE CAP REACHED: ${paging.store.rows} stored roles, cap ${paging.store.cap} (JOB_STORE_MAX_ROWS) -- ${paging.store.new_roles_refused} new roles were NOT added this run; roles already stored are still refreshed`)
      }
      if (heapReport) log(`[company-source] ingestion heap ${JSON.stringify(heapReport)}`)
    } catch { /* logging must never fail a run */ }
    return { ran_at: new Date().toISOString(), companies: results, memory, writes, roles, http, failures, paging, queue }
  },

  async ingestOne(company, runArg = null) {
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
    // Release 17: what the polite HTTP layer did for THIS company (retries, 429s seen, time spent backing off);
    // reported in the result, success or failure, only when something happened (keeps the run log short).
    const http = createHttpStats()
    const httpFields = () => ({
      ...(http.retries ? { retries: http.retries } : {}),
      ...(http.rate_limited ? { rate_limited: http.rate_limited } : {}),
      ...(http.backoff_ms ? { backoff_ms: http.backoff_ms } : {}),
    })
    // Release 17: the limits and the clock of the run this company belongs to (ingestAll passes its own; a company
    // ingested on its own gets a run of one).
    const limits = runArg?.limits || resolveRunLimits()
    const run = runArg || createRunContext(limits)
    try {
      const days = windowDays()
      const nowMs = Date.parse(now)
      const region = regionRule() // Nov 2026: the places offered for now; read once per company so one pull judges every role by the same rule
      const oldRoleMemoryOn = resolveOldRoleMemorySwitch() // Release 29: read once per company, like the rule above (a changed variable applies at the next company)
      const col = await jobsCol()
      // Release 17: the adapters that page the whole in-window list (Workday, SmartRecruiters) are told which roles
      // of this company we already store, so a role we know and that has not changed costs no detail call (see
      // listing-window.js). Only a few fields of each stored role are read (KNOWN_PROJECTION).
      const sourceKey = listAwareSourceOf(company)
      let known = null
      let knownLookupFailed = false
      if (sourceKey) {
        known = run.knownBySource?.get(sourceKey) ?? null
        run.knownBySource?.delete(sourceKey) // this company holds its roles from here on; the rest of the run need not
        if (!known) {
          try { known = (await loadKnownBySource(col, [sourceKey])).get(sourceKey) } catch { known = new Map(); knownLookupFailed = true }
        }
        await ensureStoreCount(run, col)
      }
      const out = await adapter.fetchJobs({
        sourceIdentifier: company.source_identifier,
        companyName: company.company,
        careersUrl: company.careers_url,
        domain: company.domain,
        // Full registry record, additive-only -- greenhouse/lever/ashby
        // ignore it; workday needs the extra tenant/wd_shard/site_name
        // fields a single sourceIdentifier string can't carry (Directive
        // #2 Step 3).
        company,
        // Release 17: http = what the polite fetch layer counts for this company; deadlineAt = the earlier of the run's
        // deadline and this company's own time budget; knownJobs / budget / canAddNew are for the paging adapters (the
        // others ignore them): the roles we store, the detail calls left for the whole run, the storage guard.
        ctx: {
          http, nowMs, windowDays: days, limits, knownJobs: known, budget: run.budget, canAddNew: run.canAddNew,
          regionConfig: region, // the paging adapters skip the detail call of a role whose list entry already names another country
          regionDropped: region.enabled && sourceKey ? droppedRoles.forSource(sourceKey) : null, // ...and of a role this service dropped after its detail call in the last 24 h
          oldRoles: oldRoleMemoryOn && sourceKey ? oldRoles.forSource(sourceKey) : null, // Release 29: ...and of a role an earlier pull found older than the window (Workday reads it)
          workdayScope: resolveWorkdayScopeSwitch(), // Release 25: the Workday adapter may ask the employer's own list for the offered countries only (workday-region-scope.js); only Workday reads it
          deadlineAt: Math.min(run.deadlineAt, limits.companyBudgetMs > 0 ? startedAt + limits.companyBudgetMs : Infinity),
        },
      })
      const responseTimeMs = Date.now() - startedAt
      const { jobs, meta, listed } = normalizeAdapterResult(out)
      let seenIds = listed && Array.isArray(meta.seen_ids) ? meta.seen_ids : []
      // Nov 2026: a role we already store that the adapter saw again without re-fetching it is only "touched" (seen now). One whose STORED place
      // is outside the regions must not be touched: it is left alone so it stops being re-seen, is closed by the closure rule once two
      // complete pulls have gone by without it, and is deleted by the retention sweep (the same road an older-than-the-window role takes).
      // The adapters already skip roles whose list entry says so; this catches the ones whose list entry cannot ("2 Locations" over a stored
      // "Austin, TX"). Counted in jobsSeenOutOfRegion, and in onBoard below, because the board did list them.
      let jobsSeenOutOfRegion = 0
      if (region.enabled && seenIds.length && known) {
        const stillSeen = []
        for (const id of seenIds) {
          const stored = known.get(String(id))
          if (stored && !jobRegionVerdict({ location: stored.location }, region).keep) jobsSeenOutOfRegion++
          else stillSeen.push(id)
        }
        seenIds = stillSeen
      }
      const detailFailed = new Set(listed && Array.isArray(meta.detail_failed_ids) ? meta.detail_failed_ids : [])
      // Only a pull that saw the company's WHOLE in-window list may close anything (the closure block below). An
      // adapter that returns a plain array has always answered with the whole list it was asked for.
      const complete = !listed || meta.complete === true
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
      //
      // Oct 2026 production-OOM fix: build each chunk's ops lazily, right before
      // it is written, instead of materializing an `ops` array (a second and
      // third object copy of EVERY job on the board -- `{ ...job }` plus the
      // `$set` spread) for the whole board up front. A 1,800-job Greenhouse
      // board (Carvana) used to hold all 1,800 x 3 job-object copies, plus the
      // BSON buffers for the first write, at once; now only CHUNK_SIZE of them
      // exist at a time and the earlier chunks are garbage before the next is
      // built. Same documents, same ops, same chunk boundaries (500) -- only
      // WHEN they are constructed changes.
      //
      // Oct 2026 bandwidth fix (see job-fingerprint.js for the evidence): a job
      // that is new or whose content changed is upserted in full, exactly as
      // before, and now also carries a `content_hash`. A job whose stored hash
      // matches what this run just fetched is only "touched" -- last_seen_at,
      // last_verified_at and status are refreshed and nothing else is re-sent
      // (Release 16: an undated job's posted_at is no longer re-stamped here, see
      // "what a role with no date is stored as" below). The stored document ends
      // up identical to what a full upsert would have left, at ~150 bytes
      // instead of ~8KB per unchanged job.
      //
      // ---- Release 16 (Nov 2026): the age window, and what a role with no date is stored as ----
      // Only roles posted in the last JOB_MAX_AGE_DAYS (default 60) are stored (see job-age-policy.js):
      // an older role on the board is counted (jobs_skipped_too_old) and left alone -- not written, not
      // refreshed -- so one we already hold simply stops being re-seen, is closed by the closure rule two
      // pulls later, and is deleted by the retention sweep. A role the ATS gave NO date for used to be
      // stamped "posted now" on EVERY run, so it looked posted today for ever; it is now stored with
      // date_unknown: true, its posted_at only a placeholder (the moment we first listed it, written once
      // and never moved) and the window judged by first_seen_at.
      // The previous successful pull's bookkeeping, read BEFORE this pull overwrites it: the closure rule
      // below compares this board with that one. If it cannot be read the pull is unaffected; it just
      // closes nothing this time.
      let prior = null
      try { prior = await sync.findOne(syncKey) } catch { prior = null }
      const kept = []
      const verdicts = []
      let jobsSkippedTooOld = 0
      let jobsUndated = 0
      // ---- Nov 2026: the region rule (job-region-policy.js) ----
      // A role whose location names only places outside India, Australia, the UK and the UAE is not stored and not refreshed, exactly like an
      // older-than-the-window role. "Unplaced" ones (Remote, Anywhere, no location) are kept; a role whose place we cannot read at all
      // ("unknown") is dropped, like every name the whitelist does not hold, and shown in the log so a missing name gets added.
      let jobsSkippedOutOfRegion = 0
      let jobsRegionUnknown = 0
      const regionUnknownSamples = []
      for (const job of jobs) {
        const verdict = classifyIngestedJob(job, nowMs, days)
        if (verdict.tooOld) { jobsSkippedTooOld++; continue }
        const where = jobRegionVerdict(job, region)
        if (!where.keep) {
          jobsSkippedOutOfRegion++
          if (listed && sourceKey) droppedRoles.add(sourceKey, job.source_job_id) // a paging adapter paid a detail call for this role: do not pay it again tomorrow
          if (where.verdict === 'unknown') {
            jobsRegionUnknown++
            const text = String(job?.location ?? '').slice(0, 80)
            if (regionUnknownSamples.length < 5 && !regionUnknownSamples.includes(text)) regionUnknownSamples.push(text)
          }
          continue
        }
        if (verdict.undated) jobsUndated++
        kept.push(job)
        verdicts.push(verdict)
      }
      const toUpsertOp = (job, key, hash, verdict, was) => {
        const jobFields = { ...job }
        delete jobFields.first_seen_at
        const $set = { ...jobFields, dedup_key: key, content_hash: hash, last_seen_at: job.last_verified_at, status: 'active' }
        const $setOnInsert = { created_at: now, first_seen_at: job.last_verified_at }
        if (verdict.undated) {
          // posted_at is a placeholder here: written once (on insert, or to repair a row from before this
          // release), never re-stamped. A row that already holds a REAL date (date_unknown === false,
          // stored by this release) keeps it when a later pull happens to come back undated.
          const fix = undatedFix(was)
          delete $set.posted_at
          if (was?.date_unknown !== false) $set.date_unknown = true
          if (fix?.posted_at) $set.posted_at = fix.posted_at
          else $setOnInsert.posted_at = job.last_verified_at
        } else {
          $set.posted_at = verdict.postedIso // canonical UTC, so every stored date compares correctly as text
          $set.date_unknown = false
        }
        // Release 17: outside the content hash. false = stored from the list alone because the detail call failed, so the
        // next pull reads the detail again instead of treating this copy as known.
        if (listed) $set.detail_ok = !detailFailed.has(job.source_job_id)
        return { updateOne: { filter: { dedup_key: key }, update: { $set, $setOnInsert }, upsert: true } }
      }
      const toTouchOp = (job, key, verdict, was) => {
        const $set = { last_seen_at: job.last_verified_at, last_verified_at: job.last_verified_at, status: 'active' }
        if (verdict.undated) Object.assign($set, undatedFix(was)) // repair a row from before this release, once
        else if (was && was.posted_at !== verdict.postedIso) $set.posted_at = verdict.postedIso // same instant, canonical text, once
        if (listed && was?.detail_ok === false && !detailFailed.has(job.source_job_id)) $set.detail_ok = true // the detail was read this time and nothing in it differs
        return { updateOne: { filter: { dedup_key: key }, update: { $set } } } // no upsert: the stored hash proved it exists
      }
      // Chunked defensively -- realistic board sizes are in the hundreds
      // (largest seen live: ~1,800), but this keeps any single bulkWrite
      // call's payload bounded regardless of registry growth.
      const CHUNK_SIZE = 500
      let jobsRewritten = 0
      let jobsUnchanged = 0
      let approxUploadBytes = 0
      let hashLookupFailed = false
      for (let i = 0; i < kept.length; i += CHUNK_SIZE) {
        const slice = kept.slice(i, i + CHUNK_SIZE)
        const sliceVerdicts = verdicts.slice(i, i + CHUNK_SIZE)
        const keys = slice.map(canonicalDedupKey)
        // Stored fingerprints (and the few date fields the repair above needs) for just this chunk (one
        // read of a few KB). If the lookup fails for any reason -- or the kill switch is off -- nothing
        // is "known unchanged", so the whole chunk is upserted in full: the pre-change behaviour.
        const stored = new Map()
        if (changeOnlyWrites) {
          try {
            const existing = await col.find({ dedup_key: { $in: keys } }, { projection: { _id: 0, dedup_key: 1, content_hash: 1, date_unknown: 1, first_seen_at: 1, posted_at: 1, detail_ok: 1 } }).toArray()
            for (const d of existing) stored.set(d.dedup_key, d)
          } catch { hashLookupFailed = true }
        }
        const ops = slice.map((job, j) => {
          const hash = jobContentHash(job)
          const was = stored.get(keys[j])
          if (was?.content_hash && was.content_hash === hash) { jobsUnchanged++; return toTouchOp(job, keys[j], sliceVerdicts[j], was) }
          jobsRewritten++
          approxUploadBytes += approxJobBytes(job)
          return toUpsertOp(job, keys[j], hash, sliceVerdicts[j], was)
        })
        await col.bulkWrite(ops, { ordered: false })
      }
      // ---- Release 17: roles the adapter saw on the list and did not re-fetch (known, unchanged): only touched ----
      // The stored row already holds everything; what this pull adds is "seen now". Same fields as the touch above.
      const seenSource = sourceKey || jobs[0]?.source || null
      let jobsTouchedSeen = 0
      if (seenIds.length && seenSource) {
        const stamp = new Date().toISOString()
        for (let i = 0; i < seenIds.length; i += CHUNK_SIZE) {
          const ops = seenIds.slice(i, i + CHUNK_SIZE).map(id => ({
            updateOne: { filter: { dedup_key: canonicalDedupKey({ source: seenSource, source_job_id: id }) }, update: { $set: { last_seen_at: stamp, last_verified_at: stamp, status: 'active' } } },
          }))
          await col.bulkWrite(ops, { ordered: false })
          jobsTouchedSeen += ops.length
        }
        jobsUnchanged += jobsTouchedSeen
      }
      // ---- Release 16: close the roles that have left this company's board (see closure-rule.js) ----
      // Only after a successful pull, only this company's own roles, and never able to fail the pull: a
      // closure problem leaves roles shown a little longer (the 48 h backstop is the net), nothing worse.
      // Release 17: and only after a pull that saw the company's WHOLE in-window list (`complete`). A pull that stopped
      // early (detail budget, deadline, 429 give-up, listing ceiling) stored and refreshed what it reached; roles it did
      // not reach are not "absent". It is not counted as "a pull that did not contain the role" either: the clock the
      // closure compares with is the start of the last COMPLETE pull (last_complete_sync); sync state from before
      // Release 17 has only last_successful_sync, and every pull then was complete by definition.
      let jobsClosed = 0
      let closureSkipped = null
      let closureError = null
      const completeClock = prior && 'last_complete_sync' in prior ? prior.last_complete_sync : (prior?.last_successful_sync ?? null)
      // Nov 2026: the board's size is what the careers page LISTED, so a role skipped for being in another country still counts: the adapter reports
      // the ones it skipped before their detail call (meta.region_skipped), jobsSeenOutOfRegion holds the stored ones taken out of seenIds above, and
      // `jobs` still holds the ones dropped by the loop above. The closure rule's sanity checks (an empty pull, a sharp drop) are therefore unchanged by the region rule.
      const regionSkippedByAdapter = listed ? (Number(meta.region_skipped) || 0) : 0
      // Release 29: ...and the same for the roles the adapter did not fetch because an earlier pull found them older than the window (meta.old_from_memory). They are listed
      // roles all the same: before the memory they were fetched and dropped just above, so they counted in the board and in the too-old figure. They still do, which keeps
      // the board the same size from one pull to the next (the closure rule compares it with the last complete pull's) when the memory fills, empties (a deploy) or is switched off.
      const oldFromMemory = listed ? (Number(meta.old_from_memory) || 0) : 0
      const onBoard = listed ? jobs.length + seenIds.length + regionSkippedByAdapter + jobsSeenOutOfRegion + oldFromMemory : jobs.length // roles the pull saw on the list (a paging pull: fetched + known)
      const jobsOutOfRegion = jobsSkippedOutOfRegion + regionSkippedByAdapter + jobsSeenOutOfRegion // every listed role left out because of its country
      const previousOnBoard = prior?.complete_jobs_on_board ?? prior?.jobs_on_board ?? prior?.job_count // job_count: sync state from before Release 16
      try {
        if (!complete) closureSkipped = 'incomplete_pull'
        else {
          const decision = shouldCloseForCompany({ hasPriorSuccess: !!completeClock, fetchedCount: onBoard, previousOnBoard })
          if (!decision.close) closureSkipped = decision.reason
          else {
            const sources = [...new Set([...(sourceKey ? [sourceKey] : []), ...jobs.map(j => j.source)])]
            const r = await col.updateMany(closureFilter({ sources, before: completeClock }), { $set: { status: 'stale' } })
            jobsClosed = r?.modifiedCount || 0
          }
        }
      } catch (e) { closureError = e?.message || 'closure failed' }
      const health = computeSourceHealth({ enabled: company.enabled, hasAttempted: true, hasError: false, hasEverSucceeded: true, lastJobCount: onBoard })
      // Release 17 sync state of a paging company: when the last COMPLETE pull started and how big the board was then,
      // carried over unchanged by a partial pull (null = none yet), so that it can never be mistaken for a complete one.
      const completeFields = !listed ? {}
        : complete ? { last_complete_sync: now, complete_jobs_on_board: onBoard, last_partial_reason: null }
        : { last_complete_sync: completeClock, ...(previousOnBoard !== undefined ? { complete_jobs_on_board: previousOnBoard } : {}), last_partial_reason: meta.truncated_reason || 'incomplete' }
      await sync.updateOne(
        syncKey,
        {
          $set: {
            company: company.company, last_successful_sync: now, last_attempted_sync: now, last_error: null,
            job_count: kept.length + jobsTouchedSeen, jobs_on_board: onBoard, jobs_skipped_too_old: jobsSkippedTooOld + oldFromMemory, jobs_undated: jobsUndated,
            jobs_skipped_out_of_region: jobsOutOfRegion,
            response_time_ms: responseTimeMs, health, updated_at: now,
            ...completeFields,
          },
          $setOnInsert: { created_at: now },
        },
        { upsert: true }
      )
      return {
        company: company.company, ok: true, job_count: kept.length + jobsTouchedSeen, response_time_ms: responseTimeMs,
        jobs_on_board: onBoard, jobs_skipped_too_old: jobsSkippedTooOld + oldFromMemory, jobs_undated: jobsUndated, jobs_closed: jobsClosed,
        jobs_skipped_out_of_region: jobsOutOfRegion,
        ...(jobsRegionUnknown ? { jobs_region_unknown: jobsRegionUnknown, region_unknown_samples: regionUnknownSamples } : {}),
        jobs_rewritten: jobsRewritten, jobs_unchanged: jobsUnchanged,
        approx_upload_kb: Math.round(approxUploadBytes / 1024),
        ...(closureSkipped ? { closure_skipped: closureSkipped } : {}),
        ...(closureError ? { closure_error: closureError } : {}),
        ...(hashLookupFailed ? { hash_lookup_failed: true } : {}),
        ...(knownLookupFailed ? { known_lookup_failed: true } : {}),
        ...(listed ? {
          listings: meta.listings_seen ?? 0,
          details_fetched: meta.details_fetched ?? 0,
          details_skipped: meta.details_skipped ?? 0,
          ...(meta.details_old_skipped ? { details_old_skipped: meta.details_old_skipped } : {}), // Release 29: older than the window, remembered from an earlier pull
          ...(meta.details_deferred ? { details_deferred: meta.details_deferred } : {}),
          list_pages: meta.list_pages ?? 0,
          ...(meta.stopped_early ? { stopped_early: true } : {}),
          ...(meta.scope ? { scope: scopeSummary(meta.scope) } : {}), // Release 25: what became of the Workday country filter for this board
          ...(!complete ? { partial: meta.truncated_reason || 'incomplete' } : {}),
          ...(meta.refused_storage_cap ? { refused_storage_cap: meta.refused_storage_cap } : {}),
        } : {}),
        ...httpFields(),
      }
    } catch (e) {
      // Release 17: the RUN's time ran out before this company got a single answer: that is not evidence about the company.
      if (e instanceof DeadlineExceededError && Date.now() >= run.deadlineAt) {
        return { company: company.company, ok: false, skipped: true, error: 'skipped_run_deadline', reason: 'run_deadline', ...httpFields() }
      }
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
      return { company: company.company, ok: false, error: e?.message || 'unknown error', response_time_ms: responseTimeMs, ...httpFields() }
    }
  },

  /** The GLOBAL backstop (the normal rule is the per-company closure inside ingestOne(), see
   * closure-rule.js): marks any ingested job not re-seen by ANY pull within STALE_AFTER_MS (48 h) as 'stale'
   * so it stops surfacing in new searches without being deleted outright. It is what closes the roles of a
   * company that is not being pulled at all (removed from the registry, or failing for days). Returns how
   * many rows it closed. */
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
    // Release 16: only roles inside the age window (a role that has just aged out is hidden at once,
    // before the retention sweep gets to delete it); an undated role is shown with the date we first
    // listed it, flagged posted_date_estimated, instead of the placeholder stamp (job-age-policy.js).
    const docs = await col.find({ status: 'active', ...insideWindowFilter(windowCutoffIso(windowNow(), windowDays())) }).limit(1000).toArray()
    // Nov 2026: only the countries offered for now (job-region-policy.js). This is the fallback read; the search index applies the same test.
    const region = regionRule()
    const inRegion = region.enabled ? docs.filter(d => jobRegionVerdict(d, region).keep) : docs
    let jobs = inRegion.map(({ _id, dedup_key, created_at, content_hash, ...rest }) => withHonestPostedDate(rest))
    // Same lightweight free-text location narrowing the frontend already
    // applies via `filters.location` for aggregator results (jobs.service.js
    // applyFilters) — kept intentionally simple and honest: a substring
    // match against the job's own location string, never a guess.
    if (location && refinedPlaces) {
      // Release 23: the same place test the search index asks (place-match.js), so this fallback answers a country, a state or "London" the way the
      // index does -- a substring test finds "United Kingdom" only in a text that spells it. Remote roles still pass; the next step filters them.
      const matches = makeLocationMatcher(location, country)
      jobs = jobs.filter(j => {
        if (j.workplace_type === 'remote') return true
        const text = String(j.location || '')
        return matches(text.toLowerCase(), matches.needsCodes ? placeCountryCodes(text) : undefined)
      })
    } else if (location) {
      const q = location.toLowerCase()
      jobs = jobs.filter(j => String(j.location || '').toLowerCase().includes(q) || j.workplace_type === 'remote')
    }
    return jobs
  },

  /** Search-time read used by jobs.service.js (Oct 2026 coverage fix).
   *
   * getActiveJobs() above can only ever return the first 1,000 live jobs in
   * natural order and ignores the user's query, so ~9,300 of ~10,300 live jobs
   * could never be found. This ranks ALL live jobs against the query -- with
   * the same relevance function that fills each result's `query_relevance`
   * (search-helpers.js queryRelevance) -- over a light in-process index, then
   * returns only the top `limit` (default 500) as FULL documents, in exactly
   * the row shape getActiveJobs() returns, so toLegacySearchShape() and the
   * API response are unchanged. A blank query browses newest-first.
   *
   * Whatever the index cannot serve -- switched off (JOB_SEARCH_INDEX=off), a
   * cold start that failed, a failed hydration -- falls back to
   * getActiveJobs(), i.e. to exactly the old behaviour, rather than failing
   * the search. `country` (Release 23) is the country the person picked: it
   * settles a place name that two of the offered countries share (Perth under
   * Australia is not Perth in Scotland). See job-search-index.js for the design. */
  async searchActiveJobs({ query = '', location = '', country = null, limit } = {}) {
    if (!searchIndex.enabled) return this.getActiveJobs({ location, country })
    const docs = await searchIndex.search({ query, location, country, limit })
    if (docs === null) return this.getActiveJobs({ location, country }) // nothing to serve from (the index already logged why)
    // Same internal-field stripping (and honest posted date) as getActiveJobs(). The index has already
    // applied the age window (job-search-index.js).
    return docs.map(({ _id, dedup_key, created_at, content_hash, ...rest }) => withHonestPostedDate(rest))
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
        // What the careers page LISTED (jobs_on_board), not what survived the age window: a board whose
        // roles are all older than 60 days is a working source with nothing recent, not a failing one.
        // job_count alone for sync state written before Release 16.
        lastJobCount: s?.jobs_on_board ?? s?.job_count ?? 0,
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
        job_count: s?.job_count || 0, // roles kept (inside the age window) at the last successful pull
        jobs_on_board: s?.jobs_on_board ?? s?.job_count ?? 0, // roles the careers page listed at that pull
        jobs_skipped_too_old: s?.jobs_skipped_too_old || 0,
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

// Release 17: the app's own instance ranks searches with the refined ranking (search-helpers.js); JOB_SEARCH_RANKING=legacy switches that off
// (the old substring ranking, exactly). createCompanySourceService() itself still defaults to the old ranking, which the tests pin.
export const companySourceService = createCompanySourceService({ searchIndexOptions: { ranking: resolveRankingMode() } })
