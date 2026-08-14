# 08 · Performance Audit

## LLM Call Sites (20)

```
ai/ai.service.js                    (provider abstraction — not a call site)
ai/providers/base.provider.js       (base implementation)
ats/engine/narrator.js              (ATS recruiter narrative)
career/career.service.js            (roadmap, certifications)
career/linkedin.service.js          (LinkedIn analyser)
companies/companies.service.js      (company summariser)
company/company-match.service.js    (per-company match)
intelligence/career-intelligence.service.js
intelligence/career-roadmap.service.js
intelligence/cover-letter.service.js
intelligence/opportunity.service.js
intelligence/resume-review.service.js
intelligence/success-probability.service.js
interview/intelligence.service.js   (prep, mock, evaluation coaching, company research)
interview/interview.service.js      (legacy, kept for backward compat)
offers/decision.service.js          (narrative recommendation only)
offers/negotiation.service.js       (narrative talking points only)
resume/resume.service.js
resume/rewrite.service.js
seo/generator.js                     (SEO surface, offline)
```

All numeric scoring (ATS breakdown, Interview rubric, Application analytics,
Offer compensation / readiness / comparison / decision-tier) is
**deterministic**. LLMs write narrative only.

## Caching Layers

| Cache                                                | Location                                | Hit path                          |
|------------------------------------------------------|-----------------------------------------|-----------------------------------|
| ATS report cache (SHA256 resume+JD)                  | `ats_report_cache` collection           | `/api/ats/analyze`                |
| Career roadmap (per-target)                          | `career_roadmaps`                       | `/api/roadmap/latest`             |
| Jobs cache warmup cron                               | `services/cron/cache-warmup.service.js` | `/api/jobs/search`                |
| Application snapshot (persisted on record)           | `applications.snapshot`                 | Analytics summary reads           |

Opportunity for a **Career Gap cache** (SHA256 of resume text + target role)
would save one LLM call per interview prep and offer readiness. Deferred to
a future micro-sprint (not RC blocker).

## Rate Limits

- 17 endpoints call `checkLimit(userId, 'ai_expensive'|'ai_light')`.
- All LLM-heavy endpoints (prepare, readiness, negotiation, decision,
  rewrite, cover letter) are gated by `checkLimit` **and** `featureGate`.

## Timeouts

- Every LLM call is wrapped in `Promise.race([...call, timeout])`.
- Timeouts range 15–35 seconds depending on payload complexity.
- Failures collapse into `{ _error: 'llm_timeout' }` and the caller
  gracefully returns a deterministic fallback (question bank, empty
  narrative, etc.).

## Observed Bottlenecks

| Endpoint                                     | Bottleneck                         | Mitigation                                                       |
|----------------------------------------------|------------------------------------|-------------------------------------------------------------------|
| `/api/interview/prepare`                     | Category-loop LLM call             | Bank fallback + `num_per_category` cap keeps payload bounded.     |
| `/api/interview/mock/save-answer`            | Rubric (fast) + narrative (LLM)    | Rubric first, LLM is optional narrative overlay.                  |
| `/api/offers/:id/readiness`                  | Composes gap + interview readiness | Both reused engines have their own guarded cache/timeouts.        |
| `/api/applications/:id/intelligence`         | Same reuse pattern                 | Best-effort optionals; graceful degrade to snapshot data.         |

## Verdict

- **No unmitigated hot paths** for the current product scope.
- Deterministic scoring is the dominant reason the platform can scale
  cheaply — the LLM cost surface is limited to narrative overlays.
- Recommended follow-ups (backlog, not RC blocker):
  1. Cache `careerGapService.analyze` by SHA256(resume+role+jd) for 24h.
  2. Persist per-user portfolio analytics into a summary snapshot to save
     500-doc scans on `/api/applications/analytics`.
