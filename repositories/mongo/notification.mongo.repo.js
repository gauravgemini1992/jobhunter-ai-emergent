import { BaseMongoRepository } from './base.mongo.repo.js'

export class NotificationMongoRepository extends BaseMongoRepository {
  constructor() { super('notifications') }

  async listForUser(userId, { limit = 30 } = {}) {
    const c = await this.col()
    const docs = await c.find({ $or: [{ userId }, { userId: '*' }] })
      .sort({ createdAt: -1 }).limit(limit).toArray()
    return docs.map(d => this._clean(d))
  }

  async unreadCount(userId) {
    const c = await this.col()
    return c.countDocuments({ $or: [{ userId }, { userId: '*' }], read: { $ne: true } })
  }

  async markRead(id, userId) {
    const c = await this.col()
    await c.updateOne({ id: String(id), $or: [{ userId }, { userId: '*' }] }, { $set: { read: true, readAt: new Date().toISOString() } })
    return true
  }

  async markAllRead(userId) {
    const c = await this.col()
    await c.updateMany({ $or: [{ userId }, { userId: '*' }], read: { $ne: true } }, { $set: { read: true, readAt: new Date().toISOString() } })
    return true
  }

  async findByDedupe(userId, dedupeKey) {
    const c = await this.col()
    const d = await c.findOne({ userId, dedupeKey: String(dedupeKey) })
    return this._clean(d)
  }
}
