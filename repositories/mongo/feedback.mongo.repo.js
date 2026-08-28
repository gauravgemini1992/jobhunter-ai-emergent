import { BaseMongoRepository } from './base.mongo.repo.js'

export class FeedbackMongoRepository extends BaseMongoRepository {
  constructor() { super('ai_feedback') }

  async summary({ since, feature } = {}) {
    const col = await this.col()
    const match = {}
    if (since) match.createdAt = { $gte: (since instanceof Date ? since.toISOString() : since) }
    if (feature) match.feature = feature
    const pipeline = [
      { $match: match },
      { $group: {
          _id: { feature: '$feature', rating: '$rating' },
          count: { $sum: 1 },
      } },
      { $group: {
          _id: '$_id.feature',
          up: { $sum: { $cond: [{ $eq: ['$_id.rating', 'up'] }, '$count', 0] } },
          down: { $sum: { $cond: [{ $eq: ['$_id.rating', 'down'] }, '$count', 0] } },
      } },
      { $project: { _id: 0, feature: '$_id', up: 1, down: 1, total: { $add: ['$up', '$down'] }, ratio: {
        $cond: [{ $gt: [{ $add: ['$up', '$down'] }, 0] }, { $divide: ['$up', { $add: ['$up', '$down'] }] }, 0]
      } } },
      { $sort: { total: -1 } },
    ]
    return col.aggregate(pipeline).toArray()
  }
}
