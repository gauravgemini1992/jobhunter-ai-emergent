// Embeddings Service — semantic understanding layer for JobHunter AI.
// Uses OpenAI text-embedding-3-small (1536 dims). Falls back to per-provider defaults.
// All embeddings are cached in Mongo to avoid recomputation.
import OpenAI from 'openai'
import crypto from 'crypto'
import { getDb } from '@/repositories/mongo/mongo.client'
import { log } from '@/lib/logger'

const MODEL = process.env.EMBEDDING_MODEL || 'text-embedding-3-small'
const CACHE_COLLECTION = 'embeddings_cache'

function getClient() {
  if (process.env.OPENAI_API_KEY) {
    return new OpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL })
  }
  return new OpenAI({ apiKey: '__missing__' })
}

// No key means no request (the placeholder above used to be sent to the vendor anyway, answered 401; in tests that was a real outbound call).
// embed()/embedMany() answer from the cache when they can and otherwise degrade exactly as they already do when the vendor call fails.
const hasKey = () => Boolean(process.env.OPENAI_API_KEY)

function hashText(text) {
  return crypto.createHash('sha256').update(`${MODEL}::${text}`).digest('hex')
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom === 0 ? 0 : dot / denom
}

export class EmbeddingsService {
  constructor() {
    this._client = null
  }
  client() { return this._client || (this._client = getClient()) }

  async _cacheGet(hash) {
    try {
      const col = (await getDb()).collection(CACHE_COLLECTION)
      const doc = await col.findOne({ hash })
      return doc?.vector || null
    } catch { return null }
  }
  async _cacheSet(hash, text, vector) {
    try {
      const col = (await getDb()).collection(CACHE_COLLECTION)
      await col.updateOne({ hash }, { $set: { hash, text: text.slice(0, 500), vector, model: MODEL, createdAt: new Date().toISOString() } }, { upsert: true })
    } catch {}
  }

  /** Embed one string. Uses cache. */
  async embed(text) {
    const t = (text || '').trim().slice(0, 8000)
    if (!t) return null
    const h = hashText(t)
    const cached = await this._cacheGet(h)
    if (cached) return cached
    if (!hasKey()) { log.error('embeddings.unavailable', { error: 'no OPENAI_API_KEY; no request was sent', text: t.slice(0, 60) }); return null }
    try {
      const res = await this.client().embeddings.create({ model: MODEL, input: t })
      const vec = res.data[0].embedding
      await this._cacheSet(h, t, vec)
      return vec
    } catch (e) {
      log.error('embeddings.failed', { error: e.message, text: t.slice(0, 60) })
      return null
    }
  }

  /** Embed many strings in one call. Returns vectors[] in same order (with cache). */
  async embedMany(texts) {
    const out = new Array(texts.length).fill(null)
    const toFetch = []
    const hashes = texts.map(t => hashText((t || '').trim().slice(0, 8000)))
    // Bulk cache read
    try {
      const col = (await getDb()).collection(CACHE_COLLECTION)
      const cached = await col.find({ hash: { $in: hashes } }).toArray()
      const map = new Map(cached.map(c => [c.hash, c.vector]))
      texts.forEach((t, i) => {
        const v = map.get(hashes[i])
        if (v) out[i] = v
        else if ((t || '').trim()) toFetch.push({ idx: i, text: t.trim().slice(0, 8000), hash: hashes[i] })
      })
    } catch { /* fall through - fetch all */ }

    if (toFetch.length === 0) return out
    if (!hasKey()) { log.error('embeddings.bulk.unavailable', { error: 'no OPENAI_API_KEY; no request was sent', count: toFetch.length }); return out }
    try {
      const res = await this.client().embeddings.create({ model: MODEL, input: toFetch.map(x => x.text) })
      res.data.forEach((d, i) => {
        const { idx, text, hash } = toFetch[i]
        out[idx] = d.embedding
        this._cacheSet(hash, text, d.embedding)
      })
    } catch (e) {
      log.error('embeddings.bulk.failed', { error: e.message, count: toFetch.length })
    }
    return out
  }

  /** Compare a query against a set of candidates by cosine similarity. */
  async ranked(query, candidates, { topK = 10 } = {}) {
    const [q, ...rest] = await this.embedMany([query, ...candidates])
    if (!q) return []
    return candidates
      .map((c, i) => ({ candidate: c, similarity: cosine(q, rest[i]) }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, topK)
  }
}

export const embeddingsService = new EmbeddingsService()
