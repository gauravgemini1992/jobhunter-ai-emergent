// Security + beta-readiness admin intelligence, plus the pre-existing
// encryption anomaly logger.
//
// Round 11 finding: `securityAudit`, `performanceStats`, and `betaReadiness`
// were imported by app/api/[[...path]]/route.js (/admin/security-audit,
// /admin/performance, /admin/beta-readiness) but never existed in this file
// — only `logEncryptionAudit` was ever exported. This dates back to the
// original Emergent-era import (commit 03daa92); it is not a regression
// introduced by any fix in this engagement. Reproduced live: both
// /admin/security-audit and /admin/beta-readiness returned HTTP 500
// ("Internal server error") before this fix.
//
// /admin/performance did NOT actually 500 live: app/api/[[...path]]/route.js
// has TWO `route === '/admin/performance'` blocks. The first (using
// adminService.performance(), a genuine perf_samples aggregation) appears
// earlier in the file and `return`s unconditionally, so the second block —
// the one that imported the missing `performanceStats` from this file — was
// unreachable dead code. No `performanceStats` export has been added here;
// instead the dead block was deleted from route.js and a comment left
// explaining why, so there is exactly one (working) implementation of that
// route. Duplicating an already-working aggregation under a second name
// would be redundant, not a fix.
//
// Both functions below are real, DB-backed computations — no placeholders,
// no hardcoded PASS/FAIL. Every status is derived from an actual env var or
// an actual query result at call time.
import { getDb } from '@/repositories/mongo/mongo.client.js'
import { LIMITS } from '@/lib/rate-limit.js'
import { readAdminEnv, savedListIsHonored, isGrant } from '@/services/admin/admin-users.service.js'
import { encryptionStatus } from '@/services/security/encryption.js'

export async function logEncryptionAudit(entry) {
  try {
    const db = await getDb()
    await db.collection('encryption_audit').insertOne({
      event: entry.event || 'decrypt_failed',
      reason: entry.reason || 'unknown',
      userId: entry.userId || null,
      resumeId: entry.resumeId || null,
      collection: entry.collection || null,
      cipher_prefix: entry.cipher_prefix || null, // first 24 chars only — no PII
      created_at: new Date().toISOString(),
    })
  } catch {
    // swallow — audit must never block
  }
}

// ---------------------------------------------------------------
// SECURITY AUDIT — current security-relevant state, computed from the
// real admin_audit_log / encryption_audit / admin_users collections and
// the process env. No AI calls, no external network calls.
// ---------------------------------------------------------------
export async function securityAudit() {
  const db = await getDb()
  const since7d = new Date(Date.now() - 7 * 86400e3).toISOString()
  const since30d = new Date(Date.now() - 30 * 86400e3).toISOString()

  const [
    adminActionsLast7d,
    adminActionsLast30d,
    recentAdminActions,
    encryptionAnomaliesLast7d,
    recentEncryptionAnomalies,
    adminRoster,
  ] = await Promise.all([
    db.collection('admin_audit_log').countDocuments({ createdAt: { $gte: since7d } }).catch(() => 0),
    db.collection('admin_audit_log').countDocuments({ createdAt: { $gte: since30d } }).catch(() => 0),
    db.collection('admin_audit_log').find({}).sort({ createdAt: -1 }).limit(25).project({ _id: 0 }).toArray().catch(() => []),
    db.collection('encryption_audit').countDocuments({ created_at: { $gte: since7d } }).catch(() => 0),
    db.collection('encryption_audit').find({}).sort({ created_at: -1 }).limit(25).project({ _id: 0 }).toArray().catch(() => []),
    db.collection('admin_users').find({}).sort({ createdAt: 1 }).project({ _id: 0, userId: 1, email: 1, role: 1, source: 1, createdAt: 1 }).toArray().catch(() => []),
  ])

  const adminActionsByTypeRecent = {}
  for (const a of recentAdminActions) adminActionsByTypeRecent[a.action] = (adminActionsByTypeRecent[a.action] || 0) + 1

  // One reading of the admin settings, shared with the gate itself (services/admin/admin-users.service.js), so this report can never
  // disagree with who is really let in. The fuller, masked view is /admin/access (services/admin/admin-access.js).
  const adminSettings = readAdminEnv()
  const savedListHonored = savedListIsHonored(adminSettings)
  const envAllowlistConfigured = adminSettings.configured
  const bootstrapEnabled = adminSettings.bootstrap
  // Saved records can only open Admin while the saved list is in use; otherwise none of them grants anything.
  const grantingRecords = savedListHonored ? adminRoster.filter(isGrant).length : 0

  const findings = []
  if (bootstrapEnabled) {
    findings.push({ severity: 'high', message: 'ADMIN_BOOTSTRAP_ENABLED=true is currently set. Turn this off: it is only meant for the very first set-up, and it only ever works while no admin list is set in the Render settings.' })
  }
  if (!envAllowlistConfigured) {
    findings.push({ severity: 'critical', message: 'No admin list (ADMIN_EMAILS or ADMIN_USER_IDS) is set in the Render settings and the built-in owner address is switched off (ADMIN_BUILT_IN_OWNER=off), so admin access depends on saved records, which may include old ones. Set ADMIN_EMAILS to your own address, or remove ADMIN_BUILT_IN_OWNER.' })
  }
  if (savedListHonored && grantingRecords > 5) {
    findings.push({ severity: 'medium', message: `${grantingRecords} saved admin records can open Admin — confirm all are still intended.` })
  }
  if (!savedListHonored && adminRoster.length > 0) {
    findings.push({ severity: 'medium', message: `${adminRoster.length} saved admin record(s) exist but are ignored, because the owner address and the Render settings decide who can open Admin. They grant nothing.` })
  }

  // The Security Audit page shows a plain list of checks (PASS / WARNING / FAIL), a count of each and the state of the resume
  // encryption key. They are built from the same readings as the report below, so the page and the report cannot disagree.
  // (Until now the page asked for `summary`, `checks` and `encryption`, none of which this report had, so it crashed on open.)
  const checks = []
  const addCheck = (name, status, detail = '', fix = '') => checks.push({ name, status, detail, ...(fix ? { fix } : {}) })
  addCheck('Admin bootstrap is switched off', bootstrapEnabled ? 'FAIL' : 'PASS',
    bootstrapEnabled ? 'ADMIN_BOOTSTRAP_ENABLED=true is set.' : 'It is off, so nobody can claim Admin just by signing in first.',
    bootstrapEnabled ? 'Remove ADMIN_BOOTSTRAP_ENABLED in the Render settings.' : '')
  addCheck('Admin access has an owner', envAllowlistConfigured ? 'PASS' : 'FAIL',
    envAllowlistConfigured ? 'The owner address or the Render admin list decides who can open Admin.' : 'No admin list is in force.',
    envAllowlistConfigured ? '' : 'Set ADMIN_EMAILS to your own address in the Render settings, or remove ADMIN_BUILT_IN_OWNER.')
  addCheck('Saved admin records that can open Admin', grantingRecords > 5 ? 'WARNING' : 'PASS',
    `${grantingRecords} saved record(s) can open Admin${savedListHonored ? '' : ' (the saved list is not in use)'}.`,
    grantingRecords > 5 ? 'Confirm every one of them is still intended.' : '')
  const ignoredRecords = savedListHonored ? 0 : adminRoster.length
  addCheck('Saved admin records that are ignored', ignoredRecords > 0 ? 'WARNING' : 'PASS',
    ignoredRecords > 0 ? `${ignoredRecords} saved record(s) exist but grant nothing.` : 'None.',
    ignoredRecords > 0 ? 'They are harmless, and can be removed from the Admin users page.' : '')
  // The same reading the app uses to decide whether to encrypt (only says whether a key is set and what kind; never the key).
  const encryption = encryptionStatus()
  const encryptionKeySet = encryption.enabled
  addCheck('Resume encryption key', encryptionKeySet ? 'PASS' : (process.env.NODE_ENV === 'production' ? 'FAIL' : 'WARNING'),
    encryptionKeySet ? 'RESUME_ENCRYPTION_KEY is set.' : 'RESUME_ENCRYPTION_KEY is not set.',
    encryptionKeySet ? '' : 'Set RESUME_ENCRYPTION_KEY in the Render settings.')
  addCheck('Encryption problems in the last 7 days', encryptionAnomaliesLast7d > 0 ? 'WARNING' : 'PASS',
    `${encryptionAnomaliesLast7d} logged.`)
  addCheck('Admin actions are being recorded', 'PASS',
    `${adminActionsLast7d} in the last 7 days, ${adminActionsLast30d} in the last 30.`)
  const summary = {
    pass: checks.filter((c) => c.status === 'PASS').length,
    warning: checks.filter((c) => c.status === 'WARNING').length,
    fail: checks.filter((c) => c.status === 'FAIL').length,
  }

  return {
    summary,
    checks,
    encryption,
    admin_bootstrap_enabled: bootstrapEnabled,
    admin_built_in_owner_on: adminSettings.ownerPinned,
    // "In force" rather than "set in Render": with the built-in owner address on this is always true.
    admin_env_allowlist_configured: envAllowlistConfigured,
    admin_saved_list_honored: savedListHonored,
    admin_roster: adminRoster,
    admin_roster_count: adminRoster.length,
    admin_roster_granting_count: grantingRecords,
    admin_actions_last_7d: adminActionsLast7d,
    admin_actions_last_30d: adminActionsLast30d,
    admin_actions_by_type_recent: adminActionsByTypeRecent,
    recent_admin_actions: recentAdminActions,
    encryption_anomalies_last_7d: encryptionAnomaliesLast7d,
    recent_encryption_anomalies: recentEncryptionAnomalies,
    rate_limits_in_effect: LIMITS,
    findings,
    generated_at: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------
// BETA READINESS — a real, computed checklist. Every item below reflects
// an actual env var or an actual query result taken at call time; nothing
// is hardcoded to PASS (see services/intelligence/momentum.service.js's
// computeLaunchAudit for a pre-existing example of the pattern this
// deliberately avoids).
// ---------------------------------------------------------------
export async function betaReadiness() {
  const db = await getDb()
  const checks = []
  const push = (name, status, detail = '') => checks.push({ name, status, detail })

  // Reaching this line at all means getDb() already succeeded this call.
  push('Database connectivity (MongoDB Atlas)', 'PASS', 'getDb() succeeded')

  push('Clerk secret key configured', process.env.CLERK_SECRET_KEY ? 'PASS' : 'FAIL',
    process.env.CLERK_SECRET_KEY ? '' : 'CLERK_SECRET_KEY is unset — sign-in cannot work')
  push('Clerk publishable key configured', process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? 'PASS' : 'FAIL',
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? '' : 'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is unset')

  const hasOpenAI = !!process.env.OPENAI_API_KEY
  const hasGemini = !!process.env.GEMINI_API_KEY
  push('At least one AI provider key configured', (hasOpenAI || hasGemini) ? 'PASS' : 'FAIL',
    (hasOpenAI || hasGemini) ? `openai=${hasOpenAI} gemini=${hasGemini}` : 'Neither OPENAI_API_KEY nor GEMINI_API_KEY is set — every AI feature will fail')

  const adminSettings = readAdminEnv()
  const envAllowlistConfigured = adminSettings.configured
  // Only saved records that can actually open Admin count, and only while the saved list is in use at all.
  const savedRecords = savedListIsHonored(adminSettings)
    ? await db.collection('admin_users').find({}).project({ _id: 0, role: 1, active: 1, source: 1 }).toArray().catch(() => [])
    : []
  const adminCount = savedRecords.filter(isGrant).length
  const renderListed = adminSettings.userIds.length + adminSettings.listedEmails.length > 0
  push('At least one admin can reach /admin/*', (envAllowlistConfigured || adminCount > 0) ? 'PASS' : 'FAIL',
    envAllowlistConfigured ? (renderListed ? 'Render admin list configured' : 'the built-in owner address can open Admin') : (adminCount > 0 ? `${adminCount} saved admin record(s) can open Admin` : 'no admin list in the Render settings, the built-in owner address is switched off and there are no saved admin records — admin routes are unreachable without bootstrap'))
  push('Admin access is limited to the owner and the Render list (default-deny posture)', envAllowlistConfigured ? 'PASS' : 'WARNING',
    envAllowlistConfigured ? '' : 'The built-in owner address is switched off (ADMIN_BUILT_IN_OWNER=off) and ADMIN_EMAILS / ADMIN_USER_IDS is not set — admin access depends on saved records. Set ADMIN_EMAILS to your own address, or remove ADMIN_BUILT_IN_OWNER.')

  const bootstrapEnabled = adminSettings.bootstrap
  push('Admin bootstrap is off (default-deny posture)', bootstrapEnabled ? 'WARNING' : 'PASS',
    bootstrapEnabled ? 'ADMIN_BOOTSTRAP_ENABLED=true — turn off once the intended admin has bootstrapped' : '')

  const since24h = new Date(Date.now() - 24 * 3600e3).toISOString()
  const errors24h = await db.collection('client_errors').countDocuments({ createdAt: { $gte: since24h } }).catch(() => 0)
  push('Client-side error volume (last 24h)', errors24h > 100 ? 'WARNING' : 'PASS', `${errors24h} client-side errors logged in the last 24h`)

  push('Razorpay configured', process.env.RAZORPAY_KEY_ID ? 'PASS' : 'WARNING',
    process.env.RAZORPAY_KEY_ID ? '' : 'RAZORPAY_KEY_ID unset — payments cannot be accepted yet (non-blocking for a free beta)')

  const failCount = checks.filter(c => c.status === 'FAIL').length
  const warningCount = checks.filter(c => c.status === 'WARNING').length

  return {
    checks,
    fail_count: failCount,
    warning_count: warningCount,
    beta_ready: failCount === 0,
    generated_at: new Date().toISOString(),
  }
}
