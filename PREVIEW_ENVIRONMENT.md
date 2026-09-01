# NotCookedJobs — Preview Environment (Render + MongoDB Atlas M0)

Status: **account creation pending — this document is the handoff artifact**
Scope: PREVIEW ONLY. Nothing here touches `notcookedjobs.com`, DNS, Emergent,
or production MongoDB.

---

## 0. Why this document exists

Account creation and password entry are things I (the assistant) am not able
to do on your behalf, under any authorization — this isn't a project rule,
it's a hard restriction on the tools available to me. So the steps below are
split into "you do this once, in your own browser" and "I do this once you
hand me the result." Everything in the second group is ordinary engineering
work I do autonomously per your Section 18.

---

## 1. Preview vs. production — the distinction, made explicit

| | PRODUCTION | PREVIEW |
|---|---|---|
| Domain | `notcookedjobs.com` (Emergent, unchanged) | `notcookedjobs-preview.onrender.com` (Render-issued, until/unless `preview.notcookedjobs.com` is approved) |
| Hosting | Emergent (untouched) | Render free Hobby Web Service |
| Database | Existing production Mongo (provenance still unresolved — see `INDEPENDENT_HOSTING_PLAN.md` §MongoDB) | New MongoDB Atlas **M0** free cluster, database name `jobhunter_ai_preview` |
| Data | Real user data | Deterministic seeded/test data only — created by the same Playwright/Clerk-Backend-API scripts already used in Milestone 1.1 QA |
| Clerk instance | Production Clerk instance (untouched) | Clerk **keyless/dev** instance (`pk_test_`/`sk_test_`) — dev-mode UI artifacts are expected here and are documented as such, not presented as finished production UX |
| Secrets | Production secrets (never referenced below) | Separate preview-only API keys wherever the provider supports issuing more than one key |
| Git branch | `main` | `milestone-1.1-preview-infra` (same repo, same Dockerfile — no fork, no rearchitecture) — corrected Round 11; this doc and `render.yaml` originally said `master`, a branch that has never existed on this remote (see `NOTCOOKEDJOBS_PROGRESS.md` Round 11 for why this may explain observed deploy staleness) |

**Nothing in this setup can write to the production database or the
production Clerk instance** — the preview service has its own connection
string and its own auth keys, full stop.

---

## 2. What you need to do (once, in your own browser — ~10 minutes total)

### 2a. Render
1. Go to render.com, sign up (GitHub OAuth is the fastest — it also
   satisfies the "connect the repo" step in the same action). No credit
   card is requested on the free tier.
2. If prompted, authorize Render to access the
   `gauravgemini1992/jobhunter-ai-emergent` repository specifically (not your
   whole GitHub account, if it offers a per-repo scope).
3. Dashboard → **New** → **Blueprint** → select the repo/branch
   (`milestone-1.1-preview-infra` — if the existing `notcookedjobs-preview`
   service's Branch setting shows `master` instead, that is a Round-11
   finding to fix by hand in the dashboard; see `NOTCOOKEDJOBS_PROGRESS.md`).
   Render will read `render.yaml` (already committed) and propose one
   service: `notcookedjobs-preview`, free plan, Docker runtime.
4. Render will prompt you to fill in every env var marked `sync: false` in
   `render.yaml`. For now, enter placeholder/blank values for `MONGO_URL`,
   `OPENAI_API_KEY`, `GEMINI_API_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`,
   `CLERK_SECRET_KEY`, `NEXT_PUBLIC_BASE_URL`, `CORS_ORIGINS` — I'll correct
   these once I have real values (step 3 below covers Clerk; Atlas covers
   Mongo; AI keys can reuse your existing OpenAI/Gemini keys or be left
   blank to defer AI-feature testing).
5. Once the service exists, generate a Render **API key**: Account Settings
   → API Keys → Create API Key. Send me that key (not your Render password —
   the key is a separate, revocable credential scoped to API automation).
   With it, I can set env vars, trigger deploys, and check deploy/health
   status myself via Render's API, without ever touching your login.

### 2b. MongoDB Atlas
1. Go to mongodb.com/cloud/atlas, sign up (no credit card required for the
   free tier).
2. Create a new free **M0** cluster (any region close to you is fine — this
   is preview traffic only, latency doesn't matter here).
3. Database Access → add a new database user scoped to this cluster only
   (e.g. `ncj_preview_user` with a generated password — Atlas can generate
   one for you; you never need to tell me the password itself).
4. Network Access → allow access from anywhere (`0.0.0.0/0`) — acceptable
   for a free preview cluster holding only synthetic test data; **do not**
   reuse this cluster for anything containing real user data later.
5. Get the connection string (Atlas gives you a ready-made
   `mongodb+srv://...` URI with a `<password>` placeholder). Fill in the
   password yourself and send me the completed URI — this is a preview-only
   database credential, not a login password, so it's fine to hand over
   (equivalent to an API key).

### 2c. Send me
- Render API key
- Atlas connection string (for the new, empty `jobhunter_ai_preview`
  database — nothing needs to be pre-seeded; my test scripts create their
  own deterministic data)

Once I have those two things, I proceed autonomously through the rest of
this milestone (deploy, verify, screenshot, report) with no further
questions unless I hit an actual stop condition (payment, DNS, production
data, secrets exposure).

---

## 3. Environment variable classification (Section 4 requirement)

Full audit of every `process.env.*` referenced in `app/`, `packages/`,
`services/`, `scripts/`, `middleware.js`, `next.config.js` — cross-checked
against `.env`'s existing structure and `ops/runbook.md`.

### REQUIRED FOR PREVIEW

| Variable | Preview value |
|---|---|
| `MONGO_URL` | New Atlas M0 connection string (§2b) |
| `DB_NAME` | `jobhunter_ai_preview` |
| `NEXT_PUBLIC_BASE_URL` | Render-issued URL, e.g. `https://notcookedjobs-preview.onrender.com` |
| `CORS_ORIGINS` | Same Render URL (not `*`, once real) |
| `ALLOW_IFRAME_EMBED` | `false` |
| `DEFAULT_AI_PROVIDER` | `openai` (matches current production default) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk keyless/dev instance key |
| `CLERK_SECRET_KEY` | Clerk keyless/dev instance secret |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` / `..._SIGN_UP_URL` / `..._AFTER_SIGN_IN_URL` / `..._AFTER_SIGN_UP_URL` | `/sign-in`, `/sign-up`, `/dashboard`, `/dashboard` (unchanged from `.env` defaults) |
| `NODE_ENV` | `production` (this is a real production **build** of the app — "preview" describes the deployment target, not the build mode) |

### OPTIONAL (feature works without it; degrades gracefully if absent — confirmed in code, not assumed)

| Variable | Effect if absent |
|---|---|
| `OPENAI_API_KEY` / `GEMINI_API_KEY` | AI-dependent features (Nova briefing polish, ATS scoring, interview evaluation) fall back to their deterministic/template paths where that fallback exists (confirmed for `/api/nova/briefing` in `services/nova/daily-briefing.engine.js`), or return a clear error where it doesn't (confirmed for the legacy `/api/hero-brief`, not used by the current dashboard). Recommend supplying at least one real key so AI-dependent journeys (ATS, interview) can be genuinely tested, not just their skeletons. |
| `OPENAI_MODEL` / `GEMINI_MODEL` / `AI_HEAVY_MODEL_*` | Code-level defaults apply (`gpt-4o-mini`, `gemini-2.0-flash`, etc.) |
| `AI_MAX_RETRIES` / `AI_REQUEST_TIMEOUT_MS` | Sane built-in defaults |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` / `ADZUNA_COUNTRY` / `THEMUSE_API_KEY` / `USAJOBS_AUTH_KEY` / `USAJOBS_USER_AGENT` / `REED_API_KEY` / `JOOBLE_API_KEY` | External job-board integrations degrade to "no external results" if unset — doesn't block the core journey being tested this milestone |
| `RESEND_API_KEY` / `EMAIL_PROVIDER` | Email sending no-ops or logs instead of sending — fine for preview |
| `NEXT_PUBLIC_GA_ID` / `NEXT_PUBLIC_MIXPANEL_KEY` / `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_CLARITY_ID` / `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` / `NEXT_PUBLIC_SENTRY_DSN` / `ANALYTICS_PROVIDER` / `ERROR_PROVIDER` | Analytics/error-tracking no-op if unset. Deliberately leaving these unset for preview so preview traffic never pollutes production analytics dashboards. |
| `ADMIN_EMAILS` / `ADMIN_USER_IDS` | Only affects `/admin` — not part of this milestone's tested journey |
| `MAX_RESUME_BYTES` | Code default applies |
| `VOICE_INTERVIEW_ENABLED` / `VOICE_PROVIDER` / `OPENAI_REALTIME_MODEL` / `OPENAI_REALTIME_VOICE` / `VOICE_INTERVIEW_MAX_PER_DAY` / `VOICE_INTERVIEW_MAX_SESSION_SECONDS` | Voice interview mode disabled if unset — text-based interview flow (already in the tested journey) is unaffected |
| `ENTITLEMENTS_AUTO_SEED` | Dev convenience flag, safe to leave unset |
| `NEXT_ALLOWED_ORIGINS` | Only needed if the Render URL needs to be added beyond `next.config.js`'s existing `DEFAULT_ORIGINS` list — see PRODUCTION ONLY note below |

### PRODUCTION ONLY (must NOT be set on preview, or must hold a different value)

| Variable | Reason |
|---|---|
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` / `PAYMENT_PROVIDER` / `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Real payment provider credentials — never touch these from a preview environment, whatever `PAYMENT_PROVIDER` mode they're in |
| `RESUME_ENCRYPTION_KEY` | Must be a distinct key from production's, generated fresh for preview — preview-encrypted test resumes must never be decryptable with the production key or vice versa |
| `CRON_SECRET` | If preview ever exposes a `/api/cron/*` route, it needs its own secret, not production's |
| Production Clerk keys (`pk_live_...` / `sk_live_...`) | Preview uses the keyless/dev instance instead — see §1 table |
| Production `MONGO_URL` | Never referenced anywhere in preview config |

### UNUSED / DEPRECATED (present in `.env`'s comments/history but confirmed to have zero code references)

| Variable | Note |
|---|---|
| `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` | Confirmed via repo-wide grep (Milestone-prep audit, see `INDEPENDENT_HOSTING_PLAN.md`) to have zero references in `services/`/`app/` — leftover from the Emergent-hosted era. Not included in `render.yaml`. |

### UNKNOWN (needs a decision, not a technical blocker)

| Variable | Open question |
|---|---|
| `NEXT_PUBLIC_NOVA_NAME` | Not found hard-coded in `.env`, but referenced in code with a default — confirm current production value if Nova's display name should match exactly; cosmetic only |
| `NEXT_PUBLIC_GSC_VERIFICATION` | Production-only (Search Console verifies the production domain, not the Render preview URL) — leave unset on preview |

---

## 4. Docker build-arg note

`NEXT_PUBLIC_*` variables are inlined at build time (see the `ARG`/`ENV`
block in `Dockerfile`). Render's Docker builds pass a service's configured
environment variables through as build arguments automatically — this
still needs confirming against Render's current dashboard once the service
exists (documented here as a checkpoint, not asserted as verified fact,
consistent with not treating unread platform behavior as known).

---

## 5. Status

- [x] `render.yaml` blueprint committed
- [x] Environment variable audit complete (this document)
- [ ] Render account created (blocked on you — §2a)
- [ ] Atlas M0 cluster created (blocked on you — §2b)
- [ ] Render API key + Atlas connection string received
- [ ] Preview service deployed and health-checked
- [ ] Real user journey verified against the live preview
- [ ] Baseline screenshots captured
- [ ] Milestone report delivered
