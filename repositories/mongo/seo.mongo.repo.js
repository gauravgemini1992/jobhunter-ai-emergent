import { BaseMongoRepository } from './base.mongo.repo.js'

export class SeoPageMongoRepository extends BaseMongoRepository {
  constructor() { super('seo_pages') }

  // Public SEO pages are keyed by (category, slug) not per-user — override.
  async findByKey(category, slug) {
    const col = await this.col()
    const d = await col.findOne({ category: String(category), slug: String(slug) })
    return this._clean(d)
  }

  async upsertByKey(category, slug, data) {
    const col = await this.col()
    const now = new Date().toISOString()
    // Ensure defaults exist on insert only; $set handles updates.
    const { published, ...rest } = data || {}
    const $set = { ...rest, category, slug, updatedAt: now }
    if (published !== undefined) $set.published = published
    await col.updateOne(
      { category: String(category), slug: String(slug) },
      { $set, $setOnInsert: { id: crypto.randomUUID?.() || Math.random().toString(36).slice(2), createdAt: now, ...(published === undefined ? { published: true } : {}) } },
      { upsert: true }
    )
    return this.findByKey(category, slug)
  }

  async list({ category, limit = 100, offset = 0, publishedOnly = false } = {}) {
    const col = await this.col()
    const filter = {}
    if (category) filter.category = String(category)
    if (publishedOnly) filter.published = true
    const docs = await col.find(filter).sort({ updatedAt: -1 }).skip(offset).limit(limit).toArray()
    return docs.map(d => this._clean(d))
  }

  async count(filter = {}) { return (await this.col()).countDocuments(filter) }

  // Real per-page last-modified data for the sitemap. Cheap, projection-only
  // scan over the whole collection — fine at this collection's realistic size
  // (one row per generated programmatic SEO page, not per visitor/request),
  // and the sitemap route caches the result for an hour (`revalidate = 3600`)
  // so this only actually runs once per hour at most.
  async listLastmods() {
    const col = await this.col()
    const docs = await col.find({}, { projection: { _id: 0, category: 1, slug: 1, updatedAt: 1, createdAt: 1, fallback: 1, 'content.stub': 1 } }).toArray()
    // A placeholder row (saved by an older release when the AI ran out of time) dates a failed attempt, not a page, so it carries no lastmod.
    return docs.map(d => ({
      category: d.category, slug: d.slug, lastmod: d.updatedAt || d.createdAt || null,
      placeholder: d.fallback === true || !!(d.content && d.content.stub === true),
    }))
  }

  async removeByKey(category, slug) {
    const col = await this.col()
    const r = await col.deleteOne({ category, slug })
    return r.deletedCount > 0
  }

  async setPublished(category, slug, published) {
    const col = await this.col()
    await col.updateOne({ category, slug }, { $set: { published: !!published, updatedAt: new Date().toISOString() } })
    return this.findByKey(category, slug)
  }
}

export class RoadmapMongoRepositoryPublic extends BaseMongoRepository {
  constructor() { super('roadmap_items') }

  async listPublic() {
    const col = await this.col()
    return (await col.find({ visible: { $ne: false } }).sort({ order: 1, createdAt: -1 }).toArray()).map(d => this._clean(d))
  }

  async listAll() {
    const col = await this.col()
    return (await col.find({}).sort({ order: 1, createdAt: -1 }).toArray()).map(d => this._clean(d))
  }

  async createItem(data) {
    const col = await this.col()
    const now = new Date().toISOString()
    const doc = {
      id: crypto.randomUUID?.() || Math.random().toString(36).slice(2),
      title: String(data.title || '').slice(0, 200),
      description: String(data.description || '').slice(0, 2000),
      status: ['planned', 'in_progress', 'beta', 'released', 'deprecated'].includes(data.status) ? data.status : 'planned',
      priority: ['low', 'medium', 'high', 'critical'].includes(data.priority) ? data.priority : 'medium',
      category: String(data.category || 'feature'),
      version: data.version || null,
      order: Number.isFinite(Number(data.order)) ? Number(data.order) : 100,
      visible: data.visible !== false,
      createdAt: now, updatedAt: now,
    }
    await col.insertOne(doc); const { _id, ...clean } = doc; return clean
  }

  async updateItem(id, patch) {
    const col = await this.col()
    const allowed = ['title','description','status','priority','category','version','order','visible']
    const $set = { updatedAt: new Date().toISOString() }
    for (const k of allowed) if (k in patch) $set[k] = patch[k]
    await col.updateOne({ id: String(id) }, { $set })
    return this._clean(await col.findOne({ id: String(id) }))
  }

  async removeItem(id) {
    const col = await this.col()
    const r = await col.deleteOne({ id: String(id) })
    return r.deletedCount > 0
  }
}
