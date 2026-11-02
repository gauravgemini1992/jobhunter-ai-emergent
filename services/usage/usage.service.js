// Usage Service — the single writer/reader of the feature_usage collection.
// Monthly buckets keyed by (userId, feature_code, YYYY-MM) for O(1) counter reads.
// Also appends to usage_history for full audit trail.
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { v4 as uuidv4 } from 'uuid'

function currentBucket(reset = 'monthly') {
  const d = new Date()
  if (reset === 'lifetime') return 'lifetime'
  // A bucket of its own, named by the caller ("window:<start>": the Free plan's two days; see entitlements/free-window.js).
  if (typeof reset === 'string' && reset.startsWith('window:')) return reset
  if (reset === 'daily') return d.toISOString().slice(0, 10)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export const usageService = {
  async _col(name) { return (await getDb()).collection(name) },

  async getCount(userId, featureCode, reset = 'monthly') {
    const col = await this._col('feature_usage')
    const bucket = currentBucket(reset)
    const row = await col.findOne({ userId, feature: featureCode, bucket })
    return row?.count || 0
  },

  async increment(userId, featureCode, { reset = 'monthly', meta = {} } = {}) {
    const col = await this._col('feature_usage')
    const historyCol = await this._col('usage_history')
    const bucket = currentBucket(reset)
    const now = new Date().toISOString()
    // Atomic upsert counter.
    const r = await col.findOneAndUpdate(
      { userId, feature: featureCode, bucket },
      { $inc: { count: 1 }, $set: { last_used_at: now }, $setOnInsert: { id: uuidv4(), created_at: now } },
      { upsert: true, returnDocument: 'after' }
    )
    // Immutable history log.
    await historyCol.insertOne({
      id: uuidv4(), userId, feature: featureCode, bucket,
      count_after: r?.value?.count || r?.count || 1,
      meta, created_at: now,
    })
    return r?.value?.count || r?.count || 1
  },

  async reset(userId, featureCode, reason = 'admin') {
    const col = await this._col('feature_usage')
    const historyCol = await this._col('usage_history')
    const bucket = currentBucket()
    await col.deleteMany({ userId, feature: featureCode, bucket })
    await historyCol.insertOne({ id: uuidv4(), userId, feature: featureCode, bucket, event: 'reset', reason, created_at: new Date().toISOString() })
    return { ok: true }
  },

  async summaryForUser(userId) {
    const col = await this._col('feature_usage')
    const rows = await col.find({ userId }).toArray()
    const byFeature = {}
    for (const r of rows) {
      if (!byFeature[r.feature]) byFeature[r.feature] = {}
      byFeature[r.feature][r.bucket] = r.count
    }
    return byFeature
  },
}
