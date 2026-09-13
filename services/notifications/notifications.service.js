// Notifications: real events pushed by feature services + synthesized reminders.
// Uses the `notifications` mongo collection. Deduped by (userId, dedupeKey).
import { v4 as uuidv4 } from 'uuid'
import { NotificationMongoRepository } from '@/repositories/mongo/notification.mongo.repo.js'
import { getDb } from '@/repositories/mongo/mongo.client.js'

const NOTIF_TYPES = {
  job_match: { icon: '💼', color: 'purple' },
  ats_ready: { icon: '📄', color: 'sky' },
  resume_optimized: { icon: '✨', color: 'emerald' },
  interview_reminder: { icon: '🎯', color: 'amber' },
  roadmap_ready: { icon: '🗺️', color: 'blue' },
  weekly_summary: { icon: '📊', color: 'purple' },
  subscription: { icon: '⏰', color: 'amber' },
  announcement: { icon: '📣', color: 'pink' },
  system: { icon: '🔔', color: 'muted' },
  // v3.1.9 — Notifications & Reminders Delivery. None of the 9 types above
  // honestly fit "an application follow-up/reminder is due" or "an offer
  // arrived / is expiring" — reusing e.g. `system` would erase the category
  // distinction requirement E explicitly asks preferences to be able to
  // control (application/interview/offer reminders separately). interview
  // prep reminders deliberately reuse the EXISTING `interview_reminder`
  // type below rather than adding a fourth — see reminder-processor.service.js.
  application_reminder: { icon: '📌', color: 'cyan' },
  offer_update: { icon: '🎉', color: 'gold' },
  offer_expiry: { icon: '⏳', color: 'gold' },
}

// Which user-facing preference category (settings.notifications.email_categories)
// gates emailing each type — see services/notifications/email-delivery.service.js.
// Types with no entry here are in-app only for this phase (unchanged from
// before v3.1.9 — job_match/ats_ready/resume_optimized/etc. were never
// emailed and this phase does not start emailing them).
const EMAIL_CATEGORY_BY_TYPE = {
  application_reminder: 'application_reminders',
  interview_reminder: 'interview_reminders',
  offer_update: 'offer_reminders',
  offer_expiry: 'offer_reminders',
}

const EMAIL_MAX_ATTEMPTS = 5

class NotificationsService {
  repo = new NotificationMongoRepository()

  meta(type) { return NOTIF_TYPES[type] || NOTIF_TYPES.system }

  // null when this type is never emailed (see EMAIL_CATEGORY_BY_TYPE above).
  emailCategoryFor(type) { return EMAIL_CATEGORY_BY_TYPE[type] || null }

  // Push a notification. Dedupes atomically via the UNIQUE PARTIAL index on
  // (userId, dedupeKey) declared in repositories/mongo/mongo.client.js —
  // NOT the old find-then-insert race (two concurrent/duplicate callers —
  // e.g. a cron run that fires twice — could both pass the find-check
  // before either insert landed). A duplicate-key error (E11000) means
  // another caller already delivered this exact notification first; that
  // is success, not failure, so it resolves to null exactly like the old
  // racy check did, just race-safe now. Requirement G.
  async push({
    userId, type = 'system', title, body = '', url = null, dedupeKey = null,
    priority = 'normal', sourceType = null, sourceId = null, scheduledAt = null, meta = {},
  }) {
    if (!userId || !title) return null
    const db = await getDb()
    const col = db.collection('notifications')
    const now = new Date().toISOString()
    const emailCategory = this.emailCategoryFor(type)
    const doc = {
      id: uuidv4(), userId, type, title, body, url,
      priority: priority === 'urgent' ? 'urgent' : 'normal',
      sourceType: sourceType || null,
      sourceId: sourceId || null,
      scheduledAt: scheduledAt || null,
      meta, read: false, createdAt: now, updatedAt: now,
      // Only present for types EMAIL_CATEGORY_BY_TYPE actually emails, so
      // the retry/delivery scan (channels.email.state index) never has to
      // look at documents that will never be emailed.
      ...(emailCategory ? { channels: { email: { state: 'pending', attempts: 0, lastAttemptAt: null, lastError: null, sentAt: null } } } : {}),
      // Omit dedupeKey entirely when absent (rather than storing an
      // explicit null) so the partial index above only ever has to reason
      // about documents that truly carry a real dedupeKey string.
      ...(dedupeKey ? { dedupeKey: String(dedupeKey) } : {}),
    }
    try {
      await col.insertOne(doc)
    } catch (e) {
      if (e?.code === 11000) return null // already delivered — idempotent no-op.
      throw e
    }
    const { _id, ...clean } = doc
    return clean
  }

  // Records the outcome of ONE email attempt on an already-created
  // notification. Called by email-delivery.service.js after every attempt
  // (success or failure) — never by push() itself, which only creates the
  // notification with an initial 'pending' email state.
  async recordEmailAttempt(id, userId, { state, lastError = undefined, sentAt = undefined } = {}) {
    const db = await getDb()
    const col = db.collection('notifications')
    const now = new Date().toISOString()
    const $set = { updatedAt: now, 'channels.email.lastAttemptAt': now }
    if (state !== undefined) $set['channels.email.state'] = state
    if (lastError !== undefined) $set['channels.email.lastError'] = lastError
    if (sentAt !== undefined) $set['channels.email.sentAt'] = sentAt
    try {
      await col.updateOne({ id: String(id), userId }, { $set, $inc: { 'channels.email.attempts': 1 } })
      return true
    } catch { return false }
  }

  // Notifications whose email channel still needs an attempt (brand new
  // 'pending' ones, or 'retrying' ones from a prior processor run),
  // excluding anything that has already exhausted its retry budget.
  // Reminder-processor.service.js's delivery pass, only.
  async findPendingEmail({ limit = 100 } = {}) {
    const db = await getDb()
    const col = db.collection('notifications')
    try {
      const docs = await col.find({
        'channels.email.state': { $in: ['pending', 'retrying'] },
        'channels.email.attempts': { $lt: EMAIL_MAX_ATTEMPTS },
      }).sort({ createdAt: 1 }).limit(limit).toArray()
      return docs.map(d => { const { _id, ...rest } = d; return rest })
    } catch { return [] }
  }

  // Broadcast a notification to all users (userId = '*').
  async broadcast({ type = 'announcement', title, body, url = null }) {
    if (!title) return null
    const db = await getDb()
    const now = new Date().toISOString()
    const doc = { id: uuidv4(), userId: '*', type, title, body, url, meta: {}, read: false, createdAt: now, updatedAt: now }
    await db.collection('notifications').insertOne(doc)
    const { _id, ...clean } = doc
    return clean
  }

  // Ensure the user has "welcome" style notifications for the first visit.
  async ensureWelcome(userId) {
    await this.push({
      userId, type: 'announcement',
      title: 'Welcome to Not Cooked Jobs',
      body: 'Your AI Career OS is ready. Upload a resume to get started.',
      url: '/resume', dedupeKey: 'welcome:v1',
    })
    await this.push({
      userId, type: 'system',
      title: 'Product tour available',
      body: 'Explore Nova, Interview Prep, and Career Roadmap modules.',
      url: '/dashboard', dedupeKey: 'tour:v1',
    })
  }

  // List: fetch user's + broadcast (userId='*') notifications, most recent first.
  // Fix-sprint: notifications are informational, not a user action — a DB
  // outage (e.g. MONGO_URL not yet configured in a fresh preview env)
  // shouldn't 500 the whole dashboard/notification-bell poll. Degrade to
  // an empty, honestly-unread-0 list instead of throwing, same "let the
  // UI still render" convention already used by the AI provider registry.
  async list(userId, { limit = 30 } = {}) {
    try {
      await this.ensureWelcome(userId)
      const items = await this.repo.listForUser(userId, { limit })
      const unread = items.filter(x => !x.read).length
      return { items, unread, meta: NOTIF_TYPES }
    } catch (e) {
      console.error('[notifications.service] list degraded:', e?.code || e?.message)
      return { items: [], unread: 0, meta: NOTIF_TYPES }
    }
  }

  async unreadCount(userId) {
    return this.repo.unreadCount(userId)
  }

  async markRead(id, userId) { return this.repo.markRead(id, userId) }
  async markAllRead(userId) { return this.repo.markAllRead(userId) }
}

export const notificationsService = new NotificationsService()
