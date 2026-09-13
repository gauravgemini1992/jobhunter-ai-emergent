// v3.1.7 — Application Reminders Service.
// Backend-only scheduler hook. NO email/SMS integration in this sprint —
// reminders sit in `application_reminders` with a due_at timestamp and can
// be polled by the scheduler / notifications service later.
import { getDb } from '@/repositories/mongo/mongo.client'
import { v4 as uuidv4 } from 'uuid'
import { appConfig, REMINDER_STATES } from './config'

const COLLECTION = 'application_reminders'
async function _col() { return (await getDb()).collection(COLLECTION) }

function _plusHours(baseIso, hours) {
  const d = baseIso ? new Date(baseIso) : new Date()
  return new Date(d.getTime() + (hours || 0) * 3600 * 1000).toISOString()
}

export const remindersService = {
  async create({ applicationId, userId, type, due_at, message = null, meta = null, source = 'user' }) {
    if (!applicationId || !userId || !type || !due_at) throw Object.assign(new Error('required fields missing'), { code: 'BAD_INPUT' })
    const doc = {
      id: uuidv4(), applicationId, userId, type,
      due_at, message, meta: meta || null, source,
      state: 'pending', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }
    try { await (await _col()).insertOne(doc) } catch {}
    return doc
  },

  // Auto-generate reminders when an application enters a stage.
  async createFromStage({ applicationId, userId, stage, at = null }) {
    const rules = await appConfig.reminderRules()
    const applicable = rules.filter(r => r.on_stage === stage)
    const base = at || new Date().toISOString()
    const out = []
    for (const r of applicable) {
      const due_at = _plusHours(base, r.hours_after || 0)
      out.push(await this.create({ applicationId, userId, type: r.type, due_at, message: r.message, source: 'rule', meta: { rule_stage: stage, hours_after: r.hours_after } }))
    }
    return out
  },

  async list({ applicationId = null, userId, state = null, dueBefore = null, limit = 100 }) {
    try {
      const q = { userId }
      if (applicationId) q.applicationId = applicationId
      if (state) q.state = state
      if (dueBefore) q.due_at = { $lte: new Date(dueBefore).toISOString() }
      return await (await _col()).find(q).sort({ due_at: 1 }).limit(limit).project({ _id: 0 }).toArray()
    } catch { return [] }
  },

  async get({ id, userId }) {
    try { return await (await _col()).findOne({ id, userId }, { projection: { _id: 0 } }) } catch { return null }
  },

  async update({ id, userId, patch }) {
    const allowed = {}
    for (const k of ['due_at', 'message', 'state', 'meta']) if (patch[k] !== undefined) allowed[k] = patch[k]
    if (allowed.state && !REMINDER_STATES.includes(allowed.state)) { const e = new Error('bad state'); e.code = 'BAD_STATE'; throw e }
    allowed.updatedAt = new Date().toISOString()
    try { const r = await (await _col()).findOneAndUpdate({ id, userId }, { $set: allowed }, { returnDocument: 'after', projection: { _id: 0 } }); return r?.value || null } catch { return null }
  },

  async remove({ id, userId }) {
    try { const r = await (await _col()).deleteOne({ id, userId }); return r.deletedCount > 0 } catch { return false }
  },

  async removeByApplication({ applicationId, userId }) {
    try { await (await _col()).deleteMany({ applicationId, userId }); return true } catch { return false }
  },

  // Poll hook for a future scheduler / notification worker.
  async due({ userId, before = null, limit = 50 }) {
    const cutoff = before || new Date().toISOString()
    return this.list({ userId, state: 'pending', dueBefore: cutoff, limit })
  },

  // v3.1.9 — Notifications & Reminders Delivery.
  // Global, cross-user due-scan for the centralized reminder processor
  // (services/notifications/reminder-processor.service.js). Deliberately
  // separate from due() above, which stays exactly as-is and keeps scoping
  // to one userId (used by GET /applications/reminders/due). This method is
  // reachable only from the CRON_SECRET-gated cron route — never exposed on
  // a user-facing API path — so no per-user ownership scoping applies here.
  async dueAcrossUsers({ before = null, limit = 200 } = {}) {
    const cutoff = before || new Date().toISOString()
    try {
      return await (await _col()).find({ state: 'pending', due_at: { $lte: cutoff } }).sort({ due_at: 1 }).limit(limit).project({ _id: 0 }).toArray()
    } catch { return [] }
  },

  // Atomically claims one reminder for processing: only the caller that
  // wins this findOneAndUpdate transitions it pending -> sent; any other
  // concurrent or duplicate attempt (a second cron run, an overlapping
  // deploy restart re-running the same batch) sees null back and skips it.
  // This is requirement G's idempotency guarantee at the reminder level —
  // independent of, and in addition to, the notification's own dedupeKey.
  async claim(id) {
    try {
      const r = await (await _col()).findOneAndUpdate(
        { id, state: 'pending' },
        { $set: { state: 'sent', updatedAt: new Date().toISOString() } },
        { returnDocument: 'after', projection: { _id: 0 } },
      )
      return r?.value || null
    } catch { return null }
  },
}
