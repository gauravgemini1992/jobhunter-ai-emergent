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
// Two slices of the job inventory ARE swept, both in ingested_company_jobs.
//
//  1. CLOSED listings (30 Oct 2026; window tightened 14 -> 2 days in Release 16).
//     The first production storage report showed that table at 67,235 rows / 498 of
//     the 506 MB in use -- about 56,000 of them listings that have disappeared from a
//     company's careers page. A row is flipped to status 'stale' when it leaves the
//     page (ingestOne()'s closure rule, closure-rule.js; markStaleJobs() is the 48 h
//     backstop) but never deleted there; nothing reads it (job search reads status
//     'active' only, see getActiveJobs); the row is rebuilt by the next ingestion if
//     the listing ever returns; and the data-migration runbook classes the table as
//     REGENERATE. This rule matches ONLY `status: 'stale'` rows whose last_seen_at is
//     more than 2 days old: long enough that a role wrongly closed by a bad pull is
//     revived by the next good one long before it could be deleted, short enough not
//     to hoard rows. An ACTIVE listing is never matched by this rule, whatever its
//     timestamp says (during an ingestion outage every active row looks old).
//
//  2. Roles OLDER THAN THE AGE WINDOW (Release 16): Gaurav's rule is "keep only live
//     roles posted in the last 60 days; delete older ones so storage is not wasted"
//     (JOB_MAX_AGE_DAYS, default 60, clamped to 14..365; see job-age-policy.js, which
//     owns the rule, the date handling and the exact MongoDB filter). Unlike the rule
//     above this one DOES delete active rows -- that is the point: before this release
//     nothing ever looked at a role's age, so a role open for three years stayed. Search
//     applies the very same filter in reverse (insideWindowFilter), so a role that has
//     aged out is hidden at once and deleted at the next hourly sweep, and nothing is
//     ever deleted that search would still show. A row with no readable date, or only a
//     "zero date" (1970-01-01, 0001-01-01), is kept. Saved jobs, favourites and
//     applications store their own snapshot of the role, so deleting the row can never
//     break them (checked in Release 16).
//
// Windows are chosen to stay comfortably above the longest window any admin
// analytics view can ask for (90 days, see the /admin/visits and business
// intelligence routes).

import { outsideWindowFilter, resolveMaxAgeDays } from '../jobs/sources/job-age-policy.js'

// A closed ('stale') listing is deleted once it has gone unseen this long.
export const CLOSED_LISTINGS_MAX_AGE_DAYS = 2

// `match` (optional) is an extra exact-equality filter, e.g. { status: 'stale' }.
// It is applied together with the age condition, never instead of it.
// `filterFor(cutoffIso)` (optional) builds the age condition when it is not a plain
// `field < cutoff` (the job age window is a two-branch rule); `field` is then only
// documentation. `rule` names a policy in the log line when a collection has several.
//
// The table is built from the environment (buildRetentionPolicies) because the size of the
// job age window is a setting (JOB_MAX_AGE_DAYS); RETENTION_POLICIES below is the same table
// at its default settings, which is what the public pages read.
export function buildRetentionPolicies(env = process.env) {
  return Object.freeze([
    // First on purpose: it is the only table big enough to fill the cluster, so the
    // run's time and size budget goes here before the small telemetry tables.
    { collection: 'ingested_company_jobs', rule: 'aged_out_of_window', field: 'posted_at', maxAgeDays: resolveMaxAgeDays(env),
      filterFor: outsideWindowFilter,
      why: 'roles posted before the age window (60 days by default): search already hides them, nothing needs them, ingestion no longer stores them' },
    { collection: 'ingested_company_jobs', rule: 'closed_listings', field: 'last_seen_at', maxAgeDays: CLOSED_LISTINGS_MAX_AGE_DAYS,
      match: Object.freeze({ status: 'stale' }),
      why: 'closed listings: flagged stale once they leave the careers page, never read again, rebuilt by ingestion if the listing returns' },
    ...TELEMETRY_POLICIES,
  ])
}

const TELEMETRY_POLICIES = [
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
]

export const RETENTION_POLICIES = buildRetentionPolicies({})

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
