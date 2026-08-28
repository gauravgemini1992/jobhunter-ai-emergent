# 09 · Technical Debt Audit

## Deprecated / Legacy Surfaces (Kept for Backward Compatibility)

| Surface                                                | Replaced By                                  | Debt |
|--------------------------------------------------------|-----------------------------------------------|------|
| `services/interview/interview.service.js`              | `services/interview/intelligence.service.js` | Low  |
| `/api/interview/start`, `/sessions`, `/:id`, `/:id/evaluate`, `/:id/complete` | v3.1.6 `/mock/*` endpoints    | Low  |
| `applications.status` (legacy 13 statuses)             | `applications.stage` (v3.1.7 stages)         | Low  |

All three are dual-written / dual-read, actively documented, and cost
zero maintenance beyond the alias tables. Removing them is a Phase 2
chore, not RC scope.

## Duplicate Code (Manual Scan)

- **None found** in the intelligence orchestrators. Every downstream
  service call goes through the source-of-truth service. Grep for
  duplicate skill extraction, ATS scoring, or salary computation returned
  zero hits.

## Dead Code Watchlist (Verified False Positives)

Static grep suggested the following files were "unreferenced" but each is
dynamically imported inside `route.js` — confirmed live:

- `services/applications/documents.service.js`
- `services/applications/reminders.service.js`
- `services/applications/timeline.service.js`
- `services/offers/*.service.js` (all 6)
- `services/intelligence/momentum.service.js`
- `services/resume/diff.service.js`
- `services/exports/docx.service.js`
- `services/beta/beta-waitlist.service.js`
- `services/cron/cache-warmup.service.js`
- `services/career/dashboard.service.js`
- `services/career/linkedin.service.js`

## Circular Dependencies

**None found.** Every intelligence module reads *downwards* into the
engines beneath it. The `offers/` layer depends on `career/` and
`interview/`; the `applications/` layer depends on `career/`, `interview/`
and `ats/`; nothing depends *back up* into `applications/` or `offers/`.

## Unused Configuration Keys

**None.** Every config key documented in v3.1.6 / v3.1.7 / v3.1.8 is
accessed by its respective `interviewConfig` / `appConfig` / `offerConfig`
accessor.

## Style / Convention Notes

- Consistent use of `_underscore` helpers and default exports across all
  new v3.1.7 / v3.1.8 modules.
- Every new service exports an `engine_version` string with the shape
  `v3.1.<N>`. Downstream consumers can compare versions defensively.
- All new files have explanatory header comments describing the reuse
  contract.

## Recommended (Non-Blocking) Cleanups

1. Add `@deprecated` header block to the six legacy Interview endpoints in
   `route.js`.
2. Consolidate `docs/API_DOCUMENTATION.md` to reference sprint docs
   inline instead of restating each endpoint.
3. Delete `services/interview/interview.service.js` after the frontend
   migrates fully to the v3.1.6 mock endpoints (Phase 2 chore).

**No P0 tech debt blockers.**
