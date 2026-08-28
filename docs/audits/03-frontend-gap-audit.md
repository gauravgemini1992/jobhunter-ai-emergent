# 03 · Frontend Gap Audit

Backend capabilities enumerated as `{backend endpoint} → {frontend page}`.
Goal: identify the *finite* list of UI pieces needed for a complete product
experience. **We are NOT redesigning** — every gap should be filled inside
an existing dashboard page whenever possible.

Existing dashboard pages (found under `/app/(dashboard)/`):

```
achievements, admin/*, analytics, applications, ats, coach, companies,
dashboard, interview, interview/history, jobs, reports, resume,
resume/templates, roadmap, settings, timeline
```

## Category A — Backend Complete, UI Missing (P0)

| Capability                                        | Backend Endpoints                                              | Suggested Home Page              | Effort |
|---------------------------------------------------|----------------------------------------------------------------|----------------------------------|--------|
| Offer Management (v3.1.8)                         | `GET/POST /api/offers`, `PATCH/DELETE /api/offers/:id`         | **NEW** `/(dashboard)/offers`    | M      |
| Offer Compensation / Readiness / Negotiation view | `POST /api/offers/:id/{compensation,readiness,negotiation,decision}` | Same offers page (drawer)  | M      |
| Multi-Offer Comparison                            | `POST /api/offers/compare`                                     | Offers page → "Compare" modal    | S      |
| Application Full Detail (v3.1.7)                  | `GET /api/applications/:id` returns intelligence+timeline+reminders+documents | Extend `/applications` list into a detail drawer | M      |
| Application Stage Change UI (v3.1.7)              | `PATCH /api/applications/:id/stage`                            | Applications page (kanban)       | S      |
| Application Reminders CRUD                        | `GET/POST/PATCH/DELETE /api/applications/:id/reminders`        | Applications detail drawer       | S      |
| Application Documents                             | `GET/POST/DELETE /api/applications/:id/documents`              | Applications detail drawer       | S      |
| Application Analytics dashboard                   | `GET /api/applications/analytics`                              | Extend `/analytics` page         | S      |
| Interview Mock Lifecycle (v3.1.6)                 | `POST /api/interview/mock/{next-question,save-answer,skip,pause,resume,finish}`, `GET /api/interview/mock/:id/review` | Extend `/interview` page | L      |
| Interview Question Bank browser                   | `GET /api/interview/question-bank`, `GET /api/interview/question-bank/catalog` | Extend `/interview` page | S      |
| Interview Improvement Plan                        | `POST /api/interview/improvement-plan`                         | Extend `/interview` page         | S      |
| Interview Analytics                                | `GET /api/interview/analytics`                                 | Extend `/interview/history` page | S      |
| Company Research assistant                        | `POST /api/interview/company-research`                         | New tab on `/companies`          | S      |

## Category B — Backend Complete, UI Present But Thin (P1)

| Page                    | Missing Pieces                                                                                        |
|-------------------------|-------------------------------------------------------------------------------------------------------|
| `/(dashboard)/ats`      | Section Rewrite modal end-to-end wiring is present; verify "Recruiter" tab renders v3.1.2 narrator.   |
| `/(dashboard)/roadmap`  | Wire progress tracker (`PATCH /api/roadmap/:id/milestone`) into the milestone list UI.                |
| `/(dashboard)/interview`| Currently exposes v2.2 mock; migrate to v3.1.6 mock endpoints and expose readiness/improvement plan.  |
| `/(dashboard)/coach`    | Add a link to `/api/intelligence/cover-letter` for one-click cover letter drafts.                     |

## Category C — Backend Complete, UI Wiring Optional (P2)

| Endpoint                                              | Notes                                                              |
|-------------------------------------------------------|--------------------------------------------------------------------|
| `POST /api/interview/application-progress`            | Redundant with Application detail view — pick one home.            |
| `POST /api/opportunity/analyze`                       | Standalone endpoint; useful surface as a job-detail modal.         |
| `GET /api/momentum` / `/hero-brief` / `/readiness`    | Overlapping summaries — pick one canonical dashboard widget.       |

## Category D — Frontend-Ready, No Gap

- `/(dashboard)/dashboard` — uses `dashboard/summary` and daily-brief.
- `/(dashboard)/jobs` — full job search + save/unsave.
- `/(dashboard)/analytics` — analytics summary wired.
- `/(dashboard)/admin/*` — 21 admin pages already exist.
- `/(dashboard)/settings` — preferences wired.

## Effort Summary

- **P0** (RC blockers): ~10 UI items, ~2–3 weeks of frontend work.
- **P1** (RC polish): 4 wiring tasks, ~5 days.
- **P2** (backlog): 3 items, ~2 days.

All of the above assume **no redesign** — every item lives inside an
existing dashboard page or a single new `/offers` page.
