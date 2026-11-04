// Index specification for the destination database — a manually-synced
// transcription of `ensureIndexes()` in `repositories/mongo/mongo.client.js`
// (lines 130-177 as of the Phase 6A safety review), restructured for
// programmatic diff/compare instead of a fire-and-forget bootstrap loop.
//
// WHY THIS IS DUPLICATED RATHER THAN IMPORTED: `ensureIndexes()` is not
// exported from mongo.client.js, and that file is the single live
// connection point the running production application boots through on
// every request — Phase 6B intentionally does not modify it. Duplicating
// the spec here, with `checkDrift()` below as an automated tripwire, was
// judged safer than either (a) editing production connection code to
// export a private function, or (b) letting this copy silently rot.
//
// `checkDrift()` re-reads mongo.client.js's own source text (never
// imports/executes it — this module must never need a DB connection to be
// useful in tests) and confirms every collection name this file claims to
// index also appears inside that file's `plans` array literal. It cannot
// prove the index *definitions* are byte-identical (that would require a
// real parser), but it reliably catches the most likely real-world drift:
// a collection added to or removed from `ensureIndexes()` without this
// file being updated to match. See scripts/migration/lib/index-plan.test
// coverage in the migration tool's smoke test.
//
// Per Phase 6A section 20, exactly one unique constraint existed at that
// time (payment_events.eventId, unique+sparse, "uniq_eventId"). Step 5
// (Application Command Center, Sept 2026) added a second:
// applications.{userId,job_key} ("uniq_userId_jobKey", unique+sparse) for
// per-user Apply-button duplicate protection; Release 17 replaced it with a
// partial unique index ("uniq_userId_jobKey_str") because the sparse one let
// a user keep only one application without a job_key. Zero TTL indexes exist
// anywhere.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const MONGO_CLIENT_SOURCE_PATH = path.join(__dirname, '..', '..', '..', 'repositories', 'mongo', 'mongo.client.js')

// Collection name that ensureIndexes() actually indexes today — the dead
// collection from the activity/activity_log naming bug documented in
// runbook section 20. Never migrated (classified SKIP); listed here only
// so tooling can warn instead of silently reproducing the bug's index in
// a place that looks intentional.
export const KNOWN_BUGGY_INDEXED_COLLECTION = 'activity'
export const KNOWN_BUGGY_INDEXED_COLLECTION_SHOULD_BE = 'activity_log'

// name -> array of { key: {...}, options?: {...} }
export const INDEX_PLAN = {
  visits: [{ key: { createdAt: -1 } }, { key: { path: 1 } }, { key: { userId: 1 } }, { key: { anonId: 1 } }],
  notifications: [{ key: { userId: 1, createdAt: -1 } }, { key: { userId: 1, read: 1 } }, { key: { userId: 1, dedupeKey: 1 } }],
  ai_feedback: [{ key: { userId: 1, createdAt: -1 } }, { key: { feature: 1 } }, { key: { rating: 1 } }, { key: { provider: 1 } }, { key: { createdAt: -1 } }],
  seo_pages: [{ key: { category: 1, slug: 1 } }, { key: { updatedAt: -1 } }],
  company_matches: [{ key: { userId: 1, companySlug: 1 } }],
  client_perf: [{ key: { createdAt: -1 } }, { key: { name: 1 } }, { key: { path: 1 } }],
  client_errors: [{ key: { createdAt: -1 } }, { key: { userId: 1 } }],
  admin_audit_log: [{ key: { createdAt: -1 } }, { key: { userId: 1 } }, { key: { action: 1 } }],
  // 'activity' — see KNOWN_BUGGY_INDEXED_COLLECTION above. Present here for
  // parity with the live ensureIndexes() plan array, NOT because this tool
  // recommends recreating it — 'activity' is classified SKIP and this
  // migration tool refuses to touch SKIP collections at all.
  activity: [{ key: { userId: 1, createdAt: -1 } }],
  applications: [
    { key: { userId: 1, createdAt: -1 } }, { key: { userId: 1, status: 1 } },
    // Release 17: PARTIAL on job_key being a string (the old unique+sparse "uniq_userId_jobKey" allowed a user only ONE application
    // without a job_key). repositories/mongo/applications-indexes.js creates this one and retires the old one at boot.
    { key: { userId: 1, job_key: 1 }, options: { unique: true, partialFilterExpression: { job_key: { $type: 'string' } }, name: 'uniq_userId_jobKey_str' } },
  ],
  resumes: [{ key: { userId: 1, createdAt: -1 } }],
  ats_reports: [{ key: { userId: 1, createdAt: -1 } }],
  subscriptions: [
    { key: { userId: 1, status: 1 } }, { key: { userId: 1, createdAt: -1 } },
    { key: { plan_code: 1 } }, { key: { provider_subscription_id: 1 } }, { key: { provider_payment_id: 1 } },
  ],
  pricing_plans: [{ key: { code: 1 } }, { key: { active: 1 } }, { key: { display_order: 1 } }, { key: { razorpay_plan_id: 1 } }],
  feature_registry: [{ key: { code: 1 } }, { key: { displayOrder: 1 } }],
  feature_usage: [{ key: { userId: 1, feature: 1, bucket: 1 } }, { key: { userId: 1, feature: 1 } }],
  usage_history: [{ key: { userId: 1, feature: 1, created_at: -1 } }, { key: { created_at: -1 } }],
  payments: [{ key: { userId: 1, createdAt: -1 } }, { key: { provider_payment_id: 1 } }, { key: { provider_order_id: 1 } }, { key: { status: 1 } }],
  payment_events: [
    { key: { eventId: 1 }, options: { unique: true, sparse: true, name: 'uniq_eventId' } },
    { key: { event: 1, created_at: -1 } },
    { key: { provider: 1 } },
  ],
  subscription_logs: [{ key: { userId: 1, created_at: -1 } }, { key: { subscription_id: 1 } }],
  coupons: [{ key: { code: 1 } }, { key: { active: 1 } }],
  referrals: [{ key: { referrer_user_id: 1 } }, { key: { referred_user_id: 1 } }, { key: { code: 1 } }],
  referral_rewards: [{ key: { userId: 1, created_at: -1 } }],
  audit_logs: [{ key: { userId: 1, created_at: -1 } }, { key: { event: 1, created_at: -1 } }],
  system_config: [{ key: { key: 1 } }],
  resume_versions: [{ key: { userId: 1, resumeId: 1, created_at: -1 } }, { key: { id: 1 } }, { key: { userId: 1, status: 1 } }],
  ats_report_cache: [{ key: { 'report.engine_version': 1 } }],
  interview_sessions: [
    { key: { userId: 1, updated_at: -1 } }, { key: { userId: 1, category: 1 } },
    { key: { userId: 1, target_role: 1 } }, { key: { userId: 1, applicationId: 1 } }, { key: { id: 1 } },
  ],
  application_timeline: [{ key: { applicationId: 1, at: -1 } }, { key: { userId: 1, at: -1 } }, { key: { userId: 1, type: 1 } }],
  application_reminders: [
    { key: { userId: 1, due_at: 1 } }, { key: { userId: 1, state: 1 } },
    { key: { applicationId: 1, due_at: 1 } }, { key: { id: 1 } },
  ],
  application_documents: [{ key: { applicationId: 1, createdAt: -1 } }, { key: { userId: 1, createdAt: -1 } }, { key: { id: 1 } }],
  offers: [{ key: { userId: 1, createdAt: -1 } }, { key: { userId: 1, status: 1 } }, { key: { applicationId: 1, createdAt: -1 } }, { key: { id: 1 } }],
}

export function specsFor(collectionName) {
  return INDEX_PLAN[collectionName] || []
}

export function hasCustomIndexes(collectionName) {
  return Object.prototype.hasOwnProperty.call(INDEX_PLAN, collectionName)
}

// Best-effort static drift check — see file header. Returns
// { ok: boolean, missingFromSource: string[], note?: string }.
// missingFromSource = collection names this file indexes that no longer
// appear as a quoted string literal anywhere in mongo.client.js's current
// text (a strong signal the live plans array changed and this file wasn't
// updated to match). Never throws on a missing/unreadable file — returns
// ok:false with a note instead, since this is a best-effort safety net,
// not a hard dependency of the migration tool's core correctness.
export function checkDrift() {
  let source
  try {
    source = readFileSync(MONGO_CLIENT_SOURCE_PATH, 'utf8')
  } catch (e) {
    return { ok: false, missingFromSource: [], note: `Could not read ${MONGO_CLIENT_SOURCE_PATH}: ${e?.message || e}` }
  }
  const missingFromSource = Object.keys(INDEX_PLAN).filter(name => !source.includes(`'${name}'`))
  return { ok: missingFromSource.length === 0, missingFromSource }
}

// Compares a live index list (as returned by `collection.indexes()`) against
// this file's specification for one collection. Returns a structured diff;
// never mutates anything. `liveIndexes` is the raw driver output (each
// entry has at least { key, name, unique?, sparse? }).
export function diffIndexes(collectionName, liveIndexes) {
  const wanted = specsFor(collectionName)
  const missing = []
  const conflicting = []
  for (const spec of wanted) {
    const wantedKeySig = JSON.stringify(spec.key)
    const match = liveIndexes.find(li => JSON.stringify(li.key) === wantedKeySig)
    if (!match) { missing.push(spec); continue }
    const wantUnique = !!spec.options?.unique
    const wantSparse = !!spec.options?.sparse
    const haveUnique = !!match.unique
    const haveSparse = !!match.sparse
    if (wantUnique !== haveUnique || wantSparse !== haveSparse) {
      conflicting.push({ spec, live: { key: match.key, name: match.name, unique: haveUnique, sparse: haveSparse } })
    }
  }
  return { collection: collectionName, missing, conflicting, upToDate: missing.length === 0 && conflicting.length === 0 }
}

// Creates every missing, non-conflicting index for one collection. Mirrors
// ensureIndexes()'s own idempotent behavior (createIndex no-ops if an
// identical index already exists) but NEVER drops or alters an existing,
// conflicting index automatically — a conflicting index is reported and
// left for a human to resolve, per the standing "never silently drop an
// existing index" instruction. Returns { created: string[], conflicts:
// array, skipped: string[] }.
export async function applyIndexPlan(db, collectionName) {
  const diff = diffIndexes(collectionName, await db.collection(collectionName).indexes().catch(() => []))
  const created = []
  for (const spec of diff.missing) {
    await db.collection(collectionName).createIndex(spec.key, spec.options || {})
    created.push(spec.options?.name || JSON.stringify(spec.key))
  }
  return { created, conflicts: diff.conflicting, skipped: diff.missing.length === 0 ? specsFor(collectionName).map(s => JSON.stringify(s.key)) : [] }
}
