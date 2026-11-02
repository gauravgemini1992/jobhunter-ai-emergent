// Operator tools for billing, behind the admin guard in app/api/[[...path]]/route.js (a signed-in admin, rate limited). This
// module never decides WHO may call it; the route does, and passes the signed-in admin's id as `actor`.
//
//   GET  /admin/voice-credits?user_id=                  balance, totals, flags, recent ledger, does-it-add-up check
//   POST /admin/voice-credits/grant                     { user_id, credits, reason, idempotency_key? }
//   POST /admin/voice-credits/remove                    { user_id, credits, reason, idempotency_key? }
//   POST /admin/voice-credits/restore                   { user_id, use_key, reason }       give one spend back (key from the ledger)
//   POST /admin/voice-credits/resolve-flag              { user_id, flag_id, note? }
//   GET  /admin/interview-charges?session_id=           what an interview cost the person
//   POST /admin/interview-charges/restore               { session_id, reason }             give the allowance or credit back
//   POST /admin/entitlements/upgrade-plans              { dry_run: false } applies; anything else only previews. { force? }
//   POST /admin/payments/subscription/cancel            { provider_subscription_id, reason, immediate? }  immediate only when true
//   GET  /admin/billing/attention                       everything marked for a person: chargebacks (open ones by deadline), charges
//                                                       paid back in full, duplicate plans, voice interviews refunded after use
//
// Every call that changes (or tries to change) something returns an `audit` entry: { action, resource, details } for the route to
// write to the audit log. Reasons are required for anything that moves a person's credits or ends a plan.
import { voiceCredits } from '@/services/entitlements/voice-credits.service'
import { restoreInterviewForSession, getInterviewCharge } from '@/services/entitlements/interview-limits'
import { upgradeCatalog } from '@/services/entitlements/catalog-upgrade'
import { adminCancelSubscription } from './subscription-cancel.js'
import { listNeedsAttention } from './billing-attention.js'
import { httpError } from './payment-errors.js'
import { log } from '@/lib/logger'
import { v4 as uuidv4 } from 'uuid'

const asText = (v, max = 200) => (typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max ? v.trim() : null)
const reasonOf = (v) => (typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, 300) : null)
const keyOf = (v) => (v === undefined || v === null ? undefined : typeof v === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(v) ? v : false)
const answer = (status, body, audit) => ({ status, body, ...(audit ? { audit } : {}) })
const refuse = (status, code, error, extra = {}) => answer(status, { ok: false, error, code, ...extra })

// What the voice credit service throws for input it will not accept.
const INPUT_ERRORS = new Set(['BAD_AMOUNT', 'REASON_REQUIRED', 'BAD_KEY', 'BAD_USER', 'BAD_PAYMENT'])

async function bodyOf(readBody) {
  try {
    const b = await readBody()
    return b && typeof b === 'object' && !Array.isArray(b) ? b : {}
  } catch {
    return {}
  }
}

// ------------------------------------------------------------------ voice credits

async function viewCredits(userIdParam) {
  const userId = asText(userIdParam)
  if (!userId) return refuse(400, 'USER_REQUIRED', 'user_id is required.')
  const [bal, ledger, reconcile] = await Promise.all([voiceCredits.getBalance(userId), voiceCredits.listLedger(userId, { limit: 50 }), voiceCredits.reconcile(userId)])
  return answer(200, {
    ok: true, user_id: userId, balance: bal.balance,
    totals: { granted: bal.granted_total, used: bal.used_total, restored: bal.restored_total, revoked: bal.revoked_total, removed: bal.removed_total },
    flags: bal.flags, open_flags: bal.flags.filter((f) => !f.resolved).length,
    ledger, reconcile,
  })
}

async function changeCredits(kind, b, actor) {
  const userId = asText(b.user_id)
  if (!userId) return refuse(400, 'USER_REQUIRED', 'user_id is required.')
  const reason = reasonOf(b.reason)
  if (!reason) return refuse(400, 'REASON_REQUIRED', 'A reason is required.')
  const idempotencyKey = keyOf(b.idempotency_key)
  if (idempotencyKey === false) return refuse(400, 'BAD_IDEMPOTENCY_KEY', 'idempotency_key may use letters, digits and . _ : - only (100 characters at most).')

  let r
  if (kind === 'restore') {
    const useKey = asText(b.use_key)
    if (!useKey) return refuse(400, 'KEY_REQUIRED', 'use_key is required (the "use:..." key of the spend, from the ledger).')
    r = await voiceCredits.adminRestore(userId, { useKey, reason, actor })
  } else {
    r = await (kind === 'grant' ? voiceCredits.adminGrant : voiceCredits.adminRemove).call(voiceCredits, userId, { credits: b.credits, reason, actor, idempotencyKey })
  }

  const audit = { action: `voice_credit.${kind}`, resource: userId, details: { credits: Number.isInteger(b.credits) ? b.credits : null, reason, idempotency_key: idempotencyKey || null, use_key: kind === 'restore' ? asText(b.use_key) : null, ok: !!r.ok, applied: !!r.applied, replay: !!r.replay, balance: r.balance ?? null, refused: r.ok ? null : r.reason } }
  if (r.ok) return answer(200, { ok: true, user_id: userId, applied: !!r.applied, replay: !!r.replay, balance: r.balance }, audit)
  if (r.reason === 'NO_CREDIT') return answer(409, { ok: false, code: 'NO_CREDIT', error: `That person has ${r.balance || 0} extra voice interview${r.balance === 1 ? '' : 's'}, which is not enough.`, user_id: userId, balance: r.balance || 0 }, audit)
  if (r.reason === 'NOT_SPENT') return answer(404, { ok: false, code: 'NOT_SPENT', error: 'That person has no spend with that key.', user_id: userId }, audit)
  if (r.reason === 'KEY_CONFLICT') return answer(409, { ok: false, code: 'KEY_CONFLICT', error: 'That idempotency key was already used for someone else.', user_id: userId }, audit)
  return answer(409, { ok: false, code: r.reason || 'NOT_APPLIED', error: 'That could not be applied.', user_id: userId, balance: r.balance ?? null }, audit)
}

async function resolveFlag(b, actor) {
  const userId = asText(b.user_id)
  if (!userId) return refuse(400, 'USER_REQUIRED', 'user_id is required.')
  const flagId = asText(b.flag_id)
  if (!flagId) return refuse(400, 'FLAG_REQUIRED', 'flag_id is required.')
  const r = await voiceCredits.resolveFlag(userId, flagId, { actor, note: typeof b.note === 'string' ? b.note : '' })
  const audit = { action: 'voice_credit.resolve_flag', resource: userId, details: { flag_id: flagId, note: typeof b.note === 'string' ? b.note.slice(0, 300) : null, ok: !!r.ok } }
  if (!r.ok) return answer(404, { ok: false, code: 'FLAG_NOT_FOUND', error: 'That person has no flag with that id.', user_id: userId }, audit)
  return answer(200, { ok: true, user_id: userId, flag_id: flagId }, audit)
}

// ------------------------------------------------------------------ interview charges

async function viewCharge(sessionIdParam) {
  const sessionId = asText(sessionIdParam)
  if (!sessionId) return refuse(400, 'SESSION_REQUIRED', 'session_id is required.')
  const charge = await getInterviewCharge(sessionId)
  if (!charge) return refuse(404, 'NOT_FOUND', 'No interview charge was found for that session.')
  return answer(200, { ok: true, charge })
}

async function restoreCharge(b, actor) {
  const sessionId = asText(b.session_id)
  if (!sessionId) return refuse(400, 'SESSION_REQUIRED', 'session_id is required.')
  const reason = reasonOf(b.reason)
  if (!reason) return refuse(400, 'REASON_REQUIRED', 'A reason is required.')
  const r = await restoreInterviewForSession(sessionId, { reason, actor })
  const audit = { action: 'interview_charge.restore', resource: sessionId, details: { reason, ok: !!r.ok, applied: !!r.applied, replay: !!r.replay, feature: r.feature || null, source: r.source || null, user_id: r.userId || null, refused: r.ok ? null : r.reason } }
  if (r.ok) return answer(200, { ok: true, applied: !!r.applied, replay: !!r.replay, feature: r.feature, source: r.source, user_id: r.userId || null }, audit)
  if (r.reason === 'NO_CHARGE') return answer(404, { ok: false, code: 'NO_CHARGE', error: 'No interview charge was found for that session.' }, audit)
  if (r.reason === 'NOT_RESTORABLE') return answer(409, { ok: false, code: 'NOT_RESTORABLE', error: `That interview's charge is "${r.status}", so there is nothing to give back.`, status_now: r.status }, audit)
  return answer(400, { ok: false, code: r.reason || 'NOT_RESTORED', error: 'That could not be restored.' }, audit)
}

// ------------------------------------------------------------------ plan catalog

// Preview unless the operator says, in so many words, `dry_run: false` (a string "false", 0 or null is not enough).
async function upgradePlans(b, actor) {
  const apply = b.dry_run === false
  const force = b.force === true
  const out = await upgradeCatalog({ dryRun: !apply, force, actor })
  const audit = apply ? { action: 'entitlements.upgrade_plans', resource: 'pricing_plans', details: { dry_run: false, force, catalog_version: out.catalog_version ?? null } } : undefined
  return answer(200, { ok: true, ...out }, audit)
}

// ------------------------------------------------------------------ subscriptions

const CANCEL_WORDS = {
  NOT_FOUND: 'No subscription with that id.',
  NO_SUBSCRIPTION: 'That is not a renewing subscription (a Trial Pass does not renew, so there is nothing to cancel).',
  NOT_CANCELLABLE: 'That subscription has already ended.',
}

async function cancelSubscription(b, actor, provider) {
  const providerSubscriptionId = asText(b.provider_subscription_id, 80)
  if (!providerSubscriptionId) return refuse(400, 'SUBSCRIPTION_REQUIRED', 'provider_subscription_id is required.')
  const reason = reasonOf(b.reason)
  if (!reason) return refuse(400, 'REASON_REQUIRED', 'A reason is required.')
  // The plan runs to the end of the paid cycle (like "Cancel renewal") unless the operator asks for it to end now.
  const immediate = b.immediate === true
  try {
    const r = await adminCancelSubscription({ providerSubscriptionId, actor, reason, immediate }, { provider })
    return answer(200, { ok: true, immediate, user_id: r.user_id, provider_status: r.provider_status }, { action: 'subscription.admin_cancel', resource: providerSubscriptionId, details: { immediate, reason, user_id: r.user_id } })
  } catch (e) {
    const { status, body } = httpError(e)
    const error = CANCEL_WORDS[body.code] || body.error
    return answer(status, { ...body, ok: false, error }, { action: 'subscription.admin_cancel', resource: providerSubscriptionId, details: { immediate, reason, ok: false, refused: body.code } })
  }
}

// ------------------------------------------------------------------ dispatch

// Returns null when this is not a billing route, so the caller carries on with the rest of the admin routes.
export async function adminBillingRoute({ route, method, url, readBody, actor, provider } = {}) {
  const key = `${method} ${route}`
  const handlers = {
    'GET /admin/voice-credits': async (q) => viewCredits(q.get('user_id')),
    'POST /admin/voice-credits/grant': async (_q, b) => changeCredits('grant', b, actor),
    'POST /admin/voice-credits/remove': async (_q, b) => changeCredits('remove', b, actor),
    'POST /admin/voice-credits/restore': async (_q, b) => changeCredits('restore', b, actor),
    'POST /admin/voice-credits/resolve-flag': async (_q, b) => resolveFlag(b, actor),
    'GET /admin/interview-charges': async (q) => viewCharge(q.get('session_id')),
    'POST /admin/interview-charges/restore': async (_q, b) => restoreCharge(b, actor),
    'POST /admin/entitlements/upgrade-plans': async (_q, b) => upgradePlans(b, actor),
    'POST /admin/payments/subscription/cancel': async (_q, b) => cancelSubscription(b, actor, provider),
    'GET /admin/billing/attention': async () => answer(200, { ok: true, ...(await listNeedsAttention()) }),
  }
  if (!Object.hasOwn(handlers, key)) return null
  const query = new URL(url || 'http://localhost/', 'http://localhost').searchParams
  const body = method === 'POST' ? await bodyOf(readBody) : {}
  try {
    return await handlers[key](query, body)
  } catch (e) {
    if (INPUT_ERRORS.has(e?.code)) return refuse(400, e.code, e.message)
    const correlationId = uuidv4().slice(0, 8)
    log.error('[billing] admin action failed', { route, correlation_id: correlationId, code: e?.code || null, error: String(e?.message || e).slice(0, 160) })
    return refuse(500, 'ADMIN_ACTION_FAILED', 'That did not go through. Nothing was changed that we know of; look at the server log for the correlation id.', { correlation_id: correlationId })
  }
}
