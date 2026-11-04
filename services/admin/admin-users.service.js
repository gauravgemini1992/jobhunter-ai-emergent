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
//
// SECURITY (Nov 2026, "admin access is only for the owner, however many people sign up"): four further ways somebody other than
// the owner could, in principle, have ended up with admin were closed. They are described in full in
// tests/security/admin-authorization.mjs (W1-W4) and docs/admin-access.md. In short:
//   * While ADMIN_USER_IDS / ADMIN_EMAILS name the owner (the intended production setup) the saved list in `admin_users` grants
//     NOTHING. Old records carried over from earlier test accounts, hand-added records and bootstrap records are all inert.
//     The owner can switch the saved list back on with ADMIN_ALLOW_DB_ROSTER=true if a team is ever wanted; only that exact word.
//   * With NO settings list at all the saved list still works as it always has, so an unconfigured site is never locked out
//     (the access report raises a critical finding about it).
//   * A record whose source is "env" only mirrors the settings list so the roster view can show it. It never grants access.
//   * The e-mail match uses only the VERIFIED PRIMARY address (see admin-access.js).
//   * Only the owner (settings list) or, with the saved list in use, a super admin may add people or change roles.
//
// SECURITY (Nov 2026, "the Admin option is shown only when I sign in as gaurav.gemini1992@gmail.com"): the owner's own address is now
// BUILT IN (BUILT_IN_OWNER_EMAILS below). Whatever the Render settings say, or do not say, that address (as the person's verified
// primary address, like any other e-mail match) can always open Admin, and because it is always present the "no settings list at all"
// state can no longer occur: the saved list in `admin_users` grants nothing unless ADMIN_ALLOW_DB_ROSTER=true, and the bootstrap
// switch can never make a stranger an admin. A site whose Render settings were never filled in, or were filled in wrongly, is
// therefore closed to everybody except the owner instead of being open to whatever old records the database holds.
// ADMIN_BUILT_IN_OWNER=off (the exact word) switches only this built-in address off, as a break-glass for the day the owner's address
// changes; it is reported loudly by the access report.
import { getDb } from '@/repositories/mongo/mongo.client'

const ROLES = ['super_admin', 'admin']

/** The owner's address, always allowed to open Admin (see the note at the top). Lower case; the match is exact, so look-alikes such
 *  as a different domain, a suffix or a dotted variant never match. It is not a secret: it is the public sign-in address of the owner. */
export const BUILT_IN_OWNER_EMAILS = Object.freeze(['gaurav.gemini1992@gmail.com'])

async function col() { const db = await getDb(); return db.collection('admin_users') }

// Sept 2026 admin-access audit ("FINAL INTERVIEW + ADMIN ACCESS FIX",
// Section 6): "normalized exact email matching against the configured admin
// allowlist" — see services/billing/pricing.service.js's isAdmin() for the
// full rationale (same fix, same reasoning, applied here too since this
// function has its own independent ADMIN_EMAILS comparison).
function normalizeEmail(e) { return typeof e === 'string' ? e.trim().toLowerCase() : '' }
function splitList(v) { return String(v || '').split(',').map(s => s.trim()).filter(Boolean) }

/** The admin settings exactly as the site reads them from its environment (the Render settings), plus the built-in owner address.
 *  Read fresh on every call.
 *    emails        every address that can match: the built-in owner (unless switched off) and the Render list
 *    listedEmails  only what the Render list (ADMIN_EMAILS) names
 *    builtInEmails the built-in owner address(es) in force, or [] when ADMIN_BUILT_IN_OWNER=off
 *    ownerPinned   whether the built-in owner address is in force (anything but the exact word "off" keeps it on)
 *    configured    true whenever anybody can match, which with the built-in owner in force is always */
export function readAdminEnv(env = process.env) {
  const userIds = splitList(env.ADMIN_USER_IDS)
  const listedEmails = splitList(env.ADMIN_EMAILS).map(normalizeEmail).filter(Boolean)
  const ownerPinned = String(env.ADMIN_BUILT_IN_OWNER ?? '').trim().toLowerCase() !== 'off'
  const builtInEmails = ownerPinned ? BUILT_IN_OWNER_EMAILS.map(normalizeEmail).filter(Boolean) : []
  const emails = [...new Set([...builtInEmails, ...listedEmails])]
  return {
    userIds,
    emails,
    listedEmails,
    builtInEmails,
    ownerPinned,
    configured: userIds.length + emails.length > 0,
    allowSavedList: env.ADMIN_ALLOW_DB_ROSTER === 'true', // only the exact word
    bootstrap: env.ADMIN_BOOTSTRAP_ENABLED === 'true',
  }
}

/** True when this (already verified) address is the built-in owner address and the built-in owner is in force. Exact match only. */
export function isBuiltInOwnerEmail(email, settings = readAdminEnv()) {
  const e = normalizeEmail(email)
  return !!e && settings.builtInEmails.includes(e)
}

/** True when this id, or this (already verified) address, is on the settings list. Exact match, no partial matching. */
export function matchesEnvAllowlist({ userId, email } = {}, settings = readAdminEnv()) {
  if (!userId || typeof userId !== 'string') return false
  const e = normalizeEmail(email)
  return settings.userIds.includes(userId) || (!!e && settings.emails.includes(e))
}

/** Whether saved records may grant access at all: only when no settings list exists (an unconfigured site is not locked out),
 *  or when the owner has explicitly switched the saved list on. */
export function savedListIsHonored(settings = readAdminEnv()) { return !settings.configured || settings.allowSavedList }

/** A saved record that grants access: a real admin role, not switched off, and not merely a mirror of the settings list. */
export function isGrant(doc) { return !!doc && ROLES.includes(doc.role) && doc.active !== false && doc.source !== 'env' }

const ID_SHAPE = /^[\w-]{3,128}$/

// Returns true if the user should have admin access. `email` must already be a VERIFIED primary address (or '').
// 1) The settings list (ADMIN_USER_IDS / ADMIN_EMAILS) is checked first and, whenever it exists, is the only thing that counts.
// 2) Saved records (admin_users) count only when no settings list exists or ADMIN_ALLOW_DB_ROSTER=true.
// 3) DEFAULT DENY. Bootstrap (first caller becomes super_admin on an empty collection) only runs when ADMIN_BOOTSTRAP_ENABLED=true
//    is explicitly set AND there is no settings list — never by default, and never silently.
export async function isAdminUser({ userId, email }) {
  if (!userId || typeof userId !== 'string') return false
  const settings = readAdminEnv()
  if (matchesEnvAllowlist({ userId, email }, settings)) {
    await mirrorSettingsMatch({ userId, email })
    return true
  }
  if (!savedListIsHonored(settings)) return false
  const c = await col()
  const doc = await c.findOne({ userId })
  // A matching record alone is not enough — it must carry a real admin role
  // (not a legacy/foreign value some other process wrote), must not be
  // explicitly deactivated and must not be a mere mirror of the settings list.
  // `active` missing entirely (older, pre-existing legitimate records) still
  // passes; only `active === false` denies.
  if (isGrant(doc)) return true

  // Bootstrap is opt-in only — never the silent default.
  if (settings.bootstrap && !settings.configured) {
    const total = await c.countDocuments()
    if (total === 0) {
      await ensureRecord({ userId, email, role: 'super_admin', source: 'auto-bootstrap' })
      return true
    }
  }
  return false
}

// Whether this person may change who is on the saved list. The owner (settings list) always may; a saved super admin only when
// the saved list is in use (no settings list, or ADMIN_ALLOW_DB_ROSTER=true). A plain admin never may.
export async function isSuperAdminUser({ userId, email }) {
  if (!userId || typeof userId !== 'string') return false
  const settings = readAdminEnv()
  if (matchesEnvAllowlist({ userId, email }, settings)) return true
  if (!savedListIsHonored(settings)) return false
  const doc = await (await col()).findOne({ userId })
  return isGrant(doc) && doc.role === 'super_admin'
}

// Display only: lets the roster view show people the settings list names. Never grants access (see isGrant), never overwrites an
// existing record, and a failure here must never stop the owner getting in.
async function mirrorSettingsMatch({ userId, email }) {
  try {
    const c = await col()
    const now = new Date().toISOString()
    const $set = { updatedAt: now }
    const $setOnInsert = { role: 'super_admin', source: 'env', createdAt: now, addedBy: null, active: true }
    if (email) $set.email = email; else $setOnInsert.email = null
    await c.updateOne({ userId }, { $set, $setOnInsert }, { upsert: true })
  } catch { /* the record is only for display */ }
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
    if (typeof userId !== 'string' || !ID_SHAPE.test(userId)) return { ok: false, reason: 'userId_required' }
    // While the settings list rules, the saved list cannot grant anything, so adding to it would only mislead.
    if (!savedListIsHonored()) return { ok: false, reason: 'roster_locked' }
    await ensureRecord({ userId, email, role, source: 'manual', addedBy })
    return { ok: true }
  }
  async remove(userId, actorId) {
    if (userId === actorId) return { ok: false, reason: 'cannot_remove_self' }
    const c = await col()
    // Prevent removing the last super_admin, but only when the saved list is what lets people in. While the Render settings rule, a
    // saved record grants nothing, so the owner must be able to clear out any old one (nobody can be locked out by it).
    const target = await c.findOne({ userId })
    if (target?.role === 'super_admin' && savedListIsHonored()) {
      const remaining = await c.countDocuments({ role: 'super_admin', userId: { $ne: userId } })
      if (remaining === 0) return { ok: false, reason: 'cannot_remove_last_super_admin' }
    }
    await c.deleteOne({ userId })
    return { ok: true }
  }
  async setRole(userId, role, actorId) {
    if (!ROLES.includes(role)) return { ok: false, reason: 'invalid_role' }
    if (!savedListIsHonored()) return { ok: false, reason: 'roster_locked' }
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
