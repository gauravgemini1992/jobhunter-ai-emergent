import { MongoClient } from 'mongodb'

const globalKey = '__jobhunter_mongo__'
if (!global[globalKey]) global[globalKey] = { client: null, db: null, indexed: false }

// One-shot index bootstrap. Runs on the first getDb() call after boot.
// Idempotent — createIndex is a no-op if the index already exists.
async function ensureIndexes(db) {
  const plans = [
    ['visits',           [{ createdAt: -1 }, { path: 1 }, { userId: 1 }, { anonId: 1 }]],
    ['notifications',    [{ userId: 1, createdAt: -1 }, { userId: 1, read: 1 }, { userId: 1, dedupeKey: 1 }]],
    ['ai_feedback',      [{ userId: 1, createdAt: -1 }, { feature: 1 }, { rating: 1 }, { provider: 1 }, { createdAt: -1 }]],
    ['seo_pages',        [{ category: 1, slug: 1 }, { updatedAt: -1 }]],
    ['company_matches',  [{ userId: 1, companySlug: 1 }]],
    ['client_perf',      [{ createdAt: -1 }, { name: 1 }, { path: 1 }]],
    ['client_errors',    [{ createdAt: -1 }, { userId: 1 }]],
    ['admin_audit_log',  [{ createdAt: -1 }, { userId: 1 }, { action: 1 }]],
    ['activity',         [{ userId: 1, createdAt: -1 }]],
    ['applications',     [{ userId: 1, createdAt: -1 }, { userId: 1, status: 1 }]],
    ['resumes',          [{ userId: 1, createdAt: -1 }]],
    ['ats_reports',      [{ userId: 1, createdAt: -1 }]],
    // v3.1.1a \u2014 Commercial Architecture Foundation
    ['subscriptions',      [{ userId: 1, status: 1 }, { userId: 1, createdAt: -1 }, { plan_code: 1 }, { provider_subscription_id: 1 }, { provider_payment_id: 1 }]],
    ['pricing_plans',      [{ code: 1 }, { active: 1 }, { display_order: 1 }, { razorpay_plan_id: 1 }]],
    ['feature_registry',   [{ code: 1 }, { displayOrder: 1 }]],
    ['feature_usage',      [{ userId: 1, feature: 1, bucket: 1 }, { userId: 1, feature: 1 }]],
    ['usage_history',      [{ userId: 1, feature: 1, created_at: -1 }, { created_at: -1 }]],
    ['payments',           [{ userId: 1, createdAt: -1 }, { provider_payment_id: 1 }, { provider_order_id: 1 }, { status: 1 }]],
    ['payment_events',     [[{ eventId: 1 }, { unique: true, sparse: true, name: 'uniq_eventId' }], { event: 1, created_at: -1 }, { provider: 1 }]],
    ['subscription_logs',  [{ userId: 1, created_at: -1 }, { subscription_id: 1 }]],
    ['coupons',            [{ code: 1 }, { active: 1 }]],
    ['referrals',          [{ referrer_user_id: 1 }, { referred_user_id: 1 }, { code: 1 }]],
    ['referral_rewards',   [{ userId: 1, created_at: -1 }]],
    ['audit_logs',         [{ userId: 1, created_at: -1 }, { event: 1, created_at: -1 }]],
    ['system_config',      [{ key: 1 }]],
    ['resume_versions',    [{ userId: 1, resumeId: 1, created_at: -1 }, { id: 1 }, { userId: 1, status: 1 }]],
    ['ats_report_cache',   [{ 'report.engine_version': 1 }]],
    // v3.1.6 \u2014 Interview Intelligence Platform
    ['interview_sessions',   [{ userId: 1, updated_at: -1 }, { userId: 1, category: 1 }, { userId: 1, target_role: 1 }, { userId: 1, applicationId: 1 }, { id: 1 }]],
    // v3.1.7 \u2014 Application Intelligence Platform
    ['application_timeline',  [{ applicationId: 1, at: -1 }, { userId: 1, at: -1 }, { userId: 1, type: 1 }]],
    ['application_reminders', [{ userId: 1, due_at: 1 }, { userId: 1, state: 1 }, { applicationId: 1, due_at: 1 }, { id: 1 }]],
    ['application_documents', [{ applicationId: 1, createdAt: -1 }, { userId: 1, createdAt: -1 }, { id: 1 }]],
    // v3.1.8 \u2014 Offer Intelligence Platform
    ['offers',                [{ userId: 1, createdAt: -1 }, { userId: 1, status: 1 }, { applicationId: 1, createdAt: -1 }, { id: 1 }]],
  ]
  await Promise.allSettled(plans.map(async ([col, idxs]) => {
    for (const key of idxs) {
      try {
        if (Array.isArray(key)) await db.collection(col).createIndex(key[0], key[1] || {})
        else await db.collection(col).createIndex(key)
      } catch {}
    }
  }))
}

export async function getDb() {
  // Fix-sprint (preview env-var audit): when MONGO_URL is unset, the
  // MongoDB driver's own connection-string parser crashes with a
  // confusing, unrelated TypeError ("Cannot read properties of undefined
  // (reading 'startsWith')" inside mongodb-connection-string-url) instead
  // of failing clearly. That crash was surfacing as raw, unhandled 500s
  // on every DB-touching route (notifications, hero-brief, etc.) with no
  // indication in the logs of what was actually wrong. Fail fast here
  // instead, with one clear, greppable error message at the single place
  // every DB access goes through — root-causing this once rather than
  // wrapping every call site.
  if (!process.env.MONGO_URL) {
    const e = new Error('MONGO_URL is not configured for this environment')
    e.code = 'MONGO_URL_MISSING'
    throw e
  }
  const cache = global[globalKey]
  if (!cache.db) {
    cache.client = new MongoClient(process.env.MONGO_URL)
    await cache.client.connect()
    cache.db = cache.client.db(process.env.DB_NAME)
  }
  if (!cache.indexed) {
    cache.indexed = true
    ensureIndexes(cache.db).catch(() => { cache.indexed = false })
    // v3.1.1a bootstrap \u2014 seed plans + feature registry idempotently.
    // Fire-and-forget so first request isn't blocked on seeding.
    ;(async () => {
      try {
        const mod = await import('../../services/entitlements/bootstrap.js')
        await mod.bootstrapEntitlements()
      } catch (e) {
        console.error('[mongo.client] bootstrapEntitlements failed:', e?.message)
      }
    })()
  }
  return cache.db
}
