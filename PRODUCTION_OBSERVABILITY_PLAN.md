# Production Observability Plan (Round 16, Phase 8)

Status: **design, building on real, already-working code — not a
from-scratch proposal.** Goal, stated exactly as Round 16 asked: after
cutover, answer "Is NotCookedJobs healthy?" in one place, immediately.

## What already exists and already works (confirmed by reading the code, not assumed)

- **`GET /api/health`**: public, unauthenticated, static payload
  (`service`/`engine`/`product`/`version`/`status`/`default_ai_provider`)
  — this is what Render's own `healthCheckPath` polls, and what Round 15
  confirmed is byte-identical between production and preview today.
- **`GET /admin/system/health`** (`services/admin/admin.service.js`
  `systemHealth()`): live-pings MongoDB (`db.command({ ping: 1 })`,
  reports latency and the actual `db.databaseName`), checks AI provider
  key presence (OpenAI/Gemini), checks Adzuna credential presence, checks
  Clerk key presence, reports Node process uptime and version. **This
  already answers most of "database health," "AI health," and
  "authentication health"** — not a gap, an existing asset.
- **`GET /admin/providers`** (`providers()`): job counts by source from
  the `jobs` collection (confirming a persistent job cache does exist,
  populated by the cache-warmup/search pipeline), Adzuna configuration
  status.
- **`GET /admin/performance`**: real `perf_samples` aggregation (fixed
  this engagement, Round 11 — the dead duplicate route was removed).
- **`GET /admin/errors/recent`** / **`/admin/errors/summary`**: client
  error log reads, 24-hour summary.
- **`GET /admin/security-audit`** / **`/admin/beta-readiness`**: this
  engagement's own additions (Round 11), live-verified GREEN (Round 13) —
  admin roster, bootstrap posture, rate-limit config, and a real
  PASS/WARNING/FAIL launch checklist.

## What's genuinely missing, and the smallest addition for each

### Readiness endpoint (distinct from health)

`/api/health` answers "is the process up" (always yes if it can respond
at all — it does no I/O). There is no separate **readiness** check that
answers "is this instance actually able to serve real traffic right now"
(DB reachable, at least one AI provider configured, Clerk configured).
Smallest addition: a new `/api/ready` route reusing the exact same checks
`admin.service.js`'s `systemHealth()` already implements (DB ping, AI key
presence, Clerk key presence), but public/unauthenticated (unlike the
admin-gated `/admin/system/health`) and returning a simple boolean plus
the component breakdown — suitable for Render's health check to use
instead of, or alongside, `/api/health` once built. Not built this round
(a genuinely new route, however small, is still new code — flagged for
the next implementation round rather than added here without the usual
test/verify cycle).

### Scheduler health

Not currently observable anywhere. Smallest addition: have
`cache-warmup.service.js`'s `warmJobs()` result (already a rich object:
`warmed`/`failed`/`duration_ms`/per-query `results`) written to a small
`scheduler_runs` collection (one document per hourly run, capped by
either a simple "keep last 200" trim in application code or, if ever
needed, a TTL index — the first genuinely justified TTL use case this
engagement has found, unlike the currently-empty schema's zero TTL
indexes noted in `PRODUCTION_DATA_MIGRATION_PLAN.md`), then a new
`/admin/scheduler/health` route surfacing the most recent run's status
and a rolling failure-rate. Not built this round — GitHub Actions' own
run history (visible in the repo's Actions tab) already gives a
human-checkable equivalent today, just not surfaced inside the app's own
admin UI.

### Ingestion health (future — depends on `JOB_INGESTION_ARCHITECTURE.md`)

Cannot be built before the ingestion system itself exists. When it does,
the natural home is the same `ingestion_sources` collection's
`last_ingestion_status`/`consecutive_failures` fields already designed
there, surfaced the same way as scheduler health above.

### Deployment tracking

Render's own dashboard already shows deploy history/commit SHA per
deploy — sufficient today, no in-app duplication needed. If ever wanted
in-app, the smallest addition is a build-time `NEXT_PUBLIC_BUILD_SHA` env
var (set from `$RENDER_GIT_COMMIT`, a variable Render automatically
provides to every build) surfaced on `/api/health`'s existing response —
a one-line addition, not built this round since Render's own dashboard
already covers this need today.

### Uptime monitoring

Not currently configured for either preview or (as far as this agent can
observe) production. Cheapest sufficient option, matching this
engagement's consistent "no unnecessary infrastructure" principle: a
free-tier external uptime checker (UptimeRobot or similar) polling
`/api/health` every few minutes — zero code change, a five-minute
dashboard setup the user can do whenever they choose, not something this
agent can configure without an account.

### Backup verification

Cannot be designed further than `PRODUCTION_CUTOVER_PLAN.md`'s existing
"Atlas's own continuous/point-in-time backup, once migrated" until the
database migration itself happens — verifying a backup exists and is
restorable is meaningless before there's a migrated database to back up.
Tracked as a post-migration follow-up, not a gap in this round's work.

## The one-page "is NotCookedJobs healthy" answer, once the above exists

`/admin/system/health` (already built) + the new `/api/ready` +
`/admin/scheduler/health` (both designed above, not yet built) together
answer every component Round 16 listed except ingestion (doesn't exist
yet) and backup verification (depends on migration happening first) — a
concrete, mostly-already-real answer, not a hypothetical one.
