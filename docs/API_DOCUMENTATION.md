# API Documentation — Not Cooked Jobs

All endpoints are prefixed with `/api`. Authentication is via Clerk session cookies.

## Public (no auth)
| Method | Path | Purpose |
|---|---|---|
| GET  | `/api/root` | Service info |
| GET  | `/api/health` | Health check |
| GET  | `/api/pricing/plans` | Public pricing plans |
| GET  | `/api/public/roadmap` | Public roadmap (feeds `/product-roadmap`) |
| POST | `/api/log/visit` | Cookieless visitor beacon (rate-limited) |
| POST | `/api/log/client-error` | Client crash telemetry |
| POST | `/api/log/perf` | Web Vitals beacon |
| POST | `/api/log/ai-feedback` | AI thumbs feedback (auth-required soft-fail) |
| POST | `/api/beta/waitlist` | Beta signup |
| GET  | `/sitemap.xml` | Full URL enumeration |
| GET  | `/robots.txt` | Crawler directives |

## User (auth required)
| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/api/resume/*` | Resume upload, list, get, delete, optimize |
| POST | `/api/ats/analyze` | ATS report |
| GET  | `/api/jobs/search` | Aggregated jobs + deep links |
| GET  | `/api/jobs/deep-links` | Deep-link generator |
| GET  | `/api/company/:slug/match` | Personalised company match |
| GET  | `/api/dashboard/summary` | Dashboard aggregate |
| GET  | `/api/hero-brief` | 15-section AI hero brief |
| GET  | `/api/momentum` | Career momentum |
| GET  | `/api/readiness` | Recruiter readiness score |
| GET  | `/api/achievements` | Career milestones |
| GET  | `/api/timeline` | Career success timeline |
| GET/POST | `/api/notifications*` | Notifications CRUD |
| POST | `/api/coach/chat` | AI Career Coach |
| POST | `/api/interview/start` | Interview practice |
| POST | `/api/roadmap/generate` | Career roadmap |

## Admin (role required)
| Method | Path | Purpose |
|---|---|---|
| GET  | `/api/admin/overview` | KPIs |
| GET  | `/api/admin/errors/*` | Client error logs |
| GET  | `/api/admin/business` | Business intelligence |
| GET  | `/api/admin/launch-audit` | Launch readiness |
| GET  | `/api/admin/beta-readiness` | Composite launch gate |
| GET  | `/api/admin/security-audit` | Security posture |
| GET  | `/api/admin/performance` | Web Vitals |
| GET  | `/api/admin/audit-log` | Admin activity log |
| GET  | `/api/admin/analytics/visits` | Visitor analytics |
| GET  | `/api/admin/ai-feedback` | AI feedback stream |
| GET  | `/api/admin/seo` | SEO CMS |
| POST | `/api/admin/seo/regenerate` | Force regen SEO page |
| POST | `/api/admin/seo/publish` | Toggle publish |
| GET  | `/api/admin/seo/audit` | SEO readiness |
| GET  | `/api/admin/roadmap` | Roadmap CMS |
| POST | `/api/admin/notifications/broadcast` | Broadcast notif |
| GET  | `/api/admin/beta/waitlist` | Waitlist list |
| PATCH| `/api/admin/beta/waitlist/:id` | Approve/reject/invite |

## Response conventions
- 200: `{ ...payload }`
- 401: `{"error":"Unauthorized"}` — no data leak
- 429: `{"ok":false,"reason":"rate_limited"}` + `Retry-After` header
- 500: only on genuine crashes — all payloads are try/catch-wrapped

## Rate limits (per IP)
- `/log/visit`: 120/min
- `/beta/waitlist`: 5/min
- Other public endpoints: default (no limit — add via `securityRateLimit()` if needed)
