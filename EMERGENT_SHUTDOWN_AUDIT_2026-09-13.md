# NOTCOOKEDJOBS — FINAL INDEPENDENT HOSTING STATUS
### Audit performed 2026-09-13, continuing from `EMERGENT_EXIT_STATUS_2026-09-12.md`. Audit only — no code, config, DNS, billing, or data changes were made.

---

## 1. GIT / SOURCE OF TRUTH

- Current branch: `milestone-1.1-preview-infra`
- Current local HEAD: `35ae8d8` (sandbox clone commit; content-identical to pushed `788e051` — the hash differs only because of the established `git am`-on-Mac shipping mechanism, which changes committer metadata, not content)
- GitHub branch HEAD: `788e0516ec99562c936a4ed1b836e32cceef5460`. I could not run `git fetch`/`git ls-remote` directly against GitHub from this sandbox this session (`fatal: could not read Username for 'https://github.com': terminal prompts disabled` — no credential helper for non-interactive HTTPS here; this is a repeated, known sandbox limitation, reported honestly rather than worked around). Instead this is confirmed **indirectly but concretely**: Render's own deploy records for both `notcookedjobs-production` and `notcookedjobs-prod-validation` independently resolved commit `788e051`'s full commit message (verbatim, matching what was authored) when it triggered new deploy attempts on both services — Render can only do this by reading the commit from GitHub, so this is real evidence, not memory.
- Local unpushed commits: none.
- GitHub commits accounted for (all confirmed present via Render's independent resolution of each, across two services' deploy histories): `cc4489f` ✓ (currently live), `7af368d` ✓, `4971368` ✓, `144df3c` ✓, `af295c6` ✓, `9ae1cbd` ✓, `237239d` ✓, `009fed7` ✓, `a5cee52` ✓, `788e051` ✓ (HEAD).
- Branch divergence: none detected.
- Working tree status: clean (`git status --short` empty).
- Untracked files: none.
- Latest intended application commit: `a5cee52` (P0-8 feature). Latest report commit: `788e051`.
- `main` and `be410b7`: not touched this session (zero git write operations were performed).

---

## 2. EMERGENT DEPENDENCY AUDIT

A fresh, repo-wide case-insensitive search for "emergent" returned **161 files**. Breakdown:

- **~120 files — Category E (historical/documentation-only).** Every `.md` audit/round/report file at the repo root, `docs/`, `ops/`, and `testing/` — these narrate the migration's history and do not run in production.
- **~30 files under `scripts/migration/` — Category D (migration-only).** The Emergent→Atlas migration CLI tooling (`migrate.mjs`, `emergent-production-restore-gate.mjs`, `emergent-export-adapter.mjs`, etc.). Confirmed **not** part of the production runtime: the Dockerfile's own comment states Next.js's `output: "standalone"` file tracer only bundles files actually imported from `app/`or `services/`, and nothing there imports `scripts/migration/*`.
- **~15 legacy Python scripts (`backend_test_*.py`, `phase8_*.py`, `interview_*.py`, `nova_*.py`, `test_studio_v404.py`) — Category F (dead/unused).** Leftovers from the original Emergent-generated scaffold, predating the current Next.js `.mjs` test suite under `tests/`. Not invoked by any current test runner I could find.
- **`.emergent/` directory (markers, cron scaffold, `emergent.yml`) — Category F (dead/unused), confirmed not just assumed.** It is listed in `.dockerignore`, and the Dockerfile contains zero references to it — it never enters the production Docker build context at all.
- **Actual application code — the only category that matters for "is there a live dependency," individually inspected:**
  - `app/api/[[...path]]/route.js`: one comment citing "Sept 2026 Emergent-exit security audit finding" as the rationale for a CORS default — historical rationale, not a dependency.
  - `services/ai/providers/index.js`: direct quote — *"NotCookedJobs is independent of Emergent: each provider uses only its own direct env vars... There is no Emergent LLM proxy fallback."* This is proof of **non**-dependency.
  - `.env.example`: `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` are commented out, labeled *"DEPRECATED, no longer used by the app... do not set these for the independent deployment."*
  - `render.yaml` / `render-production.yaml`: cutover-intent comments only; `render-production.yaml` is itself a **prepared-but-not-yet-fully-reconciled blueprint** (its own header: *"nothing in this repository, this commit, or this CI pipeline auto-applies it"*) — the live service's actual settings have been confirmed (Sep-12 report) to have manually drifted from this file at least once, so this YAML is a reference document, not a live mirror.
  - `Dockerfile`: title comment *"NotCookedJobs — independent, Emergent-free production image."*
  - `middleware.js`: zero "emergent" matches (checked directly).

**CONCLUSION: zero Category A (production runtime) or Category B (production data) Emergent dependencies found**, consistent with three prior independent audit passes (Sep 1, Sep 11, Sep 12) and re-confirmed today after 5 more feature phases shipped since Sep 12 introduced no new Emergent references.

**Scope caveat, stated honestly:** I individually inspected the highest-risk files (route.js, AI provider registry, storage layer, Dockerfile, both render YAMLs, `.env.example`, middleware). I did not open all ~30 migration scripts or all ~15 legacy Python files line-by-line this session — their classification rests on file-path pattern plus the Dockerfile's own file-tracer evidence, which is sufficient to answer "Category A/B?" (no) but not a byte-for-byte re-audit of all 161 files.

---

## 3. MONGODB ATLAS MIGRATION

Verified **live**, via direct MongoDB Atlas API queries this session (read-only: `list-projects`, `list-clusters`, `list-databases`, `list-collections`, `count` — no write, no migration, no deletion):

- Atlas project `jobhunter_ai_prod` (`6a98792c94e52b89532303c1`) → cluster `notcookedjobs-prod` (**FREE tier**, AWS AP_SOUTH_1, state `IDLE`, not paused) → database `jobhunter_ai_prod`, 71.5 MB, **62 collections**.
- Separate project `jobhunter_ai_prod_validation` → cluster `notcookedjobs-prod-validation` (also FREE tier, AP_SOUTH_1, IDLE) — correctly isolated from production.
- **Both clusters are Atlas FREE (M0) tier — no continuous Cloud Backup capability exists at the database layer.** This matches a concern already raised in `PHASE_6C_PRODUCTION_BACKUP_PLAN.md` and is a real operational gap independent of Emergent.
- **Migration evidence found**: three collections carry the suffix `__staging_emergent-restore-2026-09-11T21-50-36-066Z-eaed0632` (`feature_registry`, `system_config`, `pricing_plans`) — literal proof a real Emergent-source restore ran against this Atlas cluster on 2026-09-11. I compared document counts between each staged collection and its live counterpart: **14=14, 13=13, 11=11 — exact matches**. This is consistent with a verified, successful restore whose staging snapshot was simply retained rather than deleted, not with an incomplete/diverged migration.
- **15 additional `__archived_<timestamp>` collections** exist (interview_sessions, resumes, notifications, ai_usage, feature_usage, usage_history, ats_reports, admin_audit_log, seo_pages, visits, client_errors, audit_logs, nova_analytics_events, perf_samples, subscription-adjacent), all created within the same ~17.5-second window — a single batch "archive-before-transform" operation, not 15 separate incidents. Harmless leftovers; a cleanup decision, not a blocker.
- Production code's Mongo connection is driven by exactly two env vars (`MONGO_URL`, `DB_NAME` — per `docs/ENV_VARIABLES.md`), with no alternate/fallback Emergent-Mongo code path anywhere (consistent with Section 2's zero-Category-A/B finding).

**Can production code operate entirely against Atlas without Emergent? YES**, by direct code evidence — the data layer has exactly one connection path, and it is not Emergent-aware.

---

## 4. DATA COMPLETENESS

Live counts pulled directly from Atlas this session:

| Domain | Collection(s) | Count | Classification |
|---|---|---|---|
| Users | *(none — Clerk is the identity system of record)* | — | NOT REQUIRED |
| Career profiles | `career_profiles` | 1 | MIGRATED / LIVE |
| Resumes | `resumes` (+1 archived) | 4 | MIGRATED / LIVE |
| Resume versions | `resume_versions` | exists | LIVE (count not pulled) |
| ATS reports | `ats_reports` (+cache, +1 archived) | 3 | MIGRATED / LIVE |
| Applications | `applications` | 0 | PROVISIONED EMPTY |
| Application timeline | `application_timeline` | tied to applications | PROVISIONED EMPTY |
| Application reminders | `application_reminders` | 0 | PROVISIONED EMPTY |
| Notifications | `notifications` (+1 archived) | 24 | MIGRATED / LIVE |
| Interviews / sessions | `interview_sessions` (+1 archived) | 11 | MIGRATED / LIVE |
| Interview recordings | *(no standalone collection found)* | — | **UNKNOWN** — likely embedded in `interview_sessions`, not independently confirmed this session |
| Offers | `offers` | 0 | PROVISIONED EMPTY |
| Subscriptions | `subscriptions` (+logs) | 0 | PROVISIONED EMPTY |
| Payments | `payments`, `payment_events` | 0 | PROVISIONED EMPTY |
| Usage / AI data | `ai_usage` (+archived), `usage_history` (+archived) | exists | LIVE |
| Nova data | `nova_briefings`, `nova_recommendation_state`, `nova_analytics_events` | exists | LIVE |
| Preferences | `user_preferences` | exists | LIVE |
| Admin data | `admin_users`, `admin_audit_log` | 1 | LIVE |
| Job ingestion (not asked, but load-bearing) | `ingested_company_jobs` | **10,470** | REGENERATED / LIVE at real scale |

**Honest read of this picture:** this is a genuine pre-revenue, pre-launch product — one real/test account, a handful of documents in every user-facing domain, zero applications/offers/subscriptions/payments. The job-ingestion pipeline (which runs independent of any user) has real, substantial data. Every domain the audit asked about has its expected collection present in Atlas — no domain is silently missing. I am not claiming any collection was migrated where I did not pull direct evidence.

---

## 5. FILE / DOCUMENT STORAGE — CRITICAL

- `packages/storage/provider-factory.js` selects a provider via `STORAGE_PROVIDER`. Per the module's own header comment: *"`STORAGE_PROVIDER` is left unset in every environment today (dev, this sandbox, and — per the Phase D/E rules — production too, since no cloud storage account has been created). 'memory' is therefore always what actually runs right now."*
- **The `'memory'` provider is an in-process JavaScript `Map`** — explicitly non-durable. It does not survive a restart or redeploy.
- `'r2'` (Cloudflare R2, S3-compatible) is a **complete, real implementation** (`r2-provider.js`) but is **not active** — it requires `STORAGE_PROVIDER=r2` plus real `R2_*` credentials, neither of which exist yet (per the Sep-12 report: *"Cloudflare account access for R2... still needed"*, unchanged today). `'s3'`/`'b2'` are named stubs that throw immediately if selected.
- A repo-wide call-site search found **exactly one feature** that actually calls this storage layer: **interview recordings** (`services/interview/recording.service.js`). Resumes/ATS/DOCX content are not confirmed to route through this layer — the evidence (absence of other call sites, plus the known AES-256 text-encryption pattern in `services/security/encryption.js`) points to resume *text* being stored directly in MongoDB documents, not as raw files in object storage, but I did not trace the full resume-upload path end-to-end this session, so I'm not stating that as fully confirmed.

**Practical implication, stated plainly: any interview recording uploaded to production right now has no durable home. It exists only in that Node process's memory and is lost on the next deploy or restart.** This is real and current — independent of Emergent, not caused by it — but it is exactly the kind of "could user data be lost" finding this audit was asked to catch, so it's reported here prominently rather than buried.

I found no evidence any file exists *only* inside Emergent's infrastructure today (recordings are Render-era only; resumes appear Mongo-text-based) — but I did not fully trace historical/pre-migration resume uploads specifically, so I can't rule that out with certainty for older records.

---

## 6. AUTHENTICATION

Clerk is the auth provider (`CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` — names only). Zero "emergent" references found in `middleware.js` (checked directly) or in any auth-named file across the 161-file sweep. Clerk is a third-party identity SaaS that Emergent never intermediated. **No Emergent dependency for authentication, for any operation.**

---

## 7. AI PROVIDERS

`services/ai/providers/index.js` is the provider registry. Required env vars (names only): `OPENAI_API_KEY` and/or `GEMINI_API_KEY` — either enables AI features, selected per-call with no platform coupling. `.env.example` shows `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` explicitly commented out and marked deprecated. **Zero Emergent AI dependency remains in the live code path.**

---

## 8. EMAIL

Resend is the provider. Env vars (names only): `RESEND_API_KEY`, `RESEND_FROM_EMAIL`. Per the Notifications phase's own implementation, the email adapter factory returns a real Resend adapter **only when both vars are set**; otherwise it preserves an honest `NotConfiguredError` stub rather than fabricating delivery. **Whether these are actually set in the live Render environment is UNKNOWN** — no read-only tool exists in this session to check env var presence/values, and I am not treating "unconfigured" as a failure per your instruction — classifying as **OPTIONAL / NOT CONFIGURED-OR-UNKNOWN**. No Emergent dependency either way.

---

## 9. PAYMENTS

Razorpay is fully implemented at real depth (`services/payments/provider.factory.js`, `provider.interface.js`, and five files under `services/payments/providers/razorpay/`) — not a stub. Env vars (names only): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. Live Atlas data shows `subscriptions`=0, `payments`=0 — consistent with a built-but-pre-revenue integration, not a broken one. **Live credential configuration is UNKNOWN** (same visibility limitation as email) — not inventing a configuration state either way. No Emergent dependency.

---

## 10. RENDER / HOSTING

| | notcookedjobs-production | notcookedjobs-prod-validation |
|---|---|---|
| Service ID | srv-dach4qh5efls73ee9rjg | srv-dabrh0on74is7387nj0g |
| Branch | milestone-1.1-preview-infra | milestone-1.1-preview-infra |
| Docker | env=docker, context ".", `./Dockerfile` | identical |
| Health check | `/api/health` (confirmed correct — the Sep-12-reported drift has evidently been fixed since) | `/api/health` |
| Auto-deploy | yes / on commit | yes / on commit |
| Deployed commit | `cc4489f` (live) | `cc4489f`-equivalent (live) |
| Region / plan | singapore / 0.5c-512mb, 1GB disk at `/mnt/migration` | oregon / starter, no disk |
| Current health | live, not suspended | live, not suspended |

Both correctly point at the intended repo/branch. Both are blocked from deploying the 9 queued newer commits by the same workspace build-pipeline-minutes billing limit (fully diagnosed in this session's prior turn, not re-litigated here). No Render configuration was changed.

---

## 11. CRON / BACKGROUND PROCESSING

- **Company job ingestion (production)**: cron `notcookedjobs-production-company-ingestion`, hourly, Node script, CRON_SECRET-gated. **Currently FAILING** — the most recent run logged `"❌ Your cronjob failed because of an error: Exited with status 1"` at 2026-09-13T20:01:23Z (minutes before this audit). Root cause not diagnosed this session (would require reading the ingestion script's own logic in depth — flagged as a genuine follow-up, not guessed at).
- **Company job ingestion (validation)**: cron `notcookedjobs-validation-company-ingestion`, image-based curl hitting its own API — **confirmed SUCCEEDING**, `lastSuccessfulRunAt: 2026-09-13T20:01:46Z`.
- **Notifications/reminders processor**: the code exists (`POST /api/cron/process-reminders`, per the Notifications phase commit), but **no corresponding Render Cron Job exists** — checked twice via `list_services` this session, and grepped for in both `render.yaml` and `render-production.yaml` (no match either place). The feature is reachable only via manual authenticated POST right now, not on any schedule. This is a real gap between the shipped commit's claim ("own Render Cron Job") and what actually exists in the workspace.
- **Email retry / offer expiry processing**: both live inside the same reminder-processor pass, so they inherit the same "no scheduler" gap.
- **Cache warmup**: `.github/workflows/hourly-cache-warmup.yml` exists as a GitHub Actions-based scheduler (external to Render) — not independently re-verified as currently succeeding this session (GitHub Actions run history isn't reachable with the tools available here).

**None of this has any Emergent dependency** — but two real, Emergent-independent operational gaps exist: the ingestion cron is presently broken, and the reminders processor has no scheduler at all.

---

## 12. JOB INGESTION

Multi-source adapters (Adzuna/Reed/Jooble/The Muse/USAJobs, per `docs/ENV_VARIABLES.md`'s optional keys) feeding the same Atlas database — no separate or Emergent-hosted destination. Production count: **10,470 real documents** in `ingested_company_jobs`, live-verified. This count reflects **past successful runs** — the pipeline's *most recent* run failed (see Section 11), so I'm reporting both facts plainly rather than letting the large historical count imply current health. No Emergent dependency.

---

## 13. DOMAIN / DNS

Fresh DNS resolution performed this session (Python `socket.gethostbyname_ex`, not memory):

| Hostname | Resolves to |
|---|---|
| `notcookedjobs.com` | `162.159.142.117`, `172.66.2.113` (Cloudflare anycast) |
| `www.notcookedjobs.com` | same two IPs |
| `notcookedjobs-production.onrender.com` | `216.24.57.15`, `216.24.57.7` (Render's own origin IPs, reverse-resolving to `gcp-us-west1-1.origin.onrender.com.cdn.cloudflare.net`) |

**These are two completely different address pairs.** `notcookedjobs.com` is definitively **not** currently pointed at the Render production service — unchanged from the Sep-12 finding. I attempted to independently re-confirm the exact live origin (Emergent specifically) via response headers using WebFetch; it confirmed the site is live and serving real NotCookedJobs content, but the tool does not expose raw HTTP headers, so I could not re-derive the "Emergent signature header" finding fresh this session — reporting that tool limitation honestly rather than asserting a header match I didn't actually see. Combining fresh DNS evidence (conclusively not Render) with yesterday's header evidence (unchanged) and the site being demonstrably live, Emergent remains the overwhelmingly most likely current public origin.

Render custom-domain status (has `notcookedjobs.com` even been *added* to the Render service yet, independent of DNS) is **not observable** via the Render tools available this session — genuinely unknown, not guessed.

**Exact action required when ready** (per Render's own documented process): add `notcookedjobs.com`/`www` as custom domains on `notcookedjobs-production` in the Render dashboard → in the DNS provider holding the zone (Cloudflare, per current evidence), set the apex record to CNAME `@` → `notcookedjobs-production.onrender.com`, proxy OFF ("DNS only") until Render issues a certificate → re-enable proxying once verified. No DNS change was made.

---

## 14. PRODUCTION FEATURE COVERAGE

Mapped against `cc4489f` (the currently-live commit) only — nothing called "live" merely because it exists on GitHub:

| Feature | Status |
|---|---|
| Resume Intelligence (Steps A-J) | **LIVE NOW** — this is `cc4489f` itself |
| Offer Intelligence (frontend, Steps B-I) | PUSHED BUT NOT DEPLOYED (`144df3c`) |
| Notifications & Reminders | PUSHED BUT NOT DEPLOYED (`af295c6`/`9ae1cbd`) — and **PARTIAL even once deployed**, since its Render Cron Job was never created (Section 11) |
| P0-8 Readiness/Improvement Plan | PUSHED BUT NOT DEPLOYED (`a5cee52`/`788e051`) |
| P0-10 Admin Configuration | PUSHED BUT NOT DEPLOYED (`237239d`/`009fed7`) |
| P0-9, P0-11 | NOT IMPLEMENTED — correctly never started |

---

## 15. EMERGENT SHUTDOWN DECISION

**YELLOW.**

The application's code and data layers have no Emergent dependency (Section 2/3: zero Category A/B, four independent audits agree). But the live public domain is still, right now, most likely served by Emergent — not because the code needs it, but because the DNS cutover was never performed. That is precisely the YELLOW definition: *"Emergent is not required for normal application runtime, but one or more migration/cutover actions must happen before safe shutdown."* GREEN is not justified — shutting down Emergent today would very likely take the real public site down. RED is not justified either — nothing found here is a deep code/data coupling; it is a bounded, known set of cutover actions.

---

## 16. EXACT BLOCKERS

**CRITICAL**
1. DNS cutover never performed — `notcookedjobs.com` still resolves away from Render (fresh-verified today). Shutting down Emergent now would very likely take the live site down.
2. Whether `notcookedjobs.com` has even been *added* as a custom domain in Render is unknown — a prerequisite to #1.

**REQUIRED BEFORE CUTOVER**
3. Render build-pipeline-minutes billing limit (already fully diagnosed) blocks 4 completed feature phases from ever reaching production, cutover or not.
4. Production job-ingestion cron is currently failing (exit 1, most recent run).
5. Reminders/notifications processor has no Render Cron Job at all.

**REQUIRED BEFORE SHUTDOWN**
6. Interview recording storage is non-durable (in-memory only) — needs an R2 activation decision or an explicit accepted-risk decision.
7. Live Render env var presence for `RESEND_*`/`RAZORPAY_*`/`CLERK_*`/AI keys could not be verified this session (no read tool, by design) — worth a direct dashboard check before assuming they're set.
8. 3 staging + 15 archived Atlas collections from the Sep-11 migration batch should be reviewed (keep deliberately, or clean up) — not urgent.
9. Both Atlas clusters are FREE tier with no continuous backup — a conscious decision worth making before calling data "safe" long-term.

**OPTIONAL / POST-LAUNCH**
10. ~15 dead legacy Python test scripts and the unused `.emergent/` scaffold directory are safe to delete whenever convenient (confirmed excluded from the production image already).
11. Reconcile `render-production.yaml` against the live service's actual (known-drifted) dashboard settings.

---

## 17. EXACT FINAL SHUTDOWN PLAN

**PHASE A — BEFORE CUTOVER**
1. Resolve the Render build-pipeline-minutes billing limit.
2. Add `notcookedjobs.com` (+`www`) as a custom domain on `notcookedjobs-production` in the Render dashboard; note the exact target value Render displays.
3. Diagnose and fix the failing production ingestion cron.
4. Create the missing Render Cron Job for the reminders/notifications processor.
5. Decide: activate R2 for recordings, or explicitly accept ephemeral recordings for now.
6. Confirm required env vars are actually set on the live production service (dashboard check, not this session).

**PHASE B — RENDER FINAL DEPLOYMENT**
1. Once billing clears, let the queue deploy (`788e051` becomes live) or trigger manually.
2. Verify Offers/Notifications/P0-8/P0-10 actually function against live Atlas data.
3. Re-run the full regression/security suite against the newly-live build.

**PHASE C — DOMAIN CUTOVER**
1. In the DNS provider holding the zone, set the apex record to CNAME `@` → `notcookedjobs-production.onrender.com`, proxy off until certificate issuance.
2. Wait for Render to confirm the domain verified with a valid certificate.
3. Re-enable proxying if desired; repeat for `www`.
4. Confirm Clerk's allowed origins include the production domain.

**PHASE D — PRODUCTION VERIFICATION**
1. Re-run this session's exact DNS check — confirm `notcookedjobs.com` now resolves to Render's addresses.
2. Full authenticated user-journey smoke test (signup → resume → ATS → interview → logout) — never yet performed against a deployed environment; do this with explicit approval before or immediately after cutover.
3. Confirm `/api/health` and key routes respond correctly on the new public domain specifically.

**PHASE E — EMERGENT SHUTDOWN**
1. Burn-in period (~1-2 days minimum) on the cut-over production environment before touching Emergent.
2. **Stop** (do not delete) Emergent services first; re-test the full site during this window.
3. Only after a further clean observation period, and only on explicit go-ahead, delete Emergent resources/backups.

**PHASE F — POST-SHUTDOWN MONITORING**
1. Watch Render logs/metrics for at least one full week.
2. Confirm both crons complete successfully on their real schedules, not just "exist."
3. Revisit the storage-durability and Atlas-backup-tier decisions now that the system is the sole source of truth.

**ROLLBACK:** through Phase E.1, Emergent is untouched and running — rollback is simply reverting the DNS record to its current value. Only Phase E.2 (stop) and E.3 (delete) remove that safety net, which is why deletion is gated on an explicit, separate go-ahead.

---

## 18. ESTIMATE REMAINING WORK

**ENGINEERING HOURS**
- Fix ingestion cron: 1–4h (root cause not yet known)
- Create reminders Cron Job + verify: 0.5–1h
- R2 activation (if chosen): 2–4h (code already exists)
- Domain/DNS execution: 0.5–1h
- Post-cutover verification: 1–3h
- Optional cleanup (dead code, archived collections): 1–2h

**EXTERNAL WAITING TIME (not engineering)**
- Render billing decision: user action, near-instant once decided
- DNS propagation: minutes–48h depending on provider/TTL
- Render TLS certificate issuance: minutes–few hours
- Burn-in/observation windows: 1–2+ days by design

| | Hours |
|---|---|
| MINIMUM | ~6h engineering |
| REALISTIC | ~12–16h engineering, spread across phases |
| WORST-CASE | ~25–30h engineering (cron bug is gnarly, R2 setup hits snags, newly-deployed features surface real bugs) |

Regardless of case: **2–5 calendar days minimum end-to-end**, once external waiting/burn-in is included — unchanged from the Sep-12 estimate; nothing found today shortens or lengthens it.

---

## 19 & 20. NOTHING WAS CHANGED

No Emergent resource, database, storage, credential, or DNS record was touched, deleted, or modified. No feature development was started or continued (no P0-9, no P0-11). This document is audit-only, as instructed.
