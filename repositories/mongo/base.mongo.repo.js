import { v4 as uuidv4 } from 'uuid'
import { BaseRepository } from '../base.repository.js'
import { getDb } from './mongo.client.js'

export class BaseMongoRepository extends BaseRepository {
  constructor(collectionName) { super(); this.collectionName = collectionName }
  async col() { return (await getDb()).collection(this.collectionName) }
  _clean(doc) { if (!doc) return null; const { _id, ...rest } = doc; return rest }

  async create({ userId, ...data }) {
    if (!userId) throw new Error('userId is required')
    const now = new Date().toISOString()
    const doc = { id: uuidv4(), userId, createdAt: now, updatedAt: now, ...data }
    await (await this.col()).insertOne(doc)
    return this._clean(doc)
  }
  async findById(id, userId) {
    return this._clean(await (await this.col()).findOne({ id, userId }))
  }
  async findByUser(userId, { limit = 50, sort = { createdAt: -1 }, filter = {} } = {}) {
    const docs = await (await this.col()).find({ userId, ...filter }).sort(sort).limit(limit).toArray()
    return docs.map(d => this._clean(d))
  }
  async update(id, userId, patch) {
    await (await this.col()).updateOne({ id, userId }, { $set: { ...patch, updatedAt: new Date().toISOString() } })
    return this.findById(id, userId)
  }
  async delete(id, userId) {
    const r = await (await this.col()).deleteOne({ id, userId })
    return r.deletedCount > 0
  }
  async count(userId, filter = {}) {
    return (await this.col()).countDocuments({ userId, ...filter })
  }
}
