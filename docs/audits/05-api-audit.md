# 05 · API Audit

Audited `/app/app/api/[[...path]]/route.js` (1381 lines, 163 exact routes,
20 regex routes). Every endpoint is unified under a single App-Router
catch-all controller — no accidental route sprawl.

## Endpoint Inventory (Grouped)

### Public (auth-optional)

| Path                           | Method | Purpose                             |
|--------------------------------|--------|-------------------------------------|
| `/health`, `/root`             | GET    | Service metadata                     |
| `/pricing/plans`               | GET    | Public pricing table                 |
| `/public/roadmap`              | GET    | Public roadmap                       |
| `/log/client-error`            | POST   | Frontend error boundary sink         |
| `/log/perf`, `/log/visit`      | POST   | Client telemetry                     |
| `/hero-brief`                  | GET    | Public marketing snapshot            |
| `/beta/waitlist`               | POST   | Beta signup                          |
| `/webhooks/razorpay`           | POST   | Provider webhook                     |
| `/cron/warm-jobs-cache`        | GET    | Cron hook                            |

### Auth-gated (Clerk)

Categories: Job Search, ATS, Career, Interview, Application, Offer,
Resume, Rewrite, Coach, Intelligence, Roadmap, Subscription, Reports,
Analytics, Notifications, Feedback, Settings, Achievements, Cover Letter.

All gated at the top of `route.js` via `auth()`; unauthenticated requests
return `401` with a stable payload `{ error: 'Unauthorized' }`.

### Admin-gated

45 endpoints under `/admin/*`. Extra guard: `admin_users` collection.

## Duplicate / Deprecation Watchlist

| Legacy Endpoint                        | Replaced By                                          | Recommendation                     |
|----------------------------------------|-------------------------------------------------------|------------------------------------|
| `POST /api/interview/start`            | `POST /api/interview/mock/start` (v3.1.6)             | Keep for backward compat, mark @deprecated in code comment. |
| `GET /api/interview/sessions`          | `GET /api/interview/session-history` (v3.1.6)         | Same as above.                     |
| `GET /api/interview/:id`               | `GET /api/interview/mock/:id/review` (v3.1.6)         | Same as above.                     |
| `POST /api/interview/:id/evaluate`     | `POST /api/interview/mock/save-answer` (v3.1.6)       | Same as above.                     |
| `POST /api/interview/:id/complete`     | `POST /api/interview/mock/finish` (v3.1.6)            | Same as above.                     |
| `POST /api/interview/application-progress` | `GET /api/applications/:id/intelligence` (v3.1.7)  | Optionally sunset.                 |

All six are functional and backward-compatible with earlier client builds.
They should carry a `@deprecated` comment header in a follow-up polish PR.

## Overlap Watchlist (not duplicates)

| Endpoint(s)                                                                 | Overlap                                                            |
|-----------------------------------------------------------------------------|--------------------------------------------------------------------|
| `GET /api/dashboard/summary`, `/api/intelligence/daily-brief`, `/api/hero-brief`, `/api/readiness`, `/api/momentum` | Different scopes/audiences (user home, public marketing, career KPI). Keep, but document the canonical use of each in `docs/API_DOCUMENTATION.md`. |
| `POST /api/opportunity/analyze` vs `POST /api/career/gap` + `POST /api/ats/analyze` | Opportunity is a per-job aggregator. Keep; document. |

## Response Shape Consistency

- 100% of protected routes return `401 { "error": "Unauthorized" }` on
  unauth (verified across three sprint testing runs — v3.1.6, v3.1.7,
  v3.1.8, all 100% pass rate).
- Errors: `{ error, code, correlation_id? }` — no `detail` leak (SEC-003
  verified in Round 3 hardening).
- Success payloads: JSON only — no HTML/text leaks.
- Engine responses carry `engine_version` (e.g. `v3.1.6`, `v3.1.7`,
  `v3.1.8`, ATS `3.1.2.0`) — lets clients rev in lock-step.

## Auth Consistency

- All non-public routes reach the top-level `auth()` gate.
- 17 endpoints layer `featureGate(...)` on top for premium features.
- 45 endpoints layer an admin check via `admin/admin-users.service.js`.
- 401 vs 402 vs 403 semantics are consistent: 401 unauth, 402 quota
  exhausted, 403 admin only.

## Documentation Gap

- `docs/API_DOCUMENTATION.md` currently only covers Phase 1/2 endpoints.
- Sprint-level docs (`v3.1.5..v3.1.8`) each document their own surface.
- **Action**: consolidate into a single Swagger/OpenAPI spec **or** flesh
  out `docs/API_DOCUMENTATION.md` in the next polish sprint (P1).

## Verdict

API surface is coherent. Six legacy Interview endpoints deserve
`@deprecated` header comments in a follow-up polish PR. No P0 blocker.
