# Environment Variables Guide — Not Cooked Jobs

All env vars live in `/app/.env`. **Never commit real secrets to git.**
On Emergent deployment, `.env` is injected automatically.

## Required (product will not run without these)
| Var | Purpose |
|---|---|
| `MONGO_URL` | MongoDB connection string. |
| `DB_NAME` | Database name. |
| `NEXT_PUBLIC_BASE_URL` | Public URL (used in sitemap, canonicals, emails). |
| `CLERK_SECRET_KEY` | Clerk server secret. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk publishable key. |
| `OPENAI_API_KEY` **OR** `GEMINI_API_KEY` **OR** Emergent LLM key | Any AI provider. |

## Recommended (features degrade gracefully if unset)
| Var | Enables |
|---|---|
| `RESUME_ENCRYPTION_KEY` | AES-256 encryption at rest for resume text. 64-char hex (`openssl rand -hex 32`) or passphrase. |
| `CRON_SECRET` | Bearer token for `/api/cron/*` — rotate before production. |
| `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | Adzuna job provider. |
| `REED_API_KEY` | Reed UK job provider. |
| `JOOBLE_API_KEY` | Jooble job provider. |
| `THEMUSE_API_KEY` | Higher rate limit for The Muse. |
| `USAJOBS_USER_AGENT`, `USAJOBS_AUTH_KEY` | Higher rate limit for USAJobs. |

## Analytics & Monitoring (safe placeholders if unset)
| Var | Enables |
|---|---|
| `NEXT_PUBLIC_GA_ID` | Google Analytics 4 (loads only after cookie consent). |
| `NEXT_PUBLIC_CLARITY_ID` | Microsoft Clarity heatmaps + session replay. |
| `NEXT_PUBLIC_SENTRY_DSN` | Client-side error monitoring. |
| `NEXT_PUBLIC_GSC_VERIFICATION` | Google Search Console verification meta tag. |

## Bot protection
| Var | Enables |
|---|---|
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile widget on public forms. |
| `TURNSTILE_SECRET_KEY` | Server-side verification. |

## Payments (Razorpay)
| Var | Enables |
|---|---|
| `RAZORPAY_KEY_ID` | Client-side checkout key. |
| `RAZORPAY_KEY_SECRET` | Server-side signing. |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook signature validation. |

## Emails (Resend)
| Var | Enables |
|---|---|
| `RESEND_API_KEY` | Daily briefs, receipts, interview reminders. |
| `RESEND_FROM_EMAIL` | Verified sender address. |

## Video-interview avatar (all optional, nothing to set for the free default)
| Var | Effect |
|---|---|
| `INTERVIEW_AVATAR_PROVIDER` | Unset / empty / `internal` = the free in-house avatars drawn in the browser (no key, no cost). `simli` = the paid Simli video avatars, only if `SIMLI_API_KEY` is also set. `none` (or `off`, `disabled`, `false`, `0`) = switch avatars off and show the plain Nova orb. See `docs/internal-avatar.md`. |
| `SIMLI_API_KEY` | Only used when `INTERVIEW_AVATAR_PROVIDER=simli`. A key on its own never turns the paid provider on. |

## Deployment / CORS
| Var | Purpose |
|---|---|
| `CORS_ORIGINS` | Comma-separated allowed origins. Default `*` in dev. |

## Rotation policy
- `RESUME_ENCRYPTION_KEY` — **never rotate** without a migration plan (old data becomes unreadable).
- `CRON_SECRET`, `CLERK_SECRET_KEY`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY` — rotate every 90 days.
- `TURNSTILE_SECRET_KEY` — rotate if suspected compromise.
