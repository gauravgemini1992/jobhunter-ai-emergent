import { BaseMongoRepository } from './base.mongo.repo.js'

// Recently-viewed jobs — bounded to 50 per user (older entries pruned on write).
export class JobViewHistoryMongoRepository extends BaseMongoRepository {
  constructor() { super('job_view_history') }

  async recordView(userId, job) {
    const external_id = String(job?.external_id || '')
    if (!external_id) return null
    const col = await this.col()
    // Upsert by (userId, external_id) so viewing the same job just bumps timestamp.
    await col.updateOne(
      { userId, external_id },
      {
        $set: {
          userId, external_id,
          title: job.title || null, company: job.company || null,
          location: job.location || null, url: job.url || null,
          source: job.source || null, viewed_at: new Date().toISOString(),
        },
        $setOnInsert: { id: (await import('uuid')).v4(), created_at: new Date().toISOString() },
      },
      { upsert: true }
    )
    // Prune — keep newest 50 per user.
    const all = await col.find({ userId }).sort({ viewed_at: -1 }).project({ _id: 1 }).toArray()
    if (all.length > 50) {
      const toDelete = all.slice(50).map(x => x._id)
      await col.deleteMany({ _id: { $in: toDelete } })
    }
    return { ok: true }
  }

  async listRecent(userId, limit = 20) {
    const col = await this.col()
    return col.find({ userId }).sort({ viewed_at: -1 }).limit(limit).project({ _id: 0 }).toArray()
  }
}
