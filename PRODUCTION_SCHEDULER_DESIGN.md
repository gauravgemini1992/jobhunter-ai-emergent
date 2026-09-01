# Production Scheduler Design (Round 16, Phase 6)

Status: **design only. No production scheduler has been created or
pointed at anything. The existing preview scheduler
(`.github/workflows/hourly-cache-warmup.yml`) is unchanged.**

## What actually exists today, read from the real code (not assumed)

- `services/cron/cache-warmup.service.js`: for ~10 curated popular
  queries, calls `jobsService.search({ ..., forceRefresh: true })` once an
  hour, with a 200ms breathing gap between queries specifically to avoid
  hammering third-party provider quotas.
- `jobsService.search()` → `services/jobs/providers/registry.js`'s
  `ProviderRegistry.searchAll()`: fans out to up to 9 external job-board
  APIs (Adzuna, Arbeitnow, RemoteOK, Remotive, The Muse, USAJobs, Jobicy,
  Reed, Jooble) in parallel, each with its own 8-second timeout, tracks
  per-provider health (`ok`/`lastError`/`latencyMs`/`count`) in an
  in-memory `Map`, dedupes results by source+external ID and again by
  normalized title+company+location.
- This is a **live, on-demand aggregation layer with an hourly cache-warm
  pass**, not a persistent, continuously-ingested job database — an
  important distinction from what Phase 7's future architecture (direct
  ATS/career-site ingestion) will actually add.
- The only scheduled trigger that exists is
  `.github/workflows/hourly-cache-warmup.yml`, proven live against the
  Render preview since Round 11/13.

## What Round 16 asked to design, without building it

The independent production scheduler needs to eventually cover five
things — this section designs each as an extension of the *existing,
proven* mechanism, not a new platform:

### 1. Hourly job refresh (already built, needs only repointing)

`hourly-cache-warmup.yml`, duplicated with a new secret name (e.g.
`PROD_CRON_SECRET`, never reusing `PREVIEW_CRON_SECRET` or whatever
production's current cron secret is) and the production validation
service's URL. No code change — this is purely a config/secret change,
deferred until after the Render service exists and is validated (building
a scheduler pointed at a not-yet-validated target is premature).

### 2. Cache warming (already built — `cache-warmup.service.js`)

Nothing to design; already covers this. Worth noting for capacity
planning: the curated query list is intentionally small (10 entries) "to
avoid hammering provider quotas" per its own header comment — if Phase 7's
future ingestion work adds meaningfully more query volume, this same
quota-awareness principle should carry forward, not be abandoned for
convenience.

### 3. Stale-job cleanup — not yet built, smallest viable design

No stale-data cleanup mechanism exists today because there's no
persistently-stored job inventory to go stale — the current architecture
re-fetches from providers on every cache-warm cycle rather than storing
and aging out old listings. This becomes a real requirement only once
Phase 7's direct-ingestion architecture introduces a persistent
`ingested_jobs`-type collection (see `JOB_INGESTION_ARCHITECTURE.md`).
When that exists, the smallest viable design is a `freshness_timestamp`
field per job document (already planned in Phase 7's schema) plus a
periodic query marking/removing documents older than a defined window
(e.g. 14 days without being re-seen in a refresh pass) — a single
scheduled job, not a new service, added to the same GitHub Actions
workflow pattern already proven.

### 4. Failed-provider retry — partially built, gap identified honestly

`registry.js`'s `withTimeout()` already handles a single provider's
failure gracefully (times out, records the failure in the health map,
continues with whatever providers succeeded) — but there is **no retry
of a failed provider within the same run**, and **no cross-run backoff**
(a provider that's down stays queried every single hourly cycle at full
frequency, wasting quota/time on a provider that's currently failing).
Smallest viable addition, sized to the actual problem: track consecutive
failure count per provider (already have a `health` Map — extend it with
a `consecutiveFailures` counter), and skip a provider for N cycles after
it's failed M times in a row (a few added lines in `registry.js`, not new
infrastructure). Not built this round, per the standing instruction not
to start product/ingestion work — documented here as the next round's
smallest correct step.

### 5. Monitoring — not yet built, folds into `PRODUCTION_OBSERVABILITY_PLAN.md`

`registry.list()` already exposes per-provider health as a queryable
method — this just needs a thin admin-route wrapper (consistent with the
existing `/admin/security-audit`/`/admin/beta-readiness` pattern) to
become genuinely observable rather than only visible in logs. See the
observability plan for the full design.

## What this design deliberately does not do

Does not introduce Redis, a message queue, a dedicated worker service, or
any hosted scheduler product. Every enhancement above is a small,
targeted addition to the existing GitHub Actions workflow and the
existing `ProviderRegistry`/`CacheWarmupService` classes — consistent with
every prior round's "don't introduce unnecessary infrastructure" finding,
and directly responsive to Round 16's own instruction not to pretend
ingestion is already implemented while still giving a concrete, buildable
next step.
