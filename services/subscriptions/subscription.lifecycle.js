// Subscription lifecycle manager — the ONLY code allowed to mutate
// subscription status in response to payment events. Provider-agnostic:
// Stripe or Cashfree can call the same methods later.
import { repos } from '@/repositories'
import { getPlanByCode } from '@/services/entitlements/plan.registry'

const FINAL_STATES = new Set(['completed', 'cancelled', 'expired', 'refunded', 'failed'])

function ts(s) { return s ? new Date(s * 1000).toISOString() : null }

async function log(subId, userId, event, from_status, to_status, meta = {}) {
  const now = new Date().toISOString()
  try {
    await (await repos.subscriptionLog.col()).insertOne({
      id: `sublog_${Date.now()}_${event}_${Math.random().toString(36).slice(2, 6)}`,
      subscription_id: subId, userId, event, from_status, to_status, meta, created_at: now,
    })
  } catch {}
  try {
    await (await repos.auditLog.col()).insertOne({
      id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      event: `subscription.${event}`, userId, subscription_id: subId, from_status, to_status, created_at: now,
    })
  } catch {}
}

async function _findSubByProviderId(providerSubscriptionId) {
  const col = await repos.subscription.col()
  return col.findOne({ provider_subscription_id: providerSubscriptionId })
}

async function _applyPatch(providerSubscriptionId, patch, event, meta = {}) {
  const now = new Date().toISOString()
  const col = await repos.subscription.col()
  const before = await col.findOne({ provider_subscription_id: providerSubscriptionId })
  const from_status = before?.status || null
  await col.updateOne({ provider_subscription_id: providerSubscriptionId }, { $set: { ...patch, updated_at: now } })
  const to_status = patch.status || from_status
  if (before) await log(before.id, before.userId, event, from_status, to_status, meta)
  return { before, to_status }
}

export const subscriptionLifecycle = {
  // Called by webhook for one-off Trial Pass (₹20 / 7d) purchases.
  async activateOneTime({ userId, planCode, providerPaymentId, providerOrderId, amountPaise, meta }) {
    if (!userId || !planCode) return { ok: false, reason: 'missing_user_or_plan' }
    const plan = await getPlanByCode(planCode)
    if (!plan) return { ok: false, reason: 'unknown_plan' }
    const now = new Date()
    const durationDays = plan.duration_days || 7
    const ends = new Date(now.getTime() + durationDays * 24 * 3600 * 1000)
    const doc = {
      id: `subot_${providerOrderId || providerPaymentId}`,
      userId, provider: 'razorpay', plan_code: planCode,
      provider_payment_id: providerPaymentId, provider_order_id: providerOrderId || null,
      provider_subscription_id: null, // one-time — no subscription id
      status: 'active', kind: 'one_time',
      current_start: now.toISOString(), current_end: ends.toISOString(),
      amount_paise: amountPaise || plan.price_paise || 0,
      created_at: now.toISOString(), updated_at: now.toISOString(),
    }
    const col = await repos.subscription.col()
    // Idempotent: prefer provider_payment_id as the natural unique key here.
    await col.updateOne({ provider_payment_id: providerPaymentId }, { $set: doc, $setOnInsert: { first_seen_at: now.toISOString() } }, { upsert: true })
    await log(doc.id, userId, 'one_time.activated', null, 'active', { providerPaymentId, planCode, durationDays })
    return { ok: true, ends_at: ends.toISOString() }
  },

  async activate({ providerSubscriptionId, entity }) {
    const patch = {
      status: 'active',
      current_start: ts(entity.current_start), current_end: ts(entity.current_end),
      quantity: entity.quantity, remaining_count: entity.remaining_count,
    }
    return _applyPatch(providerSubscriptionId, patch, 'activated', { charge_at: entity.charge_at, end_at: entity.end_at })
  },

  async renew({ providerSubscriptionId, entity, payment }) {
    const patch = {
      status: entity.status || 'active',
      current_start: ts(entity.current_start), current_end: ts(entity.current_end),
      remaining_count: entity.remaining_count,
      last_payment_id: payment?.id || null,
    }
    return _applyPatch(providerSubscriptionId, patch, 'renewed', { last_payment_id: payment?.id })
  },

  async complete({ providerSubscriptionId, entity }) {
    return _applyPatch(providerSubscriptionId, { status: 'completed', current_end: ts(entity.current_end) }, 'completed')
  },

  async cancel({ providerSubscriptionId, entity }) {
    return _applyPatch(providerSubscriptionId, { status: 'cancelled', ended_at: new Date().toISOString() }, 'cancelled', { ended_at: entity?.ended_at })
  },

  async pause({ providerSubscriptionId, entity }) {
    return _applyPatch(providerSubscriptionId, { status: 'paused', paused_at: new Date().toISOString() }, 'paused')
  },

  async resume({ providerSubscriptionId, entity }) {
    return _applyPatch(providerSubscriptionId, { status: 'active', resumed_at: new Date().toISOString() }, 'resumed')
  },

  async halt({ providerSubscriptionId, entity }) {
    return _applyPatch(providerSubscriptionId, { status: 'halted', halted_at: new Date().toISOString() }, 'halted')
  },

  async recordPaymentFailure({ userId, planCode, providerPaymentId, error, providerSubscriptionId }) {
    const now = new Date().toISOString()
    try {
      await (await repos.subscriptionLog.col()).insertOne({
        id: `sublog_${Date.now()}_pay_fail`, subscription_id: providerSubscriptionId || null,
        payment_id: providerPaymentId, userId, event: 'payment.failed', to_status: null, meta: { planCode, error }, created_at: now,
      })
    } catch {}
    if (providerSubscriptionId) {
      const sub = await _findSubByProviderId(providerSubscriptionId)
      if (sub && !FINAL_STATES.has(sub.status)) await _applyPatch(providerSubscriptionId, { last_error: error, last_failure_at: now }, 'payment_failed', { error })
    }
    return { ok: true }
  },

  async refunded({ providerPaymentId, amount, status, providerSubscriptionId }) {
    const now = new Date().toISOString()
    try { await (await repos.payment.col()).updateOne({ provider_payment_id: providerPaymentId }, { $set: { refund_status: status, refund_amount: amount, updated_at: now } }) } catch {}
    if (providerSubscriptionId) {
      // For a full refund of a subscription payment we do NOT auto-cancel;
      // the merchant is expected to cancel via cancel().
      const sub = await _findSubByProviderId(providerSubscriptionId)
      if (sub) await log(sub.id, sub.userId, 'refunded', sub.status, sub.status, { providerPaymentId, amount, status })
    } else {
      // One-time: revoke access immediately for a full refund.
      try {
        const col = await repos.subscription.col()
        const before = await col.findOne({ provider_payment_id: providerPaymentId, kind: 'one_time' })
        if (before && before.status === 'active') {
          await col.updateOne({ _id: before._id }, { $set: { status: 'refunded', ended_at: now, updated_at: now } })
          await log(before.id, before.userId, 'refunded', 'active', 'refunded', { providerPaymentId, amount })
        }
      } catch {}
    }
    return { ok: true }
  },
}
