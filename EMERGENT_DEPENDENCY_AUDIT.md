# Emergent Dependency Audit — MongoDB Provenance + Full Service Inventory

**Status: investigation only. No production system touched, no data read/
written/moved, no credentials exposed.** This document answers the two
most important open questions blocking a real migration plan: where does
the live production MongoDB actually live, and what — beyond the AI
provider (already removed) — does Emergent currently provide.

> **2026-08-31 update — the plan has moved from Hetzner to Render.**
> Everything below this notice describes the state when this document was
> first written, when the intended replacement host was a Hetzner VPS.
> That plan has since been superseded: the actual independent environment
> being built and tested is a Render web service
> (`notcookedjobs-preview.onrender.com`, service `notcookedjobs-preview`),
> configured by `render.yaml` at the repo root. The original body is left
> unedited below for history; **§0 immediately below is the current,
> re-verified state for Render** and supersedes any Hetzner-specific
> conclusion in the sections that follow.
>
> ## §0 — Current state, verified against Render directly (2026-08-31)
>
> | Question | Finding | Evidence |
> |---|---|---|
> | Does the Render preview depend on Emergent for MongoDB? | **NO — confirmed independent.** | Render's own configured `MONGO_URL` env var (read directly via the Render API, not inferred from docs) is `mongodb+srv://...@notcookedjobs.x8s5mza.mongodb.net/?appName=NotCookedJobs` — a genuine Atlas SRV connection string. `DB_NAME=jobhunter_ai_preview` — a name distinct from the `jobhunter_ai` name referenced elsewhere for production, confirming this is a **separate database**, not a shared one. |
> | Does the `.emergent/` directory (cron daemon, `emergent.yml` job manifest) run on Render? | **NO — fully inert on Render.** | `.dockerignore` explicitly lists `.emergent`, so it never enters the Docker build context. The `Dockerfile`'s final `runner` stage only ever copies `public/`, `.next/standalone`, and `.next/static` — `.emergent/` is not present at any stage of the built image, and nothing in the Dockerfile invokes `cron`, `crond`, or `supervisord`. The `CMD` is `node server.js`, nothing else. |
> | What *is* `.emergent/cron/*`, then? | Real, but scoped to Emergent's own hosting — not a Render concern. | `.emergent/cron/webhook-crons` is a literal crontab entry (`# Managed by Emergent webhook-cron... DO NOT EDIT`) pointed at `CRON_API_URL=https://ea.int.apis.emergentagent.com`, run every minute by `watch_crons.sh` under `supervisord`, expecting `/app` to be a persistent volume — all Emergent-pod-specific plumbing. This is a live dependency **only on whatever is currently running on Emergent for production** (notcookedjobs.com), which remains exactly the Priority-1 exit target. It does not need separate migration work for Render — it needs decommissioning at the production cutover, not before. |
> | Any other Emergent trace in code that runs on Render? | Two harmless legacy strings, not dependencies. | `next.config.js`'s CORS `DEFAULT_ORIGINS` list still contains 3 legacy `*.emergentagent.com` / `*.emergent.host` hostnames (allowing CORS *from* those origins — doesn't create a dependency *on* them; safe to delete as cleanup). `ALLOW_IFRAME_EMBED` is a flag originally added for Emergent's own preview-iframe UI; on Render it's explicitly set to `"false"` (confirmed via the Render API), so it's inert there. `services/ai/providers/index.js` has a comment noting there's no Emergent LLM proxy — no code, just documentation of the fact. |
> | Is there a scheduled trigger calling `/api/cron/warm-jobs-cache` on Render? | **No — not currently wired up.** | No `crons.yml` or equivalent exists at the repo root, and `render.yaml` defines no Render Cron Job. This is a functional gap (the hourly refresh Priority 6 asks for doesn't fire automatically today), not a security or Emergent-dependency issue — it will need an explicit trigger (Render Cron Job, GitHub Actions, or an external scheduler) regardless of Emergent. |
>
> **What §0 does NOT resolve:** the *production* (notcookedjobs.com / Emergent) side of this audit — its actual MongoDB provider, its actual current secrets, and whatever `.emergent/cron` reconciliation is doing there right now — is unchanged from the original investigation below and remains genuinely unresolved. I have Render API access (used to verify the table above) but no Emergent dashboard or Emergent-hosted production access from this session, so that half of the picture cannot be independently verified the same way. That gap is real and is exactly what the sequenced exit plan (audit → replace → verify → exit gate → decommission) exists to close before Emergent is touched.
>
> ## §1 — Full classification table (2026-09-01)
>
> A complete repository search for `Emergent`/`emergent`/`.emergent` was run
> across all code and config files (not docs, which are covered separately
> below). Every hit is traced to whether it actually executes, per the
> instruction not to delete something merely because its name contains
> "Emergent."
>
> | Finding | Location | Classification | Why |
> |---|---|---|---|
> | `.emergent/emergent.yml` (job manifest: `env_image_name`, `job_id`) | `.emergent/emergent.yml` | **REQUIRES MIGRATION** (production only) | Real Emergent pod config. Not read by anything in this repo's own runtime code (no `import`/`require`/`fs.read` of this path anywhere) — it's read by Emergent's own platform tooling, external to this codebase. Confirmed excluded from the Render Docker image via `.dockerignore`. Still governs whatever is deployed to Emergent today, so it can't be deleted until that production workload is migrated or decommissioned. |
> | `.emergent/cron/webhook-crons`, `watch_crons.sh`, `webhook_crond.sh`, `dispatch_webhook.sh` | `.emergent/cron/*` | **REQUIRES MIGRATION** (production only) | Genuine crontab + supervisord daemon + dispatcher, explicitly marked "DO NOT EDIT," posting to `https://ea.int.apis.emergentagent.com`. `dispatch_webhook.sh` reads `/app/backend/.env` — a path layout specific to Emergent's own pod scaffold, which doesn't match this repo's actual structure, confirming this script only ever ran inside an Emergent-provisioned pod, never as part of this codebase's own build. Excluded from the Render image via `.dockerignore`. Whatever scheduled job(s) this dispatches today on production must be re-created on an independent scheduler (Priority 5/6 work) before this is torn down. |
> | `.emergent/markers/.bootstrap-complete`, `.restore-complete`, `.emergent/cron/applied.hash` | `.emergent/markers/*`, `.emergent/cron/applied.hash` | **SAFE TO REMOVE** (at production cutover, not before) | Empty sentinel/state files written by Emergent's own platform lifecycle hooks. No code in this repo reads them. Inert everywhere except wherever Emergent's own tooling checks for them. |
> | 3 legacy hostnames in `next.config.js` CORS `DEFAULT_ORIGINS` (`monorepo-init-1.preview.emergentagent.com`, `.emergent.host`, `.cluster-7.preview.emergentcf.cloud`) | `next.config.js:7-10` | **SAFE TO REMOVE** (cleanup, no migration needed) | Allows CORS *from* those origins; doesn't create a dependency *on* them. Removing them changes nothing about how this app runs — it only stops trusting three URLs nothing on Render or the current plan will ever request from. |
> | `ALLOW_IFRAME_EMBED` env-gated iframe flag | `next.config.js:106` | **LEGACY CODE, inert on Render** | Originally added for Emergent's own preview-iframe UI. Confirmed `"false"` on Render via direct env-var read. The flag itself (an `if` branch reading `process.env.ALLOW_IFRAME_EMBED`) can stay — it's a normal, host-agnostic feature flag now, not an Emergent dependency; only the comment referencing Emergent's original use case is a cleanup candidate. |
> | Comment noting no Emergent LLM proxy exists | `services/ai/providers/index.js:5-6` | **DOCUMENTATION ONLY** | A code comment, not code. Confirms (doesn't create) independence — each AI provider reads its own env var directly. Nothing to change. |
> | Comment mentioning Emergent as one of several possible external schedulers | `services/cron/cache-warmup.service.js:5` | **DOCUMENTATION ONLY** | Lists Emergent alongside cron-job.org and GitHub Actions as *an example* of an external scheduler that could call this warm-up endpoint — descriptive, not a dependency. This file's actual code has no Emergent-specific logic. |
> | `oxlint-disable-next-line emergent/prefer-dynamic-import`, `emergent/safe-object-methods` | `components/ui/chart.jsx:5,66` | **SAFE TO REMOVE** (dead comments) | No `oxlint` dependency, config file, or plugin named `emergent` exists anywhere in `package.json` or the repo — oxlint isn't even installed. These lint-disable comments reference a rule namespace that isn't wired up to anything; they have zero effect on lint, build, or runtime today. Almost certainly leftover from Emergent's own code-generation/scaffolding tooling. Safe to delete whenever touching this file next; not urgent since inert. |
> | Comment mentioning an `emergent(kebab-case-testid)` lint rule | `lib/constants/testIds/auth.js:12` | **SAFE TO REMOVE** (dead comment) | Same as above — references a non-existent, non-installed lint rule. Documentation-only, zero runtime or build effect. |
> | All other hits (`EMERGENT_DEPENDENCY_AUDIT.md`, `INDEPENDENT_HOSTING_PLAN.md`, `NOTCOOKEDJOBS_MIGRATION_BASELINE.md`, `PREVIEW_ENVIRONMENT.md`, `PRODUCTION_CUTOVER_CHECKLIST.md`, `PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`, `PRODUCTION_LIVE_SITE_AUDIT.md`, `README.md`, `docs/*.md`, `ops/*.md`, `testing/**/*.md`, `test_result.md`, `phase8_batch81_report.md`) | various `*.md` | **DOCUMENTATION ONLY** | Planning documents, audit reports, and test logs. None are imported, required, or executed by any code path. Zero runtime relevance; left as historical record. |
>
> **Net result:** zero `RUNTIME DEPENDENCY` findings on Render — every live-code trace of Emergent on the Render-deployed side is either a dead comment (safe to remove any time) or an inert, excluded-from-build directory. The only genuine, still-open dependency is production-side: whatever `.emergent/cron/*` is actually dispatching on Emergent today for notcookedjobs.com, which is exactly what Priority 5/6 (independent job-ingestion scheduler) must replace before that pod can be decommissioned — this is a **REQUIRES MIGRATION** item, not a blocked-on-audit item; the audit itself is complete.

---

## 1. MongoDB — provenance investigation

Every legitimate source available in this environment was checked. None of
them conclusively answers the question; the honest result is **UNKNOWN**,
not a guess dressed up as an answer.

| Source checked | What it shows | Conclusive? |
|---|---|---|
| This checkout's `.env` | `MONGO_URL` uses the `mongodb://` scheme (not `mongodb+srv://`, the scheme Atlas hands out by default) and resolves in this dev environment to a local/co-located Mongo. `DB_NAME=jobhunter_ai`. | No — this is the **dev** checkout's config. It tells us nothing about what value is actually set in the live production environment; a production `.env` could easily use a different `MONGO_URL` than this repo's own `.env`/`.env.example`, and almost certainly does (this one points at `localhost`). |
| `.env.example` | Same local-default pattern, explicitly a template (`mongodb://localhost:27017`). | No — it's a template by definition. |
| `docker-compose.yml` (Phase 4, this session) | Defines a co-located `mongo:7` service for local/CI use only, explicitly **not** presented as a production recommendation. | No — confirms it isn't claiming to describe production. |
| `.emergent/emergent.yml` | Contains only `env_image_name` and a `job_id` — no database host, connection info, or service list of any kind. | No — this file doesn't cover databases at all. |
| `ops/runbook.md` | References MongoDB Atlas as part of an aspirational Vercel+Atlas+Cloudflare+PostHog+Plausible architecture. | No — this same document also lists `EMERGENT_LLM_KEY` as a required production env var, which is independently confirmed **wrong** (see §2 below: it's deprecated and has zero live code references). A document proven wrong about one load-bearing fact cannot be trusted as evidence for another. |
| `docs/DEPLOYMENT.md`, `docs/launch/LAUNCH_CHECKLIST.md` | Both say "MongoDB Atlas SRV recommended for production" / "`MONGO_URL` (Atlas SRV recommended)". | No — read carefully, both are **recommendations written for whoever deploys**, not a statement that the live environment is actually configured that way. Neither document says "production currently runs on Atlas"; both say what *should* be used. This is guidance, not a fact about the current live system. |
| `NOTCOOKEDJOBS_MIGRATION_BASELINE.md` (an earlier phase's own audit) | Explicitly lists this as unresolved: *"MongoDB | Primary datastore | Connection string only, no host specified in repo — must confirm current provider (Atlas? self-hosted? Emergent-provisioned?) before migration."* | No — this is the same open question, already flagged before, still open now. Not new evidence either way, but confirms this isn't a new gap introduced this pass — it has been correctly flagged as unresolved since the very first audit. |
| Emergent dashboard / project configuration | Not accessible from this session — no Emergent login, API token, or dashboard access exists in this environment. | Not checked — no legitimate access path available. |
| Cloud/provider configuration (e.g. an Atlas console) | Not accessible — no Atlas credentials or API access in this environment. | Not checked — no legitimate access path available. |
| Environment metadata on the live production host | Not accessible — this session has no shell on the actual production server (only this dev checkout and, separately, the sandbox used for Docker verification). | Not checked — no legitimate access path available. |

### Result

```
PRODUCTION MONGODB PROVIDER: UNKNOWN
PRODUCTION HOST: UNKNOWN
DATABASE NAME: jobhunter_ai (confirmed as the DB_NAME used in every checked config — dev and template alike; whether production uses the same name is very likely but not independently confirmed against a live production connection)
CURRENTLY INDEPENDENT OF EMERGENT: UNKNOWN
MIGRATION REQUIRED: UNKNOWN
```

This is not a dead end — it's a specific, narrow question only the user can
answer from outside this session: **the actual value of the production
`MONGO_URL` (host/provider only — never the credentials)**, or access to
wherever it's recorded (the Emergent dashboard's env-vars panel, an Atlas
console, a password manager, a teammate). Once that one fact is supplied:
- If the host is `*.mongodb.net` (Atlas) or any host **not** owned/operated
  by Emergent: MongoDB is already independent. No migration needed — the
  new Hetzner VPS just needs its IP added to that database's allowlist/VPC
  peering rules, and the same connection string (with the same `DB_NAME`)
  copied into its env vars.
- If the host resolves inside Emergent's own infrastructure (e.g. an
  internal hostname only reachable from within Emergent's network, or a
  Mongo instance Emergent itself provisioned and manages): migration is
  required, and a real export → verify → import → cutover plan must be
  written before touching it. **That plan is not written in this document**
  — writing one now, before knowing which case applies, would risk
  designing the wrong procedure. It will be the immediate next step once
  the user answers this one question.

**No production data has been read, modified, or moved to reach this
conclusion.** No connection was attempted to any production database from
this session.

---

## 2. Emergent — full service dependency table

Beyond the AI proxy (already confirmed removed from the code path — see
below), every other category the user asked about was checked directly
against code and existing documentation, distinguishing **confirmed by
code** from **documented but unverified** from **not found at all**.

| SERVICE | CURRENT PROVIDER | EMERGENT DEPENDENCY | MIGRATION REQUIRED |
|---|---|---|---|
| Application hosting (the running Next.js process serving notcookedjobs.com) | Emergent (per `docs/DEPLOYMENT.md`'s own current "Emergent (current rollback environment)" section — this is the live, current production host) | **YES — this is the entire point of the migration** | YES — this is what the Hetzner/Docker plan replaces |
| AI (LLM calls) | OpenAI / Gemini, direct API keys | **NO** — confirmed by fresh grep this pass: `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` have zero references in `services/` or `app/`; `.env.example` marks them explicitly deprecated | NO — already independent, nothing to do |
| MongoDB | UNKNOWN (see §1) | **UNKNOWN** | UNKNOWN — pending the user's answer |
| File storage | None — no object-storage/S3/blob-storage code exists anywhere in `services/`; resume files are parsed in-request (`unpdf`/`mammoth`) and only the extracted text (optionally AES-256-GCM encrypted) is persisted to MongoDB, not the original file bytes | NO — there is no file-storage dependency on Emergent because there is no file-storage service in use at all, on any provider | NO |
| Scheduled jobs | The app defines its own `POST /api/cron/warm-jobs-cache`, protected by a `CRON_SECRET` bearer token, designed to be *called* by an external trigger. `docs/DOMAIN_MIGRATION.md` recommends cron-job.org or GitHub Actions as that external trigger over Emergent's own scheduler | **Still UNKNOWN which trigger is wired up for production notcookedjobs.com today** (unchanged — this session did not touch production). **New this round (Round 11, P1.1)**: read `.emergent/cron/*` in full. It is Emergent's own pod-local plumbing — `watch_crons.sh` runs every minute, diffs a hash of `.emergent/crons.yml` (a file that does **not exist** in this checked-out repo — it's rendered by Emergent's control plane, not tracked in git) against `applied.hash` (currently 0 bytes / never applied in this checkout), and on a mismatch POSTs to Emergent's own internal API (`ea.int.apis.emergentagent.com/internal/crons/reconcile`) to regenerate the real crontab; `dispatch_webhook.sh` is what an actual rendered crontab line would exec. The checked-in `.emergent/cron/webhook-crons` crontab currently contains **only that meta reconcile line — zero application-level dispatch entries** (no line calling `/api/cron/warm-jobs-cache`). This mechanism is 100% Emergent-platform-specific (needs supervisord, Emergent's internal API, and a PVC-backed `/app`) and is already inert on the Render preview (none of those exist there) — confirmed by the preview never having auto-warmed its cache via this path. | **Shipped this round, independent of the unknown above**: `.github/workflows/hourly-cache-warmup.yml` — a GitHub Actions schedule (hourly, `workflow_dispatch` for manual runs) that POSTs to the **Render preview's** `/api/cron/warm-jobs-cache` with a bearer token read from a new `PREVIEW_CRON_SECRET` repo secret. Requires one manual step only a human can do: add that repo secret in GitHub's UI with the same value already set as `CRON_SECRET` in the Render preview service's env vars (this agent never sees that value). Deliberately targets only the preview host, never `notcookedjobs.com` — this does not touch, require access to, or depend on resolving anything about production Emergent, consistent with the standing "never touch production without explicit approval" constraint. At actual cutover, the same pattern (a GitHub Actions workflow, or any other external scheduler) needs to be pointed at the new production host's URL with production's real `CRON_SECRET`. |
| Email | Resend is documented (`RESEND_API_KEY`, `RESEND_FROM_EMAIL` in `docs/ENV_VARIABLES.md`) and referenced in exactly one place in the actual codebase: `services/intelligence/momentum.service.js` line 211, which only checks whether `RESEND_API_KEY` is *set* for an admin health/readiness indicator ("Daily briefs and receipts cannot be emailed" if missing). **No `resend` package is in `package.json`, and no code anywhere actually calls a Resend API to send an email.** | NO — not an Emergent dependency, but also **not a working integration on any provider today** | This is a product gap, not a migration item: outbound email (daily briefs, receipts, interview reminders — all referenced in docs as intended use cases) does not appear to be implemented yet. Worth flagging to the user directly rather than silently assuming email works today. |
| Authentication | Clerk (`@clerk/nextjs`), `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`/`CLERK_SECRET_KEY` | NO — fully independent, confirmed by code (`middleware.js`) and docs | NO |
| Secrets (env var storage/injection) | **Emergent, currently** — `docs/ENV_VARIABLES.md` line 4, stated as current fact, not a recommendation: *"On Emergent deployment, `.env` is injected automatically."* | **YES — this is a real, current, easy-to-miss dependency.** Whatever env vars production actually has set today live inside Emergent's own secret-injection mechanism, not in a file the user necessarily has an independent copy of. | YES — every production env var (per §3's inventory) needs to be re-collected from wherever it's actually recorded today (most likely the Emergent dashboard's own env-vars panel) and placed into a `.env` file on the new server (or a secrets manager) before cutover. **This is the second-most-important open item after MongoDB** — if the user doesn't have an independent copy of the current production values for things like `CLERK_SECRET_KEY`, `RESUME_ENCRYPTION_KEY`, and the job-provider keys, they need to be retrieved from the Emergent dashboard before Emergent can be removed. |
| Proxy | None found beyond the already-removed AI proxy | NO | NO |
| DNS (zone/registrar) | External — `docs/DOMAIN_MIGRATION.md` describes the DNS zone as living at "your registrar" (GoDaddy/Namecheap/Cloudflare/etc.), not at Emergent | NO — the DNS zone itself is not Emergent's | N/A for the zone itself |
| DNS (current routing target) / TLS edge | Per docs, the zone's A/CNAME record currently points at "the Emergent load balancer," and Emergent is documented as handling SSL/ingress. **A live DNS resolution performed this pass** (`socket.gethostbyname_ex`, not a content fetch) shows `notcookedjobs.com` currently resolving to `172.66.2.113` and `162.159.142.117` — both **Cloudflare anycast IP ranges**, not a distinguishable "Emergent" IP. This means Cloudflare is proxying the edge today; the true origin behind Cloudflare (very possibly still Emergent, per the written docs, but not independently provable from a DNS lookup alone) is hidden from outside observation. | Likely YES (per documentation) but **not independently provable from outside** | This needs one factual check at cutover time: whoever controls the Cloudflare zone (if it is Cloudflare — the docs never mention Cloudflare by name, so this may itself be worth asking the user about directly) needs to point the proxied hostname at the new Hetzner server's IP instead of Emergent's origin. This is a DNS-adjacent config change, not a DNS zone transfer — the zone itself doesn't need to move providers. |
| Other (release/rollback control) | Emergent's own deployment panel ("click previous release in deployments panel") is documented as the current rollback mechanism | YES, currently | Replaced by the Hetzner cutover checklist's own rollback design (`PRODUCTION_CUTOVER_CHECKLIST.md`) — an equivalent, self-owned mechanism, not something that needs "migrating" so much as replacing with the new design already specified in `INDEPENDENT_HOSTING_PLAN.md`. |
| Payments | Razorpay, with a real, code-confirmed webhook route (`POST /api/webhooks/razorpay`, signature-verified) — independent of Emergent. Per the live pricing page (checked this pass, read-only), all paid tiers are currently marked "Coming Soon" — no live paid transactions appear to be happening in production yet. | NO | NO — but worth noting this lowers the real-world urgency/risk of this particular integration during cutover, since it does not appear to be processing live transactions today |
| Job-board integrations | 9 direct provider adapters (Adzuna, Arbeitnow, Jobicy, Jooble, Reed, RemoteOK, Remotive, TheMuse, USAJobs), each with its own API key or public/no-key access | NO | NO |

### What this table changes about the plan

The single biggest correction to the prior pass's hosting report: **it's
not just MongoDB that's unresolved — production secrets themselves live
inside Emergent's auto-injection mechanism.** Before any cutover, the user
needs to pull the actual current values of every variable in §3 below out
of wherever Emergent stores them today (most likely its dashboard), not
just decide on a new host. This doesn't block continuing to prepare the
migration, but it does mean "confirm MongoDB" and "confirm/retrieve
production secrets" are now two related, both-necessary pre-cutover steps,
not one.
