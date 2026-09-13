import { BaseMongoRepository } from './base.mongo.repo.js'

export class OfferMongoRepository extends BaseMongoRepository {
  constructor() { super('offers') }
  async findByApplication(applicationId, userId) {
    const col = await this.col()
    return col.find({ applicationId, userId }).sort({ createdAt: -1 }).project({ _id: 0 }).toArray()
  }

  // v3.1.9 — Notifications & Reminders Delivery.
  // Global, cross-user scan backing the reminder processor's offer-expiry
  // notifications. Deliberately NOT scoped to one userId (every other
  // method on this repo is) — reachable only from the CRON_SECRET-gated
  // reminder processor, never a user-facing route. "Active" excludes
  // offers already decided/withdrawn/expired (OFFER_STATUSES in
  // services/offers/config.js) — expiry is meaningless once a user has
  // already acted. Day-bucket math (approaching vs. past expiry) happens
  // in the processor, not here.
  async findActiveWithExpiry({ limit = 500 } = {}) {
    const col = await this.col()
    return col.find({
      status: { $in: ['received', 'reviewing', 'negotiating'] },
      expiry_date: { $ne: null, $exists: true },
    }).limit(limit).project({ _id: 0 }).toArray()
  }
}
