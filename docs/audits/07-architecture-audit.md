# 07 · Architecture Audit

A single request-flow tour that traces how the platform composes services.

## Layer Diagram

```
┌── Ingress ─────────────────────────────────────────────────┐
│ middleware.js  (Clerk auth)                                        │
│ route.js       (163 exact + 20 regex routes)                       │
│   └─ auth() → featureGate() → checkLimit()                          │
└─────────────────────────────────────────────────────┘
            │
┌── Service Layer (52 services) ──────────────────────────────┐
│ ai/ (providers, coerce, embeddings, feedback)                       │
│ ats/ (engine + semantic)                                            │
│ resume/ (parser, rewrite, versions, diff, cover-letter)             │
│ career/ (gap, roadmap, salary, certifications, linkedin, dashboard) │
│ interview/ (intelligence, rubrics, question-bank, config)           │
│ applications/ (config, timeline, reminders, documents, analytics,   │
│                intelligence, orchestrator)                          │
│ offers/ (config, compensation, readiness, comparison, negotiation,  │
│          decision, orchestrator)                                    │
│ entitlements/ (registry, plans, engine, bootstrap, gating)          │
│ payments/ (razorpay provider, event handler, verify)                │
│ config/ (system_config KV)                                          │
│ admin/, cron/, exports/, notifications/, seo/, coach/,             │
│ companies/, analytics/, log/, feedback/, observability/, reports/  │
└────────────────────────────────────────────────────┘
            │
┌── Repository Layer (24 repos) ────────────────────────────────┐
│ BaseMongoRepository (mass-assign safe, uuid-only)                    │
│ 24 concrete repos: resume, ats, job, application, offer, ...        │
└────────────────────────────────────────────────────┘
            │
┌── Storage ──────────────────────────────────────────────┐
│ MongoDB (single Db, indexed at boot)                                │
└────────────────────────────────────────────────────┘
```

## Configuration Map

All runtime knobs converge on `system_config`:

```
system_config (Mongo)
  ├─ ats_engine_weights                (v3.1.2)
  ├─ salary_market_dataset             (v3.1.5)
  ├─ interview_categories | rubric_weights | readiness_weights |
  │  priority_thresholds | prep_hours | difficulty_multipliers  (v3.1.6)
  ├─ application_stages | transitions | reminder_rules |
  │  analytics_thresholds | document_kinds | timeline_events   (v3.1.7)
  ├─ offer_statuses | comparison_dimensions | comparison_weights |
  │  readiness_weights | negotiation_templates |
  │  financial_thresholds | fx_rates                             (v3.1.8)
  └─ platform-wide keys (feature flags, maintenance mode, etc.)
```

Every *_config module (`interview/config.js`, `applications/config.js`,
`offers/config.js`) reads via `_cfg(key, def)` — defaults if Mongo returns
null.

## Entity Relationships

```
User (Clerk)
 └─ Resume
     ├─ ResumeVersion
     ├─ ATSReport (cached by SHA256(resume+jd))
     └─ CareerProfile

User
 └─ Application (v3.1.7 stage + legacy status)
     ├─ links.resumeId | resumeVersionId | atsReportId |
     │          coverLetterId | roadmapId | interviewSessionId
     ├─ ApplicationTimelineEvent[]        (application_timeline)
     ├─ ApplicationReminder[]             (application_reminders)
     ├─ ApplicationDocument[]             (application_documents)
     └─ Offer[]                           (offers, v3.1.8)
           └─ links.resumeId | resumeVersionId | atsReportId |
                     roadmapId | interviewSessionId

User
 └─ InterviewSession (v3.1.6)
      ├─ questions[]
      ├─ answers[] → evaluation (deterministic rubric + LLM coaching)
      ├─ events[]  (lifecycle state machine)
      └─ applicationId (optional link)

User
 └─ CareerRoadmap
      └─ milestones[]
```

## Request Flow Example — "Offer Readiness"

1. Client POST `/api/offers/:id/readiness`
2. `route.js` → `auth()` → loads offer via `offersService.get(id, userId)`
3. `offerReadinessService.score({ userId, offer })`:
   - `compensationService.analyze()` → `salaryService.estimate()` (career module)
   - `careerGapService.analyze()` (career module)
   - `interviewIntelService.readinessScore()` (interview module)
   - `repos.roadmap.findLatestByUser()` (existing repo)
4. Composite score returned with per-dimension `{value, evidence, rationale}`.
5. Client renders. No LLM in numbers.

Same pattern for `/api/applications/:id/intelligence`,
`/api/interview/readiness`, `/api/interview/improvement-plan`, etc.

## Data Flow Highlights

- **Resume → ATS → Rewrite** = cache-friendly SHA-based analysis pipeline.
- **ATS + Career Gap → Interview Readiness** = reuse (no re-analysis).
- **Interview Readiness + Career Gap + Compensation → Offer Readiness** = reuse.
- **Application ← offer_events, resume_linked, ats_linked, etc.** =
  correlation-id-tagged timeline.

## Dependency Graph (Compact)

Head-node arrows point at what the module *reads from*:

```
applications/intelligence.service   → ats.service, careerGapService,
                                       interviewIntelService,
                                       repos.roadmap
applications/applications.service   → applications/timeline, reminders,
                                       documents, intelligence
offers/readiness.service            → offers/compensation, careerGapService,
                                       interviewIntelService.readinessScore
offers/comparison.service           → offers/compensation, offers/readiness
offers/decision.service             → offers/compensation, offers/readiness,
                                       ai.service (narrative only)
offers/negotiation.service          → offers/compensation, offers/readiness,
                                       ai.service (narrative only)
offers/offers.service               → applications/timelineService (event emit)
interview/intelligence.service      → ai.service, careerGapService,
                                       ats.repos, resume.repo
```

**No circular dependencies detected.**
