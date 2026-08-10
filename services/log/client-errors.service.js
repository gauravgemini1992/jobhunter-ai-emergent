// Lightweight client-error sink. Persists crashes to Mongo so we can spot
// spikes without an external Sentry. Falls back to server logs on DB failure.
import { getDb } from '@/repositories/mongo/mongo.client'
import { log } from '@/lib/logger'
import { v4 as uuidv4 } from 'uuid'

const COLLECTION = 'client_errors'
const MAX_MESSAGE = 800
const MAX_STACK = 4000

// Simple in-memory rate limit per userId+message hash (60 events / min).
const _seen = new Map()
function rateHash(key) {
  const now = Date.now()
  const bucket = _seen.get(key) || { count: 0, resetAt: now + 60_000 }
  if (now > bucket.resetAt) { bucket.count = 0; bucket.resetAt = now + 60_000 }
  bucket.count += 1
  _seen.set(key, bucket)
  return bucket.count <= 60
}

export class ClientErrorsService {
  async record({ userId = null, message, stack, digest, url, userAgent, timestamp, severity = 'error', source = 'unknown' } = {}) {
    const safeMessage = String(message || '').slice(0, MAX_MESSAGE)
    if (!safeMessage) return { ok: false, reason: 'empty' }
    const key = `${userId || 'anon'}::${safeMessage.slice(0, 60)}`
    if (!rateHash(key)) return { ok: false, reason: 'rate_limited' }

    const doc = {
      id: uuidv4(),
      userId,
      severity,
      source,
      message: safeMessage,
      stack: String(stack || '').slice(0, MAX_STACK),
      digest: digest ? String(digest).slice(0, 120) : null,
      url: url ? String(url).slice(0, 500) : null,
      user_agent: userAgent ? String(userAgent).slice(0, 300) : null,
      client_ts: timestamp ? String(timestamp).slice(0, 40) : null,
      createdAt: new Date().toISOString(),
    }
    try {
      const db = await getDb()
      await db.collection(COLLECTION).insertOne(doc)
    } catch (e) {
      log.error('client_errors.persist_failed', { error: e.message, message: safeMessage.slice(0, 80) })
    }
    // Always mirror to structured server log so it appears in kubectl logs.
    log.warn('client.error', { userId, message: safeMessage.slice(0, 200), digest: doc.digest, url: doc.url, source })
    return { ok: true, id: doc.id }
  }

  async recent({ limit = 50, since } = {}) {
    try {
      const db = await getDb()
      const match = {}
      if (since) match.createdAt = { $gte: (since instanceof Date ? since.toISOString() : since) }
      const rows = await db.collection(COLLECTION).find(match).sort({ createdAt: -1 }).limit(limit).toArray()
      return rows.map(r => { const { _id, ...rest } = r; return rest })
    } catch { return [] }
  }

  async summary({ hours = 24 } = {}) {
    try {
      const db = await getDb()
      const since = new Date(Date.now() - hours * 3600 * 1000).toISOString()
      const pipeline = [
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: '$message', count: { $sum: 1 }, latest: { $max: '$createdAt' }, sample_digest: { $first: '$digest' } } },
        { $project: { _id: 0, message: '$_id', count: 1, latest: 1, sample_digest: 1 } },
        { $sort: { count: -1 } },
        { $limit: 20 },
      ]
      return db.collection(COLLECTION).aggregate(pipeline).toArray()
    } catch { return [] }
  }
}

export const clientErrorsService = new ClientErrorsService()
