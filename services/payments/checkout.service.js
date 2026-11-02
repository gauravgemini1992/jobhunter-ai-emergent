// Checkout, in two steps.
//
//   startCheckout(userId, { planCode })   Makes the Razorpay order (any plan sold as a pass, the extra voice interview) or the
//                                         subscription (the paid plans, only in the "subscriptions" billing mode) and returns what
//                                         Razorpay Checkout needs to open. The price is the catalog's; the browser sends a plan code
//                                         and nothing else that matters.
//   verifyCheckout(userId, body)          The browser's "payment done" callback. It proves the callback is genuine (HMAC with
//                                         the key secret), that the order / subscription is the caller's own, asks Razorpay what
//                                         really happened, and does the same thing the webhook would do. Whichever of verify and
//                                         the webhook gets there first wins; the other finds the work already done.
//
// Both can be handed a `provider` (tests pass one built on a stand-in for the Razorpay SDK).
import { repos } from '@/repositories'
import { getPlanByCode } from '@/services/entitlements/plan.registry'
import { VOICE_PACK, PLAN_CATALOG_VERSION, MAX_PASS_AHEAD_DAYS, catalogPlan } from '@/services/entitlements/plan.catalog'
import { BUSINESS } from '@/packages/seo/business'
import { AI_FAIR_USAGE_CODE } from '@/services/entitlements/feature.registry'
import { nextResetIso } from '@/services/entitlements/atomic-usage'
import { usageService } from '@/services/usage/usage.service'
import { subscriptionLifecycle } from '@/services/subscriptions/subscription.lifecycle'
import { getPaymentProvider, paymentsEnabled } from './provider.factory.js'
import { isRecurring } from './providers/razorpay/plan-ensure.js'
import { createVoicePackOrder } from './voice-pack.service.js'
import { fulfilOrderPayment } from './order-fulfilment.js'
import { passKind } from './pass.service.js'
import { findOrderRow, findSubscriptionRow, recordPaymentRow, short } from './payment-records.js'
import { PaymentError, toPaymentError } from './payment-errors.js'
import { formatResetDate, formatPassEndDate } from '@/lib/billing/limit-error'
import { log } from '@/lib/logger'

const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 80

// ------------------------------------------------------------------ what blocks a purchase

const ENDED = new Set(['completed', 'cancelled', 'expired', 'refunded', 'failed'])

// Plans the person holds right now: a renewing subscription that is running (or paused), a subscription they cancelled but have
// paid up for, or a Trial Pass that has not run out. (One whose first payment has been made but not yet confirmed is not a plan
// yet; openAttempt() below deals with that case.)
async function currentPlans(userId) {
  const col = await repos.subscription.col()
  const rows = await col.find({ userId, status: { $in: ['active', 'trial', 'paused', 'cancelled'] } }).limit(50).toArray()
  const now = Date.now()
  return rows.filter((r) => {
    const end = Date.parse(r.current_end || '')
    if (r.status === 'cancelled') return r.cancel_at_cycle_end === true && Number.isFinite(end) && end > now
    if (r.kind === 'one_time') return Number.isFinite(end) && end > now
    return !!r.provider_subscription_id
  }).map((r) => ({ ...r, recurring: !!r.provider_subscription_id && r.kind !== 'one_time' }))
}

// How far ahead a plan can already be paid for when someone adds more of it (MAX_PASS_AHEAD_DAYS in the catalog: a little over
// thirteen months). Adding time is allowed, but not without end: a slip of the finger should not park years of a plan.
const DAY = 86400e3

const blockedMessage = (code, message, r, name) => new PaymentError(code, { message, extra: { current_plan: { code: r.plan_code, name }, ends_at: r.current_end || null } })

async function assertCanBuy(userId, plan) {
  const held = await currentPlans(userId)

  // A Trial Pass is for someone with no plan: anything they hold already makes it pointless.
  if (plan.trial) {
    if (!held.length) return
    const r = held.find((x) => x.status === 'cancelled') || held[0]
    const name = (await getPlanByCode(r.plan_code))?.name || 'a plan'
    const when = formatResetDate(r.current_end)
    const message = r.status === 'cancelled' && when ? `Your ${name} runs until ${when}. You can start a new plan after that.` : `You already have ${name}, so a Trial Pass would add nothing.`
    throw blockedMessage('ALREADY_SUBSCRIBED', message, r, name)
  }

  // A paid plan. A plan that renews, and one still running that was bought for its period, are different cases.
  const renewing = held.filter((r) => r.recurring)
  if (renewing.length) {
    const r = renewing.find((x) => x.status === 'cancelled') || renewing[0]
    const name = (await getPlanByCode(r.plan_code))?.name || 'a plan'
    const when = formatResetDate(r.current_end)
    const message = r.status === 'cancelled' && when
      ? `Your ${name} runs until ${when}. You can start a new plan after that.`
      : `You already have ${name}. To switch plans, cancel the renewal in Settings, then Billing, and start the new plan when this one ends.`
    throw blockedMessage('ALREADY_SUBSCRIBED', message, r, name)
  }
  if (isRecurring(plan)) return // a renewing plan is not blocked by a pass that is still running (the better plan counts while both run)

  // Sold as a pass. A Trial Pass does not get in the way (the paid plan starts at once and the better plan counts); another paid plan does.
  const paidPasses = []
  for (const r of held) {
    const p = await getPlanByCode(r.plan_code)
    if (p && !p.trial) paidPasses.push({ r, p })
  }
  if (!paidPasses.length) return
  const furthest = (list) => list.reduce((a, b) => (Date.parse(b.r.current_end) > Date.parse(a.r.current_end) ? b : a))
  const same = paidPasses.filter((x) => x.r.plan_code === plan.code)
  const other = paidPasses.filter((x) => x.r.plan_code !== plan.code)
  if (other.length) {
    const { r, p } = furthest(other)
    const when = formatPassEndDate(r.current_end)
    throw blockedMessage('ALREADY_SUBSCRIBED', `You already have ${p.name}${when ? ` until ${when}` : ''}. A different plan can be bought once it ends. To switch sooner, write to ${BUSINESS.emails.billing} and we will help.`, r, p.name)
  }
  const { r, p } = furthest(same)
  const daysLeft = Math.ceil((Date.parse(r.current_end) - Date.now()) / DAY)
  if (daysLeft >= MAX_PASS_AHEAD_DAYS) {
    const when = formatPassEndDate(r.current_end)
    throw blockedMessage('ALREADY_SUBSCRIBED', `Your ${p.name} already runs${when ? ` until ${when}` : ' for a long time'}, which is as far ahead as a plan can be bought. You can add more time closer to that date.`, r, p.name)
  }
}

// The pricing page shows the CATALOG's prices; a checkout charges the STORED plan. Until the catalog upgrade has been applied to a
// stored plan (services/entitlements/catalog-upgrade.js, scripts/billing/upgrade-plans.mjs) the two can disagree, and a person would
// pay a price they were never shown. So a catalog plan whose stored copy predates this catalog is not sold, and the log says why.
// (A plan the catalog does not know is one an operator added, and is theirs to manage; a plan that is not stored at all is sold from
// the catalog itself.)
async function assertCatalogApplied(planCode) {
  if (!catalogPlan(planCode)) return
  const stored = await repos.pricing.findByCode(planCode)
  if (!stored || (stored.catalog_version || 0) >= PLAN_CATALOG_VERSION) return
  log.error('[billing] checkout refused: this plan has not had the catalog upgrade applied, so its stored price may differ from the pricing page', {
    plan: planCode, stored_version: stored.catalog_version || 0, catalog_version: PLAN_CATALOG_VERSION, fix: 'run the catalog upgrade (scripts/billing/upgrade-plans.mjs) and look at the preview first',
  })
  throw new PaymentError('CHECKOUT_UNAVAILABLE')
}

// A Trial Pass brings its own pool of AI actions for the month, and what has already been used this month counts against it. For
// someone who has already used the whole of that pool (a paid plan that ran out, say) the pass would add nothing for their money, so
// it is not sold to them until the allowance starts again.
async function assertTrialWorthBuying(userId, plan) {
  if (!plan.trial || !(plan.fair_usage_monthly > 0)) return
  const used = await usageService.getCount(userId, AI_FAIR_USAGE_CODE, 'monthly')
  if (used < plan.fair_usage_monthly) return
  const resets_at = nextResetIso('monthly')
  const when = formatResetDate(resets_at)
  throw new PaymentError('TRIAL_POOL_USED', {
    message: `You have already used your AI actions for this month, so a Trial Pass would add nothing yet. Nothing was charged.${when ? ` Your allowance starts again on ${when}; you can buy a Trial Pass then, or choose a plan.` : ''}`,
    extra: { resets_at, used, limit: plan.fair_usage_monthly },
  })
}

// ------------------------------------------------------------------ an earlier checkout that may still be open
//
// Someone pays, the confirmation is slow (normal for UPI AutoPay), the page says "pending", and they press Subscribe again. A second
// subscription made then would bill them twice every cycle. So before making one, an earlier checkout of theirs that is still open is
// asked about at Razorpay, which is the only one who knows whether it was paid:
//   still `created` (nobody paid)   the same plan re-opens that very checkout; another plan simply goes ahead
//   `authenticated` / `pending`     they paid: no new subscription, and they are told to wait rather than pay again
//   `active`                        they paid and it is live: switched on right now, and this purchase is refused as a duplicate
//   closed / unknown to Razorpay    forgotten
// If Razorpay cannot be asked, nothing is made: waiting is better than billing twice.
const OPEN_CREATED_MS = 30 * 60 * 1000 // a checkout window left unpaid this long is abandoned
const OPEN_AUTHENTICATED_MS = 3 * 24 * 3600 * 1000

async function openAttempt(userId, plan, rzp) {
  const col = await repos.subscription.col()
  const since = new Date(Date.now() - OPEN_AUTHENTICATED_MS).toISOString()
  const rows = await col.find({ userId, kind: { $ne: 'one_time' }, provider_subscription_id: { $type: 'string' }, status: { $in: ['created', 'authenticated'] }, created_at: { $gte: since } }).sort({ created_at: -1 }).limit(5).toArray()
  for (const row of rows) {
    if (row.status === 'created' && Date.parse(row.created_at || '') < Date.now() - OPEN_CREATED_MS) continue
    const id = row.provider_subscription_id
    let remote
    try { remote = await rzp.getSubscription(id) }
    catch (e) {
      if (e?.statusCode === 400 || e?.statusCode === 404) continue // Razorpay has no such subscription
      log.warn('[billing] could not ask Razorpay about an earlier checkout', { subscription: short(id), provider_status: e?.statusCode || null })
      throw new PaymentError('CHECKOUT_UNAVAILABLE')
    }
    switch (remote?.status) {
      case 'created':
        if (row.plan_code === plan.code) return row
        break
      case 'authenticated':
      case 'pending':
      case 'paused':
        if (remote.status === 'authenticated') await subscriptionLifecycle.authenticate({ providerSubscriptionId: id, entity: remote })
        throw new PaymentError('PAYMENT_IN_PROGRESS')
      case 'active': {
        // Live at Razorpay: switch it on now (what the confirmation would do), unless Razorpay has not said until when it is paid for.
        const res = await subscriptionLifecycle.activate({ providerSubscriptionId: id, entity: remote })
        if (res?.reason === 'no_period' || res?.reason === 'not_active') throw new PaymentError('PAYMENT_IN_PROGRESS')
        await assertCanBuy(userId, plan)
        throw new PaymentError('ALREADY_SUBSCRIBED')
      }
      case 'cancelled': case 'expired': case 'completed':
        await col.updateOne({ provider_subscription_id: id, status: { $in: ['created', 'authenticated'] } }, { $set: { status: remote.status, updated_at: new Date().toISOString() } })
        break
      default: break // halted, or one we do not know: not a live plan
    }
  }
  return null
}

// ------------------------------------------------------------------ start

export async function startCheckout(userId, input, { provider, configured } = {}) {
  const planCode = typeof input?.planCode === 'string' ? input.planCode.trim() : ''
  if (!planCode || planCode.length > 64) throw new PaymentError('PLAN_REQUIRED')
  if (!(configured ?? paymentsEnabled())) throw new PaymentError('PAYMENTS_NOT_CONFIGURED')
  const rzp = provider || getPaymentProvider()
  const key_id = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || null

  try {
    if (planCode === VOICE_PACK.code) {
      const order = await createVoicePackOrder(userId, { provider: rzp })
      return {
        kind: 'order', order_id: order.id, amount: order.amount, currency: order.currency, receipt: order.receipt, key_id,
        plan: { code: VOICE_PACK.code, name: VOICE_PACK.name, price_paise: VOICE_PACK.price_paise, currency: VOICE_PACK.currency || 'INR', credits: VOICE_PACK.credits },
      }
    }

    const plan = await getPlanByCode(planCode)
    if (!plan || plan.active === false) throw new PaymentError('UNKNOWN_PLAN')
    if (plan.code === 'free' || !(plan.price_paise > 0)) throw new PaymentError('FREE_PLAN_NO_CHECKOUT')
    await assertCatalogApplied(plan.code)
    await assertCanBuy(userId, plan)
    await assertTrialWorthBuying(userId, plan)
    const summary = { code: plan.code, name: plan.name, price_paise: plan.price_paise, currency: plan.currency || 'INR', duration_days: plan.duration_days }

    if (isRecurring(plan)) {
      const open = await openAttempt(userId, plan, rzp)
      if (open) return { kind: 'subscription', subscription_id: open.provider_subscription_id, status: 'created', short_url: open.short_url || null, key_id, plan: summary, reused: true }
      const sub = await rzp.createSubscription({ userId, planCode: plan.code, metadata: { source: 'checkout' } })
      return { kind: 'subscription', subscription_id: sub.id, status: sub.status, short_url: sub.short_url || null, key_id, plan: summary }
    }
    const order = await rzp.createOrder({ userId, planCode: plan.code, amountPaise: plan.price_paise, currency: plan.currency || 'INR', metadata: { source: 'checkout' } })
    return { kind: 'order', order_id: order.id, amount: order.amount, currency: order.currency, receipt: order.receipt, key_id, plan: summary }
  } catch (e) {
    throw toPaymentError(e)
  }
}

// ------------------------------------------------------------------ verify

const POLL_TRIES = 4
const POLL_MS = 700

// A payment that is "authorized" is moments from "captured" when automatic capture is on. Give it a few short looks.
async function fetchPayment(rzp, paymentId, sleep) {
  let payment = await rzp.getPayment(paymentId)
  for (let i = 1; i < POLL_TRIES && payment?.status === 'authorized'; i++) {
    await sleep(POLL_MS)
    payment = await rzp.getPayment(paymentId)
  }
  return payment
}

export async function verifyCheckout(userId, body, { provider, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const orderId = body?.razorpay_order_id
  const subscriptionId = body?.razorpay_subscription_id
  const paymentId = body?.razorpay_payment_id
  const signature = body?.razorpay_signature
  const hasOrder = orderId !== undefined && orderId !== null && orderId !== ''
  const hasSub = subscriptionId !== undefined && subscriptionId !== null && subscriptionId !== ''
  if (!isId(paymentId) || !isId(signature) || hasOrder === hasSub || (hasOrder && !isId(orderId)) || (hasSub && !isId(subscriptionId))) throw new PaymentError('MISSING_FIELDS')

  const rzp = provider || getPaymentProvider()
  let sig
  try { sig = await rzp.verifyPayment({ orderId: hasOrder ? orderId : undefined, subscriptionId: hasSub ? subscriptionId : undefined, paymentId, signature }) }
  catch (e) { throw toPaymentError(e) }
  if (!sig?.valid) { log.warn('[billing] checkout callback with a bad signature', { payment: short(paymentId) }); throw new PaymentError('BAD_SIGNATURE') }

  return hasOrder
    ? verifyOrder(userId, { orderId, paymentId, rzp, sleep })
    : verifySubscription(userId, { subscriptionId, paymentId, rzp })
}

async function verifyOrder(userId, { orderId, paymentId, rzp, sleep }) {
  const row = await findOrderRow(orderId)
  if (!row || row.userId !== userId) throw new PaymentError('NOT_FOUND')
  const now = new Date().toISOString()
  await (await repos.payment.col()).updateOne({ _id: row._id }, { $set: { verify_signature_valid: true, verify_signature_at: now } })

  let payment
  try { payment = await fetchPayment(rzp, paymentId, sleep) }
  catch (e) {
    // The signature is genuine, so the payment happened; we just cannot read it back at this moment. The webhook will finish it.
    log.warn('[billing] could not read a verified payment back from Razorpay', { payment: short(paymentId), provider_status: e?.statusCode || null })
    return { verified: true, status: 'pending', kind: kindOf(row.plan_code), message: 'We have your payment and are confirming it. This usually takes a few seconds.' }
  }
  if (payment?.order_id !== orderId) return { verified: true, status: 'rejected', kind: kindOf(row.plan_code), message: REJECTED }

  const f = await fulfilOrderPayment({ payment, via: 'verify' })
  const kind = f.kind || kindOf(row.plan_code)
  if (f.handled && f.ok) {
    return { verified: true, status: 'complete', kind, credited: !!f.credited, activated: !!f.activated, replay: !!f.replay, balance: f.balance }
  }
  if (f.reason === 'NOT_CAPTURED') return { verified: true, status: 'pending', kind, credited: false, message: 'We have your payment and are confirming it. This usually takes a few seconds.' }
  return { verified: true, status: 'rejected', kind, credited: false, message: REJECTED }
}

const REJECTED = 'We could not match this payment to your order. If you were charged, write to billing@notcookedjobs.com and we will sort it out.'
const kindOf = (planCode) => (planCode === VOICE_PACK.code ? 'voice_pack' : passKind(catalogPlan(planCode)))

async function verifySubscription(userId, { subscriptionId, paymentId, rzp }) {
  const row = await findSubscriptionRow(subscriptionId)
  if (!row || row.userId !== userId) throw new PaymentError('NOT_FOUND')
  const subs = await repos.subscription.col()
  await subs.updateOne({ provider_subscription_id: subscriptionId, userId }, { $set: { verify_signature_valid: true, verify_signature_at: new Date().toISOString(), last_verified_payment_id: paymentId } })

  let payment = null
  let remote = null
  try { [payment, remote] = await Promise.all([rzp.getPayment(paymentId), rzp.getSubscription(subscriptionId)]) }
  catch (e) {
    log.warn('[billing] could not read a verified subscription payment back from Razorpay', { payment: short(paymentId), provider_status: e?.statusCode || null })
    return { verified: true, status: 'pending', kind: 'subscription', message: PENDING_SUB }
  }
  if (payment?.id === paymentId) {
    await recordPaymentRow({ payment, userId, planCode: row.plan_code, subscriptionId, status: payment.status })
  }
  // Only a subscription Razorpay itself calls active is switched on here (it carries the billing period); anything earlier is
  // left to the webhook. And one that has already ended stays ended.
  if (remote?.status === 'active' && !ENDED.has(row.status)) {
    await subscriptionLifecycle.activate({ providerSubscriptionId: subscriptionId, entity: remote })
    return { verified: true, status: 'complete', kind: 'subscription', plan_code: row.plan_code }
  }
  return { verified: true, status: 'pending', kind: 'subscription', message: PENDING_SUB }
}

const PENDING_SUB = 'We have your payment and are switching your plan on. This usually takes a few seconds.'
