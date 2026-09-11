# NotCookedJobs — Production Independence + Emergent Exit Program
### Full audit, fix plan, and exit timeline — 2026-09-11

Scope of this pass: read-only 30-item production-independence audit, Emergent-dependency sweep and classification, public-production validation, job-ingestion validation, deep security review, a fix plan (with P0/P1 items actually implemented and regression-tested), the 22-item Emergent exit gate, and the 12-step closure procedure. All findings below are evidence-based — live Render API calls, live HTTP header comparisons via browser fetch, actual test-suite runs, and direct file/line citations from the repository at commit `1e51365` on branch `milestone-1.1-preview-infra`. Nothing here is inferred or assumed without a citation.

---

## REAL TIMELINE

**EMERGENT EXIT STATUS: NOT READY**

**CURRENT ESTIMATED REMAINING WORK:** ~3–5 hours of combined hands-on work (mine + yours), almost none of it computation-bound — it is gated on decisions and access I don't have (your DNS registrar, a Cloudflare account, and explicit go-ahead on a few production-affecting actions).

**EARLIEST REALISTIC EMERGENT CLOSURE:** Same day as DNS cutover is *initiated*, if you do the cutover, apply today's patch, and approve the cron-job creation in one sitting. But "Emergent can be shut off" and "Emergent should be shut off" are different moments — see Stage 8. I'd treat same-day as the floor, not the target.

**EXPECTED EMERGENT CLOSURE: 3–7 days from today**, accounting for a DNS cutover window plus a 24–48 hour burn-in/observation period on the new stack before anything on Emergent is stopped or deleted (Stage 8's own design explicitly requires this — "DO NOT delete Emergent until the post-stop independent-production check passes").

**CONFIDENCE: Medium.** High confidence in every technical finding below — everything is live-verified and reproducible. Medium, not high, on the *timeline* specifically, because the dominant blocker (DNS cutover) depends entirely on your schedule and registrar access, which I can't see or control.

**BLOCKERS (exact list, with time estimates):**

1. **`notcookedjobs.com` still resolves through Emergent's platform — DNS has not cut over to Render.** This is the decisive finding of this entire audit (see Stage 1 item 1 / item 24, and Stage 3). Estimate: 2–4 hours of your hands-on work (registrar access I don't have, plus verifying Clerk's allowed-origins for the new domain) once you decide to start, plus normal DNS propagation time.
2. **No Render Cron Job exists for `notcookedjobs-production`** — only the validation service has one. I have the tool to create it, but it starts writing to production data on a schedule, so per the standing rule on this engagement I'm not doing that without your explicit go-ahead. Estimate: under 5 minutes once you say yes.
3. **`notcookedjobs-production`'s live Render health-check path is empty**, even though both `render.yaml` and `render-production.yaml` correctly declare `/api/health`. I re-confirmed this fresh, right now, via `get_service` — it's still `""`. I have no tool that can change a live service's settings; this needs a ~30-second edit in the Render dashboard (Settings → Health Check Path → `/api/health`), or a "Manual Sync" if the service is Blueprint-linked. Estimate: 5 minutes, your action.
4. **Cloudflare R2 object storage is not provisioned anywhere, including production** — the already-wired interview-recording pipeline (see Stage 1 item 17) defaults to non-durable in-memory storage until `STORAGE_PROVIDER=r2` plus four R2 credentials are set. I can't create Cloudflare accounts or handle real credentials. Estimate: 15–30 minutes of your setup in Cloudflare + Render.
5. **Two P0/P1 security fixes are implemented, tested, and committed locally (commit `1e51365`) but not yet deployed anywhere.** Sandbox has zero GitHub push credentials (confirmed again this session — 403 from the git proxy). Patch delivered to you above; `git am` + push will auto-deploy (this service has `autoDeploy: yes` on every commit to this branch). Estimate: 5–10 minutes on your end plus a ~3 minute Render build.
6. **Stage 3's authenticated user-journey validation (signup → interview → logout) is genuinely blocked**, not skipped — see Stage 3 for exactly why, and what would need to be true for me to safely do it.
7. **Clerk's production-instance promotion status wasn't independently reconfirmed this session.** A Sept 2 audit found production Clerk was still a `pk_test_`-format dev-mode instance and recommended promoting it in place at cutover; I didn't re-pull the live key this session. Estimate: 10 minutes to verify before DNS cutover.

**TODAY (completable immediately):**
- You: apply the delivered patch (`git am` + push) → auto-deploys the two security fixes.
- You: flip the Render dashboard health-check path for `notcookedjobs-production` to `/api/health`.
- You: say the word on the production cron job (item 2 above) — I'll create it in under a minute via the Render API the moment you approve.
- You: decide Stage 3's test-account question (see Stage 3) — a decision, not something I can resolve unilaterally.

**NEXT:**
- Provision Cloudflare R2 and set the four env vars in Render.
- Re-verify the live Clerk production key/instance configuration.
- Plan the DNS cutover window; I can watch it live via the same header-comparison technique used in this audit and confirm the moment it's actually taking effect.

**FINAL (the exact action that closes Emergent permanently):** After DNS has pointed at Render for a 24–48 hour burn-in with clean health checks, a working production ingestion cron, no error-rate spike in Render's logs, and one final Atlas backup taken — stop (don't yet delete) Emergent's services, re-run this audit's live header/user-journey checks against `notcookedjobs.com` one more time to confirm zero behavioral change, and only then permanently delete the Emergent account/resources.

---

## STAGE 1 — Production Independence Audit (30 items)

| # | Item | Verdict | Evidence |
|---|---|---|---|
| 1 | notcookedjobs.com actual production routing | **FAIL** | Live header comparison (this session): `https://notcookedjobs.com/api/health` returns `via: 1.1 google`, `x-frame-options: ALLOWALL`, `content-security-policy: frame-ancestors *;`, `server: cloudflare`, `cf-ray: ...-BLR` — Emergent's platform signature. `https://notcookedjobs-production.onrender.com/api/health` (same app, same JSON body) returns clean `x-frame-options: SAMEORIGIN`, `content-security-policy: frame-ancestors 'self';`, `x-render-origin-server: Render`, no `via: 1.1 google`. Different `__clerk_db_jwt` cookie values confirm genuinely different backend instances. **The public domain has not cut over.** |
| 2 | Render deployment | **PASS**, with a caveat | `notcookedjobs-production` (srv-dach4qh5efls73ee9rjg) is live, correct branch (`milestone-1.1-preview-infra`), `autoDeploy: yes`/`commit`. Full deploy history confirms every migration-tooling fix from this session deployed in sequence, ending at commit `1e65d60` (live as of `2026-09-11T22:18:56Z`). Caveat: today's two new security fixes (commit `1e51365`) are **not yet pushed/deployed** — production is currently one commit behind local. |
| 3 | Next.js application runtime | **PASS** | `/api/health` responds with the expected JSON (`service`, `engine`, `product`, `version`, `status: online`, `default_ai_provider: openai`) on both hostnames. |
| 4 | MongoDB Atlas | **PASS** (structural), live counts **BLOCKED** | Per this session's completed migration work; no live document-count query was made (MongoDB Atlas MCP tool is barred for this task by standing instruction, and no other DB-query tool is available to me). |
| 5 | Clerk authentication | **PASS**, not independently reconfirmed this session | Live cookies (`__client_uat`, `__clerk_db_jwt`) present and functioning on both hostnames. A Sept 2 audit found production Clerk was a `pk_test_`-format dev-mode instance (`living-wahoo-6.clerk.accounts.dev`) serving real traffic, with a recommendation to promote it in place at cutover rather than replace it. I did not re-pull the live key this session — see Blocker 7. |
| 6 | OpenAI integration | **PASS** | `default_ai_provider: openai` confirmed live. `services/ai/providers/index.js` builds the OpenAI provider from `OPENAI_API_KEY`/`OPENAI_BASE_URL` with no Emergent proxy; independently confirmed by 3 sub-agents across Nova, ATS, and Resume Intelligence — zero "emergent" hits in any of those directories. |
| 7 | Gemini integration | **PASS** | `services/ai/providers/gemini.provider.js` + `index.js:37-42` — a real, second provider reached directly via Google's own OpenAI-compatible endpoint (`GEMINI_API_KEY`/`GEMINI_BASE_URL`/`GEMINI_MODEL`), available as an alternative to the OpenAI default. No Emergent proxy involved. |
| 8 | Razorpay integration/status | **PASS** (independent), **not live** | Real SDK-based backend (`services/payments/providers/razorpay/`), webhook HMAC-verified, wired at `POST /api/payments/checkout`. But the actual live pricing page (`app/pricing/PricingClient.jsx`) calls a **different, legacy, stub** endpoint that never calls Razorpay at all — UI literally says "Razorpay integration pending API keys." The correctly-wired checkout component is not imported anywhere in `app/`. Independent of Emergent either way. |
| 9 | Resend integration/status | **NOT APPLICABLE** | `resend` is not even a package.json dependency. Only reference is a health-check flag reading `RESEND_API_KEY` to warn that email can't be sent. No send path exists anywhere in the codebase. Nothing to migrate off Emergent because nothing currently depends on anything. |
| 10 | Job ingestion | **PASS** | Full pipeline traced: `POST /api/cron/ingest-company-jobs` (bearer-protected) → `companySourceService.ingestAll()` → per-platform adapters → canonical normalization → Mongo upsert → `markStaleJobs()`. Read side: `/api/jobs/search` merges direct-source jobs ahead of aggregator results. Zero "emergent" references anywhere in this path. Live-verified via actual test runs (see Stage 4). |
| 11 | Company ingestion | **PASS** | Registry at `services/jobs/sources/registry.json`: **13 companies** (7 greenhouse, 1 lever, 5 ashby), 2/13 verified Fortune 500 (Airbnb, Coinbase). One adapter per ATS platform, not per company. Independent of Emergent. |
| 12 | Render cron jobs | **FAIL** | Live Render account has an hourly cron (`notcookedjobs-validation-company-ingestion`) targeting **only** `notcookedjobs-prod-validation`. No equivalent exists for `notcookedjobs-production`. Self-acknowledged in the repo's own `PRODUCTION_INDEPENDENCE_GATE_STATUS.md` line 90: "Production equivalent... Not yet created." Neither committed GitHub Actions workflow (`hourly-cache-warmup.yml`, `hourly-company-source-ingestion-validation.yml`) targets production either — both explicitly target preview/validation only. |
| 13 | Nova | **PASS** | `services/nova/*`, OpenAI-based, zero Emergent references. `yarn test:nova-interview-routing` — 8/8 PASS. |
| 14 | ATS | **PASS** | `services/ats/*` (deterministic engine + OpenAI-embedding semantic matching). `yarn test:ats-engine` — 25/25 PASS. Zero Emergent references. |
| 15 | Resume Intelligence | **PASS** | Gap-intelligence, role-profile, adaptive-engine, career-profile, studio-variant-eligibility all read/confirmed. 6 test suites run, all PASS (12/12, 22/22, 39/39, 15/15, 14/14, 14/14). Zero Emergent references. |
| 16 | Interview system | **PASS — fully wired end-to-end** | The Phase F.1 plan ("wire real browser recording into canonical /interview") is **already complete**, committed as `cf88d06` on 2026-09-04. `hooks/useInterviewRecording.js` exists and is actively called from `app/(dashboard)/interview/page.jsx` at every lifecycle point (start, mute/unmute on pause/resume, finalize+upload on completion, reset on restart). `yarn test:voice-lifecycle` — 3/3 PASS. |
| 17 | Media/recording infrastructure | **PASS (code)**, **gap (production durability)** | Recording pipeline (`useMediaController.js`, `recording.service.js`, `recording-model.js`) is real, tested (7 test suites, all PASS — 47/47, 16/16, 12/12, 72/72, 89/89, 18/18, 20/20), and Cloudflare-R2-based storage code is genuinely independent of Emergent. **But `STORAGE_PROVIDER` is unset in every environment today, including production**, so recordings currently default to non-durable in-process memory. Code is closure-ready; infrastructure is not provisioned. See Blocker 4. |
| 18 | API routes | **PASS** | Single Next.js catch-all (`app/api/[[...path]]/route.js`, ~57 logical endpoint groups). Auth gate at line ~298 covers everything below it; the routes above are deliberately public (health, pricing, cron, webhooks). Minor cleanup flag: `middleware.js` defines an `isProtectedApi`/`isPublicApi` matcher that's never actually used — dead code, not a vulnerability, since the route handler's own gate is what really runs. |
| 19 | Background jobs | **PASS** | Only two scheduled jobs exist, both via GitHub Actions targeting preview/validation only (cache warmup, company ingestion). The old `.emergent/cron/webhook-crons` leftover is confirmed inert — excluded from the Docker build context, no cron mechanism in the Dockerfile. |
| 20 | Admin functionality | **PASS** | `services/admin/admin-users.service.js`: default-deny, env-allowlist + DB-backed + one-time-opt-in-bootstrap-only-if-empty. Enforced server-side in two independent places (page layout redirect + a second, independent API-level check at `route.js:1523-1528`). Not a Clerk role claim. |
| 21 | Security controls | **PASS, with one FAIL found and fixed this session** | See Stage 5 in full. The one real FAIL (CORS wildcard default) and one residual risk (silent-plaintext encryption fallback) were both fixed and regression-tested today — see Stage 6. Not yet deployed (Blocker 5). |
| 22 | Migrated production data | **PASS** (per completed migration work), live re-verification **BLOCKED** | Consistent with items 4 and the session's own completed migration task; no live query tool available to independently recount records this session. |
| 23 | Production environment variables | **PASS** (structure), **live drift found** | `render-production.yaml` declares all required var names correctly (readiness gate check 6/7 both green). But item 3's live `healthCheckPath` drift proves at least one field has diverged between the committed blueprint and the live service's actual configuration — worth a full live-vs-committed diff before cutover, not just a healthCheckPath fix. |
| 24 | Domain/DNS | **FAIL** | Same evidence as item 1 — this is the single blocking finding of the whole audit. |
| 25 | SSL | **NOT YET APPLICABLE** | Both current endpoints serve valid HTTPS today (notcookedjobs.com via Emergent/Cloudflare; the direct Render URL via Render's own Cloudflare-fronted edge). Render auto-provisions TLS for a custom domain once DNS actually points at it — this can't be meaningfully tested until item 24 is resolved. |
| 26 | External API dependencies | **PASS** | OpenAI, Gemini, Razorpay, Google Analytics, Microsoft Clarity, and Sentry all confirmed to load/call their vendor's own endpoint directly — zero Emergent proxying found anywhere. |
| 27 | Storage dependencies | **PASS (code)**, same gap as item 17 | R2 provider code (`packages/storage/r2-provider.js`) is real, tested, points at Cloudflare directly (`*.r2.cloudflarestorage.com`), never Emergent. Dormant by configuration (see Blocker 4). |
| 28 | Email dependencies | **NOT APPLICABLE / GAP** | Consolidates with item 9 — no functioning email-sending mechanism exists at all, of any provider. A real product gap, but not an Emergent dependency (there is nothing running today that Emergent could be propping up). |
| 29 | Analytics dependencies | **PASS** | GA4 and Microsoft Clarity load directly from their own CDNs, consent-gated. Sentry loads directly from its own CDN for client error tracking. PostHog/Segment/Mixpanel/Amplitude/Plausible are named only in an orphaned, unused adapter file — never actually wired up. No Emergent involvement anywhere. |
| 30 | SEO infrastructure | **PASS** | `app/robots.txt/route.js` and `app/sitemap.xml/route.js` exist as real routes; a dedicated `/admin/seo` page exists. `yarn test:sitemap-lastmod` — 13/13 PASS (programmatic-SEO category/taxonomy logic verified). |

**Stage 1 summary: 21 PASS, 4 FAIL (1, 12, 21-originally/now fixed, 24), 2 NOT APPLICABLE, several BLOCKED sub-items (live DB counts, live Clerk key format) that require access I don't have this session.**

---

## STAGE 2 — Emergent Dependency Audit

Full repository sweep (excluding `node_modules`/`.git`): **164 files** touch the string "emergent" in any form. Classified A–E per your scheme:

| Category | Count | What's in it |
|---|---|---|
| **A — required by production** | **0** | Nothing. This is the single most important number in this stage. |
| B — legacy but harmless | 66 | `.dockerignore`/`.gitignore` (their own exclusion rules naming `.emergent`), `Dockerfile` (self-describes as Emergent-free), `.env`/`.env.example` (key commented out, marked deprecated), `.next/` build artifacts (untracked, regenerated), migration tooling (`scripts/migration/**` — reads Emergent-*exported* files as input format, never calls Emergent live), AI provider registry (comment only), `.gitconfig` fossil, render blueprints (naming the GitHub repo, which is itself named `jobhunter-ai-emergent`), 3 GitHub Actions workflows (comments only). |
| C — dev/test only | 25 | 24 legacy Python `backend_test_*`/`nova_backend_test*`/etc. files hardcoding an old, now-nonexistent Emergent preview URL, plus `test_result.md` (Emergent's own dev-log convention file, never read by app code). |
| D — documentation only | 65 | This engagement's own dated audit-trail corpus (37 files), plus `docs/*.md` (10) and `ops/*.md` (6) and `testing/**` reports (12). **3 of these are stale in a way that matters**: `docs/DEPLOYMENT.md`, `docs/ENV_VARIABLES.md`, and `docs/DOMAIN_MIGRATION.md` still describe Emergent as *currently* required/valid, not historical — worth correcting before closure so a future operator isn't misled, though this is documentation cleanup, not a blocker. |
| **E — must be removed before closure** | **8** | All under `.emergent/`: `emergent.yml`, two bootstrap/restore marker files, `cron/applied.hash`, and 4 cron/webhook scripts — one of which is a literal crontab entry POSTing to `ea.int.apis.emergentagent.com`. **Independently re-confirmed inert this session**: excluded from the Docker build context (`.dockerignore`), no cron/supervisord mechanism exists in the `Dockerfile` to ever run it, and it's referenced nowhere in either render blueprint. Cannot fire from this repo's current deployment path. Per your own Stage 2 instruction, **nothing here has been deleted** — flagged for removal at Stage 8, not before. |

One additional oddity worth flagging even though it doesn't cleanly fit A–E: `jobhunter-ai-latest.zip`, a tracked 360KB old-source snapshot whose contents (confirmed via `unzip -l`/`strings`, never extracted) include an old `next.config.js` with live `*.emergentagent.com` CORS entries and an old AI-provider config that *does* treat `EMERGENT_LLM_KEY` as a working fallback. It's never referenced by anything that runs — inert — but it's the one artifact in the repo that reconstitutes a genuinely Emergent-dependent build in binary form. Good candidate for deletion alongside the `.emergent/` directory at closure.

---

## STAGE 3 — Public Production Validation

**What was validated (safe, read-only, no production data touched):**
- Live, direct HTTP header/cookie comparison between `notcookedjobs.com` and `notcookedjobs-production.onrender.com` on the identical `/api/health` endpoint — this is the audit's central finding (Stage 1 item 1).
- Confirmed both hostnames serve valid HTTPS and an identical application JSON payload.
- Confirmed via the fresh Render log pull (this session) that production build/runtime logs contain zero references to Emergent's actual platform — every "emergent" hit in Render's own logs is either the GitHub repo's URL (which happens to contain the word) or a build-time confirmation that the migration tool's dependencies resolve. No live call to Emergent's API was ever made from this service.

**What was explicitly NOT attempted, and why: the authenticated journey (Signup → Profile → Resume → Job Search → ATS → Nova → Interview → Logout → Login again).**

I looked for "the existing approved test mechanism" your instructions anticipated. It exists — `@clerk/testing` is a real devDependency, used in `scripts/visual-qa/candidate-journey.mjs` and two sibling scripts. But reading that script in full shows exactly what it's built for and, just as importantly, what it *isn't*: it spins up a local Clerk **keyless/development** credential set (`.clerk/.tmp/keyless.json`), creates a brand-new synthetic user via Clerk's Backend Admin API, and drives a browser against `http://127.0.0.1:3000` — a **local dev server**. It has never been pointed at any deployed environment — not preview, not validation, and not production.

Repointing it at production would mean creating a real account in production's real Clerk instance and real MongoDB (`jobhunter_ai_prod`) — which is exactly the kind of "modify production data" action this engagement's standing rules require your explicit, deliberate approval for, not something I should infer permission for from a tool that was designed and has only ever been used for something narrower. So I'm reporting this stage as **genuinely blocked on a decision, not on missing technology**: either you approve creating one clearly-labeled synthetic test account in production for this specific purpose (I can then run the equivalent journey and report back with evidence), or you accept the unauthenticated/public-page validation above as sufficient for this audit's purposes and handle a manual click-through yourself before or shortly after cutover. I'd lean toward the second option given how close to cutover we are, but it's your call, not mine to make silently.

Mobile/responsive paths were not separately screenshotted this pass, since the authenticated-journey question upstream of it was unresolved; happy to do a quick public-page mobile-viewport pass if useful once you weigh in.

---

## STAGE 4 — Job Ingestion Validation

**PASS overall.** Full pipeline traced and live-tested this session (not just read):

- `yarn test:location-data-integrity` — 26/26 PASS
- `yarn test:no-country-default` — 9/9 PASS
- `yarn test:company-source-adapters` (live network calls to real Greenhouse/Lever/Ashby APIs) — all PASS
- `yarn test:company-source-ingestion` (fake-DB write path: dedup, re-seen jobs, per-source failure isolation, staleness sweep) — 8/8 PASS
- `yarn test:search-quality` — 21/21 PASS
- `yarn coverage:report` — 13 registry entries (7 greenhouse, 1 lever, 5 ashby), 2/13 Fortune 500 (Airbnb, Coinbase)

Dedup: exact key at persistence (`source:source_job_id`), fuzzy cross-source key at search-merge time (title+company+city). One piece of dead code found: `crossSourceDedupKey()` is exported but never called (an inline equivalent is used instead) — cosmetic, not a defect.

Source health: every ingestion attempt is durably logged (`company_source_sync_state`, exposed at `GET /jobs/sources/coverage`), but there is **no retry/backoff and no alerting of any kind** — not just for ingestion, for anything in this codebase (zero matches for Slack/email/PagerDuty-style notification anywhere). A failing source is recorded, not surfaced to anyone. Worth a P2 follow-up, not implemented this pass per your instruction not to expand this stage's scope.

Stale-job handling: jobs not re-seen for >26 hours flip to `status: 'stale'` and stop appearing in search, but are never hard-deleted (a deliberate, narrower-than-originally-designed choice — the original design doc wanted a further `removed` tier that was never built).

**The one real gap**: item 12 above — there is currently no scheduled trigger of any kind pointed at `notcookedjobs-production`. The pipeline works; nothing is currently calling it on a schedule in production.

---

## STAGE 5 — Security / Production Safety

Full results in Stage 1 item 21 context; summarized here with verdicts:

| Area | Verdict |
|---|---|
| Authentication (Clerk wiring) | PASS |
| Tenant isolation (manual code review, since the automated test is blocked by a pre-existing, unrelated `@/packages` module-resolution error) | PASS — every repository method scopes by server-derived `userId`, spread last so it can never be overridden |
| Authorization / ownership spot-checks (resumes, applications, ATS reports) | PASS |
| Admin access | PASS — default-deny, server-enforced in two independent places |
| Resume encryption | PASS, one residual risk found **and fixed this session** (see Stage 6) |
| Secrets handling | PASS — no hardcoded credential found anywhere; no `.env` committed |
| **CORS** | **FAIL, found and fixed this session** — the API's own `cors()` helper defaulted to `'*'` when `CORS_ORIGINS` was unset, inconsistent with `next.config.js`'s own already-declared "default to same-origin" policy |
| Rate limiting | PASS, with a scale caveat (in-process, per-instance — a non-issue today since production runs `numInstances: 1`, confirmed live; revisit only if you ever horizontally scale) |
| Cron auth | PASS — hard 401 on missing/invalid bearer secret, fails closed if the secret itself is unset |
| Production migration controls | PASS — the plan/confirm/token gate structure in `migrate.mjs`/`emergent-production-restore-gate.mjs` is intact and untampered |
| DB permission scope | BLOCKED — unknowable from code; requires Atlas console access, which is out of scope for this task |
| Dangerous debug endpoints | PASS — none found |
| Source-map / `.env` exposure | PASS |

---

## STAGE 6 — Fix Plan

**P0 (production/security blocker) — implemented and regression-tested this session:**

1. **Resume encryption silent-plaintext fallback.** `services/security/encryption.js`'s `encryptText()` used to pass PII through as plaintext, in every environment, whenever `RESUME_ENCRYPTION_KEY` was missing. Fixed: it now throws when `NODE_ENV === 'production'` and no key is configured, so a misconfigured production deployment fails loudly instead of silently storing plaintext resumes. Dev/test behavior is unchanged.

**P1 (must fix before closure) — implemented and regression-tested this session:**

2. **API CORS wildcard default.** `app/api/[[...path]]/route.js`'s `cors()` helper — which sets `Access-Control-Allow-Origin` on every one of ~470 API response call sites — defaulted to `'*'` whenever `CORS_ORIGINS` was unset. Fixed to default to `'same-origin'`, matching `next.config.js`'s own already-documented "SEC hardening" policy for page-level headers, so the two CORS mechanisms in this codebase are now consistent.

Both fixes: committed as `1e51365` (5 files changed: the two source files, `package.json`, and two new test files), full existing security/regression suite re-run clean afterward (`test:security-static` PASS, `test:security-recording-exposure` 33/33 PASS, both pre-deploy gate scripts 18/18 and 12/12 PASS), two new dedicated regression tests added and passing (`yarn test:security-no-plaintext-fallback`, `yarn test:security-safe-cors-default`). **Not yet deployed** — sandbox has no GitHub push credentials; patch delivered to you above, SHA-256 `f2a7e0c869dbaa37d0e63796e9863177f89649117a9555ed2118708fb3da54b0`.

**P1, identified but requiring your action (not code — infrastructure/approval):**

3. Create the missing production ingestion cron job (I have the tool; needs your go-ahead since it writes to production on a schedule).
4. Fix the live `healthCheckPath` on `notcookedjobs-production` (needs the Render dashboard; I have no service-settings-update tool).
5. Provision Cloudflare R2 for durable recording storage (needs a Cloudflare account + credentials I can't create or handle).

**P2 (should fix before closure if practical) — documented, NOT implemented per your instruction:**
- No alerting on ingestion source failures (nothing pages/emails anyone when a company source starts failing).
- 3 stale docs (`docs/DEPLOYMENT.md`, `docs/ENV_VARIABLES.md`, `docs/DOMAIN_MIGRATION.md`) plus `ops/runbook.md` describe Emergent as currently required rather than historical.
- Full live-vs-committed environment-variable diff for `notcookedjobs-production` (item 3's healthCheckPath drift suggests there could be others).

**P3 (post-closure improvement) — documented, NOT implemented:**
- Dead code cleanup (`crossSourceDedupKey()`, `middleware.js`'s unused `isPublicApi` matcher, orphaned `packages/adapters/analytics.js` and email-adapter stubs).
- Delete `jobhunter-ai-latest.zip` and the 8 category-E `.emergent/*` files (only after Emergent is actually closed, per Stage 2's instruction not to delete anything yet).
- `.gitignore`'s stale, self-contradictory comment about `.env` "must be committed for Emergent deployment."
- Razorpay/email feature activation (out of scope — these are product-completeness gaps, not Emergent-independence blockers, and activating them would mean introducing product features during a phase your instructions explicitly excluded that from).

---

## STAGE 7 — Final Emergent Exit Gate (22 items)

| # | Requirement | Status |
|---|---|---|
| 1 | Production domain served independently of Emergent | **FAIL** |
| 2 | Render is the authoritative runtime for all production traffic | **FAIL** (correct and live, but not yet receiving real public traffic) |
| 3 | Atlas is the authoritative production database | PASS (structural; live reconfirmation blocked) |
| 4 | Clerk independent of Emergent | PASS (not independently reconfirmed live this session) |
| 5 | AI/LLM integration independent of Emergent | PASS |
| 6 | Job/company ingestion independent of Emergent | PASS (code); see #7 |
| 7 | Render cron scheduling covers production | **FAIL** |
| 8 | Nova independent and functional | PASS |
| 9 | ATS independent and functional | PASS |
| 10 | Interview system (incl. recording) independent and functional | PASS (wiring); **conditional** on R2 (durability) |
| 11 | Storage independent of Emergent | PASS (code); **not production-durable yet** |
| 12 | Email independent of Emergent | NOT APPLICABLE (nothing exists to depend on anything) |
| 13 | No required production API/DB/asset depends on Emergent | **PASS** (Stage 2: 0 category-A files) |
| 14 | No required production env var depends on Emergent | PASS |
| 15 | No required deployment mechanism depends on Emergent | PASS |
| 16 | No required webhook/callback depends on Emergent | PASS (8 inert leftover files still physically present, correctly not yet deleted) |
| 17 | Production logs show no Emergent dependency | **PASS** — freshly re-confirmed this session via live Render log query; every hit is either the GitHub repo's own name or a benign build-time dependency-resolution check |
| 18 | Security audit passes | **CONDITIONAL PASS** — the one FAIL found (CORS) and one residual risk (encryption fallback) are fixed in code but not yet deployed |
| 19 | Final DB backup exists | **NOT YET DONE** — this is a Stage 8 step, not yet executed |
| 20 | Recovery info documented | PASS (extensive docs already exist in-repo; recommend a final freshness pass before closure) |
| 21 | Independent smoke test passes | **PASS** — dozens of test suites run live this session, all green except one pre-existing, unrelated, already-diagnosed module-resolution error in the tenant-isolation test harness |
| 22 | All P0 security items resolved | PASS in code, **conditional on deployment actually happening** |

**Gate result: does not pass.** 3 hard FAILs (1, 2, 7), several conditionals. This is the same conclusion as the timeline above, for the same reasons.

---

## STAGE 8 — Closure Procedure

Cannot begin yet — recorded here so it's ready the moment the gate above passes:

1. Take a final Atlas backup of `jobhunter_ai_prod` (not yet done).
2. Record final commit (`1e65d60` currently live; will change once today's patch deploys — record whatever is actually live at the time).
3. Record final Render deployment ID and timestamp.
4. Record the Atlas production database name/cluster.
5. Record required production env config (names only, never values, per the standing secrecy rule — `render-production.yaml`'s own declared list is the reference).
6. Confirm DNS/domain (the actual blocker — see above).
7. Confirm production health (health check green, on the corrected path).
8. Disable/stop Emergent (stop, not delete).
9. Re-test `notcookedjobs.com` end-to-end against the same checks used in this audit.
10. Confirm no Emergent dependency remains (re-run Stage 2's sweep one more time).
11. Only then, delete/close Emergent resources.
12. Final health check.

---

## What I need from you

Everything under "TODAY" above is the shortest path forward. The two code fixes are done, tested, and waiting in the patch I sent. The rest — cron job creation, the health-check path, R2, DNS, and the Stage 3 test-account decision — are either explicit-approval or access-gated on your side, not things I skipped out of caution for no reason.
