// Razorpay webhook → what we do about it.
// Runs INSIDE the webhook service after signature verification + the idempotency claim. Nothing here trusts the notes on a
// Razorpay entity (a browser can write those): who a payment belongs to, which plan it is for and how much it should be all come
// from OUR order row or OUR subscription row. A payment we have no row for is logged and ignored. Every step is safe to run
// again, because Razorpay retries, delivers events twice and delivers them out of order.
import { repos } from '@/repositories'
import { subscriptionLifecycle, isWhole } from '@/services/subscriptions/subscription.lifecycle'
import { voiceCredits } from '@/services/entitlements/voice-credits.service'
import { findOrderRow, findSubscriptionRow, recordPaymentRow, recordRefundOnPayment, recordDisputeOnPayment, short } from '@/services/payments/payment-records'
import { fulfilOrderPayment } from '@/services/payments/order-fulfilment'
import { formatResetDate } from '@/lib/billing/limit-error'
import { scrubSecrets } from './crypto.js'
import { log } from '@/lib/logger'

const DISPUTE_EVENTS = [
  'payment.dispute.created', 'payment.dispute.under_review', 'payment.dispute.action_required',
  'payment.dispute.won', 'payment.dispute.lost', 'payment.dispute.closed',
]
const SUPPORTED_EVENTS = new Set([
  'payment.captured', 'payment.failed', 'payment.authorized',
  'order.paid',
  'subscription.activated', 'subscription.authenticated',
  'subscription.charged', 'subscription.completed', 'subscription.cancelled',
  'subscription.paused', 'subscription.resumed', 'subscription.halted', 'subscription.pending',
  'refund.processed', 'refund.created', 'refund.failed',
  ...DISPUTE_EVENTS,
])

// A subscription that has ended stays ended: a late retry of "activated" must not bring it back.
const ENDED = new Set(['completed', 'cancelled', 'expired', 'refunded', 'failed'])

// What the stored result of an event says about a subscription change: applied, or left alone and why.
const outcome = (res) => (res?.applied === false ? { applied: false, reason: res.reason || 'unchanged' } : { applied: true })

// Who paid, as Razorpay writes it on a payment: email, phone, UPI id, card details, bank references. We keep our own copy of every
// message for the audit trail, and the person is already identified on our rows by their user id, so none of this is copied across.
// (The card keeps only its network and type.)
const PERSONAL_KEYS = new Set(['email', 'contact', 'phone', 'vpa', 'ip', 'customer_email', 'customer_contact', 'acquirer_data', 'upi', 'bank_account'])
function withoutPersonalDetails(v) {
  if (Array.isArray(v)) return v.map(withoutPersonalDetails)
  if (!v || typeof v !== 'object') return v
  const out = {}
  for (const [k, val] of Object.entries(v)) {
    const key = k.toLowerCase()
    if (PERSONAL_KEYS.has(key)) { out[k] = val === null || val === undefined ? val : '[removed]'; continue }
    if (key === 'card' && val && typeof val === 'object' && !Array.isArray(val)) { out[k] = { network: val.network ?? null, type: val.type ?? null }; continue }
    out[k] = withoutPersonalDetails(val)
  }
  return out
}

function sanitizePayload(p) {
  if (!p) return p
  return scrubSecrets(withoutPersonalDetails(JSON.parse(JSON.stringify(p))))
}

export const razorpayEventHandler = {
  supports(event) { return SUPPORTED_EVENTS.has(event) },

  async handle(event, payload, { eventId } = {}) {
    if (!SUPPORTED_EVENTS.has(event)) return { ok: true, ignored: true, reason: 'unknown_event' }

    const p = payload?.payload?.payment?.entity || null
    const s = payload?.payload?.subscription?.entity || null
    const r = payload?.payload?.refund?.entity || null
    const d = payload?.payload?.dispute?.entity || null
    const isDispute = DISPUTE_EVENTS.includes(event)
    // When Razorpay wrote the message (seconds). A retry carries the original time, which is how an old copy is told from a new one.
    const eventAt = Number(payload?.created_at) > 0 ? Number(payload.created_at) : null

    // Whose is this? Only our own rows can say.
    const orderRow = p?.order_id ? await findOrderRow(p.order_id) : null
    const subId = s?.id || p?.subscription_id || null
    const subRow = subId ? await findSubscriptionRow(subId) : null
    const owner = orderRow?.userId || subRow?.userId || null
    const planCode = orderRow?.plan_code || subRow?.plan_code || null

    // Audit: every event is recorded before state changes.
    try {
      await (await repos.subscriptionLog.col()).insertOne({
        id: `evt_${eventId || payload?.id || Date.now()}_${event.replace(/\./g, '_')}`,
        subscription_id: subId, payment_id: p?.id || r?.payment_id || d?.payment_id || null, refund_id: r?.id || null, dispute_id: d?.id || null,
        userId: owner, event, payload: sanitizePayload(payload), created_at: new Date().toISOString(),
      })
    } catch {}

    // The payment row, under our identity for it. (A dispute message only ever adds to a row that already exists: it is about a
    // payment we took, and it never makes a payment appear.)
    if (p && owner && !isDispute) {
      await recordPaymentRow({ payment: p, userId: owner, planCode, orderId: orderRow?.provider_order_id, subscriptionId: subRow?.provider_subscription_id, status: p.status || event.split('.')[1] })
    } else if (p && !isDispute) {
      log.info('[billing] payment event for a payment we have no record of, not filed', { event, payment: short(p.id) })
    }

    const out = { ok: true, event }
    switch (event) {
      case 'payment.captured':
      case 'order.paid':
        // One-time payments (Trial Pass, extra voice interview). A subscription's own charges arrive as subscription.charged.
        if (p && !subId && orderRow) Object.assign(out, await fulfilOrderPayment({ payment: p, via: 'webhook' }))
        break
      case 'payment.failed':
        if (p && owner) await subscriptionLifecycle.recordPaymentFailure({ userId: owner, planCode, providerPaymentId: p.id, error: p.error_description || p.error_code || 'unknown', providerSubscriptionId: subRow?.provider_subscription_id || null })
        break
      // "authenticated" is the first payment being made, which may be only a small authorisation charge: it is recorded and
      // switches nothing on. A plan starts at "activated" / "charged", and only with the paid period Razorpay gives.
      // Every change carries the time on the message, so a retried or late copy cannot undo something newer.
      case 'subscription.authenticated':
        if (s && !(subRow && ENDED.has(subRow.status))) await subscriptionLifecycle.authenticate({ providerSubscriptionId: s.id, entity: s, eventAt })
        break
      case 'subscription.activated':
        if (s && !(subRow && ENDED.has(subRow.status))) Object.assign(out, outcome(await subscriptionLifecycle.activate({ providerSubscriptionId: s.id, entity: s, eventAt })))
        break
      case 'subscription.charged':
        if (s && !(subRow && ENDED.has(subRow.status))) Object.assign(out, outcome(await subscriptionLifecycle.renew({ providerSubscriptionId: s.id, entity: s, payment: p, eventAt })))
        break
      case 'subscription.pending':
        if (s && !(subRow && ENDED.has(subRow.status))) await subscriptionLifecycle.notePending({ providerSubscriptionId: s.id, entity: s, eventAt })
        break
      case 'subscription.completed':
        if (s) await subscriptionLifecycle.complete({ providerSubscriptionId: s.id, entity: s })
        break
      case 'subscription.cancelled':
        if (s) {
          await subscriptionLifecycle.cancel({ providerSubscriptionId: s.id, entity: s })
          // Cancelled "at the end of the cycle": the cycle has already been paid for, so the plan runs until then.
          const endsAt = Number(s.ended_at) > 0 ? Number(s.ended_at) * 1000 : 0
          if (subRow && endsAt > Date.now() + 60_000) {
            await (await repos.subscription.col()).updateOne({ provider_subscription_id: s.id }, { $set: { cancel_at_cycle_end: true, cancel_effective_at: new Date(endsAt).toISOString() } })
          }
        }
        break
      case 'subscription.paused':
        if (s && !(subRow && ENDED.has(subRow.status))) await subscriptionLifecycle.pause({ providerSubscriptionId: s.id, entity: s, eventAt })
        break
      case 'subscription.resumed':
        if (s && !(subRow && ENDED.has(subRow.status))) await subscriptionLifecycle.resume({ providerSubscriptionId: s.id, entity: s, eventAt })
        break
      case 'subscription.halted':
        if (s && !(subRow && ENDED.has(subRow.status))) await subscriptionLifecycle.halt({ providerSubscriptionId: s.id, entity: s, eventAt })
        break
      case 'refund.created':
      case 'refund.processed':
      case 'refund.failed':
        if (r?.payment_id) Object.assign(out, await this.handleRefund(event, r))
        break
      case 'payment.dispute.created':
      case 'payment.dispute.under_review':
      case 'payment.dispute.action_required':
      case 'payment.dispute.won':
      case 'payment.dispute.lost':
      case 'payment.dispute.closed':
        if (d) Object.assign(out, await this.handleDispute(event, d, { eventAt }))
        break
      default: break
    }
    return out
  },

  // Money went back to the customer, or a refund did not. Razorpay reports each refund on its own and a payment can be refunded in
  // several parts, so the payment row adds them up (recordRefundOnPayment) and what follows depends on the TOTAL:
  //   voice interview  the credit is taken back once the total is the whole price (if it is unspent; flagged for a person if not);
  //                    a refund that fails puts it back
  //   Trial Pass       withdrawn once the total is the whole price; given back (same end date) if that stops being true
  //   subscription     never cancelled; a charge paid back in whole puts a mark on it for a person to decide
  // `via: 'dispute'` is a chargeback the bank took: counted exactly like a processed refund.
  async handleRefund(event, r, { via = 'refund' } = {}) {
    const failed = event === 'refund.failed' || r.status === 'failed'
    const payRow = await recordRefundOnPayment({ id: r.id, payment_id: r.payment_id, amount: r.amount, status: failed ? 'failed' : (r.status || null), via })
    const total = payRow ? (payRow.refund_total || 0) : (failed ? 0 : r.amount)
    const grant = await voiceCredits.findGrantByPayment(r.payment_id)
    const paid = Number.isFinite(payRow?.amount_paise) ? payRow.amount_paise : grant?.meta?.amount_paise
    if (grant) {
      if (failed) {
        await voiceCredits.unrevokeForRefund(grant.userId, { paymentId: r.payment_id, refundId: r.id })
        // The failed refund may only have helped to add up to the whole price: if what is left is no longer the whole price, the
        // credit that another refund took back goes back too.
        if (!isWhole(total, paid)) {
          for (const rv of await voiceCredits.findRevokesByPayment(r.payment_id)) {
            if (rv.refund_id !== String(r.id || 'unknown')) await voiceCredits.unrevokeForRefund(grant.userId, { paymentId: r.payment_id, refundId: rv.refund_id })
          }
        }
        return { refund: 'credit_restored' }
      }
      const res = await voiceCredits.revokeForRefund(grant.userId, { paymentId: r.payment_id, refundId: r.id, refundedPaise: total })
      return { refund: res.revoked ? 'credit_revoked' : res.flagged ? 'flagged' : res.reason || 'unchanged' }
    }
    const providerSubscriptionId = payRow?.provider_subscription_id || null
    if (failed) {
      const res = await subscriptionLifecycle.refundReversed({ providerPaymentId: r.payment_id, refundedPaise: total, paidPaise: paid, providerSubscriptionId })
      return { refund: res.reversed ? 'reversed' : 'failed_noted' }
    }
    await subscriptionLifecycle.refunded({ providerPaymentId: r.payment_id, refundedPaise: total, paidPaise: paid, providerSubscriptionId, via })
    return { refund: 'recorded' }
  },

  // A customer's bank has questioned a payment (a chargeback). Razorpay's statuses: open / under_review (we have until `respond_by`
  // to answer), then won (the money stays), lost (the bank takes it) or closed. While it is open nothing is taken away: the payment is
  // marked for a person, and the error line in the log is how that person finds out. A LOST dispute is a refund nobody agreed to, so
  // it goes through the same accounting as one; a dispute that is later WON undoes that. "Closed" is not a verdict and moves no money.
  async handleDispute(event, d, { eventAt = null } = {}) {
    const res = await recordDisputeOnPayment({ dispute: d, event, eventAt })
    if (!res) {
      log.info('[billing] dispute for a payment we have no record of, ignored', { event, payment: short(d.payment_id) })
      return { dispute: 'ignored' }
    }
    if (!res.applied) return { dispute: 'stale' }
    const row = res.row
    const status = row.dispute_status
    const money = Number.isInteger(d.amount_deducted) && d.amount_deducted > 0 ? d.amount_deducted : d.amount
    const counted = (row.refunds || []).some((x) => x.id === d.id && x.status !== 'failed')
    if (status === 'lost') {
      const out = await this.handleRefund('refund.processed', { id: d.id, payment_id: d.payment_id, amount: money, status: 'processed' }, { via: 'dispute' })
      log.error('[billing] a chargeback was lost: the bank has taken the money back, and a person should look at the payment', { payment: short(d.payment_id), dispute: short(d.id), amount_paise: money, plan: row.plan_code || null })
      return { dispute: 'lost', ...out }
    }
    if (status === 'won') {
      const out = counted ? await this.handleRefund('refund.failed', { id: d.id, payment_id: d.payment_id, amount: money, status: 'failed' }, { via: 'dispute' }) : {}
      log.info('[billing] a chargeback was won', { payment: short(d.payment_id), dispute: short(d.id), reversed: counted })
      return { dispute: 'won', ...out }
    }
    if (status === 'closed') return { dispute: 'closed' }
    log.error('[billing] a customer has disputed a payment (a chargeback); a person has to answer it before the deadline', {
      payment: short(d.payment_id), dispute: short(d.id), status, amount_paise: row.dispute_amount ?? null, plan: row.plan_code || null,
      respond_by: row.dispute_respond_by ? formatResetDate(row.dispute_respond_by) : null,
    })
    return { dispute: 'flagged' }
  },
}
