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

## Deployment / CORS
| Var | Purpose |
|---|---|
| `CORS_ORIGINS` | Comma-separated allowed origins. Default `*` in dev. |

## Rotation policy
- `RESUME_ENCRYPTION_KEY` — **never rotate** without a migration plan (old data becomes unreadable).
- `CRON_SECRET`, `CLERK_SECRET_KEY`, `RAZORPAY_KEY_SECRET`, `RESEND_API_KEY` — rotate every 90 days.
- `TURNSTILE_SECRET_KEY` — rotate if suspected compromise.
