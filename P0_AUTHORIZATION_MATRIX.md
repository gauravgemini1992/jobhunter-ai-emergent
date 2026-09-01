# P0 Authorization Matrix — NotCookedJobs API

Generated 2026-09-01, Round 11. Covers every route branch in
`app/api/[[...path]]/route.js` (the sole API route file in this app — no
other `route.js`/`route.ts` exists). Contains no private user data: no
resume content, no ATS text, no real user identifiers beyond the account
owner's own Clerk `userId` where it appears elsewhere in this repo's docs.

## The global auth gate (read this before the tables)

Line 271-273 of the route file is a single, unconditional gate:

```js
const { userId } = await auth()
if (!userId) return cors(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
```

**Every route defined after this line requires a valid Clerk session.**
There is no per-route auth check to audit for those routes — the gate is
structural, not per-branch, which is what makes it auditable at all: one
place to verify rather than ~230.

Only 9 route branches are defined *before* this gate (deliberately public),
each with its own justification in the code:

| Route | Method | Why public |
|---|---|---|
| `/root`, `/health` | GET | Health check, no data |
| `/pricing/plans` | GET | Public pricing page |
| `/log/client-error` | POST | Must work even logged-out (crash reporting); rate-limited server-side, best-effort `userId` attach |
| `/cron/warm-jobs-cache` | POST | Bearer-token secret required (`CRON_SECRET`), not session-based — this is a machine-to-machine endpoint |
| `/log/ai-feedback` | POST | Manually checks `auth()` inside and 200-no-ops if absent — not actually usable without a session, just doesn't 401 |
| `/log/perf`, `/log/visit` | POST | Anonymous analytics beacons |
| `/public/roadmap` | GET | Public product roadmap page |
| `/beta/waitlist` | POST | Public signup form |
| `/webhooks/razorpay` | POST | Signature-verified (HMAC), not session-based — payment provider webhook |
| `/nova/coach`, `/nova/quick-actions`, `/nova/events` | POST/GET | Marketing-page Nova widget works for anonymous visitors; `/nova/events` manually attaches `userId` when present but never requires it |

None of these return user-owned data to an unauthenticated caller — verified
by reading each handler, not just its route match line.

## CRITICAL finding this round, already fixed — read this first

**26 authenticated routes constructed their service-call argument as
`{ userId, ...body }`, where `body` is the raw, unsanitized client JSON.**
In a JS object literal, a spread placed *after* a named property overwrites
it — so any request body containing a `userId` key silently replaced the
trusted, server-verified session identity for that call. This was
**reproduced live** against the deployed preview (see
`NOTCOOKEDJOBS_PROGRESS.md`, Round 11) before the fix: POSTing our own real
resumeId alongside a bogus `userId` to `/api/interview/readiness` returned
`RESUME_NOT_FOUND` — proof the endpoint looked up the bogus body userId
instead of the real session userId.

**Fixed in commit `d388207`**: every occurrence reordered to
`{ ...body, userId }`, so the trusted value always wins. All 26 are listed
in the Resume / Career / Interview / Voice tables below, marked
`FIXED (d388207)`.

## How to read OWNER CHECK

- **repo (userId)** — the handler calls a repository method that takes
  `userId` as an explicit argument and the base class (`BaseMongoRepository`)
  hard-codes it into the Mongo filter (verified in Round 9's full
  repository audit). This is the strongest, most mechanical guarantee.
- **service (userId, ...)** — `userId` is a distinct positional parameter
  to a service function, not merged into a client-suppliable object; the
  service then calls a scoped repo method. Verified safe by construction
  for the families checked this round (applications, offers) — the client
  cannot shadow a positional parameter.
- **N/A (no owned resource)** — the route reads or writes nothing tied to
  a specific user's private resource (e.g. static catalog data, or writes
  where `userId` is the only identity involved, like preferences upsert).
- **re-derived per-call** — a multi-step handler (e.g. Studio, Offers,
  Applications sub-routes) re-fetches the parent resource by
  `(id, userId)` at the top of the handler and 404s before doing anything
  else, so every branch under it inherits that ownership check.

## Resume

| Method | Path | Resource | Owner check | Notes |
|---|---|---|---|---|
| POST | `/resume/upload` | resumes | repo (userId from `auth()` only — body has no userId field read) | rate-limited (`upload`, 5/min) |
| GET | `/resume/list` | resumes | repo (userId) | |
| GET | `/resume/templates`, `/resume/templates/:id` | catalog | N/A (public catalog data, not user-owned) | |
| POST | `/resume/gap-intelligence` | resumes | service passes `userId` explicitly; internally loads resume by `(resumeId, userId)` | rate-limited |
| GET/POST | `/resume/variants` | resumes | `variantService` threads `userId` through every raw `col()` call (Round 9) | rate-limited on POST |
| GET | `/resume/master` | resumes | `variantService.getMaster(userId)` | |
| GET/POST/DELETE (regex) | `/resume/:id`, `/resume/:id/(rewrite\|compare\|optimize\|promote-master)` | resumes | `resumeService` methods take `userId` positionally | |
| POST | `/resume/rewrite/bullet` | resumes | **FIXED (d388207)** — was `{userId,...b}`, now `{...b,userId}` | rate-limited, quota-gated (`resume_rewrite`) |
| POST | `/resume/rewrite/section` | resumes | **FIXED (d388207)** | rate-limited, quota-gated |
| POST | `/resume/rewrite/full` | resumes | **FIXED (d388207)** | rate-limited, quota-gated |
| POST | `/resume/rewrite/apply-recommendation` | resumes | **FIXED (d388207)** | rate-limited, quota-gated |
| GET | `/resume/versions` | resume_versions | repo (userId) | |
| GET/POST (regex) | `/resume/versions/:id/(accept\|reject\|restore\|edit)` | resume_versions | `ResumeVersionMongoRepository` methods take `(id, userId)` | |
| POST | `/resume/diff` | resume_versions | reads two version ids, each re-checked by `(id, userId)` | |
| POST | `/resume/cover-letter` | resumes | **FIXED (d388207)** (`generateCoverLetter`) | quota-gated (`cover_letter_generation`) |
| POST | `/resume/export/docx`, `/resume/cover-letter/export/docx` | resumes | loads resume by `(id, userId)` before rendering | file generated in-memory, streamed, not stored |

## Career Intelligence (v3.1.5)

| Method | Path | Owner check | Notes |
|---|---|---|---|
| POST | `/career/linkedin/analyze` | **FIXED (d388207)** | quota-gated |
| POST | `/career/gap` | **FIXED (d388207)** | quota-gated |
| POST | `/career/roadmap` | **FIXED (d388207)** | quota-gated |
| POST | `/career/salary` | **FIXED (d388207)** | |
| POST | `/career/certifications` | **FIXED (d388207)** | quota-gated |
| POST | `/career/learning` | **FIXED (d388207)** | quota-gated |
| GET | `/career/dashboard` | repo (userId) | |
| GET/POST | `/career-profile` | `repos.careerProfile.getForUser/upsertForUser(userId)` | POST body validated against `CareerProfileUpdateSchema` (Zod) first |

## Interview Intelligence (v3.1.6) + Voice

| Method | Path | Owner check | Notes |
|---|---|---|---|
| POST | `/interview/prepare` | **FIXED (d388207)** | quota-gated |
| POST | `/interview/mock/start` | **FIXED (d388207)** | quota-gated |
| POST | `/interview/evaluate` | **FIXED (d388207)** | quota-gated |
| POST | `/interview/readiness` | **FIXED (d388207)** | this is the route the live reproduction used |
| POST | `/interview/company-research` | **FIXED (d388207)** | quota-gated |
| POST | `/interview/application-progress` | **FIXED (d388207)** | |
| GET | `/interview/dashboard` | service(userId) | |
| POST | `/interview/mock/next-question`, `/save-answer`, `/skip`, `/pause`, `/resume`, `/finish` | **FIXED (d388207)**, all six | session-scoped internally by `(sessionId, userId)` once inside the service |
| GET | `/interview/mock/:id/review` | regex match, re-checks `(id, userId)` | |
| POST | `/interview/improvement-plan` | **FIXED (d388207)** | |
| GET | `/interview/question-bank`, `/question-bank/catalog`, `/session-history`, `/analytics`, `/config` | catalog / repo (userId) | question bank itself is not user data; session-history etc. are |
| GET/POST (regex) | `/ats/:id/(keyword\|skill\|recruiter\|formatting\|detailed)`, `/ats/:id(/pdf)` | `atsService` re-checks `(id, userId)` | PDF export re-derives ownership before rendering |
| POST | `/interview/start` | **FIXED (d388207)** (`{...b,userId}` for `startSession`) | quota-gated |
| GET | `/interview/sessions` | repo (userId) | |
| GET/POST (regex) | `/interview/:id(/evaluate\|complete\|video-presence)` | re-checks `(id, userId)` | |
| GET/POST/etc | `/voice/interview/*` (status, start, session/:id, session/:id/live, /transcript, /end, /finalize, /report.pdf, sessions, companies) | `/voice/interview/start` **FIXED (d388207)**; every session sub-route re-derives ownership via `(sessionId, userId)` before acting | PDF export same pattern as ATS/studio |

## Career Intelligence Studio (v4.0.0) + Nova

| Method | Path | Owner check | Notes |
|---|---|---|---|
| POST | `/studio/session` | `studioService.create(userId, ...)` | |
| GET | `/studio/sessions` | repo (userId) | |
| GET (regex) | `/studio/session/:id` | `studioService.get(userId, id)` — 404 if not owned | |
| POST (regex) | `/studio/session/:id/step/:step/run`, `/accept`, `/confidence`, `/finalize-variant` | each re-derives via `studioService.get(userId, id)` first | |
| GET (regex) | `/studio/session/:id/export`, `/export/career.pdf`, `/export/cover.pdf`, `/export/resume.pdf` | same re-derivation pattern, verified by direct code read (Round 10) | no separate file-storage layer — PDFs rendered in-memory from the ownership-checked session/resume/ATS data, streamed directly, never written to disk or given a separate downloadable URL |
| GET/POST | `/nova/memory`, `/nova/briefing`, `/nova/briefing/refresh`, `/nova/recommendations`, `/nova/timeline`, `/nova/context` | repo (userId) throughout (`nova-state.mongo.repo.js`, `nova.mongo.repo.js` — both audited in full, Round 9) | |
| POST (regex) | `/nova/recommendations/:id/(dismiss\|complete\|snooze)` | `NovaRecommendationStateMongoRepository.record(userId, ...)` | |

## Jobs, Applications, Offers — the OTHER calling convention (verified safe by construction)

These families never used the vulnerable `{userId,...body}` merge — every
handler calls `service.method(userId, body)` with `userId` as a **distinct
positional argument**, and the service functions build their own payload
object by naming fields explicitly off `data.*` rather than spreading the
whole client body — confirmed by reading `applications.service.js` and
`offers.service.js` this round. A client-supplied `userId` inside the body
is simply never read.

| Method | Path | Owner check |
|---|---|---|
| GET/POST | `/jobs/search`, `/jobs/similar`, `/jobs/deep-links`, `/jobs/providers/status` | `jobsService` methods take `userId` positionally; job search itself returns public listings, personalization only |
| GET/POST | `/jobs/saved`, `/jobs/save`, `/jobs/unsave`, `/jobs/favorites`, `/jobs/favorites/toggle`, `/jobs/saved-searches`, `/jobs/recently-viewed` | `jobsService.*(userId, ...)` | |
| DELETE (regex) | `/jobs/saved-searches/:id` | `jobsService.deleteSavedSearch(userId, id)` | |
| GET/POST | `/applications`, `/applications/config`, `/applications/analytics(/timeline)`, `/applications/by-stage`, `/applications/reminders/due` | `applicationsService.*(userId, ...)` | |
| GET/POST/etc (regex) | `/applications/:id/(stage\|link\|unlink\|notes\|reminders\|documents\|timeline\|intelligence\|interviews\|events\|snapshot)`, `/applications/:id` | payload built with explicit named fields off `data`, `userId` positional — verified in `applications.service.js:39-60` | |
| GET/POST | `/offers/config`, `/offers`, `/offers/compare` | `offersService.*(userId, ...)`, same safe pattern as applications | |
| GET (regex) | `/offers/by-application/:id` | re-derives via application ownership first | |
| GET/POST/etc (regex) | `/offers/:id/(compensation\|readiness\|negotiation\|decision\|link\|notes)`, `/offers/:id` | positional `userId`, verified in `offers.service.js:37` | |

## Everything else, at a glance

| Area | Routes | Owner check |
|---|---|---|
| Intelligence (unified) | `/intelligence/career-score`, `/copilot`, `/job-strategy`, `/weekly-report`, `/daily-brief`, `/career-graph`, `/success-probability`, `/cover-letter`, `/resume-review` | `careerIntelligenceService.*(userId, ...)`, positional pattern; rate-limited on the expensive ones |
| Roadmap | `/roadmap/generate`, `/roadmap/latest`, `/roadmap/list`, `/roadmap/:id(/milestone)` | `careerRoadmapService.*(userId, ...)`, positional; `RoadmapMongoRepository.latest` via `findByUser` |
| Opportunity | `/opportunity/analyze` | positional `userId` |
| Feedback | `/feedback`, `/feedback/mine` | `feedbackService.*(userId, ...)` |
| Companies | `/companies/summarize` | positional `userId`, rate-limited |
| Coach | `/coach/chat`, `/coach/conversations`, `/coach/conversations/:id` | Zod-validated body (`CoachChatRequestSchema` has no `userId` field — structurally can't be spoofed even before this round's fix) |
| Analytics/Reports | `/analytics/summary`, `/reports/list`, `/reports/:id` | positional `userId` |
| Settings | `/settings/preferences` | `repos.preferences.getForUser/upsert(userId, ...)` |
| Subscription | `/subscription/status`, `/subscription/checkout` | positional `userId` |
| Notifications | `/notifications`, `/notifications/unread-count`, `/notifications/mark-all-read`, `/notifications/:id/read` | `notificationsService.*(userId, ...)`, plus the deliberate `userId:'*'` broadcast sentinel (Round 9) |
| Momentum/Achievements | `/momentum`, `/readiness`, `/achievements`, `/hero-brief` | positional `userId` |
| Company Match | `/company/:slug/match` | `companyMatchService.getOrCompute({userId, ...})` — explicit named key, not a spread, safe |
| Timeline | `/timeline` | `repos.activity.findByUser(userId, ...)` |
| Me | `/me/is-admin` | reads own Clerk identity only |
| Entitlements | `/entitlements/me`, `/features`, `/plans`, `/can/:feature` | positional `userId` or public catalog |
| Payments | `/payments/checkout`, `/payments/verify`, `/payments/subscription/cancel` | positional `userId`; `/subscription/cancel` explicitly checks `sub.userId !== userId` before acting (line ~1817) — a manual ownership check, verified present |

## Admin (`/admin/*`)

Covered in depth in Round 9 (data-surface audit) and Round 10 (bootstrap
fix + rate-limit fix). Summary: every `/admin/*` route sits behind
`isAdminUser(...) || isAdmin(...)`, checked once at the top of the block
(line 1386-1390) before any branch executes; the `admin` rate-limit bucket
now applies there too (Round 10, commit `b7b4b90`); admin mutations
(`admin.add`, `admin.remove`, `admin.role_change`, dataset changes) write
to `admin_audit_log` with userId/action/resource/ip/userAgent/timestamp.
Not yet extended: audit logging for the many admin *read* routes (system
health, usage, analytics, SEO management) — lower risk (read-only,
operational data, not private candidate data) but not instrumented.
`/admin/audit-log` reads `admin_audit_log` directly (admin viewing the
admin-action trail itself) — fine, no candidate PII involved.
`/admin/security-audit`, `/admin/performance` (the second, "richer"
definition later in the file), and `/admin/beta-readiness` import
`securityAudit`, `performanceStats`, `betaReadiness` from
`services/security/audit.js` — **that file only exports
`logEncryptionAudit`; the other three names don't exist there or anywhere
else in the repo.** Reproduced live: both `/admin/security-audit` and
`/admin/beta-readiness` return `500 Internal Server Error` right now.
This is a **functional bug, not a security bug** — it fails closed with a
generic error and no stack trace or data leak to the client — but three
admin dashboard tiles are currently dead. Not fixed this round
(deliberately, to keep this round's fix scope to the security-critical
change); tracked for the next pass.

## What this document does NOT yet cover

- The full body of every service method has not been individually traced
  this round — the tables above are built from the calling-convention
  audit (which caught the real bug) plus the repository-layer audit
  (Round 9) plus targeted spot-checks (applications, offers, this round).
  A route not explicitly called out as re-checked could still have an
  undiscovered issue deeper in its service layer.
- `/admin/security-audit` and `/admin/audit-log` — what they return has
  not been read yet.
- Live, click-through verification of each row — this document is a code
  trace, not a per-endpoint functional test suite. The regression suite
  (P0.7) is the next step to turn the highest-risk rows here into
  permanent, runnable tests.
