// v3.1.7 — Application Timeline Service.
// Every important lifecycle event for an application is appended here.
// Reads are user-scoped by application_id. Correlation ids allow us to link
// an event to an upstream request or a scheduler run.
import { getDb } from '@/repositories/mongo/mongo.client'
import { v4 as uuidv4 } from 'uuid'
import { TIMELINE_EVENT_TYPES } from './config'

const COLLECTION = 'application_timeline'
async function _col() { return (await getDb()).collection(COLLECTION) }

export const timelineService = {
  async record({ applicationId, userId, type, actor = 'system', source = 'server', detail = null, meta = null, correlation_id = null }) {
    if (!applicationId || !userId || !type) throw Object.assign(new Error('applicationId, userId, type required'), { code: 'BAD_INPUT' })
    if (!TIMELINE_EVENT_TYPES.includes(type)) type = 'custom'
    const doc = {
      id: uuidv4(), applicationId, userId, type, actor, source,
      detail: detail || null, meta: meta || null,
      correlation_id: correlation_id || uuidv4(),
      at: new Date().toISOString(),
    }
    try { await (await _col()).insertOne(doc) } catch {}
    return doc
  },

  async list({ applicationId, userId, limit = 100, since = null }) {
    try {
      const q = { applicationId, userId }
      if (since) q.at = { $gte: new Date(since).toISOString() }
      const rows = await (await _col()).find(q).sort({ at: -1 }).limit(limit).project({ _id: 0 }).toArray()
      return rows
    } catch { return [] }
  },

  async listByUser({ userId, limit = 200 }) {
    try {
      const rows = await (await _col()).find({ userId }).sort({ at: -1 }).limit(limit).project({ _id: 0 }).toArray()
      return rows
    } catch { return [] }
  },

  async remove(applicationId, userId) {
    try { await (await _col()).deleteMany({ applicationId, userId }); return true } catch { return false }
  },
}
