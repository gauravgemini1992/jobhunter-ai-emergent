# NotCookedJobs — Migration Baseline (Phase 1 Audit)

**Audited from**: `jobhunter-ai-emergent-main (4).zip` (user-supplied export, no `.git` history included)
**Source repo (per user)**: `https://github.com/gauravgemini1992/jobhunter-ai-emergent.git`
**Audit date**: 2026-08-28
**Scope**: Read-only inspection + build attempt. No application code was changed.

---

## 1. Architecture Overview

Next.js 15.5 (App Router), React 19, single Node/Next server — **not** a separate frontend/backend split. It already follows a deliberate service-oriented architecture:

```
Browser (React, SSR + client)
   → Clerk auth middleware
   → app/api/[[...path]]/route.js   (single catch-all API controller)
       → services/*                (business logic, ~40 service modules)
           → repositories/mongo/*  (repository pattern, ~26 repos)
               → MongoDB
       → external APIs: OpenAI / Gemini, 9 job-board providers, Razorpay, Resend, Clerk
```

- **Package manager**: Yarn 1.22 (classic), Node 22.
- **Language**: JavaScript (JSX), not TypeScript. `jsconfig.json` provides `@/*` path aliases only — there is no type system to typecheck.
- **Styling**: Tailwind CSS 3 + shadcn/radix component set + Framer Motion + a custom "glassmorphism / purple accent" design system (`packages/ui/*`).
- **Size**: ~43,700 lines of JS/JSX across 462 files in `app/`, `services/`, `repositories/`, `packages/`, `components/`, `lib/`.
- **No `.git` directory in the zip** — this was a "Download ZIP" export, not a clone. History (branches, commit log) lives only in the real GitHub repo, which this session currently cannot reach (see §13).

### Frontend
- App Router with route groups: `(auth)` for Clerk sign-in/up, `(dashboard)` for the authenticated product (22 dashboard sections including 21 separate `/admin/*` pages), plus ~50 public marketing/SEO route segments (blog, guides, tools, salary, company pages, comparison pages, etc. — docs claim "1300+ URLs").
- State/data fetching: SWR + TanStack Query + TanStack Table.
- Design system already has dedicated primitives: `packages/ui/cards`, `packages/ui/os` (a "Room" chapter-based page shell used across dashboard pages), `packages/ui/nova` (AI coach widget), onboarding, a11y, consent, feedback, data-viz.

### Backend
- Everything funnels through the single Next.js route handler at `app/api/[[...path]]/route.js`, which dispatches into the `services/` layer. No separate Express/FastAPI backend exists (despite this being called "backend" in the many `backend_test_*.py` scripts — those are Python scripts hitting the same Next.js API).

### Database
- MongoDB via the official `mongodb` driver (v6.6), no ORM.
- Repository pattern: `repositories/base.repository.js` (interface) → `repositories/mongo/*.mongo.repo.js` (26 concrete repos: activity, ai_usage, application, ats, career_profile, coach, company-match, favorite-job, feedback, interview, job-view-history, job, mock-interview, notification, nova-state, nova, offer, preferences, pricing, resume-version, resume, roadmap, saved-search, seo, studio, subscription-suite).
- `repositories/mongo/mongo.client.js` owns the connection and index creation. Docs (`ARCHITECTURE.md`) claim every collection has indexes auto-created here — not independently verified line-by-line in this pass.
- Repo pattern is explicitly designed to make a future Postgres swap "a one-file change" per `AUDIT_REPORT.md` — not attempted or needed now.
- **No database credentials, connection string, or data were present in the zip** — `MONGO_URL` must come from the user/production environment. This audit could not connect to or inspect live data, collections at runtime, or actual document counts.

### Authentication
- Clerk (`@clerk/nextjs` 6.12.7), `middleware.js` at repo root protects dashboard routes. Dev keys (`pk_test_/sk_test_`) are expected in `.env`; swapping to `pk_live_/sk_live_` is documented as a no-code-change swap.
- `docs/DOMAIN_MIGRATION.md` already documents the exact steps needed to add `notcookedjobs.com` to Clerk's allowed domains.

### AI Architecture (already close to what the master command asks for)
- `services/ai/providers/index.js` is already a provider registry/orchestrator: `openai` and `gemini` providers, each preferring **direct** API keys (`OPENAI_API_KEY`, `GEMINI_API_KEY`) and falling back to a single `EMERGENT_LLM_KEY` proxy only when direct keys are absent. This is the correct shape for "AI Orchestrator ├ OpenAI ├ Gemini ├ future providers" — it does not need to be rebuilt, only have the Emergent fallback branch removed/relabeled once direct keys are guaranteed present everywhere.
- `services/ai/coerce.js` — normalizes/defends against malformed LLM output before it reaches React (prevents "object as child" crashes). This is a real, working piece of the "generate → parse → schema validate → normalize" pipeline the master command asks for, though it is coercion/defensive-rendering rather than full Zod schema validation on every AI call. Zod (`zod@3.25`) is a dependency and used on "critical endpoints" per `AUDIT_REPORT.md`, but not confirmed to cover every AI output path.
- `services/ai/embeddings.service.js` also has its own, separate Emergent-key fallback (duplicated logic from the provider registry — worth consolidating, not urgent).
- No server-side code exposes API keys to the browser in what was sampled; all AI calls are service-layer.

### Resume Engine
- `services/resume/`: `parser.js` (PDF via `unpdf`, DOCX via `mammoth`), `resume.service.js`, `rewrite.service.js` (AI resume optimization, "factuality guardrail in prompt" per audit doc), `versions.service.js` (resume versioning — the master command's "Master Resume + job-specific variants" concept has a service already, not confirmed how complete), `diff.service.js`, `templates.data.js`.
- `services/exports/docx.service.js` and `services/pdf/pdf.service.jsx` handle export to DOCX/PDF.
- `.doc` (legacy binary Word) parsing is explicitly "best-effort + warning" per the audit doc, not solid.

### ATS Engine
- This is the most mature subsystem. `services/ats/engine/` has separate `analyzers.js`, `aggregator.js`, `sections.js`, `parser.js`, `dictionaries.js`, `narrator.js` (explanation generation), `config.js`, `cache.js`, `version.js`, plus `services/ats/semantic.service.js` for semantic similarity. `docs/AUDIT_REPORT.md` describes it as "Hybrid rule+AI, 11 real metrics; strongest feature" — i.e. already multi-dimensional, not naive keyword counting, consistent with what the master command wants. Exact metric list and gap-classification granularity (present/weak/transferable/missing, as the master command specifies) was not verified line-by-line in this pass and should be checked in Phase 5.

### Interview Engine
- `services/interview/` (config, question-bank, rubrics, scoring, core service) + `services/interview-ai/` (company-specific context, resume/job context, adaptive follow-up generation, interview planning, prompt construction) + `services/voice/` (realtime voice service, a provider abstraction under `services/voice/provider/` with an OpenAI implementation).
- Question bank (`services/interview/question-bank.js`, 137 lines) is a **small, generic seed set** across categories (technical, hr, behavioral, leadership, domain, scenario, system_design, problem_solving, communication) — it is *not* hardcoded to Customer Success and is explicitly designed to be augmented by LLM-generated, resume-personalized questions at runtime via `interview-ai/planner.service.js` and friends. `role_specific` and `follow_up` categories are intentionally empty (LLM-generated only).
- The interview setup UI (`app/(dashboard)/mock-interview/page.jsx`) has a free-text/optional "Role family" field — **not** restricted to Customer Success or any fixed list. The heavy concentration of "Customer Success Manager" in `test_result.md`'s test history reflects the test data QA used repeatedly, not a code-level restriction — but it also means most other role categories (engineering, sales, product, finance, etc.) have comparatively little real test evidence behind them. Confirming true role-generality is a Phase 7 verification item, not a rebuild.
- Deterministic rubric scoring exists (`rubrics.js`, `DEFAULT_RUBRIC_WEIGHTS`, `DEFAULT_READINESS_WEIGHTS` in `services/interview/config.js`) — the LLM writes narrative coaching, not raw scores, per the file's own comments. This already matches the master command's "do not let free-form AI prose drive scoring" requirement for this subsystem.
- **No video interview feature exists anywhere in the codebase** (`grep -ri video` across interview/voice code and pages returned nothing beyond generic UI icons). Phase 9 (video interview) is genuinely new work, not a fix.
- **Audio/voice interview has a real, documented history of bugs**, not just polish items (see §9).

### Job Engine
- `services/jobs/providers/`: 9 provider adapters (Adzuna, Arbeitnow, Jobicy, Jooble, Reed, RemoteOK, Remotive, TheMuse, USAJobs) behind `services/jobs/providers/registry.js`. Per `AUDIT_REPORT.md`, only Arbeitnow + RemoteOK were confirmed live at last audit; others need API keys (Adzuna, Reed, Jooble, TheMuse, USAJobs) to activate — this needs re-verification in Phase 1 continuation / Phase 5, not assumed working.
- Job match scoring already claims to be "Career-Profile-aware" (skills/industries/tech), not pure keyword overlap, per the same audit doc — should be spot-checked, not rebuilt from scratch.

### Applications, Offers, Career Intelligence
- `services/applications/` (service, analytics, documents, intelligence, reminders, timeline) already implements an application-tracking concept close to the master command's pipeline.
- `services/offers/` (comparison, compensation, decision, negotiation, readiness) is a fairly complete offer-intelligence module already.
- `services/intelligence/` (career-intelligence, career-roadmap, cover-letter, momentum, opportunity, resume-review, success-probability) and `services/nova/` (coach, coaching engine, context engine, daily briefing, recommendation engine, timeline engine, tone engine) together already implement something close to the master command's "Career Mentor" concept — branded in-product as **"Nova."** This is a major finding: the future Career Mentor the master command describes as aspirational already has a working first version. Phase 11 should extend/validate Nova rather than design a mentor from zero.

### Payments
- `services/payments/provider.factory.js` + `provider.interface.js` is a clean interface/factory (Mock vs Razorpay via `PAYMENT_PROVIDER` env var) — exactly the abstraction pattern the master command wants, already built. Per `AUDIT_REPORT.md`, Razorpay checkout was still "pending keys" at last audit (draft-only, explicit `next_step` message shown to users rather than a fake success) — needs re-verification with real keys, not a redesign.

### Email
- `services/notifications/notifications.service.js` handles in-app notifications (Mongo-backed, deduped) with types for job matches, ATS completion, resume optimization, interview reminders, roadmap, weekly summary, subscription, announcements. Resend (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`) is documented as the email provider in `docs/ENV_VARIABLES.md`; actual outbound-email code was not traced end-to-end in this pass.

### Cron
- `services/cron/cache-warmup.service.js` + `POST /api/cron/warm-jobs-cache`, protected by `CRON_SECRET` bearer auth. `docs/DOMAIN_MIGRATION.md` explicitly recommends external schedulers (cron-job.org, GitHub Actions) over Emergent's scheduler — the code is already Emergent-independent here; only the *previous* deployment's actual cron trigger (if any) needs replacing.
- The zip also contains real leftover Emergent cron scaffolding at `.emergent/cron/` (`webhook_crond.sh`, `dispatch_webhook.sh`, `watch_crons.sh`) — these are platform-injected files, not part of the app's own source, and should not be treated as application code to port.

### Admin
- 21 distinct `/admin/*` pages: ai-feedback, ai-usage, analytics, beta, beta-readiness, business, errors, feedback, launch-audit, launch-dashboard, logs, payments, performance, providers, roadmap, security-audit, seo, settings, system, users, waitlist. This is a substantial, already-built observability/ops surface — Phase 38 (admin/observability) is largely "extend," not "build."
- `app/(dashboard)/admin/settings/page.jsx` lists env-var status including `EMERGENT_LLM_KEY` purpose text — trivial copy fix once direct keys are guaranteed.

### Analytics
- `services/analytics/` (analytics.service, interview.analytics, visits.service). `docs/ARCHITECTURE.md` notes GA4/Clarity are consent-gated (only load after cookie opt-in) — good privacy practice already in place.

### SEO
- `services/seo/` (audit.js, generator.js, seo.service.js, taxonomy.js) plus dedicated public route segments for blog, guides, salary, company, comparison ("vs"), interview-questions, resume-examples, career-roadmap, blueprints, academy — each with `[slug]` dynamic routes. `app/sitemap.xml`, `app/robots.txt`, `app/feed.xml` exist. A Google Search Console verification workaround is already implemented in `next.config.js` (rewrite for the verification HTML file, needed because `output: 'standalone'` can drop `/public` files). This is a mature SEO setup, not a gap.

### Storage / Encryption
- `services/security/encryption.js`: AES-256-GCM for resume text/career-profile snippets/cover letters, keyed by `RESUME_ENCRYPTION_KEY`. **Gracefully falls back to storing plaintext if the key is unset** (explicitly logged as a dev-mode fallback) — this is a real production-risk if `RESUME_ENCRYPTION_KEY` is ever missing in prod, worth a guardrail (e.g., refuse to boot in production without it) in a later phase, not fixed now per audit-only instructions.
- `services/security/rate-limit.js` (in-memory LRU, documented as "Redis-ready") and `services/security/audit.js` also exist.

---

## 2. Emergent Dependencies — Exact Inventory

Searched entire repo (excluding `node_modules`, `.next`) case-insensitively for "emergent". **134 total matches across 51 files.** Breakdown by category:

**A. Actual runtime code paths (must be addressed for independence):**
| File | What it does |
|---|---|
| `services/ai/providers/index.js` | Falls back to `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` only when direct `OPENAI_API_KEY`/`GEMINI_API_KEY` are absent. Already a fallback, not a hard dependency. |
| `services/ai/embeddings.service.js` | Same fallback pattern, duplicated independently for embeddings calls. |
| `next.config.js` | `DEFAULT_ORIGINS` array still lists 3 legacy Emergent preview/host domains (`*.preview.emergentagent.com`, `*.emergent.host`, `*.preview.emergentcf.cloud`); `ALLOW_IFRAME_EMBED` env flag exists specifically to allow iframe embedding "for Emergent preview." |
| `.env.example` | Documents `EMERGENT_LLM_KEY`/`EMERGENT_LLM_BASE_URL` as "Option B" fallback. |
| `app/(dashboard)/admin/settings/page.jsx` | Lists `EMERGENT_LLM_KEY` in the env-var status table shown to admins. |
| `services/cron/cache-warmup.service.js` | One code comment mentioning Emergent as one of several possible external cron triggers (not a dependency, just a suggestion in a comment). |

**B. Platform-injected artifacts (not application source, do not "port"):**
- `.emergent/` directory: `markers/.bootstrap-complete`, `markers/.restore-complete`, `emergent.yml` (job metadata), `cron/*.sh` (webhook cron scaffolding). These are written by the Emergent platform itself, not by the app. They should be deleted once off Emergent, not migrated.
- `.gitconfig`, `.gitignore` — mention Emergent only in comments about ignoring `.emergent/`.

**C. Historical documentation (safe to leave, already labeled historical or clearly dated):** `README.md`, `docs/DOMAIN_MIGRATION.md`, `ops/*.md` (deployment-checklist, incident-checklist, launch-readiness, runbook, phase-8 reports), `testing/**/*.md`, `test_result.md`, and ~18 of the root-level `backend_test_*.py` / `*_regression*.py` / `phase8_*` one-off QA scripts that reference Emergent hosts in test setup or comments.

**D. `components/ui/chart.jsx`, `lib/constants/testIds/auth.js`** — flagged by the grep but need a closer look in Phase 2 to confirm whether the match is a real dependency or an incidental string (e.g. a test ID name); not yet inspected line-by-line.

**Conclusion**: Emergent is already architecturally isolated as a *fallback*, not load-bearing. Removing it cleanly means: (1) guarantee `OPENAI_API_KEY`/`GEMINI_API_KEY` are always set in the new environment so the fallback branch never triggers, (2) delete the fallback branches in `services/ai/providers/index.js` and `services/ai/embeddings.service.js`, (3) strip the 3 legacy origins and the `ALLOW_IFRAME_EMBED` Emergent-preview affordance from `next.config.js`, (4) delete `.emergent/` entirely, (5) update the admin settings copy. This is a small, low-risk Phase 2, not a rearchitecture.

---

## 3. External Services / Integrations

| Service | Purpose | Status per docs |
|---|---|---|
| MongoDB | Primary datastore | Connection string only, no host specified in repo — must confirm current provider (Atlas? self-hosted? Emergent-provisioned?) before migration |
| Clerk | Auth | Dev keys expected; domain-add steps already documented |
| OpenAI | Primary AI provider | Direct key supported |
| Gemini | Secondary AI provider | Direct key supported |
| Emergent LLM proxy | AI fallback only | To be removed per §2 |
| Razorpay | Payments | Interface built, checkout marked "pending keys" at last audit |
| Resend | Transactional email | Referenced in env docs, not fully traced |
| Adzuna / Reed / Jooble / TheMuse / USAJobs | Job providers (need API keys) | Unconfirmed live status |
| Arbeitnow / RemoteOK / Remotive / Jobicy | Job providers (public/no-key) | Arbeitnow + RemoteOK confirmed live at last audit |
| Google Analytics 4, Microsoft Clarity, Sentry | Analytics/monitoring | Consent-gated, optional env vars |
| Cloudflare Turnstile | Bot protection | Optional env vars |

---

## 4. Environment Variables (from `.env.example` + `docs/ENV_VARIABLES.md`)

**Required**: `MONGO_URL`, `DB_NAME`, `NEXT_PUBLIC_BASE_URL`, `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, and at least one of `OPENAI_API_KEY` / `GEMINI_API_KEY` / `EMERGENT_LLM_KEY`.

**Recommended**: `RESUME_ENCRYPTION_KEY` (⚠️ never rotate without a migration plan — old encrypted data becomes unreadable), `CRON_SECRET`, `ADZUNA_APP_ID`/`ADZUNA_APP_KEY`, `REED_API_KEY`, `JOOBLE_API_KEY`, `THEMUSE_API_KEY`, `USAJOBS_USER_AGENT`/`USAJOBS_AUTH_KEY`.

**Analytics/monitoring** (safe if unset): `NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_CLARITY_ID`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_GSC_VERIFICATION`.

**Bot protection**: `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`.

**Payments**: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.

**Email**: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`.

**Deployment**: `CORS_ORIGINS`, `NEXT_ALLOWED_ORIGINS`, `ALLOW_IFRAME_EMBED` (Emergent-preview-only, should default false/removed on independent hosting).

**Admin**: `ADMIN_USER_IDS`, `ADMIN_EMAILS` (referenced in `AUDIT_REPORT.md`, confirm exact names in code during Phase 2).

None of these had real values in the zip — no live secrets were exposed to or handled by this audit.

---

## 5. Build / Lint / Typecheck / Test Status (actually run this session)

- **Install**: `yarn install` succeeds. One optional native dependency, `canvas` (pulled in transitively by `unpdf`), failed to compile in this sandbox due to a missing system `pangocairo` library — yarn itself reports this as optional/safe to ignore. **This needs verifying on the real target host**: if any PDF code path relies on `canvas` actually being present (e.g., rendering PDF pages to images), that path may silently degrade wherever `pangocairo`/`cairo` system libs aren't installed. Worth a explicit check in Phase 2/5.
- **Build (`yarn build` / `next build`)**: ❌ **Fails.** Real, reproducible bug, unrelated to Emergent or this sandbox:
  - `app/(dashboard)/roadmap/page.jsx` — the `<Room tone="roadmap">` JSX element opened on line 50 is never closed. The file closes the inner `<div>` and the function instead. This is a genuine syntax error that would break `next build` (and therefore any production deploy) anywhere, not just in this sandbox. **This is the single highest-priority, concrete bug found in Phase 1** — the app currently cannot produce a production build at all until this is fixed. (Not fixed in this pass, per the "no changes yet" instruction — flagging for Phase 2's first commit.)
  - Build was not re-run after this point since it fails at the first file; there may be additional errors further down the build once this one is fixed. Phase 2 should re-run the full build after this fix to surface anything else.
- **Lint**: No `lint` script exists in `package.json`, and no ESLint config file (`.eslintrc*`) is present anywhere in the repo, despite Next.js normally shipping one by default. There is currently no automated lint step to run.
- **Typecheck**: Not applicable — this is a JavaScript project (`jsconfig.json`, not `tsconfig.json`). No TypeScript compiler to run.
- **Tests**: There is no conventional test runner wired up (no Jest/Vitest config, and `@playwright/test` is a devDependency but no `playwright.config.*` exists in the repo). Actual "testing" in this project has been done via ~20 standalone root-level Python scripts (`backend_test*.py`, `nova_backend_test*.py`, `interview_*regression*.py`, `phase8_*test*.py`) that hit the live running app's API directly, plus extensive manual/agent-driven QA logged in `test_result.md` (14,045 lines) and the `testing/` and `ops/` markdown reports. This is a real but non-automatable-in-CI testing history — Phase 14 (regression testing) will need an actual test framework, not just narrative logs.

---

## 6. Known Problems Found (from test_result.md history + this audit)

1. **Build-breaking JSX syntax error** in `app/(dashboard)/roadmap/page.jsx` (see §5) — confirmed by actually running the build, not just inferred.
2. **Interview follow-up flow: unresolved status is ambiguous.** A frontend E2E test (2026-08-15/16 entries in `test_result.md`) found the UI got stuck on Question 1 for 50+ seconds after a follow-up answer and never advanced to Question 2 — logged as "PRODUCTION-BLOCKING if follow-ups consistently timeout." A later "FINAL regression" pass the next day tested the same `/api/interview/*` endpoints directly (not through the browser state machine) and got fast (5–11s) 200 responses, and concluded "no regressions." **These two results don't actually contradict each other** — the second test never re-drove the full browser UI flow that triggered the first failure, so whether the frontend state-transition bug itself was fixed is not established by the current record. This needs a real browser-driven re-test in Phase 7/10, not another API-only check.
3. **Voice/audio interview**: 7 identified bugs (A–G) around browser-native `SpeechRecognition` (silent mic failures, TTS/STT race conditions, unbounded auto-restart loops, unclear error messages) were fixed per code comments and a rebuilt `/mic-test` diagnostic page, but **real-device voice recording was never confirmed by an actual automated test** — Playwright can't produce real speech audio, so this was explicitly handed off for manual founder verification, and the record doesn't show that verification happened. Phase 8 should treat voice reliability as unverified, not fixed.
4. **No video interview exists at all** (§ Interview Engine above) — Phase 9 is greenfield work here.
5. **`.doc` (legacy Word binary) resume parsing** is "best-effort" only, with users prompted to convert — a known, accepted limitation, not a bug to silently fix.
6. **Encryption fails open**: `RESUME_ENCRYPTION_KEY` missing → resumes/career data stored as plaintext with only a code comment as a warning, no hard failure. Real risk if the new deployment forgets to set this key.
7. **Most job providers unconfirmed live**: only Arbeitnow + RemoteOK were confirmed working as of the last internal audit; Adzuna/Reed/Jooble/TheMuse/USAJobs need API keys and re-verification.
8. **Payments**: Razorpay integration exists but was "pending keys" (not live) as of last audit — needs real keys + a live-mode test before Phase 12/production.
9. **README.md is stale**: it describes the app as "Phase 1 — Foundation," while `docs/` shows the product has actually progressed through v3.1.1–v3.2.0 and an "RC1 code freeze" with a documented beta-launch gate (`docs/RC1_CODE_FREEZE.md`) requiring 100+ beta users, 30 days of DAU data, etc. before new feature work resumes. **This code-freeze policy directly conflicts with this master command's 15-phase feature-build plan** and needs an explicit decision from the user before Phase 5+ (see §12).
10. **No lint/typecheck/CI test automation wired up** (§5) — this is itself a gap the master command implicitly assumes exists.

---

## 7. UI / Animation Architecture (for the "protect the UI" requirement)

- Component system: shadcn/radix primitives (`components/ui/*`) + a custom layer (`packages/ui/*`) organized by concern (cards, layout, nav, admin, analytics, feedback, onboarding, a11y, consent, data-viz, timeline, resume, company, intelligence, studio, nova, copilot, os).
- `packages/ui/os/Room.js` (`Room`/`RoomHeader`) is a recurring page-shell pattern ("chapter" numbering, e.g. "06 · Career Roadmap") used consistently across dashboard pages — this is clearly a deliberate, custom design language, not generic template UI, and is exactly the kind of thing the master command says must be preserved.
- Framer Motion drives animation; `@react-three/fiber`/`drei`/`three` are present as dependencies (likely for a 3D/visual flourish somewhere — not traced to a specific page in this pass).
- Dark/light theme via `next-themes`.
- No visual regression tooling (e.g. Percy/Chromatic) detected — "verify desktop/tablet/mobile" per the master command will be manual or need new tooling in later phases.

---

## 8. Deployment Requirements

- `next.config.js` sets `output: 'standalone'`, which is the correct target for a self-hosted Node/Docker deployment (not Vercel's default serverless bundling, though it can still run on Vercel).
- **No `Dockerfile`, `docker-compose.yml`, or `vercel.json` exists in the repo** — the actual current hosting mechanism is Emergent's own platform (visible only via `.emergent/emergent.yml` job metadata), and there is no independent deployment config to inspect or reuse. This must be built from scratch in Phase 4, informed by the app's actual needs: long-running AI calls (5–11s+ per interview evaluation observed in test logs), PDF/DOCX generation, potential audio/video upload and processing, and a persistent MongoDB connection — these argue against a fully serverless/edge deployment and toward a standard long-running Node server (container or VM), consistent with `output: 'standalone'` already being set.
- CORS/Server-Actions allowed origins are centralized and already support multiple simultaneous domains (`jobhunter-ai.com` + `notcookedjobs.com` both currently listed) — the domain cutover mechanism described in `docs/DOMAIN_MIGRATION.md` is real and usable, just needs the *new* independent host's domain added alongside.

---

## 9. Migration Risks

1. **Unknown current MongoDB provider/host** — must be identified (likely Atlas or Emergent-provisioned) before any cutover; risk of data loss if migrated carelessly. No backup/restore process was found documented in the repo.
2. **The build is currently broken** (§5/§6.1) — any deployment attempt from this exact zip will fail at `next build` until that one file is fixed. Low risk to fix (single file), high risk if missed (silent CI/deploy failure).
3. **`RESUME_ENCRYPTION_KEY` continuity** — if the new environment generates a *new* key instead of reusing the existing production one, all previously encrypted resume/career data becomes permanently unreadable. Must carry the existing key forward exactly.
4. **Interview follow-up state-transition bug is unresolved in the record** (§6.2) — risk of shipping a broken core flow if Phase 7/10 skips a real browser-driven re-test and trusts only the API-level "PASS."
5. **RC1 Code Freeze policy conflict** (§6.9, §12) — proceeding straight into Phases 5–12's large feature scope without addressing this explicit, documented freeze could contradict a deliberate prior product decision (e.g., "don't ship new AI modules/dashboards/endpoints until beta gates are met"). Needs an explicit user decision, not an assumption either way.
6. **This sandbox cannot reach GitHub** at all (see §13) — no phase's work can be committed to the real repository from this session until that's resolved.
7. **Job-provider live-status drift** — provider API terms/keys can silently expire; each provider needs a live re-check before being relied on for Phase 5+ job-matching work.
8. **`canvas`/native-module build risk** — if any deployment target lacks system `cairo`/`pango` libraries, PDF-related code paths that depend on `canvas` (via `unpdf`) may degrade silently; needs an explicit check against whatever host is chosen in Phase 4.

---

## 10. What Already Exists vs. What the Master Command Treats as Aspirational

This matters because the master command's vision (§1 of the original brief) describes several systems as future/aspirational that **already have real, working first versions** in this codebase:

- **AI provider orchestration** — exists (`services/ai/providers/`).
- **Shared candidate intelligence layer** — partially exists, spread across `career_profile` repo/collection, `services/career/`, `services/intelligence/`, and Nova's context engine (`services/nova/context.engine.js`) rather than one unified model — Phase 11 work is "consolidate," not "invent."
- **Career Mentor** — exists today as **"Nova"** (`services/nova/*`, `packages/ui/nova/*`): coaching engine, daily briefing engine, recommendation engine, timeline engine, tone engine. This is the single biggest "don't lose this" finding of the audit — Nova should be treated as the master command's "future Career Mentor," already partially built, not a new system to design from Phase 29 onward.
- **Payment provider abstraction** — exists (`services/payments/`).
- **Multi-provider job aggregation** — exists (9 providers), though not all confirmed live.
- **Deterministic ATS scoring with narrated explanations** — exists and is described internally as the product's strongest feature.
- **Video interview** — does **not** exist; genuinely new (Phase 9).
- **Automated lint/typecheck/CI test gate** — does **not** exist; genuinely new (supporting infrastructure for all later phases).
- **Unified deployment/infra config (Docker/CI/CD)** — does **not** exist; genuinely new (Phase 4).

---

## 11. Recommended Phase Sequence (adjusted for what was actually found)

The master command's 15-phase plan is directionally right; based on this audit, the sequencing should change slightly:

1. **Phase 1 (this document)** — done.
2. **Phase 1.5 (new, small, do first)** — fix the `roadmap/page.jsx` build-breaking bug and re-run `yarn build` to confirm a clean production build end-to-end; add a minimal ESLint config + `lint` script so Phase 2 onward has a real lint gate. This is prerequisite infrastructure, not a "feature," and is low-risk.
3. **Phase 2** — Emergent dependency removal (small, per §2's exact file list).
4. **Phase 3** — confirm/harden the existing AI provider abstraction (mostly already done; mainly: guarantee direct keys, delete fallback branches, consolidate the duplicated fallback in `embeddings.service.js`).
5. **Phase 4** — independent deployment (Dockerfile/CI, hosting decision, MongoDB provider confirmation, domain/Clerk/DNS cutover per the existing `DOMAIN_MIGRATION.md`).
6. **Phase 4.5 (new)** — resolve the RC1 Code Freeze policy conflict with the user before any further feature-phase work (§12).
7. **Phases 5–15** — proceed largely as the master command lays out, but treat ATS (5), resume tailoring (6), interview role-generality (7), and career intelligence/Nova (11) as **extend-and-verify** work against a real existing implementation rather than net-new builds, and treat video interview (9) and CI/testing infrastructure (14) as genuinely net-new.

---

## 12. RC1 Code Freeze — Resolved (superseded by the modernization mandate, quality intent kept)

`docs/RC1_CODE_FREEZE.md` (dated "Effective: June 2026") put the product in a **feature freeze** and listed exactly the categories of work this modernization mandate asks for — new AI modules, new dashboards, new admin pages, new API endpoints, schema changes — as **not allowed** until specific exit criteria were met (100+ beta users, 30+ days of DAU/WAU/MAU data, ≥200 rated AI responses at ≥70% approval, ≥5 real interview success stories, ≥3 post-beta subscription conversions, zero open critical bugs for 48h+).

The user has now explicitly instructed (2026-08-28) that the newly issued modernization roadmap is the current product direction, that it should supersede the freeze where necessary, and that the freeze's *quality/stability intent* should remain. Per that instruction, the freeze document is **not deleted** — `docs/RC1_CODE_FREEZE.md` stays as a historical record — and the following decision is recorded here instead:

**Superseded (no longer blocking):**
- "No new AI modules" / "No new dashboards" / "No new admin pages" / "No new API endpoints" — directly contradicted by Phases 5–15, which are exactly this kind of work. These restrictions do not apply going forward.
- The launch-gate exit criteria themselves (100+ beta users, 30 days of DAU data, ≥200 rated AI responses, ≥5 success stories, ≥3 conversions) — these were conditions for *lifting* the freeze on the old timeline. The user's new instruction is a deliberate business decision to proceed with modernization on its own timeline rather than wait for those metrics; they are no longer a gate on doing the work, though they remain useful as *product health metrics* to keep tracking (see admin/business dashboard).

**Loosened, not removed — carried forward as a real constraint:**
- "No schema changes to existing collections" → schema changes are allowed but must ship with a written migration plan and must not be destructive to existing data (this is consistent with §5/§9 of this baseline: MongoDB data must be preserved, backups verified first).
- "No third-party integrations that were not already planned" → integrations explicitly named in the modernization mandate (e.g., any new speech-to-text/video-processing provider needed for Phases 8–9) are pre-approved; anything not named there should still get an explicit call-out before being added.

**Kept as a hard, permanent quality gate — this is the actual spirit of RC1 and of the new mandate's own §21/§45:**
- A feature is not "done" until UI + backend + database + AI + error handling + persistence + tests all work together — this was RC1's real point, and the modernization mandate states the identical requirement in its own words. No phase in this roadmap gets to claim completion on UI alone.
- Critical bug fixes, security patches, and performance improvements remain always-allowed and always-priority, exactly as under the original freeze.
- Nothing ships with fabricated/mocked AI results, fake scores, or placeholder success states passed off as real (RC1's original concern, restated directly in the new mandate too).

This is a recorded decision, not a unilateral one — it reflects the user's explicit instruction, and it keeps the original document intact for anyone who needs the history.

---

## 13. GitHub / Repository Access (blocking future phases) — re-checked 2026-08-28

Re-verified after being asked to establish a persistent repo-connected workspace:
- No GitHub MCP connector is installed for this org (`ListConnectors`/`SearchMcpRegistry` both return nothing for GitHub) — there is no repo-connected workspace capability available in this Cowork session type, equivalent to what Claude Code's own GitHub Actions integration offers.
- This cloud session's network egress to `github.com` / `api.github.com` is still blocked at the infrastructure level (confirmed again: a request for a well-known public repo, `torvalds/linux`, returns `403`). This is unrelated to the target repo's visibility or any personal access token — a PAT cannot fix a network-level block, so this was not retried.
- No folder is currently connected from your computer (`connectedFolders: []`) — if one were connected with this repo already cloned there, `device_bash` could run `git` through your computer's own network path, but that path isn't available right now either, and note it's still subject to the same org egress allowlist (not automatically a bypass).
- **Conclusion: this session cannot reach GitHub at all right now, by any available method.** Continuing to work from the uploaded zip, per your instruction.
- **Nothing has been committed anywhere.** Every change made in Phase 2 onward exists only in this session's temporary workspace (`/home/claude/notcookedjobs/jobhunter-ai-emergent-main/` in this session) until a path to the real repo is established. If this session ends before that's resolved, this work needs to be re-delivered as a zip/patch.
- Recommended paths forward (any one unblocks committing):
  1. Check whether your organization's Admin settings → Capabilities has a network allowlist excluding `github.com`, and enable it if so.
  2. Connect a local folder from your computer (via the desktop app's "Add folder") with this repo already cloned there.
  3. Continue with zip/patch handoffs: I keep working in this session's workspace and hand you an updated archive after each phase for you to push.

---

## 14. Test Status Summary

| Layer | Status |
|---|---|
| `yarn install` | ✅ Succeeds (1 optional native module, `canvas`, fails to compile in this sandbox only — non-blocking) |
| `yarn build` | ❌ Fails — real bug in `app/(dashboard)/roadmap/page.jsx` |
| Lint | N/A — not configured in the repo |
| Typecheck | N/A — plain JavaScript project |
| Automated tests | N/A — no test runner configured; historical testing was via ad-hoc Python API scripts + manual/agent QA logged in `test_result.md` |
| Live app smoke test | Not performed — no MongoDB/API credentials were available in this session |

---

## 15. Migration Status

**Not started.** This document is the Phase 1 audit only. No application code, configuration, or dependencies were modified. No commits exist. No deployment changes were made. No database was touched or connected to.
