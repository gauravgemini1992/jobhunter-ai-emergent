import { BaseMongoRepository } from './base.mongo.repo.js'
import { getDb } from './mongo.client.js'
// Pricing plans are GLOBAL (not user-scoped). Custom base repo.
export class PricingPlanMongoRepository {
  async col() { return (await getDb()).collection('pricing_plans') }
  _clean(d) { if (!d) return null; const { _id, ...rest } = d; return rest }
  async listActive() { const docs = await (await this.col()).find({ active: true }).sort({ order: 1 }).toArray(); return docs.map(d => this._clean(d)) }
  async listAll() { const docs = await (await this.col()).find({}).sort({ order: 1 }).toArray(); return docs.map(d => this._clean(d)) }
  async findByCode(code) { return this._clean(await (await this.col()).findOne({ code })) }
  async upsert(plan) {
    const now = new Date().toISOString()
    if (!plan.code) throw new Error('code required')
    // Never let a caller include createdAt in $set \u2014 conflicts with $setOnInsert.
    const { createdAt, _id, ...rest } = plan
    const doc = { ...rest, updatedAt: now }
    await (await this.col()).updateOne({ code: plan.code }, { $set: doc, $setOnInsert: { createdAt: createdAt || now } }, { upsert: true })
    return this.findByCode(plan.code)
  }
  async remove(code) { await (await this.col()).deleteOne({ code }); return true }
  async count() { return (await this.col()).countDocuments() }
}
export class SubscriptionMongoRepository extends BaseMongoRepository {
  constructor() { super('subscriptions') }
  async activeForUser(userId) {
    const items = await this.findByUser(userId, { filter: { status: { $in: ['trial', 'active'] } }, limit: 1 })
    return items[0] || null
  }
}
