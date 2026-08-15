import { BaseMongoRepository } from './base.mongo.repo.js'

export class NovaConversationMongoRepository extends BaseMongoRepository {
  constructor() { super('nova_conversations') }

  async appendTurn(userId, { role, content, page = null, actions = null }) {
    const doc = await this.create({ userId, role, content, page, actions, ts: new Date().toISOString() })
    return doc
  }

  async recent(userId, { limit = 10 } = {}) {
    const col = await this.col()
    const docs = await col.find({ userId }).sort({ ts: -1 }).limit(limit).toArray()
    return docs.map((d) => this._clean(d)).reverse()
  }
}
