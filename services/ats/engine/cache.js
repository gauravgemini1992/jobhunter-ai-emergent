// SHA-256 keyed report cache. Backed by mongo (collection: ats_report_cache).
// Key = sha256(resume_text + '||' + jd_text + '||' + engine_version).
// Never expires on time — invalidated only when the content or engine changes.
//
// This is deliberately *separate* from the persisted `ats_reports` collection so
// admins can wipe a stale cache without losing user-facing report history.
import crypto from 'node:crypto'
import { getDb } from '@/repositories/mongo/mongo.client'
import { ENGINE_VERSION } from './version.js'

const COLLECTION = 'ats_report_cache'

export function cacheKey({ resumeText, jobDescription }) {
  const h = crypto.createHash('sha256')
  h.update(String(resumeText || ''))
  h.update('||')
  h.update(String(jobDescription || ''))
  h.update('||')
  h.update(ENGINE_VERSION)
  return h.digest('hex')
}

export async function readCache(key) {
  try {
    const db = await getDb()
    const doc = await db.collection(COLLECTION).findOne({ _id: key })
    if (!doc) return null
    return doc.report
  } catch { return null }
}

export async function writeCache(key, report) {
  try {
    const db = await getDb()
    await db.collection(COLLECTION).updateOne(
      { _id: key },
      { $set: { report, engine_version: ENGINE_VERSION, updated_at: new Date().toISOString() }, $setOnInsert: { created_at: new Date().toISOString() } },
      { upsert: true }
    )
  } catch {}
}

export async function purgeCache({ olderThanEngineVersion } = {}) {
  try {
    const db = await getDb()
    const query = olderThanEngineVersion ? { engine_version: { $ne: olderThanEngineVersion } } : {}
    const r = await db.collection(COLLECTION).deleteMany(query)
    return { deleted: r.deletedCount || 0 }
  } catch { return { deleted: 0 } }
}
