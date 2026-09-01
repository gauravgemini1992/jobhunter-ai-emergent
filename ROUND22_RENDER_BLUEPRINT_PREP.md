# Round 22 — Render Blueprint prepared, stopped for manual secret entry

Status: **Blueprint draft configured correctly on Render (repo, branch,
file all confirmed); stopped before entering any environment variable
value, and before clicking Deploy.** No secret, password, API key, or
connection string was displayed, generated, or requested in chat, logs,
screenshots, terminal output, or commits at any point.

## Part 1 — Repository inspection (no changes made)

Re-read `render-production.yaml` in full and cross-checked it against the
codebase:

- **No Emergent dependency**: `grep -rn EMERGENT` across the entire repo
  (excluding node_modules/.git) returns exactly one hit, a doc-comment in
  `.github/workflows/hourly-cache-warmup.yml` — zero runtime references.
  `services/ai/providers/index.js` builds each provider from its own
  direct env vars only (`OPENAI_API_KEY` / `GEMINI_API_KEY`); the OpenAI
  provider's `baseURL` defaults to `undefined`, which the OpenAI SDK
  resolves to `https://api.openai.com/v1` — there is no Emergent proxy
  fallback anywhere in the request path.
- **No production database reference**: `MONGO_URL` / `DB_NAME` are both
  `sync: false` with no value committed; the file's own comment warns
  against defaulting `DB_NAME` to `jobhunter_ai_preview` or any existing
  name.
- **No production Clerk reference**: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` /
  `CLERK_SECRET_KEY` are both `sync: false`; nothing in the file or
  codebase hardcodes `living-wahoo-6` or any other existing Clerk
  instance.
- **No production DNS/custom domain**: no `domains:` block anywhere in
  the file; `NEXT_PUBLIC_BASE_URL` is explicitly commented to stay on the
  Render-issued temporary hostname "during validation," with a change to
  `https://notcookedjobs.com` explicitly deferred to the separate,
  later, explicitly-approved cutover step.
- **No destructive migration**: nothing in this Blueprint or its
  `autoDeployTrigger: commit` invokes `scripts/migration/
  verify-migration.mjs` or any other migration tooling automatically —
  that script remains read-only by construction (Round 17's `readOnly()`
  proxy) and only ever runs from a terminal with explicit flags.
- **No automatic production cutover**: `branch: milestone-1.1-preview-infra`
  (not `main`); the file's own header comments restate, at length, that
  applying this Blueprint creates a third, independent service reachable
  only at its own Render-issued hostname, and is not a DNS change, not a
  switch of www.notcookedjobs.com, and not a change to Emergent or the
  existing preview service.

Ran `npm run production:readiness` (the 18-point gate) and
`npm run test:security-static` fresh against commit `834b8bc`: **all 18
checks passed**, including the Emergent dependency scan, the migration
tooling safety check, and both DNS/production-URL safety checks.

## Part 2 — Required environment variables (determined from code, not guessed)

Cross-referenced every `process.env.*` reference in `app/`, `services/`,
`middleware.js`, and `next.config.js` against `render-production.yaml`.
Confirmed required for a clean validation deploy (all already declared in
the file):

`MONGO_URL`, `DB_NAME`, `NEXT_PUBLIC_BASE_URL`, `CORS_ORIGINS`,
`ALLOW_IFRAME_EMBED` (fixed to `false`), `DEFAULT_AI_PROVIDER` (fixed to
`openai`), `OPENAI_API_KEY`, `OPENAI_MODEL` (fixed), `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`,
`CLERK_SECRET_KEY`, the four Clerk redirect-path vars (all fixed to this
app's own custom pages), `RESUME_ENCRYPTION_KEY`, `ADMIN_USER_IDS`,
`ADMIN_EMAILS`, `CRON_SECRET`, `NODE_ENV` (fixed to `production`).

Confirmed safe to leave unset (optional integrations that degrade
gracefully rather than crash, per direct code reading — none of their
credentials are available, so per this round's instruction they stay
disabled):

- `GEMINI_API_KEY` — not required since `DEFAULT_AI_PROVIDER=openai`.
- `PAYMENT_PROVIDER` — defaults to `'mock'` in `services/payments/
  provider.factory.js` when unset; no Razorpay credentials exist, so
  payments will run in mock mode, not silently hit a real gateway.
- `VOICE_INTERVIEW_ENABLED` — defaults to `'false'` in `services/voice/
  voice.service.js`; the voice-interview feature stays off, so none of
  the `OPENAI_REALTIME_*` / `VOICE_PROVIDER` vars are needed.
- `ADMIN_BOOTSTRAP_ENABLED` — intentionally left unset. `services/admin/
  admin-users.service.js` confirms the env-var allowlist (`ADMIN_USER_IDS`
  / `ADMIN_EMAILS`) is "the preferred, non-bootstrap path" and wins first;
  bootstrap (first-caller-becomes-super_admin) only fires when this flag
  is explicitly set to `'true'`, and stays default-deny otherwise. Setting
  `ADMIN_EMAILS` to your own address gives you admin access immediately
  without needing bootstrap at all.
- `ENTITLEMENTS_AUTO_SEED` — defaults to enabled or unset in `services/
  entitlements/bootstrap.js`; safe to leave as-is for a fresh database.
- The job-board integrations (`ADZUNA_*`, `JOOBLE_API_KEY`, `REED_API_KEY`,
  `THEMUSE_API_KEY`, `USAJOBS_*`), `RESEND_API_KEY` (email), `RAZORPAY_*`,
  and analytics (`NEXT_PUBLIC_GA_ID`, `NEXT_PUBLIC_CLARITY_ID`,
  `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_GSC_VERIFICATION`) are all absent
  from `render-production.yaml` already — correctly left out, since none
  of their credentials are available and each is read defensively
  (features that depend on them simply don't activate).

## Part 3 — Build, start, and health check verified by reading, not by a live build

- `Dockerfile`: standard Next.js `output: standalone` two-stage build.
  Confirmed the runtime `CMD ["node", "server.js"]`, `EXPOSE 3000`, `ENV
  PORT=3000` / `HOSTNAME=0.0.0.0` match Render's expectations for a `type:
  web` Docker service exactly.
  `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `NEXT_PUBLIC_BASE_URL` are
  declared as Docker `ARG`s in the builder stage (required because
  Next.js inlines `NEXT_PUBLIC_*` vars into the client bundle at build
  time, not runtime) — Render's Docker runtime automatically forwards
  any environment variable configured in the dashboard into a
  matching-named `ARG`, which is the same mechanism the already-live
  `notcookedjobs-preview` service relies on today, so this is a verified,
  working pattern, not a new risk.
- Health check: `render-production.yaml`'s `healthCheckPath: /api/health`
  matches the `/health` branch inside `app/api/[[...path]]/route.js`
  (line 73), which returns a static JSON status (service name, engine,
  version, `default_ai_provider`) with no database or auth dependency —
  safe to respond immediately on a cold, empty database.
- No mandatory index-creation or seed script runs at boot — MongoDB
  creates collections lazily on first write, so a genuinely empty
  validation database will not fail startup.

## Part 4 — Render Blueprint: configured up to the point of secret entry, then stopped

Checked the Render dashboard first: only `notcookedjobs-preview` exists —
no validation service, confirming `RENDER = WAIT` was accurate. Started
**New → Blueprint**, connected the correct repository
(`gauravgemini1992/jobhunter-ai-emergent`), and set:

- Blueprint Name: `notcookedjobs-prod-validation`
- Branch: `milestone-1.1-preview-infra` (had defaulted to `main`, which
  correctly failed with "Blueprint file render.yaml not found on main
  branch" — confirmed and corrected)
- Blueprint Path: `render-production.yaml` (had defaulted to
  `render.yaml`, the preview file — corrected)

Render then correctly resolved the file and displayed: **"Create web
service notcookedjobs-prod-validation (Starter)"** — exactly one new
service, matching the plan declared in the file, with no domains and no
second service — and a list of exactly twelve blank key/value fields for
review, matching the twelve `sync: false` variables in the file exactly
(`MONGO_URL`, `DB_NAME`, `NEXT_PUBLIC_BASE_URL`, `CORS_ORIGINS`,
`OPENAI_API_KEY`, `GEMINI_API_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`,
`CLERK_SECRET_KEY`, `RESUME_ENCRYPTION_KEY`, `ADMIN_USER_IDS`,
`ADMIN_EMAILS`, `CRON_SECRET`).

**Stopped here, deliberately.** The on-screen form does not expose the
key names as readable text to this session's page-reading tools (they
render as input values, not accessible labels), and the browser pane's
screenshot capability was unavailable this turn ("the pane is not
displayed" — a rendering-availability issue on this end, not a
permissions block). Rather than fill in any of the twelve fields by
guessing row position, every field was left blank and the Deploy
Blueprint button was **not** clicked. The user was handed the complete
field-by-field instructions directly in chat (matching this file's exact
declaration order, since Render's configuration-review screen is
generated directly by parsing `render-production.yaml`), with an explicit
caveat to visually confirm each field's label before typing rather than
trusting position alone.

No value — secret or otherwise — was entered into any of the twelve
fields by this session. No deploy was triggered.
