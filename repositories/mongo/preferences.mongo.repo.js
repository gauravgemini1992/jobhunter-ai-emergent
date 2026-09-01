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
    // SECURITY (Round 11): `patch` here is the raw client request body
    // (route.js's /settings/preferences POST passes it through unvalidated).
    // `userId` must be spread LAST so a client-supplied `patch.userId`
    // can never override the trusted, server-derived identity — same bug
    // class as commit d388207.
    return this.create({ ...patch, userId })
  }
}
