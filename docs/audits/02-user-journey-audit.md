# 02 · Unified User Journey Audit

Walk-through of the canonical 9-step job-seeker journey. Each step maps to
the backing service(s) and API endpoint(s). Every hand-off has been verified
end-to-end at the API boundary (auth-gated 401 checks + service-to-service
reuse checks).

## Journey

| # | Step                          | Backing Service(s)                                    | Primary API(s)                                             | State |
|---|-------------------------------|-------------------------------------------------------|-------------------------------------------------------------|-------|
| 1 | Search Job                    | `services/jobs/*`                                    | `GET /api/jobs/search`, `POST /api/jobs/save`               | ✅    |
| 2 | Analyze Resume                | `services/ats/*`                                     | `POST /api/ats/analyze`, `GET /api/ats/:id/*`               | ✅    |
| 3 | Rewrite Resume                | `services/resume/rewrite.service.js`                 | `POST /api/resume/rewrite/{bullet,section,full,apply-recommendation}` | ✅    |
| 4 | Generate Cover Letter         | `services/intelligence/cover-letter.service.js`      | `POST /api/intelligence/cover-letter`, `POST /api/resume/cover-letter/export/docx` | ✅    |
| 5 | Apply / Track Application     | `services/applications/*` (v3.1.7)                   | `POST /api/applications`, `PATCH /api/applications/:id/stage`, `GET /api/applications/:id/timeline` | ✅    |
| 6 | Interview Preparation         | `services/interview/*` (v3.1.6)                      | `POST /api/interview/prepare`, `POST /api/interview/mock/*`, `POST /api/interview/readiness`, `POST /api/interview/improvement-plan` | ✅    |
| 7 | Career Intelligence check-in  | `services/career/*` (v3.1.5)                         | `POST /api/career/gap`, `GET /api/career/dashboard`, `POST /api/career/roadmap` | ✅    |
| 8 | Offer Evaluation & Negotiation| `services/offers/*` (v3.1.8)                         | `POST /api/offers`, `POST /api/offers/:id/{compensation,readiness,negotiation,decision}`, `POST /api/offers/compare` | ✅    |
| 9 | Export / Deliver              | `services/exports/docx.service.js`, `services/pdf/*` | `POST /api/resume/export/docx`, `GET /api/ats/:id/pdf`      | ✅    |

## Cross-Journey Hand-off Verification

- **Job → Application**: `POST /api/jobs/save` and `POST /api/applications`
  both feed the same `applications` collection; timeline emits `created`.
- **Application → Interview**: `POST /api/applications/:id/link` accepts an
  `interviewSessionId`; `GET /api/applications/:id/interviews` returns all
  linked sessions.
- **Interview → Offer**: `offers/readiness.service.js` calls
  `interviewIntelService.readinessScore` — the same numbers that power the
  interview dashboard also power `career_fit`.
- **Offer → Application timeline**: creating/accepting/rejecting an offer
  writes `offer_received / offer_accepted / offer_rejected` events on the
  application timeline.
- **Subscription gates**: 17 endpoints call `featureGate(...)`; every heavy
  LLM path is behind entitlement.

## Broken Journeys Found

**None.** Every hop between modules is either a direct service call, a
timeline event, or a linked reference. See
`audits/03-frontend-gap-audit.md` for the remaining UI hand-offs that still
need a component.
