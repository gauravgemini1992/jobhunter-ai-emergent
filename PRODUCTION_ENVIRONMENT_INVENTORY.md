# Production Environment Variable Inventory (Round 15, Phase 3)

**No secret values are recorded, printed, or requested anywhere in this
document — variable names only**, per the standing rule. Built from three
sources: the code-verified variable list in
`PRODUCTION_ENVIRONMENT_REQUIREMENTS.md` (Round 13, grepped from every
`process.env.X` reference), this round's live, external, read-only
observation of production's actual response headers (which let a small
number of rows move from "unknown" to "confirmed value," without ever
touching a secret — these are all non-secret, publicly-observable
settings), and `PREVIEW_ENVIRONMENT.md`'s record of what preview is
actually configured with today.

| Variable | Used By | Preview Equivalent | Production Source | Migration Required | Secret? | Status |
|---|---|---|---|---|---|---|
| `MONGO_URL` | `repositories/mongo/mongo.client.js` (every DB read/write) | New Atlas M0, `jobhunter_ai_preview` | Unknown — see `EMERGENT_EXIT_MASTER_PLAN.md` §2 | Yes | Yes | **RED — BLOCKED, needs user access** |
| `DB_NAME` | Same | `jobhunter_ai_preview` | Unknown (presumably `jobhunter_ai`, per every prior audit's convention, unconfirmed) | Yes | No | **RED** |
| `NEXT_PUBLIC_BASE_URL` | Sitemap/canonical/URL construction | `https://notcookedjobs-preview.onrender.com` | **Confirmed live**: `https://notcookedjobs.com` (sitemap URLs observed this round use this exact base) | Yes — new Render production service needs this set explicitly | No | **GREEN — value already known, just needs setting on the new host** |
| `CORS_ORIGINS` | `next.config.js`, API `cors()` helper | Unset (defaults to `same-origin`) | **Confirmed live this round**: effectively `*` — production's `access-control-allow-origin` header is `*`, which only happens if this is explicitly set that way (the code default is `same-origin`) | Yes — should NOT be carried forward as `*`; should be set to the real production origin(s) explicitly | No | **AMBER — value inferred, and it's a security-relevant setting worth tightening at cutover, not blindly copying** |
| `ALLOW_IFRAME_EMBED` | `next.config.js` (frame-ancestors/X-Frame-Options) | Unset (`false`) | **Confirmed live this round**: `true` — production's headers show `X-Frame-Options: ALLOWALL` / `frame-ancestors *;`, exactly the code's `true` branch | No — this flag exists specifically for Emergent's own embedding; should be left unset/`false` on the new host, not carried forward | No | **GREEN — confirmed value, confirmed correct action (do not carry forward)** |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk client SDK, build+runtime | `pk_test_...complete-grackle-1515.clerk.accounts.dev` | **Confirmed live this round** (non-secret, publicly embedded by design): `pk_test_...living-wahoo-6.clerk.accounts.dev` — a **development-mode** Clerk instance, not a live production Clerk app | Open question, not just a retrieval task — see the note below | No (publishable keys are meant to be public) | **AMBER — value known, but whether it's the right long-term value is a real decision, not a retrieval task** |
| `CLERK_SECRET_KEY` | Clerk server SDK | Preview's own dev-instance secret | Whatever secret pairs with `living-wahoo-6.clerk.accounts.dev` today — cannot be observed externally, by design | Yes | **Yes** | **RED — needs the user's Clerk dashboard access** |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` / `..._SIGN_UP_URL` / `..._AFTER_SIGN_IN_URL` / `..._AFTER_SIGN_UP_URL` | Clerk redirect config | `.env.example` defaults | Unconfirmed, likely defaults (`/sign-in`, `/sign-up`, `/dashboard`, `/dashboard`) — `/sign-in` was reachable and rendered correctly this round, consistent with defaults | Only if customized | No | **AMBER** |
| `OPENAI_API_KEY` | `services/ai/providers/index.js` | Preview's own key | Unknown — `default_ai_provider: "openai"` confirmed live via `/api/health`, meaning *some* OpenAI-capable configuration is active, but the actual key can't be observed | Yes | **Yes** | **RED** |
| `GEMINI_API_KEY` | Same | Preview's own key (if set) | Unknown | Yes, if used | **Yes** | **RED** |
| `DEFAULT_AI_PROVIDER` | Same | `openai` | **Confirmed live this round** via `/api/health`: `openai` | No — already matches | No | **GREEN** |
| `RESUME_ENCRYPTION_KEY` | `services/security/*` resume encryption | Preview's own, distinct key | Unknown — the single highest-consequence value in this entire inventory (rotating it makes every existing resume permanently unreadable) | Yes, and must be carried forward byte-for-byte, never regenerated | **Yes — the most sensitive value in this table** | **RED** |
| `ADMIN_USER_IDS` / `ADMIN_EMAILS` | `services/admin/admin-users.service.js` | Preview's own test admin | Unknown | Yes | **Yes** (identifies specific people) | **RED** |
| `CRON_SECRET` | `/api/cron/warm-jobs-cache` bearer auth | Preview's own `PREVIEW_CRON_SECRET`-equivalent | Unknown — route confirmed live and requiring this secret (401 without it, observed this round) | Yes, and a *new* secret should be minted for the production GitHub Actions workflow rather than reusing whatever's there today, once production's scheduler moves off Emergent (if it's Emergent that's currently calling it — unconfirmed) | **Yes** | **RED** |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` / `PAYMENT_PROVIDER` | Payment routes | Not configured on preview (payments are production-only per `PREVIEW_ENVIRONMENT.md`) | Unknown; webhook route confirmed live (401 on unsigned request) this round, so *something* is configured to reject invalid signatures — consistent with real Razorpay creds being present, but the live-site audit (`PRODUCTION_LIVE_SITE_AUDIT.md`) also noted paid tiers show "Coming Soon," so actual payment-provider mode is uncertain | Yes, if payments are meant to go live on the new host too | **Yes** | **RED** |
| `RESUME_ENCRYPTION_KEY`, `ADZUNA_*`, `REED_API_KEY`, `JOOBLE_API_KEY`, `THEMUSE_API_KEY`, `USAJOBS_*` | External job-board providers | Optional on preview, degrades gracefully if unset | Unknown | Only if the user wants these providers live on the new host | **Yes** (API credentials) | **RED**, but low-risk — features degrade gracefully rather than failing hard if left unset initially |
| `NEXT_PUBLIC_GA_ID` / `NEXT_PUBLIC_SENTRY_DSN` / other analytics/error IDs | Client-side analytics | Deliberately unset on preview | Unknown | Only if the user wants continuity of analytics history | No (these are public-by-design client IDs, not secrets) | **RED**, low-risk |
| `EMERGENT_LLM_KEY` / `EMERGENT_LLM_BASE_URL` | Nothing — confirmed zero code references, three separate rounds | Not set | Unknown whether still set in production's environment (harmless either way — the app never reads them) | No — explicitly should NOT be carried forward | N/A | **GREEN — confirmed unused, safe to leave out entirely** |

## What this round could confirm without any credentials, and why it matters

Five previously-"unknown" rows moved to confirmed or partially-confirmed
status purely through public, read-only HTTP observation this round:
`NEXT_PUBLIC_BASE_URL`, `CORS_ORIGINS` (inferred), `ALLOW_IFRAME_EMBED`,
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` (and thus which Clerk instance is
live), and `DEFAULT_AI_PROVIDER`. None of these required credentials —
they're either publicly embedded by design (the Clerk publishable key,
the base URL visible in the sitemap) or observable via response headers
(CORS, iframe policy) that any visitor's browser already receives. This
is exactly the kind of "everything technically possible without
credentials" work Round 15 asked for.

## What remains genuinely blocked, and why no amount of further external probing will resolve it

Every remaining `RED` row is either a true secret (never observable from
outside by design — `CLERK_SECRET_KEY`, `OPENAI_API_KEY`,
`RESUME_ENCRYPTION_KEY`, `CRON_SECRET`, Razorpay's server-side secret) or
something that requires reading configuration this agent has no access
to (`MONGO_URL`, `ADMIN_USER_IDS`/`ADMIN_EMAILS`, which platform currently
injects secrets and how). These need the user's own access to wherever
production's secrets currently live (most likely Emergent's dashboard,
per `docs/ENV_VARIABLES.md`'s own current-state statement) — see the
Round 15 final report's USER ACTION REQUIRED section for the precise,
minimal list.
