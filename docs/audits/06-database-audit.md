# 06 · Database Audit

MongoDB access is centralised through `repositories/mongo/mongo.client.js`
which boot-time seeds indexes for every known collection.

## Collections In Use

**Core**: `users`, `resumes`, `resume_versions`, `ats_reports`,
`ats_report_cache`, `jobs`, `applications`, `coach_conversations`,
`activity`, `notifications`, `preferences`, `career_profiles`,
`interview_sessions`, `roadmaps`, `career_roadmaps`, `seo_pages`,
`system_config`, `admin_users`, `admin_audit_log`, `client_errors`,
`client_perf`, `visits`, `ai_feedback`, `ai_usage`, `feedback`,
`beta_waitlist`, `company_matches`, `perf_samples`.

**Commercial**: `pricing_plans`, `subscriptions`, `feature_registry`,
`feature_usage`, `usage_history`, `payments`, `payment_events`,
`subscription_logs`, `coupons`, `referrals`, `referral_rewards`,
`audit_logs`.

**v3.1.7 Application Intelligence**: `application_timeline`,
`application_reminders`, `application_documents`.

**v3.1.8 Offer Intelligence**: `offers`.

## Indexes Verified (After v3.1.9 Fix)

All high-traffic query paths are indexed. Highlights added in v3.1.9:

```
interview_sessions        → (userId, updated_at desc), (userId, category),
                             (userId, target_role), (userId, applicationId), (id)
application_timeline      → (applicationId, at desc), (userId, at desc), (userId, type)
application_reminders     → (userId, due_at), (userId, state),
                             (applicationId, due_at), (id)
application_documents     → (applicationId, createdAt desc), (userId, createdAt desc), (id)
offers                     → (userId, createdAt desc), (userId, status),
                             (applicationId, createdAt desc), (id)
```

All indexes are idempotent (`createIndex` is a no-op if already present).

## Reference Integrity

- All cross-collection references are UUID strings, not `_id` ObjectIds
  (matches project rule).
- `applications.links.{resumeId,atsReportId,coverLetterId,roadmapId,
  interviewSessionId}` — references only; not enforced at DB level (Mongo
  design). Enforced at service layer via `_mustLoad` helpers.
- `offers.applicationId` — nullable; when present triggers timeline event.
- `offers.links.{resumeId,resumeVersionId,atsReportId,roadmapId,
  interviewSessionId}` — references only.
- `application_timeline.applicationId + userId` — always paired for reads.
- `application_reminders.applicationId + userId` — always paired.

## Potential Bottlenecks

| Path                                                              | Risk                                            | Mitigation                                                     |
|-------------------------------------------------------------------|-------------------------------------------------|----------------------------------------------------------------|
| `applicationAnalyticsService.summary` scans 500 applications      | O(N) but tiny per user; acceptable at scale.    | Cache 60s in a follow-up if user portfolio balloons.           |
| `interview_sessions.answers[]` grows unbounded per session         | Payload bloat.                                  | Session sizes capped by mock question count (default 5).       |
| `careerGapService.analyze` triggers LLM in every call             | Cost + latency.                                 | Already cached at ATS engine layer; consider gap-level cache.  |
| `offers.compensation.analyze` calls `salaryService.estimate`      | Fast (config-driven).                           | None.                                                          |

## Unused Collection Watchlist

None found. Every collection has at least one active read or write path.

## Verdict

DB layer is healthy. v3.1.9 closed the only concrete gap (missing indexes
for v3.1.6–8 collections).
