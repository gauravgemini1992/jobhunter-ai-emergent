// Retention policy for append-only telemetry and wipe-safe caches.
//
// Context (Oct 2026): the production Atlas cluster filled to 512/512 MB and every
// write was blocked for 10+ days. Nothing in this codebase ever expired old rows
// (there is not a single TTL index), so high-volume telemetry grows without bound.
//
// Why a sweep and not TTL indexes: every timestamp here is an ISO-8601 *string*
// (new Date().toISOString()). MongoDB TTL indexes only expire real BSON Date
// values, so a TTL index on these fields would silently never delete anything.
// UTC ISO strings sort lexicographically in time order, so a `$lt` string
// comparison against a cutoff is exact -- and, exactly like MongoDB itself, it
// never matches a row whose field is missing or a different type. Such rows are
// simply kept.
//
// What is deliberately NOT in this table (user-owned data, billing, the security
// audit trail, or sync state): users, resumes, resume_versions,
// ats_reports, applications (+ timeline / reminders / documents), offers,
// subscriptions, payments, payment_events, subscription_logs, admin_audit_log,
// encryption_audit, ai_feedback, activity_log, notifications, interview_sessions,
// coach_conversations, career_profiles, company_source_sync_state,
// feature_usage, usage_history. tests/maintenance asserts that none of them can
// ever be added by accident.
//
// The one slice of the job inventory that IS swept (30 Oct 2026): CLOSED
// listings in ingested_company_jobs. The first production storage report showed
// that table at 67,235 rows / 498 of the 506 MB in use -- about 56,000 of them
// listings that have disappeared from a company's careers page. markStaleJobs()
// flips such a row to status 'stale' after ~26h but never deletes it; nothing
// reads it (job search reads status 'active' only, see getActiveJobs); the row is
// rebuilt by the next hourly ingestion if the listing ever returns; and the
// data-migration runbook classes the table as REGENERATE. So the policy matches
// ONLY `status: 'stale'` rows whose last_seen_at is more than 14 days old. An
// ACTIVE listing is never matched, whatever its timestamp says (during an
// ingestion outage every active row looks old).
//
// Windows are chosen to stay comfortably above the longest window any admin
// analytics view can ask for (90 days, see the /admin/visits and business
// intelligence routes).

// `match` (optional) is an extra exact-equality filter, e.g. { status: 'stale' }.
// It is applied together with the age condition, never instead of it.
export const RETENTION_POLICIES = Object.freeze([
  // First on purpose: it is the only table big enough to fill the cluster, so the
  // run's time and size budget goes here before the small telemetry tables.
  { collection: 'ingested_company_jobs', field: 'last_seen_at', maxAgeDays: 14,
    match: Object.freeze({ status: 'stale' }),
    why: 'closed listings: flagged stale ~26h after they leave the careers page, never read again, rebuilt by ingestion if the listing returns' },
  { collection: 'perf_samples', field: 'createdAt', maxAgeDays: 45,
    why: 'web-vitals beacons; admin performance charts only read recent samples' },
  { collection: 'client_errors', field: 'createdAt', maxAgeDays: 90,
    why: 'front-end crash reports; the admin view and momentum counters look at recent errors only' },
  { collection: 'visits', field: 'createdAt', maxAgeDays: 120,
    why: 'anonymous page-view beacons; admin analytics windows go up to 90 days' },
  { collection: 'ai_usage', field: 'createdAt', maxAgeDays: 120,
    why: 'per-call LLM telemetry used for cost / abuse dashboards over recent windows' },
  { collection: 'audit_logs', field: 'created_at', maxAgeDays: 120,
    // Only the high-volume decision / quota noise. Payment, subscription, coupon and
    // referral events in this same collection are billing history and are kept.
    events: Object.freeze(['entitlement.decision', 'quota.consumed', 'quota.rejected']),
    why: 'one row is written per entitlement check and per quota change' },
  { collection: 'ats_report_cache', field: 'updated_at', maxAgeDays: 45,
    why: 'keyed cache that never expires by time; safe to drop because a miss just recomputes the report' },
])

// RETENTION_SWEEP: unset / on / 1 / true -> 'on' (delete);
// off / 0 / false -> 'off' (do nothing); dry-run -> report only.
// Any unrecognised value (a typo such as "dryrun" or "banana") fails SAFE to
// 'dry-run' so a misspelling can never turn into deletions.
export function resolveRetentionMode(raw) {
  if (raw === undefined || raw === null) return 'on'
  const v = String(raw).trim().toLowerCase()
  if (v === '' || v === 'on' || v === '1' || v === 'true' || v === 'yes') return 'on'
  if (v === 'off' || v === '0' || v === 'false' || v === 'no' || v === 'disabled') return 'off'
  return 'dry-run'
}
