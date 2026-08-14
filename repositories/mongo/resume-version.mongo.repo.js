// Structured resume version repository.
// Every rewrite / edit / restore produces a new immutable version row.
// The original resume stays untouched in the `resumes` collection; versions
// live here in `resume_versions`.
import { BaseMongoRepository } from './base.mongo.repo.js'

export class ResumeVersionMongoRepository extends BaseMongoRepository {
  constructor() { super('resume_versions') }
  async listForResume(resumeId, userId, { limit = 50 } = {}) {
    const c = await this.col()
    return c.find({ resumeId, userId }).sort({ created_at: -1 }).limit(limit).project({ _id: 0 }).toArray()
  }
  async findByUserAndId(id, userId) {
    const c = await this.col()
    return c.findOne({ id, userId }, { projection: { _id: 0 } })
  }
  async latestFor(resumeId, userId) {
    const c = await this.col()
    return c.find({ resumeId, userId }).sort({ created_at: -1 }).limit(1).project({ _id: 0 }).toArray().then(a => a[0] || null)
  }
}
