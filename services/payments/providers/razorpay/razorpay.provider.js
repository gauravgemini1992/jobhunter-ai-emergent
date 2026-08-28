// RazorpayPaymentProvider — implements the abstract PaymentProvider contract.
// Business layer never imports from this file; use getPaymentProvider() from
// services/payments/provider.interface.js so we can swap providers via env.
import { PaymentProvider } from '@/services/payments/provider.interface'
import { getRazorpayClient } from './client.js'
import { verifyPaymentSignature, verifyWebhookSignature, scrubSecrets } from './crypto.js'
import { repos } from '@/repositories'
import { getPlanByCode } from '@/services/entitlements/plan.registry'

function shortReceipt(userId, prefix = 'pay') {
  // Razorpay caps receipts at 40 chars. Keep it compact & unique.
  const uid = String(userId || 'anon').slice(-8)
  return `${prefix}_${uid}_${Date.now().toString(36)}`.slice(0, 40)
}

export class RazorpayPaymentProvider extends PaymentProvider {
  get name() { return 'razorpay' }

  // -------- ORDERS (one-time payments) --------
  async createOrder({ userId, planCode, amountPaise, currency = 'INR', metadata = {} }) {
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) { const e = new Error('Invalid amount'); e.code = 'INVALID_AMOUNT'; throw e }
    if (currency !== 'INR') { const e = new Error('Only INR is enabled'); e.code = 'INVALID_CURRENCY'; throw e }
    const rzp = getRazorpayClient()
    const order = await rzp.orders.create({
      amount: amountPaise,
      currency,
      receipt: shortReceipt(userId, 'ord'),
      notes: { userId: String(userId), planCode: String(planCode || ''), ...scrubSecrets(metadata) },
    })
    // Persist an immutable payment row in 'created' state so we can reconcile if
    // the webhook is delayed. Uses UUID id, provider_order_id for cross-ref.
    const now = new Date().toISOString()
    await (await repos.payment.col()).insertOne({
      id: `pay_${order.id}`,
      userId,
      provider: 'razorpay',
      kind: 'order',
      plan_code: planCode || null,
      provider_order_id: order.id,
      amount_paise: amountPaise,
      currency,
      status: 'created',
      method: null,
      metadata: scrubSecrets(metadata),
      created_at: now,
      updated_at: now,
    }).catch(() => {})
    return { id: order.id, amount: order.amount, currency: order.currency, receipt: order.receipt, status: order.status, kind: 'order' }
  }

  // -------- SUBSCRIPTIONS (recurring) --------
  async createSubscription({ userId, planCode, metadata = {}, quantity = 1, addons = [] }) {
    if (!planCode) { const e = new Error('planCode required'); e.code = 'PLAN_REQUIRED'; throw e }
    const plan = await getPlanByCode(planCode)
    if (!plan) { const e = new Error(`Unknown plan: ${planCode}`); e.code = 'UNKNOWN_PLAN'; throw e }
    if (!plan.razorpay_plan_id) { const e = new Error(`Plan ${planCode} has no razorpay_plan_id — run POST /api/admin/razorpay/sync-plans first`); e.code = 'RZP_PLAN_NOT_SYNCED'; throw e }
    if (!plan.duration_days) { const e = new Error(`Plan ${planCode} is not a subscription plan`); e.code = 'PLAN_NOT_RECURRING'; throw e }

    // total_count = how many billing cycles the subscription runs before ending.
    // For monthly plans we set 120 (10y), yearly 10 — comfortably long, admin
    // can override via plan.total_count.
    const totalCount = plan.total_count || (plan.duration_days >= 300 ? 10 : 120)

    const rzp = getRazorpayClient()
    const sub = await rzp.subscriptions.create({
      plan_id: plan.razorpay_plan_id,
      total_count: totalCount,
      quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : 1,
      customer_notify: 1,
      addons: Array.isArray(addons) ? addons : [],
      notes: { userId: String(userId), planCode, ...scrubSecrets(metadata) },
    })

    // Persist a subscription row in 'pending' state; webhook will activate it.
    const now = new Date().toISOString()
    await (await repos.subscription.col()).insertOne({
      id: `sub_${sub.id}`,
      userId,
      provider: 'razorpay',
      plan_code: planCode,
      provider_subscription_id: sub.id,
      provider_plan_id: plan.razorpay_plan_id,
      status: sub.status || 'created',
      short_url: sub.short_url || null,
      quantity,
      total_count: totalCount,
      current_start: sub.current_start ? new Date(sub.current_start * 1000).toISOString() : null,
      current_end: sub.current_end ? new Date(sub.current_end * 1000).toISOString() : null,
      metadata: scrubSecrets(metadata),
      created_at: now,
      updated_at: now,
    }).catch(() => {})
    // subscription_logs row for lifecycle audit
    await (await repos.subscriptionLog.col()).insertOne({
      id: `sublog_${Date.now()}_${sub.id}`, subscription_id: sub.id, userId,
      event: 'subscription.created', from_status: null, to_status: sub.status || 'created', created_at: now,
    }).catch(() => {})

    return { id: sub.id, status: sub.status, short_url: sub.short_url, plan_id: plan.razorpay_plan_id, kind: 'subscription' }
  }

  // -------- VERIFY (browser callback) --------
  async verifyPayment({ orderId, paymentId, signature }) {
    // orderId may be an order id OR a subscription id (Razorpay uses same shape).
    const valid = verifyPaymentSignature(orderId, paymentId, signature)
    return { valid, orderId, paymentId }
  }

  // -------- VERIFY WEBHOOK (server-to-server) --------
  async verifyWebhook({ headers, rawBody }) {
    const sig = (typeof headers?.get === 'function' ? headers.get('x-razorpay-signature') : headers?.['x-razorpay-signature']) || ''
    const valid = verifyWebhookSignature(rawBody, sig)
    if (!valid) return { valid: false, event: null, id: null, reason: 'invalid_signature' }
    let payload = null
    try { payload = JSON.parse(rawBody.toString ? rawBody.toString('utf8') : rawBody) } catch (e) { return { valid: false, event: null, id: null, reason: 'invalid_json' } }
    return { valid: true, event: payload.event, id: payload?.payload?.payment?.entity?.id || payload?.payload?.subscription?.entity?.id || payload?.id, payload }
  }

  // -------- LIFECYCLE OPS --------
  async cancelSubscription({ providerSubscriptionId, cancel_at_cycle_end = false }) {
    const rzp = getRazorpayClient()
    const r = await rzp.subscriptions.cancel(providerSubscriptionId, { cancel_at_cycle_end: cancel_at_cycle_end ? 1 : 0 })
    return { id: r.id, status: r.status, ended_at: r.ended_at || null }
  }

  async refund({ providerPaymentId, amountPaise, reason }) {
    const rzp = getRazorpayClient()
    const opts = { speed: 'normal', notes: { reason: String(reason || 'requested') } }
    if (Number.isInteger(amountPaise) && amountPaise > 0) opts.amount = amountPaise
    const r = await rzp.payments.refund(providerPaymentId, opts)
    return { id: r.id, status: r.status, amount: r.amount, payment_id: r.payment_id }
  }

  async getPayment(providerPaymentId) {
    const rzp = getRazorpayClient()
    return await rzp.payments.fetch(providerPaymentId)
  }

  async getSubscription(providerSubscriptionId) {
    const rzp = getRazorpayClient()
    return await rzp.subscriptions.fetch(providerSubscriptionId)
  }

  async syncSubscriptionStatus(providerSubscriptionId) {
    const remote = await this.getSubscription(providerSubscriptionId)
    const now = new Date().toISOString()
    const patch = {
      status: remote.status,
      current_start: remote.current_start ? new Date(remote.current_start * 1000).toISOString() : null,
      current_end:   remote.current_end   ? new Date(remote.current_end * 1000).toISOString()   : null,
      remaining_count: remote.remaining_count ?? null,
      updated_at: now,
    }
    await (await repos.subscription.col()).updateOne({ provider_subscription_id: providerSubscriptionId }, { $set: patch })
    return remote
  }

  // -------- PLAN CREATION (used by sync-plans admin op) --------
  async createPlan({ planCode, period, interval = 1, amountPaise, currency = 'INR', name, notes = {} }) {
    const rzp = getRazorpayClient()
    const plan = await rzp.plans.create({
      period,           // 'monthly' | 'yearly' | 'daily' | 'weekly'
      interval,
      item: { name: name || planCode, amount: amountPaise, currency, description: `JobHunter AI — ${planCode}` },
      notes: { planCode, ...scrubSecrets(notes) },
    })
    return plan
  }
}
