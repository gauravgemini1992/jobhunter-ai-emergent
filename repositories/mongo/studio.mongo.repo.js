import { BaseMongoRepository } from './base.mongo.repo.js'
import { getDb } from './mongo.client.js'

export class StudioSessionMongoRepository extends BaseMongoRepository {
  constructor() { super('studio_sessions') }

  async findByResume(userId, resumeId) {
    return this._clean(await (await this.col()).findOne({ userId, resumeId, archivedAt: { $exists: false } }))
  }

  async archivePrevious(userId, resumeId, exceptId = null) {
    const col = await this.col()
    const filter = { userId, resumeId, archivedAt: { $exists: false } }
    if (exceptId) filter.id = { $ne: exceptId }
    const now = new Date().toISOString()
    await col.updateMany(filter, { $set: { archivedAt: now, updatedAt: now } })
  }

  async listByUser(userId, { limit = 20 } = {}) {
    const docs = await (await this.col()).find({ userId }).sort({ updatedAt: -1 }).limit(limit).toArray()
    return docs.map(d => this._clean(d))
  }
}
