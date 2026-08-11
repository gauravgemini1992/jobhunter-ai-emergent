// Beta waitlist — stores public sign-ups + admin CRUD.
import { v4 as uuidv4 } from 'uuid'
import { getDb } from '@/repositories/mongo/mongo.client'

const VALID_STATUS = ['pending', 'approved', 'invited', 'rejected']

class BetaWaitlistService {
  async create(payload = {}, meta = {}) {
    const db = await getDb()
    const email = String(payload.email || '').trim().toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: 'invalid_email' }
    // Idempotent per email
    const existing = await db.collection('beta_waitlist').findOne({ email })
    if (existing) return { ok: true, already: true, id: existing.id }
    const now = new Date().toISOString()
    const doc = {
      id: uuidv4(),
      name: String(payload.name || '').slice(0, 120),
      email,
      role: String(payload.role || '').slice(0, 120),
      experience: String(payload.experience || '').slice(0, 40),
      country: String(payload.country || '').slice(0, 60),
      job_seeking: !!payload.job_seeking,
      resume_uploaded: !!payload.resume_uploaded,
      linkedin: String(payload.linkedin || '').slice(0, 240),
      referrer: String(payload.referrer || '').slice(0, 200),
      utm_source: String(payload.utm_source || '').slice(0, 60),
      status: 'pending',
      notes: '',
      ip: meta.ip || null,
      userAgent: (meta.userAgent || '').slice(0, 500),
      createdAt: now, updatedAt: now,
    }
    await db.collection('beta_waitlist').insertOne(doc)
    const { _id, ...clean } = doc
    return { ok: true, id: doc.id, item: clean }
  }

  async list({ status, limit = 200, offset = 0 } = {}) {
    const db = await getDb()
    const filter = {}
    if (status && VALID_STATUS.includes(status)) filter.status = status
    const items = await db.collection('beta_waitlist').find(filter).sort({ createdAt: -1 }).skip(offset).limit(Math.min(limit, 500)).project({ _id: 0 }).toArray()
    return items
  }

  async summary() {
    const db = await getDb()
    const agg = await db.collection('beta_waitlist').aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]).toArray()
    const out = { total: 0, pending: 0, approved: 0, invited: 0, rejected: 0 }
    for (const row of agg) { out[row._id] = row.count; out.total += row.count }
    return out
  }

  async updateStatus(id, status, notes = '') {
    if (!VALID_STATUS.includes(status)) return { ok: false, reason: 'invalid_status' }
    const db = await getDb()
    await db.collection('beta_waitlist').updateOne({ id: String(id) }, { $set: { status, notes: String(notes || '').slice(0, 500), updatedAt: new Date().toISOString() } })
    return { ok: true }
  }
}

export const betaWaitlistService = new BetaWaitlistService()
