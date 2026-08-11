// Admin users service — DB-backed admin roster with auto-bootstrap.
// The first authenticated user who reaches this service becomes super_admin.
// Existing env-var allowlist (ADMIN_USER_IDS / ADMIN_EMAILS) still works as a static fallback.
import { getDb } from '@/repositories/mongo/mongo.client'

const ROLES = ['super_admin', 'admin']

async function col() { const db = await getDb(); return db.collection('admin_users') }

// Returns true if the user should have admin access.
// 1) Static env allowlist wins first (fast path).
// 2) DB-backed `admin_users` collection.
// 3) If the collection is empty, the first caller auto-bootstraps as super_admin.
export async function isAdminUser({ userId, email }) {
  if (!userId) return false
  const envIds = (process.env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
  const envEmails = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim()).filter(Boolean)
  if (envIds.includes(userId) || (email && envEmails.includes(email))) {
    await ensureRecord({ userId, email, role: 'super_admin', source: 'env' })
    return true
  }
  const c = await col()
  const doc = await c.findOne({ userId })
  if (doc) return true

  // Bootstrap: first-ever authenticated user becomes super_admin.
  const total = await c.countDocuments()
  if (total === 0) {
    await ensureRecord({ userId, email, role: 'super_admin', source: 'auto-bootstrap' })
    return true
  }
  return false
}

async function ensureRecord({ userId, email, role = 'admin', source = 'manual', addedBy = null }) {
  const c = await col()
  const now = new Date().toISOString()
  await c.updateOne(
    { userId },
    {
      $set: { userId, email: email || null, role: ROLES.includes(role) ? role : 'admin', source, updatedAt: now },
      $setOnInsert: { createdAt: now, addedBy, active: true },
    },
    { upsert: true }
  )
}

class AdminUsersService {
  async list() {
    const c = await col()
    const items = await c.find({}).sort({ createdAt: 1 }).project({ _id: 0 }).toArray()
    return items
  }
  async add({ userId, email, role, addedBy }) {
    if (!userId) return { ok: false, reason: 'userId_required' }
    await ensureRecord({ userId, email, role, source: 'manual', addedBy })
    return { ok: true }
  }
  async remove(userId, actorId) {
    if (userId === actorId) return { ok: false, reason: 'cannot_remove_self' }
    const c = await col()
    // Prevent removing the last super_admin
    const target = await c.findOne({ userId })
    if (target?.role === 'super_admin') {
      const remaining = await c.countDocuments({ role: 'super_admin', userId: { $ne: userId } })
      if (remaining === 0) return { ok: false, reason: 'cannot_remove_last_super_admin' }
    }
    await c.deleteOne({ userId })
    return { ok: true }
  }
  async setRole(userId, role, actorId) {
    if (!ROLES.includes(role)) return { ok: false, reason: 'invalid_role' }
    const c = await col()
    // Prevent demoting last super_admin
    if (role === 'admin') {
      const target = await c.findOne({ userId })
      if (target?.role === 'super_admin') {
        const remaining = await c.countDocuments({ role: 'super_admin', userId: { $ne: userId } })
        if (remaining === 0) return { ok: false, reason: 'cannot_demote_last_super_admin' }
      }
    }
    await c.updateOne({ userId }, { $set: { role, updatedAt: new Date().toISOString() } })
    return { ok: true }
  }
}

export const adminUsersService = new AdminUsersService()
