// Single source of truth for "what collection is this, and in what order
// does it migrate" — a direct, unmodified transcription of
// PHASE_6A_PRODUCTION_DATA_MIGRATION_RUNBOOK.md sections 4 and 5. Nothing
// here was re-derived; if the runbook's classification ever changes, this
// file must be updated to match it, not the other way around.
//
// This module has no MongoDB dependency and performs no I/O — it is pure
// data plus small pure helpers, safe to import from tests, the CLI tool,
// and the fixture generator without ever touching a network connection.

// ---- Section 4: collection classification -------------------------------

export const MUST_MIGRATE = [
  'activity_log', 'admin_audit_log', 'admin_users', 'ai_usage', 'ats_reports',
  'audit_logs', 'career_profiles', 'feature_usage', 'interview_sessions',
  'notifications', 'nova_briefings', 'nova_recommendation_state', 'resumes',
  'studio_sessions', 'usage_history', 'user_preferences',
]

export const GLOBAL_CONFIG = [
  'coupons', 'feature_registry', 'pricing_plans', 'seo_pages', 'system_config',
]

export const OPTIONAL = [
  'client_errors', 'client_perf', 'nova_analytics_events', 'perf_samples',
  'visits', 'users',
]

export const REGENERATE = [
  'ats_report_cache', 'ingested_company_jobs', 'company_source_sync_state',
]

export const SKIP = [
  'activity', 'jobs', 'mock_interview_sessions', 'resume_analyses',
]

export const EMPTY_PROVISION_ONLY = [
  'ai_feedback', 'application_documents', 'application_reminders',
  'application_timeline', 'applications', 'company_matches', 'offers',
  'payment_events', 'payments', 'referral_rewards', 'referrals',
  'resume_versions', 'subscription_logs', 'subscriptions', 'career_roadmaps',
  'roadmap_items', 'favorite_jobs', 'saved_searches', 'job_view_history',
  'interview_recordings', 'coach_conversations', 'nova_conversations',
  'encryption_audit',
]

export const CLASSIFICATION = Object.freeze({
  MUST_MIGRATE, GLOBAL_CONFIG, OPTIONAL, REGENERATE, SKIP, EMPTY_PROVISION_ONLY,
})

export function classify(name) {
  for (const [bucket, names] of Object.entries(CLASSIFICATION)) {
    if (names.includes(name)) return bucket
  }
  return null
}

// Buckets whose collections this tool will ever copy data for. REGENERATE
// and SKIP are deliberately excluded — the migration tool must refuse to
// touch them (see migrate.mjs's classification guard).
export const MIGRATABLE_BUCKETS = ['MUST_MIGRATE', 'GLOBAL_CONFIG', 'OPTIONAL', 'EMPTY_PROVISION_ONLY']

export function isMigratable(name) {
  return MIGRATABLE_BUCKETS.includes(classify(name))
}

// The three collections that are self-seeding at every application boot
// (bootstrapEntitlements() -> seedPlans()/seedFeatureRegistry()/
// systemConfigService.ensureDefaults()) and therefore must NEVER go through
// the generic rename-to-promote mechanism — see runbook section 13's
// carve-out. These use document-level reconciliation exclusively.
export const CONFIG_RECONCILE_ONLY = new Set(['pricing_plans', 'feature_registry', 'system_config'])

export function requiresDocLevelReconcile(name) {
  return CONFIG_RECONCILE_ONLY.has(name)
}

// ---- Section 5: explicit migration order ---------------------------------
// Lower number = migrated earlier. Ties within a step are unordered with
// respect to each other (no dependency between them). This mirrors the
// runbook's five explicit steps exactly.

const ORDER_STEP_1_GLOBAL_CONFIG = ['pricing_plans', 'feature_registry', 'coupons', 'seo_pages', 'system_config']

const ORDER_STEP_2_ROOT_USER_OWNED = [
  'users', 'resumes', 'career_profiles', 'user_preferences', 'interview_sessions',
  'notifications', 'activity_log', 'studio_sessions', 'ai_usage', 'ai_feedback',
  'nova_briefings', 'nova_recommendation_state', 'nova_conversations',
  'coach_conversations', 'career_roadmaps', 'favorite_jobs', 'saved_searches',
  'job_view_history', 'company_matches', 'roadmap_items',
]

const ORDER_STEP_3_FIRST_LEVEL_DEPENDENTS = [
  'resume_versions', 'ats_reports', 'applications', 'interview_recordings',
  'referrals', 'referral_rewards', 'subscriptions', 'feature_usage', 'usage_history',
]

const ORDER_STEP_4_SECOND_LEVEL_DEPENDENTS = [
  'application_timeline', 'application_reminders', 'application_documents',
  'offers', 'payments', 'payment_events', 'subscription_logs',
]

const ORDER_STEP_5_ADMIN_AUDIT = ['admin_audit_log', 'admin_users', 'audit_logs', 'encryption_audit']

export const MIGRATION_ORDER_STEPS = [
  { step: 1, label: 'Global config', collections: ORDER_STEP_1_GLOBAL_CONFIG },
  { step: 2, label: 'Root user-owned collections', collections: ORDER_STEP_2_ROOT_USER_OWNED },
  { step: 3, label: 'First-level dependents', collections: ORDER_STEP_3_FIRST_LEVEL_DEPENDENTS },
  { step: 4, label: 'Second-level dependents', collections: ORDER_STEP_4_SECOND_LEVEL_DEPENDENTS },
  { step: 5, label: 'Admin/audit trail', collections: ORDER_STEP_5_ADMIN_AUDIT },
]

// Flattened order, preserving step boundaries — the sequence migrate.mjs's
// "migrate all" mode walks through. Collections classified REGENERATE/SKIP
// are not part of any step and will never appear here.
//
// KNOWN GAP (found 2026-09, not fixed here — flagged for a deliberate
// decision rather than silently edited into "the runbook"): none of the 5
// steps above include the OPTIONAL-bucket collections (client_errors,
// client_perf, nova_analytics_events, perf_samples, visits) or `users`.
// `users` is harmless (it's in NEVER_USER_OWNED and, separately, IS listed
// in ORDER_STEP_2 above) but the telemetry collections are not listed
// anywhere in MIGRATION_ORDER_STEPS at all. Since isMigratable() DOES
// include the OPTIONAL bucket, this means migrate.mjs's own
// runFullMigration() — which walks FULL_MIGRATION_ORDER, not
// isMigratable() — will silently never attempt any of them, even though
// the tool is fully willing to migrate them individually via `migrate.mjs
// stage --collection=visits` etc. scripts/migration/verify-emergent-
// import.mjs works around this defensively (filters FULL_MIGRATION_ORDER
// down to what's present, then appends anything migratable-but-unlisted
// at the end), which is why the real Emergent-export verification run
// correctly includes these collections despite this gap. Whoever reviews
// the production migration gate (see the migration-gate design doc) should
// decide whether to add a formal "Step 6: OPTIONAL telemetry" here (and
// update the runbook to match) or keep relying on the defensive append —
// either is safe; leaving the gap unlabelled is not.
export const FULL_MIGRATION_ORDER = MIGRATION_ORDER_STEPS.flatMap(s => s.collections)

export function orderIndexOf(name) {
  const idx = FULL_MIGRATION_ORDER.indexOf(name)
  return idx === -1 ? Infinity : idx
}

// Every collection this repo's code knows about (57 total per Phase 5/6A),
// used by tests to assert the classification stays exhaustive and
// non-overlapping.
export const ALL_KNOWN_COLLECTIONS = [
  ...MUST_MIGRATE, ...GLOBAL_CONFIG, ...OPTIONAL, ...REGENERATE, ...SKIP, ...EMPTY_PROVISION_ONLY,
]
