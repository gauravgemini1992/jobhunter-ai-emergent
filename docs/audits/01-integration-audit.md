# 01 · Platform Integration Audit

Every backend capability built through v3.1.1a → v3.1.8 has been checked for
end-to-end wiring. This audit answers a single question: *is anything
sitting on the shelf?*

## Module Wiring Matrix

| Module (Sprint)                     | Service Layer                                    | Route Layer          | Downstream Consumers                     | Status |
|-------------------------------------|--------------------------------------------------|----------------------|------------------------------------------|--------|
| Job Search (base)                   | `services/jobs/*`                                | `/api/jobs/*`        | Applications (`save`), Job View History  | ✅     |
| Semantic ATS (v2.2)                 | `services/ats/semantic.service.js`               | `/api/ats/semantic/*`| Career Gap, Interview Prep               | ✅     |
| Enterprise ATS Engine (v3.1.2)      | `services/ats/engine/*`, `ats.service.js`        | `/api/ats/*`         | Career, Interview, Offer, Rewrite        | ✅     |
| Resume Intelligence Suite (v3.1.3)  | `services/resume/rewrite.service.js`             | `/api/resume/rewrite/*` | ATS Workspace, Application Improvement Plan | ✅     |
| Resume Workspace UI (v3.1.4)        | `app/(dashboard)/ats/page.jsx`                   | (frontend)           | Consumes v3.1.2 + v3.1.3 payloads        | ✅     |
| Career Intelligence (v3.1.5)        | `services/career/career.service.js`              | `/api/career/*`      | Interview Readiness, Offer Readiness     | ✅     |
| Interview Intelligence (v3.1.6)     | `services/interview/intelligence.service.js`     | `/api/interview/*`   | Offer Readiness, Application Improvement | ✅     |
| Application Intelligence (v3.1.7)   | `services/applications/*`                        | `/api/applications/*`| Timeline consumer for v3.1.8 offer events| ✅     |
| Offer Intelligence (v3.1.8)         | `services/offers/*`                              | `/api/offers/*`      | Emits `offer_*` timeline events on v3.1.7| ✅     |
| Subscription / Entitlement Core     | `services/entitlements/*`, `services/gating/*`   | `/api/entitlements/*`| Every premium endpoint (17 uses)         | ✅     |
| Payments / Razorpay (v3.1.1b)       | `services/payments/*`                            | `/api/payments/*`    | Subscription upgrades                    | ✅     |
| Exports                              | `services/exports/docx.service.js`               | `/api/resume/export/*`| ATS Workspace, Cover Letter export       | ✅     |

No orphan module found. Every service layer is invoked by at least one route
and every downstream consumer is wired to a source-of-truth service.

## Cross-Module Reuse Confirmation

| Consumer                                             | Reused Service(s)                                                                 |
|------------------------------------------------------|-----------------------------------------------------------------------------------|
| `interview/intelligence.service.js`                  | `careerGapService`, `ats.repos`, `resume.repo`, `system_config`, entitlement gate |
| `applications/intelligence.service.js`               | `careerGapService`, `interviewIntelService`, `atsService`, `roadmap.repo`         |
| `offers/readiness.service.js`                        | `careerGapService`, `interviewIntelService.readinessScore`, `compensationService` |
| `offers/compensation.service.js`                     | `salaryService` (career module) — never fabricates market data                    |
| `offers/offers.service.js`                           | `applications/timelineService` — emits `offer_received/accepted/rejected`         |
| `applications/applications.service.js` (`changeStage`)| `applications/remindersService.createFromStage` — rule-driven auto reminders      |

Zero duplicate business logic found across the intelligence layers.

## Signal: Nothing Is In Isolation

Grep confirms 100% of `services/*.service.js` files are referenced by either
`route.js` (dynamic import), an orchestrator, or a repository index — no dead
service module remains on the shelf.
