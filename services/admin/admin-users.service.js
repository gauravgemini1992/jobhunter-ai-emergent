// Admin users service — DB-backed admin roster.
// SECURITY (2026-09-01, Round 10): admin access is DEFAULT DENY. There is no
// standing behavior where merely being "first" grants super_admin — that
// used to happen automatically whenever `admin_users` was empty, which meant
// admin access on a fresh database silently depended on collection state and
// request ordering rather than an explicit decision. Bootstrap now requires
// an explicit, one-time opt-in: ADMIN_BOOTSTRAP_ENABLED=true. Whoever
// provisions a fresh environment sets that var, lets exactly one intended
// person hit an admin route once, then unsets it (or leaves it — once
// admin_users is non-empty, the bootstrap branch below never fires again
// regardless of the var, since it only runs when the collection is empty).
// Existing env-var allowlist (ADMIN_USER_IDS / ADMIN_EMAILS) is the
// preferred, non-bootstrap path and still wins first.
//
// SECURITY (2026-09-12, Emergent-exit admin-access investigation): the
// DB-backed check below used to be `if (doc) return true` — MERE EXISTENCE
// of a document matching {userId} was treated as sufficient for full admin
// access, regardless of that document's `role` or `active` fields. Two real
// ways such a document can exist without representing a current, intended
// admin grant: (1) `admin_users` is classified NEVER_USER_OWNED / MUST_MIGRATE
// in scripts/migration/lib/classification.mjs, so it is carried over VERBATIM
// by every migration/restore rehearsal this project has run — a record
// created during earlier development (e.g. a test/secondary account used
// before the Round 10 default-deny fix existed, when "first caller becomes
// super_admin" ran unconditionally) survives indefinitely with nothing to
// prune it; (2) `remove(userId)` hard-deletes a record, but nothing ever
// enforced the `active` flag `ensureRecord` already sets on insert, so a
// record can never be *soft*-revoked — the field existed in the schema but
// was dead code on the read path. Fix: the DB path now requires the record's
// `role` to be one of the two real roles (rejects legacy/foreign role values
// such as a migrated 'support' row) AND `active !== false` (a record with no
// `active` field, e.g. a pre-existing legitimate one, still passes — only an
// explicit false denies). Every record `ensureRecord` itself creates already
// satisfies both conditions, so no legitimate admin is affected.
import { getDb } from '@/repositories/mongo/mongo.client'

const ROLES = ['super_admin', 'admin']

async function col() { const db = await getDb(); return db.collection('admin_users') }

// Sept 2026 admin-access audit ("FINAL INTERVIEW + ADMIN ACCESS FIX",
// Section 6): "normalized exact email matching against the configured admin
// allowlist" — see services/billing/pricing.service.js's isAdmin() for the
// full rationale (same fix, same reasoning, applied here too since this
// function has its own independent ADMIN_EMAILS comparison).
function normalizeEmail(e) { return typeof e === 'string' ? e.trim().toLowerCase() : '' }

// Returns true if the user should have admin access.
// 1) Static env allowlist wins first (fast path) — the recommended setup.
// 2) DB-backed `admin_users` collection — explicit prior grants.
// 3) DEFAULT DENY. Bootstrap (first caller becomes super_admin on an empty
//    collection) only runs when ADMIN_BOOTSTRAP_ENABLED=true is explicitly
//    set — never by default, and never silently.
export async function isAdminUser({ userId, email }) {
  if (!userId) return false
  const envIds = (process.env.ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
  const envEmails = (process.env.ADMIN_EMAILS || '').split(',').map(s => normalizeEmail(s)).filter(Boolean)
  const normalizedEmail = normalizeEmail(email)
  if (envIds.includes(userId) || (normalizedEmail && envEmails.includes(normalizedEmail))) {
    await ensureRecord({ userId, email, role: 'super_admin', source: 'env' })
    return true
  }
  const c = await col()
  const doc = await c.findOne({ userId })
  // A matching record alone is not enough — it must carry a real admin role
  // (not a legacy/foreign value some other process wrote) and must not be
  // explicitly deactivated. `active` missing entirely (older, pre-existing
  // legitimate records) still passes; only `active === false` denies.
  if (doc && ROLES.includes(doc.role) && doc.active !== false) return true

  // Bootstrap is opt-in only — never the silent default.
  if (process.env.ADMIN_BOOTSTRAP_ENABLED === 'true') {
    const total = await c.countDocuments()
    if (total === 0) {
      await ensureRecord({ userId, email, role: 'super_admin', source: 'auto-bootstrap' })
      return true
    }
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
