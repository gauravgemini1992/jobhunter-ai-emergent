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
}

class NotificationsService {
  repo = new NotificationMongoRepository()

  meta(type) { return NOTIF_TYPES[type] || NOTIF_TYPES.system }

  // Push a notification. Dedupes if `dedupeKey` is provided.
  async push({ userId, type = 'system', title, body = '', url = null, dedupeKey = null, meta = {} }) {
    if (!userId || !title) return null
    const db = await getDb()
    const col = db.collection('notifications')
    if (dedupeKey) {
      const existing = await col.findOne({ userId, dedupeKey: String(dedupeKey) })
      if (existing) return null
    }
    const now = new Date().toISOString()
    const doc = {
      id: uuidv4(), userId, type, title, body, url,
      dedupeKey: dedupeKey ? String(dedupeKey) : null,
      meta, read: false, createdAt: now, updatedAt: now,
    }
    await col.insertOne(doc)
    const { _id, ...clean } = doc
    return clean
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
