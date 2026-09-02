# Production Independence Gate Status

Read-only audit, run against commit `85a1bb4` on `milestone-1.1-preview-infra`, 2026-09-02. Nothing was created, modified, deleted, migrated, or deployed by this audit. Every claim below is either live-verified this round (cited as such) or carried forward from a prior round's own cited evidence — nothing here is asserted from memory alone. Where a prior round's claim could be independently re-checked live, it was; one such re-check overturned a prior "AMBER/proven" claim (see Scheduler Requirements).

## Executive Status

**NOT READY**

Production still shows live, current evidence of running on Emergent's platform. The independent Render **validation** environment is now fully proven under real workload (13/13 company sources, 2,929 real jobs, hourly Cron running unattended) — this is a major, genuine milestone — but zero pieces of *production's own* infrastructure (its real database, its real secrets, an independent production Render service, DNS) have been touched, retrieved, or created. Migration cannot start until Gate 4 (secrets) and Gate 3 (database access) move off RED.

## Completed Gates

- **Gate 1 — Production discovered.** Re-verified live this round (fresh `curl` against `notcookedjobs.com`, not reused from a prior report): `__emg_vid`/`__emg_sid` cookies, `via: 1.1 google`, `x-frame-options: ALLOWALL` / `frame-ancestors *;` are all still present today. `GET /api/health` still returns the byte-identical payload this codebase's own route handler produces. Conclusion unchanged and freshly confirmed: production is this codebase, still served through Emergent's platform.
- **Independent validation infrastructure — proven live.** `notcookedjobs-prod-validation` (Render Web Service) + its own Atlas cluster (`jobhunter_ai_prod_validation`) + its own Clerk application (`NotCookedJobs Production Validation`, dev-instance) + its own Render Cron Job for hourly company-source ingestion are all live today. This is the strongest evidence yet that the target production architecture works end-to-end — it just isn't production.
- **Migration tooling built and safety-gated.** `scripts/migration/verify-migration.mjs` exists, auto-discovers collections, enforces source-required / destination-acknowledgment / same-cluster-refusal / preview-name-refusal / a read-only write-blocking proxy. Re-confirmed clean this round (readiness gate check 15).
- **Security baseline green.** `npm run test:security-static` and the 18-point `npm run production:readiness` gate both re-run fresh this round: all pass.
- **Cutover plan fully written.** `PRODUCTION_CUTOVER_PLAN.md`, `PRODUCTION_DATA_MIGRATION_PLAN.md`, `render-production.yaml` all exist, are internally consistent, and contain no destructive or auto-applying logic.

## Remaining Gates

1. **Production database location/credentials — BLOCKED.** No source in this repository or any accessible dashboard reveals production's real `MONGO_URL`. Nothing has been connected to, read from, or guessed.
2. **Production secrets — BLOCKED for every true secret** (`CLERK_SECRET_KEY`, `OPENAI_API_KEY`, `RESUME_ENCRYPTION_KEY`, `CRON_SECRET`, Razorpay secrets, `ADMIN_USER_IDS`/`ADMIN_EMAILS`). These are not observable from outside by design and were not requested from the user in chat, per standing rule.
3. **Independent production Render service — not created.** Only the validation service exists (`notcookedjobs-prod-validation`, still pointed at a validation-only Atlas cluster and validation-only Clerk app). `render-production.yaml` is written and ready but has not been re-applied as a genuinely separate production resource — right now the "production validation" blueprint and the live validation service are the same thing, not two different tiers.
4. **DNS — untouched, correctly.** `notcookedjobs.com` / `www` still resolve through Cloudflare, unchanged.
5. **Production Clerk decision — open.** Whether independent production reuses production's existing dev-mode Clerk instance (`living-wahoo-6.clerk.accounts.dev`) or a new Clerk application is created has not been decided.
6. **Hourly cache-warmup scheduler — newly confirmed dead, not yet fixed.** See Scheduler Requirements — this is a new finding from this audit, not carried forward from a prior round's status.
7. **Git push access — currently unavailable to this session** (see note at the end of this document); does not block the audit itself, but does affect whether this file can be committed automatically.

## Production Environment Variable Matrix

Classification key: **A** = known/recoverable without user intervention (a safe default or a value already publicly observable). **B** = must be supplied by the user (a real secret or a people-identifying value this agent cannot see or invent). **C** = must be regenerated (a new value should be minted, never inherited from an existing environment). **D** = must be preserved exactly from current production (regenerating it breaks existing data or live integrations).

Built from a fresh `grep -r "process.env\."` across `app/`, `services/`, `lib/`, `repositories/`, `middleware.js`, and `next.config.js` this round — not copied from a prior round's list — then cross-checked against `render-production.yaml` and `.env.example`.

| Variable | Purpose | Status | Action | Criticality |
|---|---|---|---|---|
| `MONGO_URL` (new production) | Primary DB connection | RED — new value doesn't exist yet | **C** — create a new Atlas cluster + scoped app user, same pattern already proven for validation | Critical |
| `MONGO_URL` (production's *existing* one, for the one-time migration read) | Needed temporarily to export current production data | RED — unknown, unretrievable by this agent | **B** — user must supply read access for the export step only | Critical |
| `DB_NAME` (new production) | Database name | Open | **C** — new name, never `jobhunter_ai_preview` or `jobhunter_ai_prod_validation` | Medium |
| `NEXT_PUBLIC_BASE_URL` | Canonical URL, sitemap/robots/OG | GREEN — value already known (`https://notcookedjobs.com`) | **A** — set at cutover, not before | Low |
| `CORS_ORIGINS` / `NEXT_ALLOWED_ORIGINS` | CORS allow-list | AMBER — production currently runs the overly-permissive `*`; do not carry that forward | **A** — set explicitly to `https://notcookedjobs.com,https://www.notcookedjobs.com` | Medium (security-relevant, but the value is known) |
| `ALLOW_IFRAME_EMBED` | Emergent-preview iframe affordance | GREEN — confirmed live-`true` on production today, must NOT be carried forward | **A** — leave unset/`false` | Low |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` (production) | Auth | RED — depends on the open Clerk decision below | **B**, with a **D** sub-case if the decision is to keep production's existing dev Clerk instance to preserve current users' accounts | Critical |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` / `..._SIGN_UP_URL` / `..._AFTER_SIGN_IN_URL` / `..._AFTER_SIGN_UP_URL` | Clerk redirects | GREEN — already `/sign-in`, `/sign-up`, `/dashboard`, `/dashboard` everywhere | **A** | Low |
| `OPENAI_API_KEY` | AI provider | RED — true secret | **B** | Critical (core product feature) |
| `GEMINI_API_KEY` | Secondary AI provider | RED, but optional — code degrades if absent | **B** (only if Gemini is wanted live) | Low–Medium |
| `OPENAI_MODEL` / `OPENAI_BASE_URL` / `OPENAI_REALTIME_MODEL` / `OPENAI_REALTIME_VOICE` / `OPENAI_SAFETY_SALT` / `GEMINI_MODEL` / `DEFAULT_AI_PROVIDER` / `NEXT_PUBLIC_DEFAULT_AI_PROVIDER` / `AI_HEAVY_MODEL_OPENAI` / `AI_HEAVY_MODEL_GEMINI` / `AI_MAX_RETRIES` / `AI_REQUEST_TIMEOUT_MS` / `EMBEDDING_MODEL` | AI tuning/config, non-secret | GREEN — sensible defaults exist in `.env.example` | **A** | Low |
| `RESUME_ENCRYPTION_KEY` (production) | AES-256-GCM key encrypting resumes at rest | **RED — the single highest-consequence item in this table** | **D — must be preserved byte-for-byte.** Regenerating it makes every existing production resume permanently unreadable. Never guess, never regenerate speculatively. | **Critical, irreversible if mishandled** |
| `ADMIN_USER_IDS` / `ADMIN_EMAILS` (production) | Admin allow-list | RED — identifies specific real people | **B** | High |
| `ADMIN_BOOTSTRAP_ENABLED` | One-time admin self-provision switch | GREEN — code confirms default-deny, opt-in only | **A** — set `true` briefly during first admin setup on the new host, then unset | Low (already safe by design) |
| `CRON_SECRET` (production) | Bearer auth for `/api/cron/*` | RED, but the intended action is already decided by precedent | **C** — mint a brand-new secret, exactly as was already done twice for the validation environment; never reuse production's current one even if it were recoverable | Medium |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` / `NEXT_PUBLIC_RAZORPAY_KEY_ID` / `PAYMENT_PROVIDER` | Payments | RED — true secrets; live-site audit shows paid tiers currently displaying "Coming Soon," so live-payment status is itself uncertain | **B**, prefer **D** (preserve exactly) if any real payment history/webhook continuity exists — confirm with Razorpay's own dashboard before deciding to rotate | Critical if payments are actually live; otherwise low |
| `RESEND_API_KEY` | Email | GREEN — confirmed referenced in exactly one non-sending health-check flag, no actual send path exists | **A** — not required; a product gap, not a migration blocker | None |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` / `ADZUNA_COUNTRY` / `REED_API_KEY` / `JOOBLE_API_KEY` / `THEMUSE_API_KEY` / `USAJOBS_AUTH_KEY` / `USAJOBS_USER_AGENT` | External job-board providers | AMBER — optional, degrade gracefully if unset | **B** (only if continuity of these specific providers is wanted) | Low |
| `NEXT_PUBLIC_GA_ID` / `NEXT_PUBLIC_SENTRY_DSN` / `NEXT_PUBLIC_CLARITY_ID` / `NEXT_PUBLIC_GSC_VERIFICATION` | Analytics/monitoring/search-console, all public-by-design | AMBER — unknown whether continuity of history matters to the user | **B** if continuity wanted, else **A** (new IDs) | Low |
| `VOICE_INTERVIEW_ENABLED` / `VOICE_INTERVIEW_MAX_PER_DAY` / `VOICE_INTERVIEW_MAX_SESSION_SECONDS` / `VOICE_PROVIDER` | Feature flags | GREEN — safe defaults | **A** | Low |
| `ENTITLEMENTS_AUTO_SEED` / `MAX_RESUME_BYTES` / `VISITS_INCLUDE_BOTS` | Tunables | GREEN — safe defaults | **A** | Low |
| `NODE_ENV` | Runtime mode | GREEN | **A** — `production` | Low |
| `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` | Legacy, confirmed zero code references (re-confirmed this round by grep) | GREEN | **A — do not set at all** on the new host | None |

**Not in `.env.example` today but referenced in code**, worth adding as documentation (harmless, not applied this round): `NEXT_ALLOWED_ORIGINS`, `OPENAI_SAFETY_SALT`, `AI_HEAVY_MODEL_OPENAI`, `AI_HEAVY_MODEL_GEMINI`, `EMBEDDING_MODEL`, `VISITS_INCLUDE_BOTS`, `ADMIN_BOOTSTRAP_ENABLED`, `ENTITLEMENTS_AUTO_SEED`.

## Production Database Requirements

Exactly what's missing (Phase 2, unchanged from prior rounds, re-stated precisely): production's real `MONGO_URL`, its database name, its actual document counts, and whether backups currently exist — none of these are retrievable without the user's own access to wherever production's database credentials live today (most likely inside Emergent's own dashboard). **No connection has been attempted.**

Required collections (auto-discovered by `verify-migration.mjs`, documented here for sanity-checking, not hardcoded into the script): `users`, `resumes`, `resume_versions`, `ats_reports`, `jobs`, `applications`, `application_timeline`, `application_reminders`, `application_documents`, `offers`, `interview_sessions`, `mock_interview_sessions`, `studio_sessions`, `career_profiles`, `career_roadmaps`, `roadmap_items`, `coach_conversations`, `nova_conversations`, `nova_briefings`, `nova_analytics_events`, `nova_recommendation_state`, `favorite_jobs`, `saved_searches`, `job_view_history`, `user_preferences`, `notifications`, `subscriptions`, `subscription_logs`, `payments`, `payment_events`, `coupons`, `referrals`, `referral_rewards`, `usage_history`, `feature_usage`, `ai_feedback`, `ai_usage`, `company_matches`, `audit_logs`, `activity_log`, `visits`, `client_perf`, `client_errors`, plus system collections `pricing_plans`, `feature_registry`, `seo_pages`, `system_config`, `ats_report_cache`, `admin_users`, `admin_audit_log`, `encryption_audit`.

Migration prerequisites, in order: (1) production `MONGO_URL` obtained by the user, (2) a brand-new Atlas cluster created (never reusing preview's or validation's), (3) `mongodump` against production (read-only), (4) `mongorestore` into the new cluster only, (5) `npm run migration:verify` in full mode (source count = destination count, ownership `userId` preserved, zero new orphans, zero duplicates), (6) only then does the new production service point at it. Schema notes worth flagging: exactly one uniqueness constraint exists in the entire schema (`payment_events.eventId`), zero TTL indexes, no DB-level foreign keys (referential integrity is app-level only, keyed on `userId`/`resumeId`/`applicationId`).

**The migration verifier is ready** — auto-discovers collections, checks ownership/orphan/duplicate counts, and its destructive paths are gated behind explicit acknowledgment flags plus a read-only write-blocking proxy (re-confirmed clean this round). It has never been run against real production data because that data is not reachable from here.

## Clerk Requirements

**Validation Clerk** (exists, live, isolated): application "NotCookedJobs Production Validation" (`app_3IjlOzRvbLdhdRZPfKUXHOJIo6q`), Development-instance type, email-only sign-in, its own keys already live in the `notcookedjobs-prod-validation` Render service. Confirmed fully separate from preview's Clerk app (`complete-grackle-1515`) and from production's real Clerk app (`living-wahoo-6`) — no shared users between any of the three.

**Production's current Clerk** (re-confirmed live this round via public, non-secret publishable-key inspection): `living-wahoo-6.clerk.accounts.dev`, a `pk_test_`-format key on a `*.clerk.accounts.dev` domain — a **development-mode instance**, not a `pk_live_` production application with a custom domain, despite serving real production traffic today.

**Open decision for independent production** (not this agent's to make): (a) keep pointing at `living-wahoo-6` so existing users' accounts are preserved with zero migration, staying on a dev-mode instance a while longer, or (b) create a genuinely new production-grade Clerk application (likely promoted to Clerk's Production instance type, which requires custom-domain verification — a DNS-adjacent step that should happen at the cutover stage, not before) and separately plan how existing users re-authenticate. Repository-side, either choice needs **zero code changes** — every Clerk touchpoint (`middleware.js`, `app/layout.js`, `next.config.js`'s `img.clerk.com` allowlist) is purely environment-variable driven.

## Scheduler Requirements

Every scheduled/background job in the codebase, with its real, freshly-verified status:

| Job | Mechanism | Status (verified this round) |
|---|---|---|
| Company career-source ingestion (Greenhouse/Lever/Ashby → jobs DB) | Render Cron Job `notcookedjobs-validation-company-ingestion`, hourly (`0 * * * *`) | **WORKING, independent of GitHub Actions.** Confirmed live in the prior session: 13/13 companies, 2,929 jobs, verified via direct database-endpoint polling (not Render's own pass/fail badge, which is cosmetically wrong — see note below). Targets validation only. |
| Job-search cache warmup (`POST /api/cron/warm-jobs-cache`) | `.github/workflows/hourly-cache-warmup.yml`, GitHub Actions `schedule` + `workflow_dispatch` | **NEWLY CONFIRMED DEAD THIS ROUND — not previously caught.** Live-checked this workflow's own GitHub Actions run history: **"This workflow does not exist"** / **0 workflow runs, ever**. Root cause: this file, like the ingestion workflow before it was fixed, exists only on `milestone-1.1-preview-infra`, never on `main` (GitHub's actual default branch) — and GitHub's own documented rule is that `schedule`/`workflow_dispatch` triggers only fire for a workflow file present on the default branch. It has never fired once, on any schedule, since it was written. Separately and independently: the `PREVIEW_CRON_SECRET` repository secret it depends on was **never created** — only `VALIDATION_CRON_SECRET` exists in this repo's Actions secrets today (confirmed by reading the Secrets page directly). Even if the branch problem were fixed, the workflow would still no-op (it's designed to skip, not fail, when the secret is absent). This is a real, currently-broken piece of infrastructure a prior round incorrectly called "AMBER — replacement mechanism exists and is proven on preview." It is not proven; it has never run. |
| Migrations / schema changes | None exist — app is schemaless/additive | N/A |
| Production equivalent of either job | Not yet created | Both need a production-pointed Render Cron Job (same pattern now proven for ingestion) once production infrastructure exists; a production CRON_SECRET must be freshly minted (classified **C** above), never inherited |

Recommendation for the cache-warmup gap specifically (not implemented this round — read-only audit): apply the same fix already proven for ingestion — a Render Cron Job hitting the existing, unchanged `/api/cron/warm-jobs-cache` endpoint — rather than trying to fix the GitHub Actions default-branch problem, which would require merging workflow files to `main` (a deliberate, separate, explicitly-approved decision per standing constraints, not something to do as a side effect of fixing a cron job).

## Emergent Dependency Inventory

| Item | Classification |
|---|---|
| `__emg_vid` / `__emg_sid` cookies on live production responses | **production-critical evidence** (not code in this repo — injected by whatever wraps production; nothing to remove from the repository, but proof production hasn't moved yet) |
| `ALLOW_IFRAME_EMBED` env var + `next.config.js` code path | **must remove/leave-unset before cutover** (already the practice on every independent host today; the code path itself is harmless to leave, cosmetic cleanup only) |
| `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` (documented names only) | **harmless legacy** — zero runtime references anywhere (re-confirmed this round), safe to never set on any host |
| `.emergent/cron/*` (`watch_crons.sh`, `webhook_crond.sh`) | **can remove only after cutover** — confirmed 100% inert on Render (excluded via `.dockerignore`), but may still be load-bearing for whatever Emergent's own control plane does with production today; deleting it now is not this repo's decision to make safely |
| `.emergent/emergent.yml`, `.emergent/markers/*` | **can remove only after cutover** — pure Emergent workspace bookkeeping, never read by app code, but same caution as above |
| Comments in `services/ai/providers/index.js`, `services/cron/cache-warmup.service.js`, `services/security/audit.js` referencing Emergent | **documentation only** — each explicitly documents the *absence* of a dependency, not a dependency itself |
| Every `.md` file in this engagement's own audit corpus mentioning Emergent | **documentation only** |
| Legacy Emergent CORS hostnames in `next.config.js` | **already removed** (Round 9, commit `e5bd29c`, re-confirmed zero remaining references) |

**Net result for the independent Render runtime specifically: zero production-critical code dependencies.** Every remaining Emergent reference either documents the app's own independence, or is inert plumbing that is unsafe to delete only because production itself may still depend on Emergent's control plane around it — not because the application needs it.

## Security Gate

Re-run fresh this round, not reused from a prior pass:

- `npm run test:security-static` → **PASS** (no client-supplied-`userId`-override pattern).
- `npm run production:readiness` → **18/18 PASS.**
- Client `userId` cannot override the authenticated one — confirmed by the passing static test above.
- Tenant isolation — `tests/security/tenant-isolation.mjs` exists and is unchanged; it requires a live `MONGO_URL` to actually execute, which this sandbox does not have, so this remains "available, not live-run" — an existing, previously-flagged test-infrastructure gap, not a new regression.
- Admin bootstrap — read `services/admin/admin-users.service.js` directly this round: access is default-deny (`isAdminUser` returns `false` unless an env allow-list matches, a DB record exists, or `ADMIN_BOOTSTRAP_ENABLED==='true'` is explicitly set AND the `admin_users` collection is still empty). No standing "first caller wins" behavior.
- Admin least-privilege — confirmed the same file: static env allow-list wins first, DB-backed grants second, bootstrap last and self-disabling once any admin exists.
- No production credentials committed — `.env` and `.env.*` are gitignored; `git log --all -- .env` returns no history of it ever being committed.
- No obvious secret leakage — nothing in this session printed, echoed, or persisted a secret value at any point.

## Deployment Gate

- **Dockerfile**: exists, exposes port 3000 (readiness gate check 4).
- **Standalone Next.js build**: proven live on the validation service (this is what serves `notcookedjobs-prod-validation.onrender.com` today).
- **`render-production.yaml`**: exists, uses the same Dockerfile (no duplicate build definition), pinned to `milestone-1.1-preview-infra` (not `main`), health check at `/api/health`, no `domains:` block, no live `notcookedjobs.com` reference.
- **Production readiness gate**: 18/18, re-run this round.
- **Health endpoint**: `/api/health` route confirmed present and live-matching on both preview/validation and production.
- **API routing**: single-origin monolith (`/api/...`), no separate API domain to reconcile.
- **Static asset handling**: unchanged from the already-proven preview/validation build.
- **Custom domain / TLS**: not yet configured for any independent service — deliberate, per `render-production.yaml`'s own header comment, until the cutover's VALIDATION phase passes. Cloudflare should stay in front at cutover (recommended, not required) so TLS termination is unchanged for visitors.
- **Environment variables**: full matrix above.

## DNS/Cutover Prerequisites

DNS has not been touched, will not be touched by this audit, and is confirmed still pointed at Cloudflare's anycast IPs in front of Emergent. The exact future sequence, none of it started:

1. Independent production environment ready — new Render service (not the validation one) deployed from `render-production.yaml`, health-checked.
2. Production secrets configured — every **B**/**C**/**D** row above filled in Render's dashboard (never in chat, never committed).
3. Production database migration — `mongodump` from the real source once (2) unblocks it, `mongorestore` into a brand-new Atlas cluster.
4. Migration verification — `npm run migration:verify` full mode, zero discrepancies.
5. Application validation — smoke-test the new production service at its Render-issued hostname (auth, resume upload/decrypt with the preserved key, job search, payments if live) before it is anywhere near the real domain.
6. Final readiness gate — `npm run production:readiness` clean against the exact commit being deployed.
7. DNS switch — lower TTL a day ahead, then repoint Cloudflare's record for `notcookedjobs.com`/`www` at the new Render service; keep Cloudflare's proxy enabled so TLS termination is unchanged for visitors.
8. Post-cutover verification — confirm real traffic is being served correctly, `/api/health`, sign-in, and a sampled real user flow.
9. Rollback window — minimum 7 days with Emergent's old host left fully running and untouched; rollback is just repointing DNS back, since nothing on the old side is ever modified.
10. Emergent shutdown — only after the rollback window passes with zero incidents, gated on `EMERGENT_ZERO_DEPENDENCY_CHECKLIST.md` reaching fully checked (currently 0 of 19 for production).

## Data Migration Prerequisites

**Must be migrated**: every user-owned collection listed above, with `userId` ownership preserved exactly — no merging across tenants. **Must not be migrated**: anything from preview's or validation's own databases into production (they are, and must stay, completely separate data sets); no synthetic/fabricated data of any kind. **Encryption-key requirement**: `RESUME_ENCRYPTION_KEY` must be the exact existing production value — this is the one migration prerequisite that cannot be recovered after the fact if lost, unlike `CRON_SECRET`, which can simply be reissued. **User ownership**: `userId` is the sole ownership key across the schema; no DB-level foreign keys exist, so the migration verifier's orphan/duplicate checks are the only integrity guard. **Indexes**: exactly one uniqueness constraint (`payment_events.eventId`), zero TTL indexes — `mongodump`/`mongorestore` preserves both automatically. **Duplicate/orphan risk**: covered by `verify-migration.mjs`'s explicit count-matching and orphan-detection logic; not yet exercised against real data. **Rollback**: trivial by construction — the destination is always a new, empty database; an aborted migration is rolled back by simply discarding it, since the source is never written to.

## Rollback Requirements

DNS rollback (repoint back to Emergent) is the primary mechanism and is cheap because nothing on the Emergent side is ever modified during this whole plan. Database rollback is equally cheap for the same reason — production's original database is never written to; a bad migration just means discarding the new copy and re-running it. The only genuinely irreversible action anywhere in this plan is rotating `RESUME_ENCRYPTION_KEY` away from production's real value, which is exactly why it is the one variable marked **D** with no exceptions.

## Exact Human Actions Required

- Retrieve production's real `MONGO_URL` (or grant this agent/session read access) from wherever it currently lives — most likely Emergent's own dashboard.
- Retrieve or decide the fate of every **B**-classified secret above (`CLERK_SECRET_KEY`/publishable key for production's real Clerk instance, `OPENAI_API_KEY`, `ADMIN_USER_IDS`/`ADMIN_EMAILS`, Razorpay keys) from wherever they currently live.
- Locate and hand over (or grant access to) production's real `RESUME_ENCRYPTION_KEY` specifically — this cannot be regenerated without destroying existing resumes.
- Decide the Clerk path: keep `living-wahoo-6` for production, or approve creating and promoting a new production-grade Clerk application.
- Decide whether Razorpay's existing live keys/webhook should be preserved (`D`) or rotated (`B`) — this affects live payment/webhook continuity and needs your call, not a guess.
- When ready, explicitly approve creating a genuinely separate production Render service from `render-production.yaml` (distinct from the current validation service) and approve the DNS cutover step when that stage is reached — both are one-way-ish, high-visibility actions this agent will not take without that approval regardless of how ready the rest of the checklist looks.
- Restore this session's GitHub push access if you want this audit document committed automatically (see the note at the end of this file) — or say the word and this agent will hand you the exact `git diff`/patch instead.

## Exact Next Claude Actions

1. If asked: apply the same Render-Cron-Job fix already proven for company ingestion to the dead `hourly-cache-warmup.yml` job (new Render Cron Job, existing unchanged endpoint, validation-only) — smallest, lowest-risk piece of remaining scheduler work, and it doesn't touch anything production-adjacent.
2. If asked: add the currently-undocumented env vars (`NEXT_ALLOWED_ORIGINS`, `OPENAI_SAFETY_SALT`, `AI_HEAVY_MODEL_OPENAI`/`_GEMINI`, `EMBEDDING_MODEL`, `VISITS_INCLUDE_BOTS`, `ADMIN_BOOTSTRAP_ENABLED`, `ENTITLEMENTS_AUTO_SEED`) to `.env.example` — a harmless documentation-only change.
3. Once the user supplies (or grants access to) production's `MONGO_URL`: run `scripts/migration/verify-migration.mjs` in dry-run/read-only mode against it to get real collection counts and confirm the auto-discovery logic matches the documented list above — still zero writes, zero risk to production.
4. Once the user decides the Clerk path and supplies (or approves reusing) the relevant keys: fill in `render-production.yaml`'s blank fields and stand up the actual independent production Render service (separate from validation) — the same, already-proven Blueprint workflow used for validation.
5. Only after 3 and 4, and only with explicit approval: proceed to the VALIDATION phase of `PRODUCTION_CUTOVER_PLAN.md`.

---

**Note on this session's own limitation, disclosed for completeness**: this cloud sandbox's git credentials for `github.com/gauravgemini1992/jobhunter-ai-emergent` were not usable when this audit was written (`git fetch`/`push` both failed authentication, and the GitHub API/raw-content routes report "GitHub access to this repository is not enabled for this session"). Read-only verification against GitHub itself (Actions run history, repository secrets list, branch list, default branch) was still completed successfully this round via the user's own linked browser session, which is what surfaced the dead cache-warmup workflow. This file exists locally in the checkout at commit `85a1bb4` + this new file; it has **not** been committed or pushed, since this session cannot currently authenticate to do so. It's ready to commit/push as soon as push access is available, or can be handed over as a diff/file on request.
