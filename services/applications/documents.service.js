// v3.1.7 — Application Documents Service.
// Stores REFERENCES ONLY to documents attached to an application (resume
// version ids, cover letter blob urls, offer letters, certificates, etc.).
// No binary storage in this sprint — references only, reusing existing
// storage architecture.
import { getDb } from '@/repositories/mongo/mongo.client'
import { v4 as uuidv4 } from 'uuid'
import { appConfig } from './config'

const COLLECTION = 'application_documents'
async function _col() { return (await getDb()).collection(COLLECTION) }

export const documentsService = {
  async attach({ applicationId, userId, kind, ref, label = null, meta = null, source = 'user' }) {
    if (!applicationId || !userId || !kind || !ref) throw Object.assign(new Error('required fields missing'), { code: 'BAD_INPUT' })
    const kinds = await appConfig.documentKinds()
    if (!kinds.includes(kind)) { const e = new Error('bad document kind'); e.code = 'BAD_KIND'; throw e }
    const doc = { id: uuidv4(), applicationId, userId, kind, ref, label: label || null, meta: meta || null, source, createdAt: new Date().toISOString() }
    try { await (await _col()).insertOne(doc) } catch {}
    return doc
  },

  async list({ applicationId, userId, limit = 100 }) {
    try { return await (await _col()).find({ applicationId, userId }).sort({ createdAt: -1 }).limit(limit).project({ _id: 0 }).toArray() } catch { return [] }
  },

  async remove({ id, userId }) {
    try { const r = await (await _col()).deleteOne({ id, userId }); return r.deletedCount > 0 } catch { return false }
  },

  async removeByApplication({ applicationId, userId }) {
    try { await (await _col()).deleteMany({ applicationId, userId }); return true } catch { return false }
  },
}
