// The payments collection, as the billing code uses it.
//
// Two kinds of row live there:
//   * an ORDER row (kind 'order'), written by the payment provider when WE create a Razorpay order. It is the record of who
//     ordered what, for how much. Nothing a browser sends can change it, so it is what a payment is checked against;
//   * a PAYMENT row (kind 'payment'), one per Razorpay payment id, written when a payment event reaches us. Its user and plan
//     come from the order or subscription row it belongs to, never from the notes on the Razorpay entity (a browser can
//     put anything in those).
import { repos } from '@/repositories'
import { ensureBillingIndexes } from '@/services/entitlements/billing-indexes'
import { log } from '@/lib/logger'

// A payment row only moves forward: a late "authorized" must not undo "captured".
const RANK = { created: 0, failed: 1, authorized: 1, captured: 2, partially_refunded: 3, refunded: 3 }
const rank = (s) => (s in RANK ? RANK[s] : 0)

export const short = (id) => String(id || '').slice(0, 10)

export async function findOrderRow(orderId) {
  if (typeof orderId !== 'string' || !orderId) return null
  const col = await repos.payment.col()
  return col.findOne({ provider: 'razorpay', kind: 'order', provider_order_id: orderId })
}

export async function findSubscriptionRow(providerSubscriptionId) {
  if (typeof providerSubscriptionId !== 'string' || !providerSubscriptionId) return null
  const col = await repos.subscription.col()
  return col.findOne({ provider_subscription_id: providerSubscriptionId })
}

// Does this Razorpay payment match the order we made? Returns null when it does, otherwise a short reason.
// Identity first (order, currency, amount), then whether the money has actually been taken.
export function checkPaymentAgainstOrder(payment, orderRow) {
  if (!payment?.id) return 'NO_PAYMENT'
  if (!orderRow) return 'NO_ORDER_ROW'
  if (payment.order_id !== orderRow.provider_order_id) return 'ORDER_MISMATCH'
  if ((payment.currency || 'INR') !== (orderRow.currency || 'INR')) return 'CURRENCY_MISMATCH'
  if (payment.amount !== orderRow.amount_paise) return 'AMOUNT_MISMATCH'
  if (payment.status === 'captured') return null
  if (payment.status === 'failed') return 'PAYMENT_FAILED'
  if (payment.status === 'refunded') return 'ALREADY_REFUNDED'
  return 'NOT_CAPTURED' // created, authorized
}

// Write (or update) the row for one Razorpay payment. `userId` / `planCode` MUST come from our own rows.
export async function recordPaymentRow({ payment, userId, planCode, orderId, subscriptionId, status }) {
  if (!payment?.id || !userId) return null
  await ensureBillingIndexes()
  const col = await repos.payment.col()
  const filter = { provider: 'razorpay', provider_payment_id: payment.id }
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = new Date().toISOString()
    const existing = await col.findOne(filter, { projection: { status: 1, userId: 1 } })
    // A payment already filed under another user stays there.
    if (existing?.userId && existing.userId !== userId) {
      log.warn('[billing] payment already filed under another user, left alone', { payment: short(payment.id) })
      return existing
    }
    const wanted = status || payment.status || 'created'
    const patch = { userId, updated_at: now }
    if (!existing || rank(wanted) >= rank(existing.status)) patch.status = wanted
    if (planCode) patch.plan_code = planCode
    if (orderId || payment.order_id) patch.provider_order_id = orderId || payment.order_id
    if (subscriptionId) patch.provider_subscription_id = subscriptionId
    if (payment.method) patch.method = payment.method
    if (Number.isInteger(payment.amount)) patch.amount_paise = payment.amount
    if (payment.currency) patch.currency = payment.currency
    if (payment.email) patch.email = payment.email
    if (payment.contact) patch.contact = String(payment.contact).slice(-4).padStart(String(payment.contact).length, '*')
    if (payment.error_code) patch.failure_reason = payment.error_code
    if (payment.error_description) patch.failure_description = payment.error_description
    try {
      await col.updateOne(filter, { $set: patch, $setOnInsert: { id: `pay_${payment.id}`, kind: 'payment', created_at: now, createdAt: now } }, { upsert: true })
      return { ...patch, provider_payment_id: payment.id }
    } catch (e) {
      if (e?.code !== 11000 || attempt === 2) throw e // two writers raced to create it: the second one updates
    }
  }
  return null
}

function unwrap(r) { return r && typeof r === 'object' && 'value' in r && ('lastErrorObject' in r || 'ok' in r) ? r.value : r }
const lit = (v) => ({ $literal: v }) // a value that is data, never a field path or an operator
const REFUND_ENDED = ['processed', 'failed'] // a refund moves created -> processed or failed, and stays there

// A refund event: remember it on the payment row. Never creates a row, and never touches the amount that was paid.
//
// Razorpay reports each refund on its own, by id, and one payment can be refunded in several parts. So the row keeps every refund it has
// heard of (`refunds`, one entry per refund id: "created" and then "processed" for the same refund is ONE refund) and works the total
// out from them (`refund_total`; a refund that failed counts for nothing). The payment is `refunded` only when the parts add up to
// what was paid, `partially_refunded` while some but not all has come back, and `captured` again if the refunds that had marked it
// all failed. The total and the status are worked out INSIDE the database update that stores the refund, so two refunds arriving at
// the same moment cannot overwrite each other's sum.
// A chargeback the bank took (`via: 'dispute'`) is accounted exactly like a processed refund; it leaves the refund_* summary fields
// alone, since those describe refunds we made.
// Returns the row as it is now (amount_paise, status, refund_total, refunds, userId, provider_subscription_id) or null if there is none.
export async function recordRefundOnPayment(refund) {
  if (!refund?.payment_id) return null
  const col = await repos.payment.col()
  const filter = { provider: 'razorpay', provider_payment_id: refund.payment_id }
  const now = new Date().toISOString()
  const rid = String(refund.id || 'unknown').slice(0, 80)
  const amount = Number.isInteger(refund.amount) ? refund.amount : null
  const entry = { id: rid, amount, status: refund.status || null, at: now, ...(refund.via ? { via: refund.via } : {}) }
  const known = { $ifNull: ['$refunds', []] }
  const others = { $filter: { input: known, as: 'r', cond: { $ne: ['$$r.id', lit(rid)] } } }
  const same = { $filter: { input: known, as: 'r', cond: { $eq: ['$$r.id', lit(rid)] } } }
  const stages = [
    // This refund goes into the list, replacing an earlier report of the same refund. The one exception: a refund that has already
    // ended (processed, or failed) is not put back to "created" by a late copy of its first message.
    {
      $set: {
        refunds: REFUND_ENDED.includes(entry.status)
          ? { $concatArrays: [others, [lit(entry)]] }
          : { $cond: [{ $anyElementTrue: [{ $map: { input: same, as: 'r', in: { $in: ['$$r.status', lit(REFUND_ENDED)] } } }] }, known, { $concatArrays: [others, [lit(entry)]] }] },
      },
    },
    // what has come back in all
    { $set: { refund_total: { $sum: { $map: { input: { $filter: { input: '$refunds', as: 'r', cond: { $ne: ['$$r.status', 'failed'] } } }, as: 'r', in: { $ifNull: ['$$r.amount', 0] } } } } } },
    // and what that makes the payment
    { $set: {
      status: {
        $switch: {
          branches: [
            { case: { $and: [{ $gt: ['$refund_total', 0] }, { $isNumber: '$amount_paise' }, { $gte: ['$refund_total', '$amount_paise'] }] }, then: 'refunded' },
            { case: { $gt: ['$refund_total', 0] }, then: 'partially_refunded' },
            { case: { $in: ['$status', ['refunded', 'partially_refunded']] }, then: 'captured' },
          ],
          default: '$status',
        },
      },
      updated_at: lit(now),
      ...(refund.via === 'dispute' ? {} : { refund_status: lit(entry.status), refund_id: lit(rid), refund_amount: lit(amount) }),
    } },
  ]
  const row = unwrap(await col.findOneAndUpdate(filter, stages, {
    returnDocument: 'after',
    projection: { amount_paise: 1, status: 1, refund_total: 1, refunds: 1, userId: 1, plan_code: 1, provider_subscription_id: 1 },
  }))
  return row || null
}

// A dispute (chargeback) event: remember it on the payment row and mark the row for a person while it is open. Never creates a row.
// Returns null when we have no such payment, { applied: false } when the message is older than one already applied (or would reopen a
// finished dispute), and { applied: true, row } otherwise. Statuses: open | under_review (a person has to answer by respond_by), won
// and closed (the money stays), lost (the bank took it: the caller accounts it as a refund).
const DISPUTE_STATUSES = ['open', 'under_review', 'won', 'lost', 'closed']
const DISPUTE_FINAL = ['won', 'lost', 'closed']
export async function recordDisputeOnPayment({ dispute, event, eventAt } = {}) {
  const paymentId = dispute?.payment_id
  if (typeof paymentId !== 'string' || !paymentId || typeof dispute?.id !== 'string' || !dispute.id) return null
  const col = await repos.payment.col()
  const filter = { provider: 'razorpay', provider_payment_id: paymentId }
  const exists = await col.findOne(filter, { projection: { _id: 1 } })
  if (!exists) return null
  const at = Number(eventAt) > 0 ? Math.floor(Number(eventAt)) : null
  const status = DISPUTE_STATUSES.includes(dispute.status) ? dispute.status : 'open'
  const final = DISPUTE_FINAL.includes(status)
  const guarded = { ...filter }
  if (at) guarded.$or = [{ dispute_event_at: { $exists: false } }, { dispute_event_at: null }, { dispute_event_at: { $lte: at } }]
  if (!final) guarded.$nor = [{ dispute_id: dispute.id, dispute_status: { $in: DISPUTE_FINAL } }] // a finished dispute is not reopened
  else if (status === 'closed') guarded.$nor = [{ dispute_id: dispute.id, dispute_status: { $in: ['won', 'lost'] } }] // "closed" never replaces a verdict
  const now = new Date().toISOString()
  const respondBy = Number(dispute.respond_by) > 0 ? new Date(Number(dispute.respond_by) * 1000).toISOString() : null
  const set = {
    dispute_id: dispute.id, dispute_status: status, dispute_phase: typeof dispute.phase === 'string' ? dispute.phase.slice(0, 40) : null,
    dispute_amount: Number.isInteger(dispute.amount) ? dispute.amount : null,
    dispute_amount_deducted: Number.isInteger(dispute.amount_deducted) ? dispute.amount_deducted : null,
    dispute_reason: typeof dispute.reason_code === 'string' ? dispute.reason_code.slice(0, 80) : null,
    dispute_respond_by: respondBy, dispute_last_event: typeof event === 'string' ? event.slice(0, 60) : null,
    dispute_updated_at: now, updated_at: now,
    needs_attention: status === 'lost' ? 'dispute_lost' : final ? null : 'dispute_open',
    ...(at ? { dispute_event_at: at } : {}),
  }
  const row = unwrap(await col.findOneAndUpdate(guarded, { $set: set }, { returnDocument: 'after', projection: { userId: 1, plan_code: 1, amount_paise: 1, status: 1, refunds: 1, dispute_id: 1, dispute_status: 1, dispute_respond_by: 1, dispute_amount: 1, provider_subscription_id: 1 } }))
  return row ? { applied: true, row } : { applied: false, reason: 'out_of_date' }
}

export async function markOrderPaid(orderRow, paymentId) {
  try {
    const col = await repos.payment.col()
    const now = new Date().toISOString()
    await col.updateOne({ _id: orderRow._id, status: { $ne: 'paid' } }, { $set: { status: 'paid', paid_payment_id: paymentId, paid_at: now, updated_at: now } })
  } catch { /* the credit does not depend on this */ }
}
