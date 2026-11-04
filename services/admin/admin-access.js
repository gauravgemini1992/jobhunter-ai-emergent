// Who may open Admin: ONE place, used by the admin API gate, the admin pages and the "show the Admin link" check, so the three can never
// drift apart. The rules (and why) are in docs/admin-access.md and tests/security/admin-authorization.mjs:
//   * The identity comes only from Clerk (the signed-in id, and the Clerk user object for that same id). Nothing from a visitor's
//     request ever reaches this module.
//   * The owner's own address is built in (BUILT_IN_OWNER_EMAILS in admin-users.service.js): signed in with that address, as the
//     verified primary address, the owner can always open Admin, and with nothing else set nobody else can.
//   * An e-mail address can match the built-in owner or the settings list only if it is the person's PRIMARY address and Clerk has
//     VERIFIED it. An address that was never confirmed, or is not the primary one, is never used. The id list does not depend on
//     e-mail at all.
//   * Only the owner (named in the Render settings), or, when the saved list is in use, a saved super admin, can change who is on
//     the saved list.
import {
  readAdminEnv, matchesEnvAllowlist, savedListIsHonored, isGrant, isBuiltInOwnerEmail,
  isAdminUser, isSuperAdminUser, adminUsersService,
} from './admin-users.service.js'

// The primary address Clerk has confirmed, or ''. There is no fall-back to the first address in the list.
export function verifiedPrimaryEmail(user) {
  const primary = primaryAddress(user)
  if (!primary || primary.verification?.status !== 'verified') return ''
  return typeof primary.emailAddress === 'string' ? primary.emailAddress.trim() : ''
}

// The primary address record whatever its state (only used to explain WHY a person was not let in).
function primaryAddress(user) {
  if (!user || typeof user !== 'object') return null
  const list = Array.isArray(user.emailAddresses) ? user.emailAddresses : []
  const byId = user.primaryEmailAddressId ? list.find((e) => e && e.id === user.primaryEmailAddressId) : null
  return byId || user.primaryEmailAddress || null
}

// A Clerk user object is only trusted for the id it belongs to.
function emailFor(userId, user) {
  if (!user || typeof user !== 'object') return ''
  if (user.id && user.id !== userId) return ''
  return verifiedPrimaryEmail(user)
}

export async function canOpenAdmin({ userId, user } = {}) {
  if (!userId || typeof userId !== 'string') return false
  return await isAdminUser({ userId, email: emailFor(userId, user) })
}

export async function canManageAdmins({ userId, user } = {}) {
  if (!userId || typeof userId !== 'string') return false
  return await isSuperAdminUser({ userId, email: emailFor(userId, user) })
}

// ---------------------------------------------------------------------------------------------------------------------------
// The access report: what the owner reads to check that only they can get in. Nothing in it can be used to sign in as anyone:
// every address and id is masked.
export function maskEmail(value) {
  const s = typeof value === 'string' ? value.trim() : ''
  const at = s.lastIndexOf('@')
  if (at < 1) return s ? '***' : ''
  const local = s.slice(0, at)
  const domain = s.slice(at + 1)
  const shown = local.length >= 6 ? `${local.slice(0, 2)}***${local.slice(-2)}` : `${local.slice(0, 1)}***`
  return `${shown}@${domain}`
}

export function maskId(value) {
  const s = typeof value === 'string' ? value : ''
  if (!s) return ''
  return s.length <= 12 ? `${s.slice(0, 3)}…` : `${s.slice(0, 8)}…${s.slice(-4)}`
}

function noteFor(doc, honored) {
  if (honored && isGrant(doc)) return 'Lets this person open Admin (the saved list is in use).'
  if (doc.source === 'env') return 'Only a mirror of the Render settings list. It grants nothing by itself.'
  if (!honored) return 'Ignored: the owner address and the Render settings decide who can open Admin, so saved records grant nothing.'
  if (doc.active === false) return 'Switched off.'
  if (doc.role !== 'admin' && doc.role !== 'super_admin') return 'Ignored: not an admin role.'
  return 'Not granting access.'
}

export async function describeAdminAccess({ userId, user } = {}) {
  const settings = readAdminEnv()
  const honored = savedListIsHonored(settings)
  const verified = emailFor(userId, user)
  const rawPrimary = user && (!user.id || user.id === userId) ? (primaryAddress(user)?.emailAddress || '') : ''

  let roster = []
  try { roster = await adminUsersService.list() } catch { roster = [] }
  const entries = roster.map((doc) => ({
    user_id_masked: maskId(doc.userId),
    email_masked: maskEmail(doc.email),
    role: doc.role || null,
    source: doc.source || 'older record',
    active: doc.active !== false,
    grants_access: honored && isGrant(doc),
    note: noteFor(doc, honored),
    created_at: doc.createdAt || null,
  }))

  const byRecord = honored && roster.some((doc) => doc.userId === userId && isGrant(doc))
  let via = 'none'
  if (userId && settings.userIds.includes(userId)) via = 'settings_user_id'
  else if (isBuiltInOwnerEmail(verified, settings)) via = 'built_in_owner'
  else if (matchesEnvAllowlist({ userId, email: verified }, settings)) via = 'settings_email'
  else if (byRecord) via = 'saved_record'

  // Who else the Render list lets in besides the person reading this (and the built-in owner address): the owner wants Admin to be
  // theirs alone, so every other entry is worth a look. Only counts are reported; the entries themselves are in settings.masked.
  const mine = new Set([verified, rawPrimary].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean))
  const othersOnList = settings.userIds.filter((id) => id !== userId).length
    + settings.listedEmails.filter((e) => !settings.builtInEmails.includes(e) && !mine.has(e)).length
  const viewerIsOwner = isBuiltInOwnerEmail(verified, settings)

  // owner_only: the reader is signed in as the built-in owner, the Render list names nobody else, and the saved list is off, so
  // the owner is the only person who can open Admin. settings_only: anything else with the saved list off (the Render list also
  // names somebody else, or the reader is not the built-in owner). settings_and_list as before. list_only_no_settings is now
  // reachable only with ADMIN_BUILT_IN_OWNER=off, because the built-in owner address always counts otherwise.
  let mode
  if (!settings.configured) mode = 'list_only_no_settings'
  else if (settings.allowSavedList) mode = 'settings_and_list'
  else if (viewerIsOwner && othersOnList === 0) mode = 'owner_only'
  else mode = 'settings_only'

  const findings = []
  if (!settings.configured) {
    findings.push({ severity: 'critical', message: 'No admin list is set in the Render settings and the built-in owner address is switched off (ADMIN_BUILT_IN_OWNER=off). Add ADMIN_EMAILS (your own address) or ADMIN_USER_IDS (your Clerk user id), or remove ADMIN_BUILT_IN_OWNER. Until then, admin access depends on saved records, which may include old ones.' })
  } else if (!settings.ownerPinned) {
    findings.push({ severity: 'medium', message: 'The built-in owner address is switched off (ADMIN_BUILT_IN_OWNER=off), so only the Render list can open Admin. Remove that setting to make the owner address count again.' })
  }
  if (othersOnList > 0) {
    findings.push({ severity: 'high', message: `${othersOnList} other ${othersOnList === 1 ? 'entry' : 'entries'} on the Render admin list can open Admin as well as you. If Admin should be only yours, remove ${othersOnList === 1 ? 'it' : 'them'} from ADMIN_USER_IDS / ADMIN_EMAILS in the Render settings.` })
  }
  if (settings.bootstrap) {
    findings.push({ severity: 'high', message: 'ADMIN_BOOTSTRAP_ENABLED=true is switched on in the Render settings. Remove it: it is only meant for the very first set-up.' })
  }
  if (settings.configured && settings.allowSavedList) {
    findings.push({ severity: 'medium', message: 'The saved admin list is switched on (ADMIN_ALLOW_DB_ROSTER=true), so people on it can open Admin. Remove that setting to make the Render list the only way in.' })
  }
  const grantingOthers = entries.filter((e) => e.grants_access && e.source !== 'env').length
  if (honored && grantingOthers > (via === 'saved_record' ? 1 : 0)) {
    findings.push({ severity: 'high', message: `${grantingOthers} saved record(s) can open Admin. Check that each one is someone you want in, and remove the rest.` })
  }
  const ignored = entries.filter((e) => !e.grants_access && e.source !== 'env' && !honored).length
  if (ignored > 0) {
    findings.push({ severity: 'medium', message: `${ignored} older saved admin record(s) are ignored because the owner address and the Render settings decide who can open Admin. They grant nothing; the owner can remove them.` })
  }
  if (!verified && rawPrimary && settings.emails.includes(String(rawPrimary).trim().toLowerCase())) {
    findings.push({ severity: 'high', message: 'Your primary e-mail address is on the admin list but Clerk has not verified it, so it is not accepted. Verify it in your account, or add your Clerk user id to ADMIN_USER_IDS.' })
  }

  return {
    generated_at: new Date().toISOString(),
    mode,
    settings: {
      configured: settings.configured,
      // What the Render list itself names (the built-in owner address is reported separately, below).
      user_id_count: settings.userIds.length,
      email_count: settings.listedEmails.length,
      masked: [...settings.listedEmails.map(maskEmail), ...settings.userIds.map(maskId)],
      others_on_render_list: othersOnList,
      built_in_owner_on: settings.ownerPinned,
      built_in_owner_masked: settings.builtInEmails.map(maskEmail),
      bootstrap_flag_on: settings.bootstrap,
      saved_list_switched_on: settings.allowSavedList,
    },
    list: { honored, entries },
    you: {
      signed_in_as_masked: maskId(userId || ''),
      can_open_admin: via !== 'none',
      via,
      email_verified: !!verified,
    },
    findings,
  }
}
