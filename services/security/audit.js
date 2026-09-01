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

  const envAllowlistConfigured = !!(process.env.ADMIN_USER_IDS || process.env.ADMIN_EMAILS)
  const bootstrapEnabled = process.env.ADMIN_BOOTSTRAP_ENABLED === 'true'

  const findings = []
  if (bootstrapEnabled) {
    findings.push({ severity: 'high', message: 'ADMIN_BOOTSTRAP_ENABLED=true is currently set. Turn this off once the intended admin has bootstrapped — leaving it on keeps the first-caller-becomes-super_admin path live indefinitely.' })
  }
  if (!envAllowlistConfigured && adminRoster.length === 0) {
    findings.push({ severity: 'critical', message: 'No admin allowlist (ADMIN_USER_IDS/ADMIN_EMAILS) is set and admin_users is empty — no one can currently pass the admin gate except via bootstrap.' })
  }
  if (adminRoster.length > 5) {
    findings.push({ severity: 'medium', message: `${adminRoster.length} admin accounts exist in admin_users — confirm all are still intended.` })
  }

  return {
    admin_bootstrap_enabled: bootstrapEnabled,
    admin_env_allowlist_configured: envAllowlistConfigured,
    admin_roster: adminRoster,
    admin_roster_count: adminRoster.length,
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

  const envAllowlistConfigured = !!(process.env.ADMIN_USER_IDS || process.env.ADMIN_EMAILS)
  const adminCount = await db.collection('admin_users').countDocuments().catch(() => 0)
  push('At least one admin can reach /admin/*', (envAllowlistConfigured || adminCount > 0) ? 'PASS' : 'FAIL',
    envAllowlistConfigured ? 'env allowlist configured' : (adminCount > 0 ? `${adminCount} admin_users record(s)` : 'no allowlist and no admin_users records — admin routes are unreachable without bootstrap'))

  const bootstrapEnabled = process.env.ADMIN_BOOTSTRAP_ENABLED === 'true'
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
