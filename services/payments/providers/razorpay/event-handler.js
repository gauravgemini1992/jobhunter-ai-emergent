// Razorpay webhook → subscription lifecycle bridge.
// Runs INSIDE the webhook route after signature verification + idempotency
// check. Never trust anything from the payload without also checking DB state.
import { repos } from '@/repositories'
import { subscriptionLifecycle } from '@/services/subscriptions/subscription.lifecycle'
import { scrubSecrets } from './crypto.js'

const SUPPORTED_EVENTS = new Set([
  'payment.captured', 'payment.failed', 'payment.authorized',
  'order.paid',
  'subscription.activated', 'subscription.authenticated',
  'subscription.charged', 'subscription.completed', 'subscription.cancelled',
  'subscription.paused', 'subscription.resumed', 'subscription.halted', 'subscription.pending',
  'refund.processed', 'refund.created', 'refund.failed',
])

function sanitizePayload(p) {
  if (!p) return p
  return scrubSecrets(JSON.parse(JSON.stringify(p)))
}

async function upsertPayment({ providerPaymentId, providerOrderId, providerSubscriptionId, status, entity, refund_status }) {
  if (!providerPaymentId) return
  const now = new Date().toISOString()
  const patch = {
    provider: 'razorpay',
    updated_at: now,
  }
  if (status) patch.status = status
  if (providerOrderId) patch.provider_order_id = providerOrderId
  if (providerSubscriptionId) patch.provider_subscription_id = providerSubscriptionId
  if (entity?.method) patch.method = entity.method
  if (entity?.amount) patch.amount_paise = entity.amount
  if (entity?.currency) patch.currency = entity.currency
  if (entity?.email) patch.email = entity.email
  if (entity?.contact) patch.contact = String(entity.contact).slice(-4).padStart(entity.contact.length, '*')
  if (entity?.notes?.userId) patch.userId = entity.notes.userId
  if (entity?.notes?.planCode) patch.plan_code = entity.notes.planCode
  if (entity?.error_code) patch.failure_reason = entity.error_code
  if (entity?.error_description) patch.failure_description = entity.error_description
  if (refund_status) patch.refund_status = refund_status

  const col = await repos.payment.col()
  await col.updateOne(
    { provider_payment_id: providerPaymentId },
    { $set: patch, $setOnInsert: { id: `pay_${providerPaymentId}`, provider_payment_id: providerPaymentId, created_at: now } },
    { upsert: true }
  )
}

export const razorpayEventHandler = {
  supports(event) { return SUPPORTED_EVENTS.has(event) },

  async handle(event, payload) {
    if (!SUPPORTED_EVENTS.has(event)) return { ok: true, ignored: true, reason: 'unknown_event' }

    const p = payload?.payload?.payment?.entity || null
    const s = payload?.payload?.subscription?.entity || null
    const r = payload?.payload?.refund?.entity || null

    // Idempotency + audit — record every event before mutating state.
    const eventLogId = `evt_${payload.id || Date.now()}_${event.replace(/\./g, '_')}`
    try {
      await (await repos.subscriptionLog.col()).insertOne({
        id: eventLogId, subscription_id: s?.id || null, payment_id: p?.id || null, refund_id: r?.id || null,
        userId: s?.notes?.userId || p?.notes?.userId || null, event,
        payload: sanitizePayload(payload), created_at: new Date().toISOString(),
      })
    } catch {}

    // Persist payment/order rows first.
    if (p) await upsertPayment({ providerPaymentId: p.id, providerOrderId: p.order_id, providerSubscriptionId: p.subscription_id, status: p.status || event.split('.')[1], entity: p })
    if (r) await upsertPayment({ providerPaymentId: r.payment_id, refund_status: r.status, entity: { amount: r.amount, currency: r.currency, notes: r.notes || {} } })

    // Route to lifecycle manager for subscription state changes.
    switch (event) {
      case 'payment.captured':
      case 'order.paid':
        // One-time payment path (Trial Pass etc.) — activate one-time entitlement.
        if (p && !p.subscription_id && p.notes?.planCode) {
          await subscriptionLifecycle.activateOneTime({ userId: p.notes.userId, planCode: p.notes.planCode, providerPaymentId: p.id, amountPaise: p.amount, providerOrderId: p.order_id, meta: sanitizePayload(payload) })
        }
        break
      case 'payment.failed':
        if (p?.notes?.userId) await subscriptionLifecycle.recordPaymentFailure({ userId: p.notes.userId, planCode: p.notes.planCode, providerPaymentId: p.id, error: p.error_description || p.error_code || 'unknown', providerSubscriptionId: p.subscription_id || null })
        break
      case 'subscription.activated':
      case 'subscription.authenticated':
        if (s) await subscriptionLifecycle.activate({ providerSubscriptionId: s.id, entity: s })
        break
      case 'subscription.charged':
        if (s) await subscriptionLifecycle.renew({ providerSubscriptionId: s.id, entity: s, payment: p })
        break
      case 'subscription.completed':
        if (s) await subscriptionLifecycle.complete({ providerSubscriptionId: s.id, entity: s })
        break
      case 'subscription.cancelled':
        if (s) await subscriptionLifecycle.cancel({ providerSubscriptionId: s.id, entity: s })
        break
      case 'subscription.paused':
        if (s) await subscriptionLifecycle.pause({ providerSubscriptionId: s.id, entity: s })
        break
      case 'subscription.resumed':
        if (s) await subscriptionLifecycle.resume({ providerSubscriptionId: s.id, entity: s })
        break
      case 'subscription.halted':
        if (s) await subscriptionLifecycle.halt({ providerSubscriptionId: s.id, entity: s })
        break
      case 'refund.processed':
      case 'refund.created':
        if (r) await subscriptionLifecycle.refunded({ providerPaymentId: r.payment_id, amount: r.amount, status: r.status, providerSubscriptionId: p?.subscription_id || null })
        break
      default: break
    }
    return { ok: true, event }
  },
}
