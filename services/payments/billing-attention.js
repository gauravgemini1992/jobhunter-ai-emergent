// What is waiting for a person, in one list.
//
// Billing marks the things it must not decide for itself: a chargeback the bank has opened (there is a day to answer by), one the bank
// settled against us, a renewing plan whose charge was paid back in full, two renewing plans for one person, a voice interview that was
// refunded after it was used. Each is marked where it happens (the payment, the subscription, the voice-credit account) and written to the
// log at error level; this reads the marks back so an operator has one place to look.
//
// Read-only, and it carries no personal details (no email, no phone): only the ids an operator needs to act on the other admin routes.
import { repos } from '@/repositories'
import { getDb } from '@/repositories/mongo/mongo.client.js'

const DEFAULT_LIMIT = 50
const isoOrNull = (v) => (typeof v === 'string' && v ? v : null)
const timeOf = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? t : 0 }

const PAYMENT_FIELDS = { userId: 1, provider_payment_id: 1, plan_code: 1, amount_paise: 1, status: 1, needs_attention: 1, updated_at: 1, dispute_id: 1, dispute_status: 1, dispute_phase: 1, dispute_amount: 1, dispute_respond_by: 1, dispute_updated_at: 1 }
const SUBSCRIPTION_FIELDS = { userId: 1, provider_subscription_id: 1, plan_code: 1, status: 1, needs_attention: 1, needs_attention_at: 1, refunded_payment_id: 1, duplicate_of: 1, duplicate_flagged_at: 1, updated_at: 1 }

// An open chargeback with the nearest deadline first; everything else after it, newest first.
function mostUrgentFirst(a, b) {
  const da = a.reason === 'dispute_open' && a.dispute?.respond_by ? timeOf(a.dispute.respond_by) : Infinity
  const db = b.reason === 'dispute_open' && b.dispute?.respond_by ? timeOf(b.dispute.respond_by) : Infinity
  if (da !== db) return da < db ? -1 : 1
  return timeOf(b.since) - timeOf(a.since)
}

export async function listNeedsAttention({ limit = DEFAULT_LIMIT } = {}) {
  const n = Math.max(1, Math.min(200, Math.floor(Number(limit)) || DEFAULT_LIMIT))
  const [payments, subscriptions, accounts] = await Promise.all([
    (await repos.payment.col()).find({ provider_payment_id: { $type: 'string' }, needs_attention: { $type: 'string' } }, { projection: { _id: 0, ...PAYMENT_FIELDS } }).sort({ updated_at: -1 }).limit(n).toArray(),
    (await repos.subscription.col()).find({ needs_attention: { $type: 'string' } }, { projection: { _id: 0, ...SUBSCRIPTION_FIELDS } }).sort({ updated_at: -1 }).limit(n).toArray(),
    (await getDb()).collection('voice_credits').find({ flags: { $elemMatch: { resolved: false } } }, { projection: { flags: 1 } }).limit(n).toArray(),
  ])

  const items = []
  for (const r of payments) {
    items.push({
      kind: 'payment', reason: r.needs_attention, user_id: r.userId || null, payment_id: r.provider_payment_id,
      plan_code: r.plan_code || null, amount_paise: r.amount_paise ?? null, status: r.status || null,
      dispute: r.dispute_id ? { id: r.dispute_id, status: r.dispute_status || null, phase: r.dispute_phase || null, amount_paise: r.dispute_amount ?? null, respond_by: isoOrNull(r.dispute_respond_by) } : null,
      since: isoOrNull(r.dispute_updated_at) || isoOrNull(r.updated_at),
    })
  }
  for (const s of subscriptions) {
    items.push({
      kind: 'subscription', reason: s.needs_attention, user_id: s.userId || null, provider_subscription_id: s.provider_subscription_id || null,
      plan_code: s.plan_code || null, status: s.status || null, payment_id: s.refunded_payment_id || null, duplicate_of: s.duplicate_of || null,
      since: isoOrNull(s.needs_attention_at) || isoOrNull(s.duplicate_flagged_at) || isoOrNull(s.updated_at),
    })
  }
  for (const acct of accounts) {
    for (const f of acct.flags || []) {
      if (f.resolved) continue
      items.push({ kind: 'voice_credit', reason: f.type, user_id: acct._id, flag_id: f.id || null, payment_id: f.payment_id || null, refund_id: f.refund_id || null, since: isoOrNull(f.at) })
    }
  }
  items.sort(mostUrgentFirst)
  // Each source is cut at `n`; if any of them was cut, the list may be longer than what is shown.
  return { count: items.length, truncated: payments.length >= n || subscriptions.length >= n || accounts.length >= n, items }
}
