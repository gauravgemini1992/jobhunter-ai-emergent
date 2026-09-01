# Emergent Exit — Master Plan

Round 14, 2026-09-01. Consolidates every prior audit pass
(`NOTCOOKEDJOBS_MIGRATION_BASELINE.md` §13, `EMERGENT_DEPENDENCY_AUDIT.md`,
`PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`, `PREVIEW_ENVIRONMENT.md`,
`INDEPENDENT_HOSTING_PLAN.md`, `docs/DEPLOYMENT.md`,
`docs/DOMAIN_MIGRATION.md`, `docs/INDEPENDENT_DEPLOYMENT.md`,
`PRODUCTION_LIVE_SITE_AUDIT.md`, `PRODUCTION_CUTOVER_CHECKLIST.md`) into one
current picture, reconciling anywhere those passes drifted (most notably:
the hosting target moved from a proposed Hetzner VPS to the now-live Render
preview architecture — see `PRODUCTION_CUTOVER_PLAN.md` for that
reconciliation). **This document does not delete, move, or modify
anything.** It classifies. Nothing here is a production action.

Classification key, exactly as specified: **GREEN** = already independent
of Emergent. **AMBER** = migration required, but the path is understood.
**RED** = production dependency not yet understood (needs the user's
Emergent/DNS/registrar access to resolve — this agent cannot determine it
from the repository alone).

---

## 1. Component table

| Component | Current Production | Emergent Dependency | Replacement | Migration Status | Risk |
|---|---|---|---|---|---|
| **Hosting / compute** | Unknown host actually serving `notcookedjobs.com` behind Cloudflare's anycast IPs — most likely still Emergent's own platform, per `docs/DEPLOYMENT.md`'s own framing of Emergent as "current rollback environment," but not provable from outside (Cloudflare proxies the true origin) | Likely full dependency | Render Web Service running the same Dockerfile already proven on the preview (`INDEPENDENT_HOSTING_PLAN.md` §"Phase 4 Dockerfile is now proven"); alternatively a Hetzner CX33 VPS (fully specced in `INDEPENDENT_HOSTING_PLAN.md`, superseded in priority by the Render pivot — see cutover plan) | AMBER — replacement architecture built and preview-verified GREEN (Round 13); production cutover not started | Medium — well-understood target, but the actual current origin server is unconfirmed |
| **Deployment pipeline** | Unknown — no GitHub Actions / Render deploy hook confirmed wired to production; Emergent may auto-deploy from its own connected source | Likely dependency | Render's git-push (branch `main`, once approved) or GitHub Actions | AMBER — the preview's Render+GitHub deploy pipeline is proven live (Round 12A/13); production pipeline not yet pointed anywhere new | Low once cutover is approved — mechanism is proven |
| **Environment variables (build-time)** `NEXT_PUBLIC_*` | Injected by Emergent's platform per `docs/ENV_VARIABLES.md`'s own current-state statement | Full dependency for retrieval, not for the values themselves | Render environment variable UI (already the pattern for preview) | RED — the real production values (Clerk publishable key, base URL, analytics IDs, etc.) are not retrievable by this agent; only their *names* are known (`PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`) | High if retrieved wrong — a wrong `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` breaks the build entirely (confirmed this engagement) |
| **Environment variables (runtime secrets)** — `CLERK_SECRET_KEY`, `OPENAI_API_KEY`, `RESUME_ENCRYPTION_KEY`, `RAZORPAY_KEY_SECRET`, etc. | Same Emergent auto-injection mechanism | Full dependency for retrieval | Render environment variable UI, entered once by the user | RED — same as above; `RESUME_ENCRYPTION_KEY` specifically is the single highest-consequence value in this table (rotating it makes every existing resume permanently unreadable — `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`) | Critical — must be carried forward byte-for-byte, never regenerated |
| **Database (MongoDB)** | Unknown provider/host/name — see Phase 2 below | Unknown | MongoDB Atlas, same architecture as preview's `jobhunter_ai_preview` cluster, if not already Atlas | RED — this is the single most consequential unresolved item in the whole plan | Critical |
| **Scheduled jobs / cron** | Unknown whether Emergent's own scheduler currently calls `POST /api/cron/warm-jobs-cache` for production; `.emergent/cron/*` plumbing is present in the repo but confirmed 100% inert on Render (excluded via `.dockerignore`) | Unknown for production; confirmed zero dependency on the Render preview | `.github/workflows/hourly-cache-warmup.yml` (built and committed this session, `dac6665`) — same mechanism, needs only a `PREVIEW_CRON_SECRET`-equivalent production secret and a URL change to point at production once cutover happens | AMBER — replacement mechanism exists and is proven on preview; not yet pointed at production because production doesn't exist independently yet | Low — the app's own cron endpoint is scheduler-agnostic by design (confirmed in the endpoint's own header comment) |
| **Webhooks (Razorpay)** | `POST /api/webhooks/razorpay`, signature-verified, provider-agnostic (needs only a public HTTPS URL) | None — no Emergent-specific requirement | Same endpoint, same code, new URL | GREEN — already host-independent, confirmed by reading the handler | Low |
| **External job-source / career-site APIs** | Adzuna/Reed/Jooble/The Muse/USAJobs — all called directly with the app's own API keys, no Emergent proxy | None | Unchanged | GREEN | Low |
| **File storage / uploaded resumes** | Resumes stored as encrypted text inside MongoDB documents (`repositories/mongo/resume.mongo.repo.js`, `resume-version.mongo.repo.js`) — confirmed this round by grep: zero references to S3, Cloudinary, multer, or any blob-storage SDK anywhere in `app/`, `services/`, `repositories/`, `lib/` | None — there is no separate file-storage layer to migrate | N/A — travels with the MongoDB migration itself | GREEN (architecturally — no separate storage system exists to depend on Emergent for); tied to MongoDB's own migration status | Low, contingent on the MongoDB migration being done correctly |
| **AI / LLM services** | Direct `OPENAI_API_KEY` / `GEMINI_API_KEY` calls via `services/ai/providers/index.js`; `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` confirmed (re-grepped this round) to have zero code references anywhere | None — confirmed dead/unused, not just deprecated in comments | Already the replacement — nothing to build | GREEN | None |
| **Authentication (Clerk)** | Clerk, called directly via its SDK; no Emergent involvement in the auth flow itself | None for the auth mechanism; production's Clerk *key values* still come through Emergent's env injection (see env-var rows above) | Same Clerk application, keys re-entered on the new host | GREEN for the mechanism / AMBER for key retrieval | Low for the mechanism, tied to the env-var retrieval risk above |
| **Email** | `RESEND_API_KEY` is documented but referenced in exactly one place in the codebase as a health-check flag (`services/intelligence/momentum.service.js`); no `resend` package installed; no code path actually sends an email | None | N/A — not implemented, not an Emergent dependency either way | GREEN (trivially — there's nothing to migrate) | None, but worth flagging to the user as a product gap separate from this migration |
| **Background jobs / queues** | None found — every operation in this codebase runs synchronously inside a Next.js API route handler (confirmed by code reading across three separate audit passes: `INDEPENDENT_HOSTING_PLAN.md` §"What the running application actually needs", this round's re-check) | None | N/A | GREEN | None |
| **Domain / DNS** | `notcookedjobs.com` / `www.notcookedjobs.com` resolve to Cloudflare anycast IPs (`172.66.2.113`, `162.159.142.117`) — confirmed by direct DNS lookup, `PRODUCTION_LIVE_SITE_AUDIT.md`; the true origin behind Cloudflare is unprovable from outside | Unknown whether Cloudflare's origin points at Emergent | New host's IP/CNAME, added to whatever currently manages the Cloudflare zone | RED — needs the user's Cloudflare/registrar access; see `PRODUCTION_CUTOVER_PLAN.md` §DNS | High — DNS is the actual cutover moment; get it wrong and the site goes down |
| **SSL / TLS** | Cloudflare-terminated (proxied), so likely Cloudflare's own certificate regardless of origin | Likely none — Cloudflare handles this independent of the origin host | Unchanged if Cloudflare stays in front; Render also provides automatic HTTPS if Cloudflare is ever removed from the path | GREEN to AMBER depending on whether Cloudflare stays in the path (recommended: keep it — no reason to remove it) | Low |
| **Monitoring / logging** | Unknown what, if anything, Emergent provides here for production today; `NEXT_PUBLIC_SENTRY_DSN` / `ANALYTICS_PROVIDER` / `ERROR_PROVIDER` env vars exist in code but their production values/configuration are unconfirmed | Unknown | Render's built-in logs/metrics dashboard (already used for preview), optionally + Sentry if a DSN is supplied | AMBER — Render's own dashboard is already proven sufficient for preview; whether production currently has anything beyond that is unconfirmed | Low — this is an operational nicety, not a launch blocker |
| **Backups** | `docs/DEPLOYMENT.md` documents "Atlas continuous backup + nightly `mongodump` cron" as the *recommended* posture — whether production's actual current database has this enabled is unconfirmed without knowing where it lives | Unknown, tied to the MongoDB question | Atlas's built-in continuous/point-in-time backup once migrated | RED — blocked on the same MongoDB provenance question as everything else in this row | Critical — no cutover should happen without a confirmed, tested backup of whatever production data exists today |
| **Migrations** | No formal schema-migration tooling found in the repo (the app is schemaless/additive per every phase's audit, confirmed again this round) | None | A dry-run-capable data migration script for the MongoDB cutover itself (see `PRODUCTION_DATA_MIGRATION_PLAN.md`) | AMBER — script designed this round, not yet run (cannot run without production DB access) | Medium |
| **Third-party integrations (Razorpay, analytics, job-board APIs)** | All called directly with their own API keys; `PAYMENT_PROVIDER` currently appears to run in Mock/non-live mode per the live-site audit (all paid tiers show "Coming Soon") | None | Unchanged | GREEN | Low |
| **`.emergent/` platform plumbing** (`cron/*`, `emergent.yml`, `markers/*`) | Present in the repo; confirmed 100% excluded from the Render Docker build via `.dockerignore`; **may still be load-bearing on whatever Emergent itself is currently running for production** | Full dependency, if production still runs on Emergent's own platform | N/A once cutover happens — this plumbing has no function outside Emergent's own orchestration | RED for production (cannot confirm it's safe to ignore until production is confirmed off Emergent); GREEN for preview (confirmed inert) | Low to delete-later, but **not safe to delete yet** — see cleanup classification below |

---

## 2. Production database — Phase 2 (formal statement)

Per the standing instruction to state this precisely rather than assume:

1. **Where production MongoDB currently lives**: **BLOCKED — production
   database credentials/access required.** Every source available to this
   agent (`.env` in this checkout, `docker-compose.yml`, `.emergent/emergent.yml`,
   `ops/runbook.md`, GitHub, Render's dashboard for the *preview* service)
   has been checked across three separate rounds of this engagement, most
   recently this round. None of them contains or reveals production's real
   `MONGO_URL`. `ops/runbook.md` claims Atlas, but that same document also
   listed `EMERGENT_LLM_KEY` as production-required — a claim already
   proven false by direct grep — so it cannot be trusted as evidence on
   this question either.
2. **Database name**: unknown for production. (Preview's is confirmed
   `jobhunter_ai_preview`.)
3. **Collections**: unknown for production — the *code's* collection
   names are known (users, resumes, resume_versions, resume_variants,
   ats_reports, applications, interview_sessions, career_profiles,
   nova_state, nova_conversations, saved_searches, saved_jobs,
   admin_users, admin_audit_log, encryption_audit, and others — see
   `PRODUCTION_DATA_MIGRATION_PLAN.md` for the full list), but actual
   document counts and whether all of these are populated in production
   cannot be checked without access.
4. **Approximate document counts**: unknown, for the same reason.
5. **Whether it contains user/customer data**: almost certainly yes —
   `notcookedjobs.com` is a live product with a functioning sign-up flow
   (confirmed reachable in `PRODUCTION_LIVE_SITE_AUDIT.md`) — but this is
   an inference, not a verified count.
6. **Whether preview and production are completely isolated**: **yes,
   with high confidence** — preview's Atlas cluster (`jobhunter_ai_preview`)
   was provisioned fresh for this engagement (`PREVIEW_ENVIRONMENT.md` §1)
   specifically as a new, empty M0 cluster with its own connection string,
   never pointed at anything else. There is no code path or configuration
   in this repo that could make preview write to a production database —
   they are different `MONGO_URL` values entirely, set per-environment on
   Render.
7. **Whether production can safely migrate to the same Atlas architecture
   as preview**: architecturally yes (both would be MongoDB, and the app
   is schemaless/additive — no schema-compatibility issue), but this
   cannot be executed or scheduled until (1) is resolved.
8. **What migration/export mechanism is available**: designed this round
   as a dry-run-capable script (`PRODUCTION_DATA_MIGRATION_PLAN.md` +
   `scripts/migration/verify-migration.mjs`) — buildable and testable against
   any MongoDB connection string, including this session's own preview
   Atlas cluster as a stand-in, but not yet run against real production
   data because that data is not reachable from here.

**No production database has been modified, deleted, or even connected to
by this agent at any point in this engagement.**

---

## 3. Scheduler adequacy assessment (Phase 5)

`.github/workflows/hourly-cache-warmup.yml` (built Round 11, live-verified
still present this round) already covers: hourly trigger (`cron: '0 * * * *'`
+ manual `workflow_dispatch`), authenticated call via bearer secret, HTTP
status + response body logging (visible in the Actions tab), and
non-zero exit on failure (surfaces as a visible red X in GitHub's UI, which
is itself a lightweight failure-detection/alerting mechanism — no separate
paging system needed at current scale).

**What it does not yet have, assessed against near-term production need**:
automatic retry on a single transient failure (currently one attempt per
hour — a single failed run just waits for the next hourly tick, which is
an acceptable degradation for a cache-warmup job, not for anything
time-critical), and no external alerting beyond GitHub's own UI (nobody
gets paged if it fails silently for days). Recommendation, sized to the
actual job (one HTTP call, no state, idempotent): if this becomes
insufficient, the smallest reliable upgrade is adding a `retry` step (e.g.
3 attempts with backoff, still inside the same workflow, no new
infrastructure) plus a free-tier uptime checker hitting the *effect* of
the job (e.g. confirming the cache's `last_warmed` timestamp via
`/api/health` or a small new read-only status field) rather than the job
itself — not a move to a dedicated scheduler service. **Do not introduce
Redis/Sidekiq/a hosted queue/Temporal for this** — the job is a single
idempotent HTTP call once an hour; that would be materially more
infrastructure than the problem requires.

Once production is confirmed independent, this same workflow needs: (a) a
production equivalent of `PREVIEW_CRON_SECRET` (a new secret, never reused
from preview), and (b) its target URL changed from the preview host to
the production host — both are configuration changes, not code changes.

---

## 4. Emergent cleanup classification (Phase 6)

Every removal candidate identified across this engagement, in the exact
WHAT / WHY / EVIDENCE / RISK / ROLLBACK format requested. **Nothing below
has been deleted.** Only the two "SAFE — already done in an earlier round"
rows describe past actions (Round 9, Round 13), included for completeness
of the record, not as new deletions.

### Candidate: `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` env vars
- **WHAT**: two documented-but-unused environment variable names.
- **WHY it looks removable**: zero runtime code references, confirmed by
  repo-wide grep across `services/`, `app/`, `lib/`, `repositories/`, three
  separate times this engagement (most recently this round).
- **EVIDENCE**: `services/ai/providers/index.js`'s own header comment
  states "no Emergent LLM proxy fallback"; `.env.example` already marks
  both as deprecated.
- **RISK of removal**: near-zero for the app itself. The only real risk
  already materialized and was already fixed: `scripts/pre-deploy/
  01-env-vars.sh` used to hard-require them, which would have *blocked* a
  legitimate Emergent-independent deploy — fixed in commit `0d5e466`.
- **STATUS**: safe to leave entirely unset on any new host. Not physically
  deleted from `.env.example`'s documentation (harmless to leave a
  clearly-marked-deprecated comment there) — a documentation cleanup, not a
  functional one, and low priority.
- **ROLLBACK**: N/A — nothing is being unset that's currently set on any
  live host; this is a "don't configure it on the new host" decision, not
  a change to an existing one.

### Candidate: `.emergent/cron/*` (crond, supervisord config, reconcile loop)
- **WHAT**: Emergent's own pod-local job-scheduling plumbing, checked into
  the repo.
- **WHY it looks removable**: confirmed 100% inert on the Render preview —
  excluded from the Docker build entirely via `.dockerignore`, no
  supervisord process, no reachable path to `ea.int.apis.emergentagent.com`
  from that container.
- **EVIDENCE**: `.dockerignore` contents (read and confirmed this
  engagement), Round 11's full trace of the reconcile-loop target host.
- **RISK of removal**: **unknown and potentially high** — if production is
  still actually running on Emergent's own platform today, this plumbing
  may be the only thing currently triggering the production cache-warmup
  job (Phase 1's "scheduled jobs" row is marked RED for exactly this
  reason). Deleting it before confirming production is off Emergent could
  silently stop a production job with no visible error.
- **STATUS**: **NOT SAFE TO REMOVE YET.** Keep until production is
  confirmed independently running its own scheduler (the GitHub Actions
  workflow, pointed at production).
- **ROLLBACK**: trivial while un-deleted (it's already just sitting in the
  repo, inert on Render); if ever deleted, restorable from git history.

### Candidate: `.emergent/emergent.yml`, `.emergent/markers/*`
- **WHAT**: Emergent's own workspace bootstrap bookkeeping files (build
  image name, job ID, timestamps).
- **WHY it looks removable**: never read by any application code —
  confirmed by grep.
- **EVIDENCE**: same grep sweep as above; content of these files is purely
  metadata, no connection strings or logic.
- **RISK of removal**: low for the *application* (nothing reads them), but
  unknown for Emergent's *own platform* if production is still hosted
  there — Emergent's control plane may expect these files to exist for its
  own bookkeeping, independent of whether the app reads them.
- **STATUS**: not safe to remove while production may still be running on
  Emergent's platform. Revisit after Phase 4/cutover.
- **ROLLBACK**: restorable from git history.

### Candidate: `ALLOW_IFRAME_EMBED` env var / code path
- **WHAT**: a runtime flag, documented as "ONLY for Emergent preview,"
  that permits iframe embedding.
- **WHY it looks removable eventually**: it's explicitly an
  Emergent-preview-specific affordance (`PRODUCTION_ENVIRONMENT_
  REQUIREMENTS.md`), not needed once nothing embeds the app inside
  Emergent's own preview chrome.
- **EVIDENCE**: the variable's own name and documented purpose; confirmed
  unset/`false` on the Render preview already (no functional dependency
  there).
- **RISK of removal**: low — it defaults to `false`/off already; this is
  cosmetic cleanup, not a blocker.
- **STATUS**: safe to leave unset on any new host today (already the
  practice on Render preview); removing the code path entirely is optional
  polish, not required for the exit.
- **ROLLBACK**: N/A.

### Already done (Round 9): legacy Emergent CORS hostnames in `next.config.js`
- **WHAT**: three hardcoded Emergent preview hostnames in the CORS
  allowlist.
- **WHY removed**: dead — no legitimate traffic originates from those
  hostnames once the app isn't served through Emergent's own preview
  proxy.
- **EVIDENCE**: commit `e5bd29c`; re-confirmed via grep this round — zero
  remaining references.
- **RISK observed**: none — re-verified working on both preview and (via
  the public site audit) production's CORS behavior since.
- **ROLLBACK available**: yes, via git history, never needed.

### Already done (Round 13): `01-env-vars.sh` REQUIRED-list fix
- **WHAT**: removed the two unused Emergent LLM vars from a pre-deploy
  hard-fail check.
- **WHY**: was actively blocking a legitimate Emergent-independent deploy.
- **EVIDENCE / RISK / ROLLBACK**: covered under the first candidate above
  (same underlying fact, this is the fix that resulted from it). Commit
  `0d5e466`.

---

## 5. What's already independent (summary)

AI/LLM provider calls, authentication mechanism (Clerk SDK usage itself),
file storage (none exists as a separate system), background jobs/queues
(none exist), webhook handling, external job-board API calls, third-party
payment/analytics integrations, and the entire preview hosting stack
(Render + Atlas + GitHub Actions scheduler) — all confirmed GREEN, live,
and Emergent-independent as of Round 13.

## 6. What must still be migrated or resolved before Emergent can be shut down

Production's actual database location and credentials (Phase 2, RED),
production's real environment/secret values (RED — locked inside
Emergent's auto-injection per `docs/ENV_VARIABLES.md`), production hosting
itself (AMBER — target architecture proven, cutover not started), DNS
(RED — needs registrar/Cloudflare access), and confirmation of whether
Emergent's scheduler is what's currently triggering any production cron
(RED). See `PRODUCTION_CUTOVER_PLAN.md` for the ordered plan to close
these, and `EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md` for the acceptance
gate.

---

## 7. Emergent exit gate sequence (Round 15, Phase 7)

Nine gates, in strict order — a later gate is never marked ahead of an
earlier one, and none is marked GREEN without cited evidence.

| Gate | Description | Status | Evidence |
|---|---|---|---|
| **GATE 1** | Production discovered | **GREEN** | `PRODUCTION_DISCOVERY_REPORT.md` — hosting fingerprint, CDN, DNS provider, TLS limitation honestly noted, Emergent-platform evidence (cookies, iframe flag, Google-fronted header), application-version match, Clerk dev-mode finding, zero visible Emergent branding |
| **GATE 2** | Independent production infrastructure ready | **AMBER** | `PRODUCTION_RENDER_SETUP.md` + `render-production.yaml` — fully designed and committed, not yet applied (needs the user's Render dashboard action) |
| **GATE 3** | Production database migration ready | **AMBER** | `PRODUCTION_DATA_MIGRATION_PLAN.md` + `scripts/migration/verify-migration.mjs` — tooling built, collection-by-collection map written, not yet runnable (needs Phase 2's source access) |
| **GATE 4** | Secrets/configuration ready | **RED** | `PRODUCTION_ENVIRONMENT_INVENTORY.md` — every variable name and its role is known; the majority of actual values (everything marked Secret: Yes) are not retrievable without the user's access to wherever production's secrets currently live |
| **GATE 5** | Independent production validated | **RED** | Cannot start until Gates 2-4 are further along — `PRODUCTION_CUTOVER_PLAN.md`'s VALIDATION phase defines exactly what "validated" means when this gate is reachable |
| **GATE 6** | DNS cutover ready | **RED** | `PRODUCTION_CUTOVER_PLAN.md` §DNS is fully written; blocked on confirming which account (Spaceship's DNS panel, a separate Cloudflare account, or both) actually holds the editable records — a Round 15 finding that narrows this from "unknown" to "one of two specific places," still needing the user to confirm which |
| **GATE 7** | DNS cutover completed | **RED — not started, not scheduled** | No DNS record has been touched at any point in this engagement |
| **GATE 8** | Stability observation completed | **RED — not started** | Cannot begin before Gate 7 |
| **GATE 9** | Emergent shutdown approved | **RED — not started** | Cannot begin before Gate 8; see `EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md`'s own 0-of-19 status, unchanged in substance this round (a few items gained corroborating live evidence, none flipped to fully checked) |

**Overall**: two gates fully green (discovery), two meaningfully advanced
(infrastructure design, migration tooling) but not executable without the
user's access, and five genuinely not startable yet by design — each
correctly gated behind the one before it, per the standing "DISCOVER →
PREPARE → MIGRATE → VALIDATE → CUTOVER → OBSERVE → SHUT DOWN EMERGENT"
sequence, no stage skipped.

---

## 8. Round 16, Phase 10: fresh repository-wide Emergent reference sweep

Full `grep -rliE emergent` across every `.js/.jsx/.json/.md/.yml/.sh/.env*`
file (excluding `node_modules`/`.next`/`.git`), re-run this round rather
than reused from a prior pass. Every match, classified:

| Category | Files | Classification |
|---|---|---|
| Runtime code comments confirming NO Emergent dependency (not a dependency itself) | `next.config.js` (ALLOW_IFRAME_EMBED comment), `services/ai/providers/index.js` (explicitly states "no Emergent LLM proxy fallback"), `services/cron/cache-warmup.service.js` (lists Emergent as one of several *possible* schedulers, not a dependency), `services/security/audit.js` (a comment tracing the bug's origin to "the original Emergent-era import," historical, not a dependency) | **D — documentation/comments only** |
| `.env` / `.env.example` | Both contain commented-out or explicitly-deprecated `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` entries; this sandbox's own local `.env` happens to have real (redacted, never printed) values set for local-dev convenience only — irrelevant to any deployed environment, confirmed by every prior round that Render's preview env vars are configured separately in Render's own dashboard, not from this file | **E — environment variable documentation, confirmed zero runtime read anywhere** |
| `.emergent/cron/*.sh` | `watch_crons.sh`, `webhook_crond.sh` | **A on a real Emergent-hosted environment (if production still runs there) / C — dead code on Render** (unchanged classification from every prior round; still not safe to delete — see §4's cleanup classification) |
| `.emergent/emergent.yml`, `.emergent/markers/*` | Not re-listed in this sweep's `.md`/`.js` grep (they're neither), but re-confirmed present and unchanged from every prior round | **E — workspace metadata, never read by app code** |
| Every `.md` file matched (this engagement's own planning/audit corpus, `docs/*`, `ops/*`, `testing/*`, `README.md`) | All of them | **D — documentation only** |
| `scripts/pre-deploy/01-env-vars.sh`, `scripts/pre-deploy/12-production-independence.sh`, `scripts/pre-deploy/run-all.sh` | Comments explaining the Round 13 fix and the new Round 16 guard check | **D — documentation/comments; the guard itself is new, permanent tooling, not a dependency** |
| `.github/workflows/hourly-cache-warmup.yml`, `.github/workflows/production-readiness.yml` | Header comments referencing Emergent's historical scheduler role, for context | **D** |

**Result for the independent Render production runtime, exactly as
requested: A = 0, B = 0, C = 0.** Every A/B/C-classified item
(`.emergent/cron/*`) is excluded from the Docker build entirely via
`.dockerignore` (confirmed every round since Round 9) — it is not part of
what actually runs on Render for either preview or the planned production
validation service. Nothing found this round changes that. **Still not
safe to delete** from the repository, per §4's unchanged reasoning:
production itself (wherever it currently runs) may still depend on
whatever Emergent's own control plane does with these files outside this
repo's own build process.
