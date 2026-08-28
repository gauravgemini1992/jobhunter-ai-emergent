import { BaseMongoRepository } from './base.mongo.repo.js'
export class PreferencesMongoRepository extends BaseMongoRepository {
  constructor() { super('user_preferences') }
  async getForUser(userId) {
    const items = await this.findByUser(userId, { limit: 1 })
    return items[0] || null
  }
  async upsert(userId, patch) {
    const existing = await this.getForUser(userId)
    if (existing) return this.update(existing.id, userId, patch)
    return this.create({ userId, ...patch })
  }
}
