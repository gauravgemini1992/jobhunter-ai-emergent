# Production Environment Requirements

**Variable names only. No values are recorded or exposed anywhere in this
document.** This list is code-verified — built by grepping every actual
`process.env.X` and `process.env[X]` reference across `app/`, `services/`,
`repositories/`, `packages/`, `components/`, `lib/`, `middleware.js`, and
`next.config.js` — not copied from documentation, since prior docs
(`ops/runbook.md`, the Atlas-recommendation docs) have already been shown
to contain stale or aspirational claims. Where documentation adds a
variable the code doesn't reference, that's called out explicitly rather
than silently merged in as if it were equally real.

| Variable | Purpose | Build / Runtime | Required / Optional | Provider | Emergent-dependent? | Migration action |
|---|---|---|---|---|---|---|
| `MONGO_URL` | MongoDB connection string | Runtime | Required | UNKNOWN — see `EMERGENT_DEPENDENCY_AUDIT.md` §1 | UNKNOWN | Get the real value from wherever production secrets currently live (see `SECRETS`/`Emergent` dependency below) before doing anything else |
| `DB_NAME` | Database name (`jobhunter_ai` in every checked config) | Runtime | Required | Same as `MONGO_URL` | Same as `MONGO_URL` | Carry forward unchanged once `MONGO_URL` is resolved |
| `NEXT_PUBLIC_BASE_URL` | Public URL used in sitemap/canonicals/emails | Runtime (and Build, if referenced during static generation) | Required | N/A | No | Set to `https://notcookedjobs.com` on the new host once cutover happens; keep pointed at whatever the current preview/temp URL is until then |
| `CORS_ORIGINS` | Comma-separated allowed origins (defaults to `*` in dev) | Runtime | Optional (defaults exist) | N/A | No | Set explicitly for production rather than relying on the dev default |
| `NEXT_ALLOWED_ORIGINS` | Additional allowed-origins override | Runtime | Optional | N/A | No | Carry forward if currently set |
| `ALLOW_IFRAME_EMBED` | Allows iframe embedding — documented as "ONLY for Emergent preview" | Runtime | Optional, default `false` | N/A | **Yes — an Emergent-preview-specific affordance** | Leave unset/`false` on the new host; this flag should not be needed once off Emergent |
| `DEFAULT_AI_PROVIDER` | Which AI provider is used when a request doesn't specify one | Runtime | Optional (has a default) | N/A | No | Carry forward |
| `NEXT_PUBLIC_DEFAULT_AI_PROVIDER` | Client-visible mirror of the above | Build | Optional | N/A | No | Carry forward |
| `OPENAI_API_KEY` | OpenAI direct API key | Runtime | Required (unless `GEMINI_API_KEY` covers all traffic) | OpenAI | No | Carry forward the real key |
| `OPENAI_BASE_URL` | Override for OpenAI's API base (blank = official endpoint) | Runtime | Optional | OpenAI | No | Carry forward if set |
| `OPENAI_MODEL` | Default OpenAI model name (not found in the base grep list as a plain reference but present in `.env.example`; the code reads it as part of the direct-provider config object) | Runtime | Optional (has a default) | OpenAI | No | Carry forward if set |
| `OPENAI_REALTIME_MODEL` | Model used for realtime/voice interview sessions | Runtime | Optional | OpenAI | No | Carry forward if set |
| `OPENAI_REALTIME_VOICE` | Voice setting for realtime sessions | Runtime | Optional | OpenAI | No | Carry forward if set |
| `OPENAI_SAFETY_SALT` | Salt value used somewhere in OpenAI-related safety/rate-limit logic | Runtime | Optional/Required depending on feature — not fully traced this pass | OpenAI-adjacent (internal) | No | Carry forward if set; treat as a secret |
| `GEMINI_API_KEY` | Gemini direct API key (read via computed `process.env[key]` access in `services/ai/providers/index.js` — missed by a naive dot-notation grep, confirmed by reading the file directly) | Runtime | Required (unless `OPENAI_API_KEY` covers all traffic) | Google Gemini | No | Carry forward the real key |
| `GEMINI_BASE_URL` | Override for Gemini's API base | Runtime | Optional | Google Gemini | No | Carry forward if set |
| `GEMINI_MODEL` | Default Gemini model name | Runtime | Optional (has a default) | Google Gemini | No | Carry forward if set |
| `AI_HEAVY_MODEL_OPENAI` / `AI_HEAVY_MODEL_GEMINI` | Model overrides for "heavy" AI tasks | Runtime | Optional | OpenAI/Gemini | No | Carry forward if set |
| `AI_MAX_RETRIES` | Retry count for AI calls | Runtime | Optional (has a default) | N/A | No | Carry forward if set |
| `AI_REQUEST_TIMEOUT_MS` | Timeout for AI calls — directly relevant to the hosting decision's "no serverless timeout" requirement | Runtime | Optional (has a default) | N/A | No | Carry forward; confirm it stays comfortably under whatever the reverse proxy's own timeout is set to on the new host |
| `AI_PROVIDER_<OP>` / `AI_MODEL_<OP>` | Per-operation provider/model overrides (dynamic variable names, one pair per task-routing operation key) | Runtime | Optional | OpenAI/Gemini | No | Carry forward whichever specific ones are actually set today |
| `EMBEDDING_MODEL` | Model used for embeddings | Runtime | Optional | OpenAI/Gemini | No | Carry forward if set |
| `~~EMERGENT_LLM_KEY~~` / `~~EMERGENT_LLM_BASE_URL~~` | Legacy AI-proxy fallback | — | **Not required — confirmed zero code references** | Emergent | Yes, by definition | Do not set on the new host. Safe to leave entirely unset. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key | **Build and Runtime** — `next build` hard-fails during static prerendering without a syntactically valid key (confirmed this session's Docker verification work) | Required | Clerk | No | Carry forward the real production key (`pk_live_...`) |
| `CLERK_SECRET_KEY` | Clerk server secret | Runtime — required by Clerk's middleware or every request 500s (confirmed this session's Docker verification work) | Required | Clerk | No | Carry forward the real production key (`sk_live_...`), treat as a high-sensitivity secret |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` / `NEXT_PUBLIC_CLERK_SIGN_UP_URL` / `NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL` / `NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL` | Clerk redirect URL configuration | Build | Optional (has defaults in `.env.example`) | Clerk | No | Carry forward if customized |
| `CRON_SECRET` | Bearer token protecting `POST /api/cron/warm-jobs-cache` | Runtime | Recommended | N/A | No | Carry forward the real value; rotate if the current one has ever been exposed |
| `ADZUNA_APP_ID` / `ADZUNA_APP_KEY` / `ADZUNA_COUNTRY` | Adzuna job-provider credentials | Runtime | Optional (feature degrades without it) | Adzuna | No | Carry forward if the user wants this provider live |
| `REED_API_KEY` | Reed (UK) job-provider credential | Runtime | Optional | Reed | No | Carry forward if used |
| `JOOBLE_API_KEY` | Jooble job-provider credential | Runtime | Optional | Jooble | No | Carry forward if used |
| `THEMUSE_API_KEY` | The Muse job-provider credential | Runtime | Optional | The Muse | No | Carry forward if used |
| `USAJOBS_USER_AGENT` / `USAJOBS_AUTH_KEY` | USAJobs job-provider credentials | Runtime | Optional | USAJobs | No | Carry forward if used |
| `RESUME_ENCRYPTION_KEY` | AES-256-GCM key encrypting resume/career-profile text at rest | Runtime | **Effectively required in production** — the app silently falls back to storing plaintext if this is unset, a known, documented risk (see `NOTCOOKEDJOBS_MIGRATION_BASELINE.md` §6.6) | N/A (internal) | No | **Must carry forward the exact existing production value.** Never rotate or regenerate — doing so makes every previously encrypted resume permanently unreadable, per the app's own `docs/ENV_VARIABLES.md` rotation policy. This is the single highest-consequence variable in this table to get wrong. |
| `PAYMENT_PROVIDER` | Selects Mock vs Razorpay payment provider | Runtime | Optional (has a default) | N/A | No | Confirm set to the real provider (not Mock) before go-live |
| `RAZORPAY_KEY_ID` / `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Razorpay client-side key | Build+Runtime | Required if payments are live | Razorpay | No | Carry forward if payments are actually being used (per the live-site audit, all paid tiers currently show "Coming Soon" — confirm with the user whether this is genuinely needed yet) |
| `RAZORPAY_KEY_SECRET` | Razorpay server-side signing key | Runtime | Required if payments are live | Razorpay | No | Same as above; high-sensitivity secret |
| `RAZORPAY_WEBHOOK_SECRET` | Verifies Razorpay webhook signatures for the real, code-confirmed `POST /api/webhooks/razorpay` route | Runtime | Required if payments are live | Razorpay | No | Carry forward; the new host needs a public HTTPS URL Razorpay can reach — no special infra beyond what Caddy already provides |
| `RAZORPAY_MODE` | Test vs live mode toggle | Runtime | Optional | Razorpay | No | Confirm set to live mode intentionally before go-live, not left on test by accident |
| `RESEND_API_KEY` | Documented as the email provider key, but **only referenced in one place in the whole codebase** (`services/intelligence/momentum.service.js`, as a health-check flag) — no `resend` package is installed and no code path actually sends an email via it | Runtime | Documented as required; **not actually load-bearing today because no send path exists** | Resend (unimplemented) | No | Not a migration blocker either way; flag to the user that outbound email does not appear to be implemented yet, separate from any hosting decision |
| `RESEND_FROM_EMAIL` | Documented sender address | — | **Zero code references found** | Resend (unimplemented) | No | Same as above |
| `NEXT_PUBLIC_GA_ID` | Google Analytics 4 | Build | Optional, consent-gated | Google | No | Carry forward if used |
| `NEXT_PUBLIC_CLARITY_ID` | Microsoft Clarity | Build | Optional | Microsoft | No | Carry forward if used |
| `NEXT_PUBLIC_MIXPANEL_KEY` / `NEXT_PUBLIC_POSTHOG_KEY` / `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` | Additional analytics-provider options found in code but not in the older docs | Build | Optional | Mixpanel / PostHog / Plausible | No | Carry forward whichever is actually in use; `ANALYTICS_PROVIDER` (below) likely selects among these |
| `ANALYTICS_PROVIDER` | Selects which analytics backend is active | Runtime | Optional | N/A | No | Carry forward |
| `NEXT_PUBLIC_SENTRY_DSN` | Client-side error monitoring | Build | Optional | Sentry | No | Carry forward if used |
| `ERROR_PROVIDER` | Selects error-reporting backend | Runtime | Optional | N/A | No | Carry forward |
| `NEXT_PUBLIC_GSC_VERIFICATION` | Google Search Console verification meta tag | Build | Optional | Google | No | Carry forward — needed to keep GSC verification valid on the new host/domain |
| `~~NEXT_PUBLIC_TURNSTILE_SITE_KEY~~` / `~~TURNSTILE_SECRET_KEY~~` | Documented as Cloudflare Turnstile bot protection | — | **Zero code references found anywhere** | Cloudflare (unimplemented) | No | Not a migration blocker; flag to the user that bot protection does not appear to be implemented in code despite being documented |
| `ADMIN_USER_IDS` / `ADMIN_EMAILS` | Grants admin-panel access | Runtime | Required for admin features to work for the right people | N/A | No | Carry forward the real production values |
| `ENTITLEMENTS_AUTO_SEED` | Controls automatic entitlement seeding (likely a dev/test convenience) | Runtime | Optional | N/A | No | Confirm intended production value (very likely should be off/default in production) |
| `MAX_RESUME_BYTES` | Upload size cap for resume files | Runtime | Optional (has a default) | N/A | No | Carry forward if customized |
| `EMAIL_PROVIDER` | Selects the active email backend (see the Resend caveat above — this may currently select a provider with no working send path) | Runtime | Optional | N/A | No | Carry forward; worth confirming with the user what this is actually set to in production |
| `VIDEO_PROVIDER` / `VOICE_PROVIDER` | Selects the interview video/voice backend | Runtime | Optional | N/A | No | Carry forward |
| `VOICE_INTERVIEW_ENABLED` | Feature flag gating System C (the `/mock-interview` voice interview backend) — confirmed in an earlier phase's audit to default to `false` | Runtime | Optional, default `false` | N/A | No | Carry forward the current production value unchanged — do not flip this as a side effect of the hosting migration |
| `VOICE_INTERVIEW_MAX_PER_DAY` / `VOICE_INTERVIEW_MAX_SESSION_SECONDS` | Voice-interview rate/duration limits | Runtime | Optional | N/A | No | Carry forward if set |
| `VISITS_INCLUDE_BOTS` | Analytics toggle for including bot traffic in visit counts | Runtime | Optional | N/A | No | Carry forward if set |
| `NEXT_PUBLIC_NOVA_NAME` | Display name for the Nova assistant | Build | Optional (branding) | N/A | No | Carry forward |
| `NODE_ENV` | Standard Node environment flag | Build+Runtime | Required (set by the platform/Docker image, not usually hand-set) | N/A | No | Ensure `production` on the new host — the Dockerfile already handles this in its `runner` stage |

## Webhooks (endpoint requirements, not env vars)

- `POST /api/webhooks/razorpay` — must be publicly reachable over HTTPS for
  Razorpay's servers to call. No special infrastructure beyond the Caddy
  reverse proxy already planned; this is satisfied automatically once the
  new host is live at its final domain.
- `POST /api/cron/warm-jobs-cache` — not a webhook from a third party, but
  needs an external caller (see `EMERGENT_DEPENDENCY_AUDIT.md`'s scheduled-
  jobs row) once Emergent's own scheduler (if that's what's calling it
  today) is gone.

## OAuth

No OAuth provider configuration (beyond what Clerk manages internally on
its own dashboard, outside this codebase) was found referenced directly in
`services/`/`app/` env vars. If Clerk is configured with Google/other OAuth
sign-in (mentioned as a code path in `NOTCOOKEDJOBS_MIGRATION_BASELINE.md`
§1's Authentication section), that configuration lives in the Clerk
dashboard, not in this app's own env vars, and needs no separate migration
step beyond adding the new domain to Clerk (already documented in
`docs/DOMAIN_MIGRATION.md`).

## Public URL

`NEXT_PUBLIC_BASE_URL` (see table) is the single source of truth for the
app's own idea of its public URL, used in sitemap generation, canonical
tags, and anywhere an absolute URL needs to be constructed server-side.

## Summary: what's genuinely blocking a real migration plan here

Two things, not one:
1. **`MONGO_URL`'s real production value** (`EMERGENT_DEPENDENCY_AUDIT.md` §1).
2. **The real current production values for every "Carry forward" row
   above** — since `docs/ENV_VARIABLES.md` confirms Emergent currently
   auto-injects `.env` in production, these values most likely need to be
   retrieved from the Emergent dashboard (or wherever else they're
   recorded) rather than assumed to match this dev checkout's `.env.example`
   defaults.

Both are the user's to resolve, not something this session can determine
from the codebase alone.
