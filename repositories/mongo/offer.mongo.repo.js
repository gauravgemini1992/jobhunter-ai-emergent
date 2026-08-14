import { BaseMongoRepository } from './base.mongo.repo.js'

export class OfferMongoRepository extends BaseMongoRepository {
  constructor() { super('offers') }
  async findByApplication(applicationId, userId) {
    const col = await this.col()
    return col.find({ applicationId, userId }).sort({ createdAt: -1 }).project({ _id: 0 }).toArray()
  }
}
