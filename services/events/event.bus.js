// Internal Event Bus — writes every subscription/quota/payment event to the
// audit_logs collection for future notifications + admin analytics. Fire-and-forget.
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { v4 as uuidv4 } from 'uuid'

export const KNOWN_EVENTS = [
  'subscription.created', 'subscription.updated', 'subscription.expired',
  'subscription.renewed', 'subscription.cancelled',
  'quota.consumed', 'quota.rejected', 'quota.reset',
  'coupon.applied', 'referral.created',
  'payment.pending', 'payment.completed', 'payment.failed', 'payment.refunded',
]

export const eventBus = {
  async emit(event, payload = {}) {
    try {
      const db = await getDb()
      await db.collection('audit_logs').insertOne({
        id: uuidv4(), event, payload,
        userId: payload.userId || null,
        created_at: new Date().toISOString(),
      })
    } catch { /* audit must never block */ }
  },

  async listForUser(userId, limit = 50) {
    const db = await getDb()
    return db.collection('audit_logs').find({ userId }).sort({ created_at: -1 }).limit(limit).project({ _id: 0 }).toArray()
  },
}
