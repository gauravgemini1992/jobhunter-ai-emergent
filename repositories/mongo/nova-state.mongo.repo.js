// v4.1.0 Phase 5 — Nova state repositories.
// Two collections:
//   • nova_briefings                 — cached daily briefings
//   • nova_recommendation_state      — per-user rec dismissals / completions
//   • nova_analytics_events          — client analytics beacons

import { BaseMongoRepository } from './base.mongo.repo.js'

// ────────────────────────────────────────────────────────────────
// Daily briefing cache
// ────────────────────────────────────────────────────────────────
export class NovaBriefingMongoRepository extends BaseMongoRepository {
  constructor() { super('nova_briefings') }

  async findFresh(userId, dayKey, sig) {
    const col = await this.col()
    const doc = await col.findOne({ userId, dayKey, sig })
    return doc ? this._clean(doc) : null
  }

  async upsert(userId, dayKey, sig, briefing) {
    const col = await this.col()
    const now = new Date().toISOString()
    await col.updateOne(
      { userId, dayKey, sig },
      { $set: { userId, dayKey, sig, briefing, updatedAt: now }, $setOnInsert: { createdAt: now } },
      { upsert: true }
    )
  }

  async invalidate(userId) {
    const col = await this.col()
    await col.deleteMany({ userId })
  }
}

// ────────────────────────────────────────────────────────────────
// Recommendation state (dismissals, completions, snoozes)
// ────────────────────────────────────────────────────────────────
export class NovaRecommendationStateMongoRepository extends BaseMongoRepository {
  constructor() { super('nova_recommendation_state') }

  async listDismissed(userId) {
    const col = await this.col()
    const now = new Date().toISOString()
    const docs = await col.find({
      userId,
      $or: [{ action: 'dismiss' }, { action: 'complete' }, { action: 'snooze' }],
      $or2: [{ until: null }, { until: { $gt: now } }],
    }).toArray().catch(() => [])
    // Simpler two-step, safer than duplicate $or keys:
    const all = await col.find({ userId }).toArray().catch(() => [])
    return all
      .filter((d) => ['dismiss', 'complete', 'snooze'].includes(d.action))
      .filter((d) => !d.until || new Date(d.until).getTime() > Date.now())
      .map((d) => ({ id: d.recId, action: d.action, until: d.until }))
  }

  async record(userId, { recId, action, until = null, meta = {} }) {
    const col = await this.col()
    const now = new Date().toISOString()
    await col.updateOne(
      { userId, recId, action },
      { $set: { userId, recId, action, until, meta, updatedAt: now }, $setOnInsert: { createdAt: now } },
      { upsert: true }
    )
    return { userId, recId, action, until, meta }
  }
}

// ────────────────────────────────────────────────────────────────
// Analytics events (fire-and-forget, capped)
// ────────────────────────────────────────────────────────────────
export class NovaAnalyticsMongoRepository extends BaseMongoRepository {
  constructor() { super('nova_analytics_events') }

  async track(userId, { event, meta = {} }) {
    if (!event) return null
    const col = await this.col()
    const now = new Date().toISOString()
    await col.insertOne({
      userId: userId || null,
      event: String(event).slice(0, 64),
      meta: JSON.parse(JSON.stringify(meta || {}).slice(0, 4000)),
      createdAt: now,
    })
    return { ok: true }
  }
}
