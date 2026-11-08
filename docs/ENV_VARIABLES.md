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
| `NEXT_PUBLIC_GA_ID` | Google Analytics 4 Measurement ID, `G-…` (loads only after cookie consent; advertising features off). Baked in at build time, so a change needs a rebuild. |
| `NEXT_PUBLIC_CLARITY_ID` | Microsoft Clarity Project ID (loads only after cookie consent, and only on public pages; the signed-in app is masked). Set the Clarity project's masking to Strict. Baked in at build time. |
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
| `RAZORPAY_WEBHOOK_SECRET` | Webhook signature validation. Without it every webhook is refused. |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Same value as `RAZORPAY_KEY_ID`. The pricing page shows buy buttons only when it is set; it is built into the site (the `Dockerfile` passes it to the build), so adding, changing or removing it needs the site to be built again: on Render use "Save, rebuild, and deploy", not only a restart. |
| `RAZORPAY_MODE` | `live` or `test`; only the fallback, a key starting `rzp_live_` or `rzp_test_` decides by itself. |
| `PAYMENT_PROVIDER` | Leave unset: Razorpay is used as soon as its keys are present, the do-nothing mock provider otherwise. Without keys, checkout answers 503 `PAYMENTS_NOT_CONFIGURED`. |
| `ENTITLEMENTS_AUTO_SEED` | `0` stops the app seeding at start. By default (`1`) it INSERTS plans and features that are missing, fills in fields a stored plan lacks, and switches the five old plan codes off; it never rewrites the price or allowances of a stored plan. Moving stored plans to a new catalog is a deliberate step: `scripts/billing/upgrade-plans.mjs` or the admin route (checkout refuses to sell a plan whose stored row is older than the catalog until that is done). `NCJ_APPLY_CATALOG_AT_BOOT=on` restores upgrade-at-start. See `docs/billing.md`, section 11, for exactly what a deploy does. |

## Emails (Resend)
| Var | Enables |
|---|---|
| `RESEND_API_KEY` | Daily briefs, receipts, interview reminders. |
| `RESEND_FROM_EMAIL` | Verified sender address. |

## Video-interview avatar (all optional; nothing to set for the default)
| Var | Effect |
|---|---|
| `INTERVIEW_AVATAR_PROVIDER` | Unset / empty / `none` / a typo = no avatar, the plain Nova voice orb (default and kill switch). `simli` = **realistic** lip-synced human faces, one face and voice per interviewer, only if `SIMLI_API_KEY` is also set. `internal` = the free illustrated portraits drawn in the browser (opt-in). See `docs/interview-avatars.md`. |
| `SIMLI_API_KEY` | Only used when `INTERVIEW_AVATAR_PROVIDER=simli`. A key on its own never turns the paid provider on. Paste it into Render yourself; never commit it. |
| `SIMLI_MONTHLY_MINUTES_CAP` | Most streamed Simli minutes per calendar month. Default `45` (inside the free plan's 50). Checked against Simli's own history before each session; unreadable usage means no avatar. `0` switches the avatar off. |
| `SIMLI_CAMERA_ZOOM` | Optional starting camera zoom (above 0, at most 4). Empty = Simli's own framing. |
| `SIMLI_CHARACTER_01_FACE_ID` ... `SIMLI_CHARACTER_09_FACE_ID` | Optional custom face (paid Simli plan) replacing the ready-made face for that interviewer. |
| `SIMLI_BASE_URL` | Leave empty for Simli's default. |
| `INTERVIEW_TTS_MODEL`, `INTERVIEW_TTS_VOICE` | Speech model (default `gpt-4o-mini-tts`) and fallback voice. Each interviewer has their own voice; tone instructions go to `gpt-4o*` models only. |
| `INTERVIEW_TTS_VOICE_MAP` | Optional JSON such as `{"1":"marin","3":"cedar"}`: another OpenAI voice for individual interviewers (ids 1 to 9). Bad entries are ignored one by one. |
| `INTERVIEW_TTS_INSTRUCTIONS` | Optional extra delivery guidance for every spoken line (one line, at most 300 characters), for example `Speak a little slower.` |
| `INTERVIEW_AUDIO_POLISH` | `off` sends the interviewer's voice exactly as the speech model made it (no trimming of silence, levelling or fades). Default on. |

## Kill switches (all optional; leave unset for the normal behaviour)
| Var | Effect |
|---|---|
| `INTERVIEW_QUESTION_ENGINE` | `classic` = new interview sessions use the older question engine instead of the continuity engine (v2). Anything else, or unset, is v2. Interviews already in progress keep the engine they started with. See `docs/interview-engine.md`. |
| `JOB_SEARCH_INDEX` | `off` / `0` / `false` / `no` = job search goes back to the old bounded read, no deploy needed. |
| `CRON_ALSO_PROCESS_REMINDERS` | `off`, set on the cron job = the hourly job runs ingestion only and skips the reminders call. See `docs/cron-jobs.md`. |
| `NCJ_INTERVIEW_LIMITS` | `on` / `1` / `true` / `yes` / `enabled` = starting an interview is checked and charged against the plan allowance (`/interview/start` and `/voice/interview/start` only). Unset or anything else = off, nothing is checked or charged for interviews (the default). A deploy still does the small things listed in `docs/billing.md`, section 11, step 1. |
| `NCJ_SEO_INDEX_GROUPS` | Comma-separated list of the AI-written page groups that search engines may list: any of `salary`, `company`, `resume-examples`, `interview-questions`, `career-roadmap` (capitals and spaces are ignored, other words are ignored). Unset or empty = none (the default since Release 22): those pages stay open to visitors but carry `noindex` and are left out of `sitemap.xml`. A page that is still a placeholder stays `noindex` even in an open group. Change it on the web service and redeploy (no code change). Open a group only after its pages have been read through by hand. See `docs/seo-indexing.md`. |
| `NCJ_PLAN_GATES` | Exactly `on` (any capitals, spaces ignored) turns on the Release 18 plan checks: the two-day lock and the allowances of the resume check, job search, resume builder, job tracker and the other tools that had no plan check. Unset, empty or ANY other word (`1`, `true`, `yes`, `enabled` included) = off, nothing is refused, counted, audited or rate-limited by them, whatever the plan table holds (the default). Turn it on only after the plan update, together with `NCJ_INTERVIEW_LIMITS`; unset it to stop the checks. See `docs/billing.md`, sections 11 (step 5) and 14. |

## Deployment / CORS
| Var | Purpose |
|---|---|
| `CORS_ORIGINS` | Comma-separated allowed origins. Default `*` in dev. |

## Rotation policy
- `RESUME_ENCRYPTION_KEY` — **never rotate** without a migration plan (old data becomes unreadable).
- `CRON_SECRET`, `CLERK_SECRET_KEY`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY` — rotate every 90 days.
- `TURNSTILE_SECRET_KEY` — rotate if suspected compromise.
