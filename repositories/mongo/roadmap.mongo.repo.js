import { BaseMongoRepository } from './base.mongo.repo.js'

export class RoadmapMongoRepository extends BaseMongoRepository {
  constructor() { super('career_roadmaps') }

  /** Get the latest active roadmap for the user, if any. */
  async latest(userId) {
    const arr = await this.findByUser(userId, { limit: 1 })
    return arr[0] || null
  }
}
