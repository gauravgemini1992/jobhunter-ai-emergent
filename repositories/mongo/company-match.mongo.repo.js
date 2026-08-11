import { BaseMongoRepository } from './base.mongo.repo.js'

export class AiFeedbackMongoRepository extends BaseMongoRepository {
  constructor() { super('ai_feedback') }

  // AI feedback lives per-user but is queryable across users for admin dashboard.
  async listAll({ limit = 200, offset = 0, filter = {} } = {}) {
    const col = await this.col()
    return (await col.find(filter).sort({ createdAt: -1 }).skip(offset).limit(limit).toArray()).map(d => this._clean(d))
  }

  async summary({ since } = {}) {
    const col = await this.col()
    const match = since ? { createdAt: { $gte: since } } : {}
    const [byFeature, byRating, byProvider] = await Promise.all([
      col.aggregate([
        { $match: match },
        { $group: { _id: '$feature', up: { $sum: { $cond: [{ $eq: ['$rating', 'up'] }, 1, 0] } }, down: { $sum: { $cond: [{ $eq: ['$rating', 'down'] }, 1, 0] } }, total: { $sum: 1 }, avgLatency: { $avg: '$latency_ms' } } },
        { $sort: { total: -1 } },
      ]).toArray(),
      col.aggregate([{ $match: match }, { $group: { _id: '$rating', count: { $sum: 1 } } }]).toArray(),
      col.aggregate([{ $match: match }, { $group: { _id: '$provider', total: { $sum: 1 }, up: { $sum: { $cond: [{ $eq: ['$rating', 'up'] }, 1, 0] } }, down: { $sum: { $cond: [{ $eq: ['$rating', 'down'] }, 1, 0] } } } }, { $sort: { total: -1 } }]).toArray(),
    ])
    return { byFeature, byRating, byProvider }
  }
}

export class CompanyMatchMongoRepository extends BaseMongoRepository {
  constructor() { super('company_matches') }

  // Cache key = (userId, companySlug). Invalidated when resume_version or profile_version changes.
  async findMatch(userId, companySlug) {
    const col = await this.col()
    return this._clean(await col.findOne({ userId, companySlug: String(companySlug) }))
  }

  async saveMatch({ userId, companySlug, resumeVersion, profileVersion, match }) {
    const col = await this.col()
    const now = new Date().toISOString()
    await col.updateOne(
      { userId, companySlug: String(companySlug) },
      { $set: { userId, companySlug: String(companySlug), resumeVersion, profileVersion, match, calculatedAt: now, updatedAt: now }, $setOnInsert: { id: crypto.randomUUID?.() || Math.random().toString(36).slice(2), createdAt: now } },
      { upsert: true }
    )
    return this.findMatch(userId, companySlug)
  }

  async invalidateForUser(userId) {
    const col = await this.col()
    await col.deleteMany({ userId })
  }
}
