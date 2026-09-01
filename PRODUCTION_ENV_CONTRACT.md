# Production Environment Contract (Round 16, Phase 3)

**No secret values appear anywhere in this document.** This is the
definitive, code-verified list of every environment variable this
application actually reads, cross-referenced against production's
publicly-observable current state (Round 15) and preview's known
configuration (this engagement's own setup). Supersedes nothing —
`PRODUCTION_ENVIRONMENT_INVENTORY.md` (Round 15) remains the narrative
version; this is the flat contract table Round 16 specifically asked for,
kept in sync with it.

| Variable | Required | Secret | Source | Production Status | Preview Status | Action |
|---|---|---|---|---|---|---|
| `MONGO_URL` | Yes | Yes | Whoever controls production's current secrets (likely Emergent's dashboard injection) | RED — unknown, BLOCKED | Atlas M0, known | Get the real value from the user via a secure channel, never chat |
| `DB_NAME` | Yes | No | Same as above | RED — unknown (convention suggests `jobhunter_ai`, unconfirmed) | `jobhunter_ai_preview` | Confirm alongside `MONGO_URL` |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Yes (build + runtime) | No (publishable by design) | Clerk dashboard | **GREEN — confirmed live**: `pk_test_...living-wahoo-6.clerk.accounts.dev` (a dev-mode instance) | `pk_test_...complete-grackle-1515.clerk.accounts.dev` (separate dev instance) | See `CLERK_PRODUCTION_MIGRATION_PLAN.md` — this is a decision, not a retrieval task |
| `CLERK_SECRET_KEY` | Yes | **Yes** | Clerk dashboard | RED — never observable externally | Preview's own | Retrieve from Clerk dashboard once the production-Clerk decision is made |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` | No (default `/sign-in`) | No | Convention | **GREEN — confirmed live**, `/sign-in` reachable and renders correctly | `/sign-in` | Carry forward default |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | No (default `/sign-up`) | No | Convention | Assumed default, not independently re-verified this round | `/sign-up` | Carry forward default |
| `NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL` | No (default `/dashboard`) | No | Convention | Assumed default | `/dashboard` | Carry forward default |
| `NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL` | No (default `/dashboard`) | No | Convention | Assumed default | `/dashboard` | Carry forward default |
| `OPENAI_API_KEY` | Yes (unless Gemini covers all traffic) | **Yes** | Whoever holds production's OpenAI account | RED — cannot observe a key externally; `/api/health`'s `default_ai_provider: "openai"` confirms *some* OpenAI-capable config is active | Preview's own key | Retrieve from wherever production's AI credentials live |
| `DEFAULT_AI_PROVIDER` | No (default `openai`) | No | Convention | **GREEN — confirmed live** via `/api/health`: `openai` | `openai` | Already matches, no action |
| `CRON_SECRET` | Recommended | **Yes** | Whoever holds it today | RED — route confirmed live and enforcing it (401 without it, confirmed this round and last), value unobservable | Preview's own (`PREVIEW_CRON_SECRET` in GitHub) | Mint a *new* one for the independent production scheduler rather than reuse — see Phase 6 |
| `PREVIEW_CRON_SECRET` | Preview-only | **Yes** (GitHub Actions repo secret) | Set once by the user in GitHub | N/A — preview-only, must never be reused for production | Configured (assumed — not independently re-verified whether the user ever completed this one-time step) | N/A |
| `CORS_ORIGINS` | No (default `same-origin`) | No | Explicit config | **AMBER — confirmed live this round**: effectively `*`, more permissive than the code's own default, worth tightening at cutover rather than carrying forward as-is | Unset (defaults to `same-origin`, confirmed via header observation) | Set explicitly to the real production origin(s) on the new host, not `*` |
| `NEXT_PUBLIC_BASE_URL` | Yes | No | Convention | **GREEN — confirmed live**: `https://notcookedjobs.com` (from sitemap URLs) | `https://notcookedjobs-preview.onrender.com` | Set to the new host's temporary URL during validation, switch to the real domain only at actual cutover |
| `ADMIN_USER_IDS` / `ADMIN_EMAILS` | Yes, for admin features | **Yes** (identifies specific people) | Whoever holds production's admin roster today | RED — unobservable externally | Preview's own test admin | Retrieve alongside other secrets |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | Yes if payments are live | **Yes** | Razorpay dashboard | RED — webhook route confirmed live (401 on unsigned request), but `PRODUCTION_LIVE_SITE_AUDIT.md` also found paid tiers showing "Coming Soon," so actual live-payment status is uncertain | Not configured (payments are production-only per `PREVIEW_ENVIRONMENT.md`) | Confirm with the user whether payments should go live on the new host too before retrieving these |
| `RESUME_ENCRYPTION_KEY` | Effectively required (silent plaintext fallback otherwise) | **Yes — highest consequence value in this entire contract** | Whoever holds production's secrets today | RED — unobservable, and the single value that must NEVER be regenerated | Preview's own, distinct key | Must be carried forward byte-for-byte if migrating real resumes |
| `ADZUNA_APP_ID`/`APP_KEY`/`COUNTRY`, `REED_API_KEY`, `JOOBLE_API_KEY`, `THEMUSE_API_KEY`, `USAJOBS_*` | No (graceful degradation) | **Yes** | Respective provider dashboards | RED, low-risk | Optional, mostly unset on preview | Retrieve only the ones the user wants live |
| `RESEND_API_KEY` / `EMAIL_PROVIDER` | Documented as required; not actually load-bearing (one health-check reference, no send path in code) | **Yes**, if ever wired up | N/A — not implemented | N/A — this is a product gap, not an environment difference | N/A | No action needed for the Emergent exit; flag separately as a product gap |
| `NEXT_PUBLIC_GA_ID` / `NEXT_PUBLIC_SENTRY_DSN` / other analytics IDs | No | No (public client IDs) | Respective dashboards | RED, low-risk, low-priority | Deliberately unset | Retrieve only if analytics continuity across the cutover matters to the user |
| `ALLOW_IFRAME_EMBED` | No (default `false`) | No | Convention | **GREEN — confirmed live this round**: `true` — this is the strongest single piece of evidence that Emergent's own embedding mechanism is active on production today | `false` (default, confirmed via header observation) | Do NOT carry forward — leave unset/`false` on the new host |
| `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` | No — confirmed zero code references, three separate audit rounds | N/A | N/A | Unknown whether still present in production's env (harmless either way) | Not set | Do not set on the new host |

## Classification summary, as requested

**Emergent-only variables**: `EMERGENT_LLM_KEY`, `EMERGENT_LLM_BASE_URL`,
`ALLOW_IFRAME_EMBED` (not Emergent-*named*, but its own code comment
identifies it as existing specifically for Emergent's preview/embedding
mechanism, and it's confirmed live-active on production today).

**Preview-only variables**: `PREVIEW_CRON_SECRET` (the GitHub Actions
secret name itself — production needs its own, differently-named secret,
never this one).

**Production-only variables** (not applicable to preview by design, per
`PREVIEW_ENVIRONMENT.md`): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
`RAZORPAY_WEBHOOK_SECRET`, production's own `RESUME_ENCRYPTION_KEY`
(distinct value from preview's), `CRON_SECRET` (production's own,
distinct from `PREVIEW_CRON_SECRET`).

**Public variables** (safe to observe/log, not secrets by design):
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `NEXT_PUBLIC_BASE_URL`,
`NEXT_PUBLIC_CLERK_SIGN_IN_URL`/`SIGN_UP_URL`/`AFTER_SIGN_IN_URL`/
`AFTER_SIGN_UP_URL`, `DEFAULT_AI_PROVIDER`, `CORS_ORIGINS`,
`ALLOW_IFRAME_EMBED`, `NEXT_PUBLIC_GA_ID` and sibling analytics IDs.

**Secret variables** (never printed, never requested in chat, never
committed): `MONGO_URL`, `CLERK_SECRET_KEY`, `OPENAI_API_KEY`,
`GEMINI_API_KEY`, `CRON_SECRET`, `PREVIEW_CRON_SECRET`,
`RESUME_ENCRYPTION_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`,
`ADMIN_USER_IDS`/`ADMIN_EMAILS` (secret in the sense of identifying real
people, even though not a credential), every external job-provider API
key.

## What changed this round vs. `PRODUCTION_ENVIRONMENT_INVENTORY.md`

Nothing factually — this document reformats the same Round 15 findings
into the exact column contract Round 16 requested, adds the explicit
Emergent-only/preview-only/production-only/public/secret classification
buckets, and is the file `scripts/pre-deploy/12-production-independence.sh`
now checks for existence as part of the deterministic production-readiness
gate.
