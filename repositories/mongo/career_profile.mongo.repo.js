import { BaseMongoRepository } from './base.mongo.repo.js'
export class CareerProfileMongoRepository extends BaseMongoRepository {
  constructor() { super('career_profiles') }
  async getForUser(userId) { const [d] = await this.findByUser(userId, { limit: 1 }); return d || null }
}
