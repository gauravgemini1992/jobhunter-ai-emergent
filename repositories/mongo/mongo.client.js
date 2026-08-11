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
  ]
  await Promise.allSettled(plans.map(async ([col, idxs]) => {
    for (const key of idxs) { try { await db.collection(col).createIndex(key) } catch {} }
  }))
}

export async function getDb() {
  const cache = global[globalKey]
  if (!cache.db) {
    cache.client = new MongoClient(process.env.MONGO_URL)
    await cache.client.connect()
    cache.db = cache.client.db(process.env.DB_NAME)
  }
  if (!cache.indexed) {
    cache.indexed = true
    ensureIndexes(cache.db).catch(() => { cache.indexed = false })
  }
  return cache.db
}
