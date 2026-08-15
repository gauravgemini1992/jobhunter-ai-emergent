import { BaseMongoRepository } from './base.mongo.repo.js'

export class MockInterviewMongoRepository extends BaseMongoRepository {
  constructor() { super('mock_interview_sessions') }

  async findActive(userId) {
    return this._clean(await (await this.col()).findOne({ userId, status: { $in: ['provisioned', 'live'] } }))
  }

  async countToday(userId) {
    const start = new Date(); start.setUTCHours(0, 0, 0, 0)
    return (await this.col()).countDocuments({ userId, createdAt: { $gte: start.toISOString() } })
  }

  async listByUser(userId, { limit = 20 } = {}) {
    const docs = await (await this.col()).find({ userId }).sort({ createdAt: -1 }).limit(limit).toArray()
    return docs.map((d) => this._clean(d))
  }
}
