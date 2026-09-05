# Phase 6A — Migration Checklist

A step-by-step execution checklist derived from
`PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md` — section numbers below
refer to that document, which has the full reasoning. This file is the
thing an engineer actually ticks through; it does not re-explain anything.

Nothing on this checklist has been executed. Every unchecked box below
requires the explicit user approval named in the runbook's section 17
before it can be checked.

## 0. Before starting

- [ ] Read runbook sections 1–5 (scope, classification, order) in full
- [ ] Confirm current branch is `milestone-1.1-preview-infra`, working tree
      clean
- [ ] Confirm the Render production service is live and connected to
      `jobhunter_ai_prod` (per this task's own brief — re-verify live
      rather than trusting the brief alone)

## 1. Backup (runbook §6) — requires approval

- [ ] `mongodump` full source snapshot taken
- [ ] Snapshot stored encrypted, outside git, access-scoped
- [ ] Per-collection counts in the dump cross-checked against Phase 5's
      live counts
- [ ] SHA-256 manifest of dump files recorded
- [ ] Restore-capability proven against a disposable throwaway database
      (never source, never real destination)

## 2. Pre-flight verification (runbook §9, §16)

- [ ] `RESUME_ENCRYPTION_KEY` hash computed independently in source and
      destination environments; hashes compared and equal — **do this
      before migrating any resume**
- [ ] `system_config.payment_provider` read from source; confirmed not
      `'mock'` at destination
- [ ] `system_config.maintenance_mode` read from source; confirmed `false`
- [ ] `system_config.feature_flags`, `ai_usage_monthly_cap`,
      `referral_reward_paise` read from source and reconciled at
      destination (§7)
- [ ] Render production environment variables independently confirmed
      complete (`PRODUCTION_ENVIRONMENT_REQUIREMENTS.md`)

## 3. Build/extend the migration tool (runbook §13)

- [ ] `scripts/migration/migrate.mjs` built on top of the existing
      `verify-migration.mjs` (extend, don't replace)
- [ ] Staging-collection copy + explicit promote step implemented
- [ ] Manifest + append-only log implemented
- [ ] `--dry-run`, `--verify-only`, resume-from-manifest all implemented
- [ ] Field-name/type fingerprinting (§11) implemented
- [ ] Credential redaction and PII-free logging confirmed by review

## 4. Dry run (runbook §10) — requires approval to create the disposable target

- [ ] Disposable Atlas database created for the dry run (never
      `jobhunter_ai_preview` unless independently confirmed safe)
- [ ] Full tool run against the dry-run target, real tool, all stages
- [ ] Synthetic (never real) encrypted fixture round-trips correctly
- [ ] Indexes match §11's specification exactly on the dry-run target
- [ ] Disposable application instance walkthrough passes (sign-in, resume
      view, ATS view, interview list, notifications, one admin audit view)
- [ ] Dry-run target deleted after use

## 5. Global config first (runbook §5 step 1, §7, §8) — requires approval per write

- [ ] `pricing_plans`: 6 current codes confirmed already present via
      auto-seed; not duplicated
- [ ] `pricing_plans`: 5 deprecated codes migrated (or explicitly deferred
      — record the decision)
- [ ] `feature_registry` reconciled (confirm idempotent-skip behavior
      first — §18 known unknown)
- [ ] `coupons` provisioned (0 real documents — schema/index only)
- [ ] `seo_pages` copied in full (1,369 documents, no reconciliation
      needed)
- [ ] `system_config` reconciled per §7's table (not blindly copied)

## 6. Root user-owned collections (runbook §5 step 2) — requires approval per write

- [ ] `users` — decision recorded (OPTIONAL; confirm nothing outside this
      repo depends on it before skipping)
- [ ] `resumes` — copied, staged, verified (§9 encryption check included)
- [ ] `career_profiles`, `user_preferences`, `interview_sessions`,
      `notifications`, `activity_log`, `studio_sessions`, `ai_usage`,
      `ai_feedback`, `nova_briefings`, `nova_recommendation_state`,
      `nova_conversations`, `coach_conversations`, `career_roadmaps`,
      `favorite_jobs`, `saved_searches`, `job_view_history`,
      `company_matches`, `roadmap_items` — each copied, staged, verified

## 7. First-level dependents (runbook §5 step 3) — requires approval per write

- [ ] `resume_versions` (needs `resumes` promoted first) — encryption
      check included
- [ ] `ats_reports`
- [ ] `applications`
- [ ] `interview_recordings` (encryption check included; currently 0 real
      documents — re-run this check the first time one exists)
- [ ] `referrals`, `referral_rewards`
- [ ] `subscriptions` (needs `pricing_plans` promoted first)
- [ ] `feature_usage`, `usage_history`

## 8. Second-level dependents (runbook §5 step 4) — requires approval per write

- [ ] `application_timeline`, `application_reminders`,
      `application_documents` (need `applications` promoted first)
- [ ] `offers`
- [ ] `payments`, `payment_events` (verify `eventId` uniqueness
      immediately after promotion — zero tolerance for duplicates)
- [ ] `subscription_logs`

## 9. Admin/audit trail (runbook §5 step 5) — requires approval per write

- [ ] `admin_audit_log`, `admin_users`, `audit_logs`, `encryption_audit`

## 10. Regenerate / skip / optional — decisions to record, not copy

- [ ] `ats_report_cache`, `ingested_company_jobs`,
      `company_source_sync_state` — confirmed NOT copied; will regenerate
      via existing app/cron logic
- [ ] `activity`, `jobs`, `mock_interview_sessions`, `resume_analyses` —
      confirmed NOT migrated
- [ ] `client_errors`, `client_perf`, `nova_analytics_events`,
      `perf_samples`, `visits` — decision recorded (copy or skip; low
      stakes either way)

## 11. Full integrity validation (runbook §11, §19) — after every collection above is promoted

- [ ] Per-collection count match
- [ ] `_id` and `id` preservation spot-check
- [ ] Duplicate / orphan checks
- [ ] Timestamp, nested-object, array, null-field checks
- [ ] Payment/subscription/interview/resume/audit history checks
- [ ] Field-name/type fingerprints match, source vs. destination

## 12. Cutover (runbook §14, and `PRODUCTION_CUTOVER_PLAN.md` in full) — requires approval

- [ ] Source freeze mechanism agreed and executed
- [ ] Final incremental re-run of the migration tool
- [ ] Full validation window (§11 + authenticated walkthrough) passes
- [ ] DNS / Clerk / webhook steps per `PRODUCTION_CUTOVER_PLAN.md`
      (unchanged by this document)

## 13. Rollback readiness (runbook §15)

- [ ] Every trigger row in §15 understood by whoever is on call during
      cutover
- [ ] Emergent confirmed still live, unmodified, reachable as rollback
      target
- [ ] OBSERVATION window (minimum 7 days per `PRODUCTION_CUTOVER_PLAN.md`)
      scheduled before any Emergent-shutdown conversation

---

PRODUCTION DATA CHANGED BY THIS CHECKLIST'S CREATION: NO
