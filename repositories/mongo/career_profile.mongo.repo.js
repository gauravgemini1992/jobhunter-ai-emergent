import { BaseMongoRepository } from './base.mongo.repo.js'
export class CareerProfileMongoRepository extends BaseMongoRepository {
  constructor() { super('career_profiles') }
  async getForUser(userId) { const [d] = await this.findByUser(userId, { limit: 1 }); return d || null }

  // Onboarding + the Career Profile settings tab both call this. Before this
  // pass, `career_profiles` had a read method (getForUser) but nothing in
  // the entire app ever wrote to it — every consumer (context.engine.js,
  // jobs.service.js, career-roadmap.service.js, company-match.service.js)
  // was silently reading `null` forever. One real write path, reused by
  // both callers — no second profile store, no duplicate schema.
  async upsertForUser(userId, patch) {
    const existing = await this.getForUser(userId)
    if (existing) return this.update(existing.id, userId, patch)
    return this.create({ userId, ...patch })
  }
}
