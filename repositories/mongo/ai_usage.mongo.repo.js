import { BaseMongoRepository } from './base.mongo.repo.js'

/** Records LLM usage for cost & abuse tracking. */
export class AiUsageMongoRepository extends BaseMongoRepository {
  constructor() { super('ai_usage') }
  async logCall({ userId, provider, model, operation, prompt_chars, response_chars, latency_ms, error }) {
    return this.create({ userId, provider, model, operation, prompt_chars, response_chars, latency_ms, error: error || null })
  }
  async aggregate({ userId, since } = {}) {
    const db = (await this.col())
    const match = { }
    if (userId) match.userId = userId
    if (since) match.createdAt = { $gte: since }
    const pipeline = [
      { $match: match },
      { $group: {
          _id: { provider: '$provider', operation: '$operation' },
          count: { $sum: 1 },
          total_prompt_chars: { $sum: '$prompt_chars' },
          total_response_chars: { $sum: '$response_chars' },
          avg_latency: { $avg: '$latency_ms' },
          errors: { $sum: { $cond: [{ $ne: ['$error', null] }, 1, 0] } },
      } },
      { $sort: { count: -1 } },
    ]
    return db.aggregate(pipeline).toArray()
  }
}
