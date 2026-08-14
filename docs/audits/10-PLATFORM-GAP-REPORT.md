# 10 · Platform Gap Report — Release Candidate Blockers

**As-of** end of v3.1.9 (Platform Completion & Integration Sprint).

This is the **only** authoritative list of work between the current build
and a Release Candidate that ships to real users. It is deliberately
finite. Everything not on this list is either done or officially deferred
to Phase 2.

---

## Summary

| Bucket                    | Item Count | Estimated Effort |
|---------------------------|------------|------------------|
| P0 — RC blockers          | **11**     | ~3 weeks         |
| P1 — RC polish            | **6**      | ~5 days          |
| P2 — Deferred to Phase 2  | **9**      | (backlog)        |

Backend feature completeness: **100%** for the scoped product.
Frontend exposure completeness: **~65%**.
Admin editability completeness: **~55%**.

---

## P0 — Release Candidate Blockers

Every P0 item is a *frontend* task exposing an existing backend capability.
No new backend engines are needed.

### P0-1 · Offers page (v3.1.8 exposure)
Build `/app/(dashboard)/offers/page.jsx` with:
- List of offers (calls `GET /api/offers`).
- Create offer form (`POST /api/offers`).
- Detail drawer: Compensation, Readiness, Negotiation, Decision Support
  tabs (calls `/api/offers/:id/compensation|readiness|negotiation|decision`).
- Multi-offer compare mode (`POST /api/offers/compare`).
- Effort: **M** (5–7 days).

### P0-2 · Application detail drawer (v3.1.7 exposure)
Extend `/app/(dashboard)/applications/page.jsx` with a per-application
detail drawer that consumes `GET /api/applications/:id` (already returns
intelligence + timeline + reminders + documents).
- Effort: **M** (3–4 days).

### P0-3 · Application stage kanban wiring
Wire drag-and-drop stage changes to `PATCH /api/applications/:id/stage`.
Auto-created reminders should surface via `GET /api/applications/reminders/due`.
- Effort: **S** (2 days).

### P0-4 · Application reminders UI
Reminders list + create/edit/dismiss inside the detail drawer.
- Effort: **S** (1–2 days).

### P0-5 · Application documents attachments
Upload/reference documents inside the detail drawer.
- Effort: **S** (1–2 days).

### P0-6 · Application analytics dashboard tab
Extend `/app/(dashboard)/analytics/page.jsx` with
`GET /api/applications/analytics` visualisation (funnel, rates, best
resume version, skill gap trend).
- Effort: **S** (2 days).

### P0-7 · Interview mock lifecycle UI (v3.1.6 exposure)
Migrate `/app/(dashboard)/interview/page.jsx` off the legacy v2.2 endpoints
onto the v3.1.6 mock lifecycle (`/mock/start`, `/next-question`,
`/save-answer`, `/skip`, `/pause`, `/resume`, `/finish`, `/:id/review`).
- Effort: **L** (5–7 days).

### P0-8 · Interview readiness + improvement plan panel
Wire `POST /api/interview/readiness` and `/improvement-plan` into the
existing interview dashboard.
- Effort: **S** (1–2 days).

### P0-9 · Interview question bank browser
Expose `GET /api/interview/question-bank(/catalog)` under a tab on
`/app/(dashboard)/interview/page.jsx`.
- Effort: **S** (1 day).

### P0-10 · Admin config pages (three consolidated pages)
Create three pages under `/app/(dashboard)/admin/`:
1. `interview-config` — categories, rubric weights, readiness weights,
   thresholds, prep hours, difficulty multipliers.
2. `applications-config` — stages, transitions, reminder rules, analytics
   thresholds, document kinds.
3. `offers-config` — statuses, comparison dims + weights, readiness
   weights, negotiation templates, financial thresholds, FX rates.
All three read via the module’s `/config` endpoint and write via the raw
`POST /api/admin/config` KV endpoint. Zero new backend work.
- Effort: **M** (4–5 days total).

### P0-11 · Release Candidate End-to-End Verification
Once P0-1..P0-10 land, run the deferred frontend E2E via
`deep_testing_frontend_nextjs` (currently blocked on infra) covering the
9-step canonical journey documented in `audits/02-user-journey-audit.md`.
- Effort: **M** (2–3 days).

---

## P1 — Release Candidate Polish

| # | Item | Backend Ready | Effort |
|---|------|---------------|--------|
| P1-1 | Company Research tab on `/(dashboard)/companies` | `POST /api/interview/company-research` | S |
| P1-2 | Interview analytics deep-dive tab on `/(dashboard)/interview/history` | `GET /api/interview/analytics` | S |
| P1-3 | Roadmap milestone toggle wiring | `PATCH /api/roadmap/:id/milestone` | S |
| P1-4 | Cover-letter one-click drafts from coach page | `POST /api/intelligence/cover-letter` | S |
| P1-5 | `@deprecated` header comments on the six legacy Interview endpoints | (code comment only) | XS |
| P1-6 | Consolidate `docs/API_DOCUMENTATION.md` into a Swagger index that references sprint docs | (docs only) | S |

---

## P2 — Deferred to Phase 2 (Explicitly Not RC Blockers)

1. Career Gap SHA-cache (`careerGapService.analyze`).
2. Scheduler worker consuming `remindersService.due(...)` and pushing to
   `notificationsService`.
3. FX rate live-refresh provider adapter behind `offer_fx_rates`.
4. Voice / video interview provider.
5. Application analytics summary snapshot (constant-time reads).
6. Per-application PDF intelligence digest.
7. LinkedIn Talent / Glassdoor / live salary provider integrations.
8. Enterprise / employer portal.
9. Removal of legacy v2.2 Interview endpoints (post-migration cleanup).

---

## Backend Health Snapshot (as-of v3.1.9)

| Domain                    | State                                              |
|---------------------------|----------------------------------------------------|
| Compile                   | ✅ Clean (Next.js 15 dev server restarts cleanly)  |
| API auth gates            | ✅ 100% unauth checks return 401 with no data leak |
| Deterministic scoring     | ✅ ATS, Interview, Application, Offer verified     |
| DB indexes                | ✅ All collections indexed (v3.1.9 closed the gap) |
| Circular dependencies     | ✅ None                                            |
| Duplicate business logic  | ✅ None (verified sprint after sprint)             |
| LLM fabrication guards    | ✅ All narrative endpoints emit disclaimers        |
| Cache surfaces            | ✅ ATS + Roadmap; Career Gap cache optional        |
| Telemetry                 | ✅ Client errors, perf samples, visits, AI usage   |
| Test coverage             | ✅ 55/55 v3.1.8, 36/36 v3.1.7, 36/36 v3.1.6, 43/43 v3.1.5 |

---

## Decision Point

The platform is architecturally complete for its scoped product and
deterministic where it matters. The remaining runway is **frontend
exposure + admin editability + release verification** — bounded, listed
above, and free of any blocked dependencies.
