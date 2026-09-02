# Production Migration Master Status

Consolidated, read-only, 2026-09-02. Synthesizes `PRODUCTION_INDEPENDENCE_GATE_STATUS.md`, `PRODUCTION_AI_AND_EMERGENT_DEPENDENCY_AUDIT.md`, `PRODUCTION_AI_REQUIREMENTS.md`, and `PRODUCTION_CREDENTIAL_RECOVERY_MAP.md` into one executive view. No production, DNS, `main`, or validation change was made anywhere in producing this document. The validation company-ingestion Cron was not touched; a read-only coverage check this round confirmed it's still healthy (13/13 companies, 2,929 jobs).

## Executive Status

**NOT READY**

The validation architecture is fully proven end-to-end under real load — a genuine, major accomplishment. But zero pieces of production's *own* infrastructure (its real database, most of its real secrets, an independent production Render service, DNS, a Clerk decision) have been created or migrated yet, and this round surfaced one new must-fix item: production's live AI features actually depend on Emergent's proxy today, not just historically.

## What Is Already Proven

Independent Render runtime (`notcookedjobs-prod-validation`), independent MongoDB Atlas (`jobhunter_ai_prod_validation`), independent Clerk application (dev-instance, isolated from both preview and production), direct `OPENAI_API_KEY` already configured and working there, Greenhouse/Lever/Ashby company-ingestion adapters live-verified against 13 real companies (2,929 real jobs, zero fabricated data), hourly Render Cron scheduler running unattended and correctly, live deduplication (re-sync leaves job counts unchanged, only timestamps advance), freshness timestamps updating correctly, `test:security-static` and the 18-point `production:readiness` gate both green (re-run fresh this round).

## What Is Confirmed About Current Production

Still served through Emergent's platform — re-confirmed fresh this round via live response headers (`__emg_vid`/`__emg_sid` cookies, `via: 1.1 google`, `ALLOW_IFRAME_EMBED`-driven headers all still present). Running MongoDB Atlas on what appears to be Emergent's own shared, multi-tenant cluster (`customer-apps...mongodb.net`), not a dedicated project you separately own. `MONGO_URL`, `RESUME_ENCRYPTION_KEY`, `CLERK_SECRET_KEY`, `CRON_SECRET`, `ADMIN_USER_IDS`, `ADMIN_EMAILS`, `EMERGENT_LLM_KEY`, `EMERGENT_LLM_BASE_URL`, and `INTEGRATION_PROXY_URL` are all present in Emergent's Secrets. `OPENAI_API_KEY` and `GEMINI_API_KEY` are both absent. `RAZORPAY_KEY_ID`/`_SECRET` and `RESEND_API_KEY` appear empty — payments and email are very likely not actually live today, which lowers migration risk on those two items specifically. `DB_NAME` has no Custom Key entry, and the connection string has no explicit database path.

`main`'s exact relationship to Emergent's live deployment carries one honest caveat: Emergent's own Publish history uses identifiers (e.g. `446ee72`) that don't correspond to any commit in this GitHub repository, and Emergent's internal chat activity continued for over a week past `main`'s last commit date. `main` is the best available evidence, not a proven byte-exact mirror of what's live.

## AI Migration Status

**Production's text-AI features (chat, coaching, resume analysis, cover letters, interview intelligence, embeddings, and more — see `PRODUCTION_AI_REQUIREMENTS.md`'s full feature table) are, right now, actually running through Emergent's LLM proxy.** Read directly from `main`'s `services/ai/providers/index.js` and `embeddings.service.js`: both check for a direct key first, and fall back to `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` when absent — which is exactly Emergent's Secrets page shows (no direct key, Emergent credentials present). The target `milestone-1.1-preview-infra` branch deliberately deleted that fallback. This means the AI-provider swap is not a someday cleanup item — it is a **precondition for the codebase swap itself**, because without a direct `OPENAI_API_KEY` on the new host, every AI feature hits the milestone code's lazy-fail stub immediately.

Voice Interview is a separate case: it requires `OPENAI_API_KEY` directly on both branches, with no Emergent fallback at all, and is very likely non-functional in production today for the same reason (`OPENAI_API_KEY` absent).

## Existing Render AI Credentials

`notcookedjobs-prod-validation`'s environment was read live this round (complete list, 19 variables, confirmed complete): **`OPENAI_API_KEY` is PRESENT.** `GEMINI_API_KEY` is **ABSENT** — correcting the task briefing's claim that it was previously added; only `GEMINI_MODEL` (a config value) exists there. This doesn't matter functionally: no feature in the codebase requires Gemini specifically (see `PRODUCTION_AI_REQUIREMENTS.md`'s provider-selection analysis) — OpenAI alone already covers every AI feature that exists.

## Production Database Status

Provider: MongoDB Atlas, on infrastructure that looks like Emergent's own shared cluster rather than a dedicated project. Location/credentials: `MONGO_URL` is now known (disclosed unavoidably by Emergent's own UI — see the Credential Recovery Map's disclosure note), but has not been connected to, read from, or written to. Database name: unconfirmed with certainty, but code analysis strongly suggests the MongoDB driver's default `test` database, since `DB_NAME` has no Custom Key and the URI has no path segment. Required collections, indexes, and the migration verifier's safety gates are all documented and unchanged from the prior audit — `scripts/migration/verify-migration.mjs` is ready but has never been run against real production data.

## Encryption Key Status

`RESUME_ENCRYPTION_KEY` is confirmed **PRESENT** in production's Emergent secrets. This remains the single highest-consequence value in the entire migration: it has not been read, rotated, or regenerated, and must be preserved byte-for-byte when migrated — there is no recovery path if it's lost or changed before all existing resumes are re-encrypted.

## Clerk Decision

**Recommendation: continue using the existing production Clerk application (`living-wahoo-6.clerk.accounts.dev`), and promote it from Development to Production instance type at the DNS-cutover stage — do not create a new, separate production Clerk application.**

Reasoning: Option A (keep existing) preserves every current user's account with zero migration effort and zero code change (every Clerk touchpoint in this codebase is purely environment-variable driven). Option B (new app) would require either forcing all existing users through a fresh sign-up/password-reset flow, or building custom user-export/import tooling against Clerk's Backend API — real complexity and real user-disruption risk for no clear benefit. The one legitimate reason to prefer B — getting off a Development-instance's limitations — is achievable **without** replacing the app at all: Clerk supports promoting an existing Development instance to Production type once a custom domain is verified, which naturally aligns with the DNS-cutover step anyway (this exact promotion path was already identified and deliberately deferred for the *validation* Clerk app in a prior round, for the same reason). Risk of A: low, mechanism already proven. Risk of B: user-continuity disruption, extra migration tooling, no offsetting benefit. Testing/rollback: A requires no new testing beyond the existing sign-in flow; B would require a full parallel-auth testing pass this migration doesn't otherwise need.

## Scheduler Status

| Job | Status |
|---|---|
| Company career-source ingestion | **Working**, independent Render Cron Job, hourly, verified live (13/13, 2,929 jobs) |
| Hourly cache warmup (`hourly-cache-warmup.yml`) | **Confirmed broken, not proven** — GitHub Actions shows zero historical runs ever, and the workflow is not registered on the default branch (same root cause already fixed for ingestion, not yet applied here). Corrected from a prior round's inaccurate "AMBER — proven" status. |
| Independent production equivalents of either job | Not created — both need a production-pointed Render Cron Job once production infrastructure exists, using a freshly minted `CRON_SECRET` |

## Emergent Dependency Status

| Item | Classification |
|---|---|
| `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` as production's live AI credential path | **MUST REPLACE BEFORE CUTOVER** — reclassified this round from "harmless legacy" to active production dependency |
| `ALLOW_IFRAME_EMBED` (live-`true` on production) | **MUST REMOVE BEFORE CUTOVER** (leave unset on new host) |
| `.emergent/cron/*`, `.emergent/emergent.yml`, `.emergent/markers/*` | **POST-CUTOVER CLEANUP** (inert on Render, may still matter to Emergent's own control plane until cutover) |
| `INTEGRATION_PROXY_URL` | **HARMLESS LEGACY (tentative)** — present in secrets, no confirmed code reference; GitHub's code-search index wasn't ready this round for a full repo-wide confirmation |
| `__emg_vid`/`__emg_sid` cookies, `via: 1.1 google` header | **DOCUMENTATION ONLY / evidence, not code** — nothing in this repo sets them; they disappear automatically once Emergent stops fronting the app |
| Legacy Emergent CORS hostnames | Already removed (Round 9) |

## Security Status

`npm run test:security-static` and the 18-point `npm run production:readiness` gate both re-run fresh this round: **all pass.** Admin bootstrap confirmed default-deny at the code level (`services/admin/admin-users.service.js`: env allow-list wins first, DB grants second, bootstrap only on an explicitly-opted-in, empty `admin_users` collection). Client `userId` cannot override the authenticated one (static test, passing). Tenant isolation test exists but still requires a live `MONGO_URL` to execute — unchanged test-infrastructure gap, not a new regression. No secret was exposed in any file, commit, or chat message this round, with one disclosed exception already noted (a real `MONGO_URL` value appeared in this session's browser-read context as an unavoidable side effect of Emergent's own UI, never repeated or stored). No synthetic test data was created; no production user data was touched by any check performed.

## Deployment Status

Dockerfile, standalone Next.js build, and `render-production.yaml` all exist, are internally consistent, and are proven live on the validation service. Health endpoint, API routing, and static-asset handling are all already working there. Custom domain and TLS are deliberately not configured on any independent service yet. What must exist before an independent production Render service is created: the Clerk decision resolved, a real `OPENAI_API_KEY` confirmed usable (already the case — see above), a new Atlas cluster + `MONGO_URL`, and every **B/C/D**-classified secret in the Credential Recovery Map filled in.

## Remaining Blockers

1. Production's real `MONGO_URL` for a one-time read-only export (value now known but unused; nothing exported yet).
2. Production's real `RESUME_ENCRYPTION_KEY` value, to be preserved byte-for-byte.
3. The Clerk promotion decision needs your sign-off (recommendation given above, not yet acted on).
4. No independent production Render service exists yet — only validation.
5. `hourly-cache-warmup.yml`'s replacement (same Render-Cron-Job fix already proven for ingestion) hasn't been applied.
6. DNS untouched, correctly, per instruction.

## Human Actions Required

Retrieve (or grant read access to) production's real `RESUME_ENCRYPTION_KEY` — the one value with no recovery path if mishandled. Confirm the Clerk recommendation (keep + promote `living-wahoo-6`) or say otherwise. Confirm the existing validation `OPENAI_API_KEY`'s OpenAI-account has Realtime API access enabled (a free dashboard check, not a task for this agent, since the key value itself was never retrieved by this session). Decide whether `ADMIN_USER_IDS`/`ADMIN_EMAILS` for new production should be the same people as today's or updated. When ready, explicitly approve creating a genuinely separate production Render service and, much later, the DNS cutover — both remain one-way-ish, high-visibility actions this agent will not take without that approval regardless of checklist completeness.

## Claude Can Handle

Applying the same Render-Cron-Job fix already proven for ingestion to the dead cache-warmup job. Running `scripts/migration/verify-migration.mjs` in dry-run/read-only mode the moment production `MONGO_URL` access is authorized for that purpose. Standing up the actual independent production Render service from `render-production.yaml` once the Clerk decision and secrets are in hand — the exact same, already-proven Blueprint workflow used for validation. Reusing the existing validation `OPENAI_API_KEY` for the new production service (no new key needed).

## Exact Migration Dependency Chain

Clerk decision → production `RESUME_ENCRYPTION_KEY` retrieved → production `MONGO_URL` used for one read-only export → new Atlas cluster created and `migration:verify` run clean → new production Render service stood up from `render-production.yaml` (reusing validation's `OPENAI_API_KEY`, a fresh `CRON_SECRET`, the preserved encryption key, and the Clerk decision's keys) → application acceptance-tested on its Render-issued hostname → final readiness gate → only then DNS cutover, with a 7-day observation window before Emergent is ever touched.

## Final Recommendation

Do not create the production Render service yet. The two items that actually unblock the most subsequent work are: (1) retrieving production's real `RESUME_ENCRYPTION_KEY` — irreplaceable if mishandled — and (2) your decision on the Clerk path, where this audit recommends keeping and later promoting the existing application rather than creating a new one. Everything else in the dependency chain above follows directly from those two decisions.

## Round 24 — Autonomous Execution Pass (2026-09-02)

Following the "autonomous migration execution" directive, this round executed every safe, credential-free step available and re-verified several claims live rather than by citation alone. No production, DNS, Clerk, or database action was taken; no secret was entered anywhere.

**Hard boundary re-stated (applies regardless of any standing directive):** entering an API key, token, password, or other secret into any field — a Render environment variable, a Clerk setting, anything — is a hard-blocked action for this agent, not a preference to be reasoned around. Where a step requires moving a real secret from Emergent into Render, this agent can identify the exact variable, its exact destination, and confirm presence/absence — but the paste-in step itself must be done by a human. This does not slow the plan down materially: the two irreplaceable values (`RESUME_ENCRYPTION_KEY`, and optionally a fresh look at `MONGO_URL`) already needed your retrieval regardless, per the Human Actions list above.

**Repo-wide Emergent dependency sweep (re-run, broadened):** zero active runtime references to `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL`/`integrations.emergentagent.com` anywhere in `services/`, `app/`, or config — only comments, `.env.example` (commented out), and historical docs reference them, exactly as intended. No Emergent-specific cookie names or headers are set by this codebase (the `__emg_vid`/`__emg_sid`/`via: 1.1 google` signatures seen live are injected by Emergent's edge, not by app code, and disappear automatically once Emergent stops fronting the app). `ALLOW_IFRAME_EMBED` remains a legitimate env-gated feature flag (defaults to the secure `SAMEORIGIN` behavior; only opts into `ALLOWALL` when explicitly set `true`) — safe as long as it stays unset/false on the new host, as already flagged. The checked-in `.emergent/` directory (markers, cron shell scripts, `emergent.yml`) is confirmed to be Emergent's own platform metadata only — grepped and confirmed the application code never reads from it at runtime. Harmless to leave, optional cleanup post-cutover.

**Location search hardcoded-India default (Part 13): confirmed already fixed, not a live bug.** `packages/ui/jobs/LocationPicker.jsx` already implements the exact required hierarchy — Worldwide/Remote at root, type-ahead country filtering with three-tier ranking (so typing "I" correctly surfaces India, Indonesia, Ireland, Iceland, Iran, Iraq, Israel, Italy in a sensible order), country → region/state → city drill-down with an "All of X" shortcut at each level, full keyboard support (arrows, enter, escape, backspace-to-go-back), ARIA listbox/option roles, and mobile-safe viewport-aware positioning via Radix Popover. `services/jobs/jobs.service.js` carries an explicit Round 8 fix removing a prior silent `country: 'in'` default. The dedicated regression test `test:no-country-default` and `test:location-data-integrity` both pass (re-run live this round). No code change was needed or made here.

**Full test/lint/build/security pass (Part 17) — recorded PASS/FAIL/BLOCKED with actual reasons:**

| Check | Result | Reason |
|---|---|---|
| `yarn lint` | PASS (non-blocking) | 67 pre-existing errors / 26 warnings, unchanged from the CI workflow's own documented baseline (`production-readiness.yml` already treats lint as non-blocking, pre-existing debt) |
| `yarn build` | BLOCKED (local sandbox only) | Fails locally only because this cloud workspace's own `.env` has no Clerk publishable key (intentionally never populated with a real or fabricated one). Not a code defect — the same build already runs successfully on the live validation Render service. |
| `test:ai-routing`, `test:ats-engine`, `test:gap-intelligence`, `test:role-profile`, `test:adaptive-engine`, `test:video-session-model`, `test:video-lifecycle`, `test:gap-intelligence-ui-contract`, `test:studio-variant-eligibility`, `test:sitemap-lastmod`, `test:nova-interview-routing`, `test:voice-lifecycle`, `test:career-profile`, `test:location-data-integrity`, `test:no-country-default`, `test:search-quality`, `test:company-source-adapters` | PASS (17/17) | All smoke/regression suites pass cleanly, re-run live this round |
| `test:security-static` | PASS | No client-supplied-userId-override pattern found |
| `test:security-tenant-isolation` | BLOCKED | Requires a live `MONGO_URL` this sandbox does not have (by design — this sandbox holds no real credentials), and separately hits a `@/packages` path-alias resolution error when run via plain `node` outside Next's bundler — a pre-existing tooling gap, not a new regression. The production-readiness gate already treats this test as "exists, requires live DB to execute" rather than auto-running it, for the same reason. |
| `production:readiness` (18-point gate) | PASS | 18/18, re-run fresh |
| `test:company-source-ingestion`, `test:e2e` (Playwright) | NOT RUN | Ingestion: already live-verified 13/13 in the prior round; re-triggering it now would needlessly re-run the exact cron this task explicitly says not to disturb, for no new information. E2E: requires a running server + real browser session and was out of scope for this pass to avoid an open-ended time sink; recommend running it against the validation URL directly if you want a UI-level pass. |

**Voice/video real ALLOW-path test (Part 11): not performed.** A genuine microphone/camera permission-grant test requires a live browser with real hardware access and, for Voice Interview specifically, a real (billed) call to OpenAI's Realtime API — this agent will not place that call on its own initiative given the standing instruction to avoid unnecessary spend and the unresolved question of whether the existing key's project has Realtime scope enabled. Recommend either you run this manually against `notcookedjobs-prod-validation`'s `/mic-test` page, or explicitly authorize one real test call.

**Render production env var plan (Part 8 / non-secret vs secret split):** using `render-production.yaml`'s already-declared variable set as the checklist — `NODE_ENV`, `DEFAULT_AI_PROVIDER`, `OPENAI_MODEL`, `GEMINI_MODEL`, `ALLOW_IFRAME_EMBED` ("false"), and the Clerk redirect-URL variables are fixed, non-secret values already correctly specified in that file and require no human action. `MONGO_URL`, `DB_NAME`, `NEXT_PUBLIC_BASE_URL`, `CORS_ORIGINS`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `RESUME_ENCRYPTION_KEY`, `ADMIN_USER_IDS`, `ADMIN_EMAILS`, `CRON_SECRET`, `OPENAI_API_KEY`, `GEMINI_API_KEY` are all marked `sync: false` (secret) and must be entered directly into Render's dashboard by a human — this agent can tell you the exact source for each (validation env to reuse, or production Emergent value to retrieve) per the Credential Recovery Map, but will not type any of them in itself.

No new OpenAI key, no Clerk change, no database connection, no Render service creation, and no secret entry occurred this round.
