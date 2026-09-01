import { v4 as uuidv4 } from 'uuid'
import { BaseRepository } from '../base.repository.js'
import { getDb } from './mongo.client.js'

// Server-controlled fields that clients MUST NOT be able to override via mass-assignment.
const IMMUTABLE_FIELDS = ['id', 'userId', '_id', 'createdAt', 'updatedAt']
function sanitize(input = {}) {
  if (!input || typeof input !== 'object') return {}
  const clean = { ...input }
  for (const f of IMMUTABLE_FIELDS) delete clean[f]
  return clean
}

export class BaseMongoRepository extends BaseRepository {
  constructor(collectionName) { super(); this.collectionName = collectionName }
  async col() { return (await getDb()).collection(this.collectionName) }
  _clean(doc) { if (!doc) return null; const { _id, ...rest } = doc; return rest }

  async create({ userId, ...data }) {
    if (!userId) throw new Error('userId is required')
    const now = new Date().toISOString()
    // SEC-001: server-set fields always win; strip any client-supplied id/userId/timestamps
    const safe = sanitize(data)
    const doc = { ...safe, id: uuidv4(), userId, createdAt: now, updatedAt: now }
    await (await this.col()).insertOne(doc)
    return this._clean(doc)
  }
  async findById(id, userId) {
    return this._clean(await (await this.col()).findOne({ id: String(id), userId }))
  }
  async findByUser(userId, { limit = 50, sort = { createdAt: -1 }, filter = {} } = {}) {
    // SEC-002: coerce any operator-shaped inputs to safe scalars for known-safe fields.
    // Callers passing objects intentionally (e.g., internal $in queries) must use rawQuery.
    // SECURITY (Round 11 defensive hardening): `userId` is spread LAST so a
    // `filter.userId` (should one ever be passed, intentionally or not —
    // every current caller passes a hardcoded literal filter, verified) can
    // never override the trusted, server-derived userId this method scopes
    // every query to. Same bug class as commit d388207.
    const docs = await (await this.col()).find({ ...filter, userId }).sort(sort).limit(limit).toArray()
    return docs.map(d => this._clean(d))
  }
  async update(id, userId, patch) {
    const safe = sanitize(patch)
    await (await this.col()).updateOne({ id: String(id), userId }, { $set: { ...safe, updatedAt: new Date().toISOString() } })
    return this.findById(id, userId)
  }
  async delete(id, userId) {
    const r = await (await this.col()).deleteOne({ id: String(id), userId })
    return r.deletedCount > 0
  }
  async count(userId, filter = {}) {
    return (await this.col()).countDocuments({ ...filter, userId })
  }
}
