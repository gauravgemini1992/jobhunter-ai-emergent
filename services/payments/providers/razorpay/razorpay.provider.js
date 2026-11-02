// RazorpayPaymentProvider — implements the abstract PaymentProvider contract.
// Business layer never imports from this file; use getPaymentProvider() from
// services/payments/provider.interface.js so we can swap providers via env.
import { PaymentProvider } from '@/services/payments/provider.interface'
import { getRazorpayClient } from './client.js'
import { verifyPaymentSignature, verifySubscriptionSignature, verifyWebhookSignature, scrubSecrets } from './crypto.js'
import { ensureRazorpayPlan } from './plan-ensure.js'
import { repos } from '@/repositories'
import { getPlanByCode } from '@/services/entitlements/plan.registry'

function shortReceipt(userId, prefix = 'pay') {
  // Razorpay caps receipts at 40 chars. Keep it compact & unique.
  const uid = String(userId || 'anon').slice(-8)
  return `${prefix}_${uid}_${Date.now().toString(36)}`.slice(0, 40)
}

function fail(code, message, cause) { return Object.assign(new Error(message), { code, ...(cause ? { cause } : {}) }) }

export class RazorpayPaymentProvider extends PaymentProvider {
  // `client` is only for tests: a stand-in for the Razorpay SDK. In the app the SDK client comes from the environment.
  constructor({ client } = {}) { super(); this._client = client || null }

  get name() { return 'razorpay' }

  get rzp() { return this._client || getRazorpayClient() }

  // -------- ORDERS (one-time payments) --------
  async createOrder({ userId, planCode, amountPaise, currency = 'INR', metadata = {} }) {
    if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw fail('INVALID_AMOUNT', 'Invalid amount')
    if (currency !== 'INR') throw fail('INVALID_CURRENCY', 'Only INR is enabled')
    const order = await this.rzp.orders.create({
      amount: amountPaise,
      currency,
      receipt: shortReceipt(userId, 'ord'),
      notes: { userId: String(userId), planCode: String(planCode || ''), ...scrubSecrets(metadata) },
    })
    // Persist an immutable payment row in 'created' state. It is the record of WHO ordered WHAT for how much: the webhook and
    // the verify step trust this row, never the notes that travel through the browser. If it cannot be written the order is
    // useless to us, so the checkout fails instead of carrying on without it.
    const now = new Date().toISOString()
    try {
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
      })
    } catch (e) {
      throw fail('ORDER_NOT_RECORDED', 'Could not record the order. Nothing was charged; please try again.', e)
    }
    return { id: order.id, amount: order.amount, currency: order.currency, receipt: order.receipt, status: order.status, kind: 'order' }
  }

  // -------- SUBSCRIPTIONS (recurring) --------
  async createSubscription({ userId, planCode, metadata = {}, quantity = 1, addons = [] }) {
    if (!planCode) throw fail('PLAN_REQUIRED', 'planCode required')
    const plan = await getPlanByCode(planCode)
    if (!plan) throw fail('UNKNOWN_PLAN', `Unknown plan: ${planCode}`)
    if (!plan.duration_days) throw fail('PLAN_NOT_RECURRING', `Plan ${planCode} is not a subscription plan`)

    // The Razorpay plan for this price: made on the first checkout, re-made when the price changed (see plan-ensure.js).
    const ensured = await ensureRazorpayPlan(planCode, { provider: this })
    const razorpayPlanId = ensured.razorpay_plan_id

    // total_count = how many billing cycles the subscription runs before ending.
    // For monthly plans we set 120 (10y), yearly 10 — comfortably long, admin
    // can override via plan.total_count.
    const totalCount = plan.total_count || (plan.duration_days >= 300 ? 10 : 120)

    const sub = await this.rzp.subscriptions.create({
      plan_id: razorpayPlanId,
      total_count: totalCount,
      quantity: Number.isInteger(quantity) && quantity > 0 ? quantity : 1,
      customer_notify: 1,
      addons: Array.isArray(addons) ? addons : [],
      notes: { userId: String(userId), planCode, ...scrubSecrets(metadata) },
    })

    // Persist a subscription row in 'pending' state; webhook will activate it. Without the row the webhook has nothing to
    // activate, so a failed write fails the checkout (nothing has been charged at this point).
    const now = new Date().toISOString()
    try {
      await (await repos.subscription.col()).insertOne({
        id: `sub_${sub.id}`,
        userId,
        provider: 'razorpay',
        plan_code: planCode,
        provider_subscription_id: sub.id,
        provider_plan_id: razorpayPlanId,
        status: sub.status || 'created',
        short_url: sub.short_url || null,
        quantity,
        total_count: totalCount,
        cancel_at_cycle_end: false,
        current_start: sub.current_start ? new Date(sub.current_start * 1000).toISOString() : null,
        current_end: sub.current_end ? new Date(sub.current_end * 1000).toISOString() : null,
        metadata: scrubSecrets(metadata),
        created_at: now,
        updated_at: now,
      })
    } catch (e) {
      throw fail('SUBSCRIPTION_NOT_RECORDED', 'Could not record the subscription. Nothing was charged; please try again.', e)
    }
    // subscription_logs row for lifecycle audit
    await (await repos.subscriptionLog.col()).insertOne({
      id: `sublog_${Date.now()}_${sub.id}`, subscription_id: sub.id, userId,
      event: 'subscription.created', from_status: null, to_status: sub.status || 'created', created_at: now,
    }).catch(() => {})

    return { id: sub.id, status: sub.status, short_url: sub.short_url, plan_id: razorpayPlanId, kind: 'subscription' }
  }

  // -------- VERIFY (browser callback) --------
  // An order payment is signed over "order_id|payment_id". A subscription payment is signed over "payment_id|subscription_id"
  // (the other way round, per Razorpay's subscription docs); the earlier order is accepted too, so a payment is never rejected
  // over the ordering. Both need the key secret, which only we and Razorpay have.
  async verifyPayment({ orderId, subscriptionId, paymentId, signature }) {
    if (subscriptionId) return { valid: verifySubscriptionSignature(subscriptionId, paymentId, signature), subscriptionId, paymentId }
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
    const r = await this.rzp.subscriptions.cancel(providerSubscriptionId, { cancel_at_cycle_end: cancel_at_cycle_end ? 1 : 0 })
    return { id: r.id, status: r.status, ended_at: r.ended_at || null }
  }

  async refund({ providerPaymentId, amountPaise, reason }) {
    const opts = { speed: 'normal', notes: { reason: String(reason || 'requested') } }
    if (Number.isInteger(amountPaise) && amountPaise > 0) opts.amount = amountPaise
    const r = await this.rzp.payments.refund(providerPaymentId, opts)
    return { id: r.id, status: r.status, amount: r.amount, payment_id: r.payment_id }
  }

  async getPayment(providerPaymentId) {
    return await this.rzp.payments.fetch(providerPaymentId)
  }

  async getSubscription(providerSubscriptionId) {
    return await this.rzp.subscriptions.fetch(providerSubscriptionId)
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

  // -------- PLANS (see plan-ensure.js for when these are called) --------
  async fetchPlan(razorpayPlanId) {
    return await this.rzp.plans.fetch(razorpayPlanId)
  }

  async createPlan({ planCode, period, interval = 1, amountPaise, currency = 'INR', name, notes = {} }) {
    const plan = await this.rzp.plans.create({
      period,           // 'monthly' | 'yearly' | 'daily' | 'weekly'
      interval,
      item: { name: name || planCode, amount: amountPaise, currency, description: `Not Cooked Jobs - ${name || planCode}` },
      notes: { planCode, ...scrubSecrets(notes) },
    })
    return plan
  }
}
