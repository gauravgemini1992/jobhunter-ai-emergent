// Starting a checkout, confirming it in the browser (verify) and cancelling a renewal. No network: a stand-in for the Razorpay SDK.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/checkout.test.mjs
import { suite, dbSetup, uid, giveSubscription, fakeRazorpay, paymentEntity, webhookEvent, signCheckout, hmac, epochIn } from './_helpers.mjs'

const t = suite('checkout')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { startCheckout, verifyCheckout } = await import('@/services/payments/checkout.service')
const { cancelOwnSubscription, adminCancelSubscription } = await import('@/services/payments/subscription-cancel')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
const { catalogPlan } = await import('@/services/entitlements/plan.catalog')
await seedPlans()
const price = (code) => catalogPlan(code).price_paise // what the catalog charges today; these tests are about the flow, not the price

const payments = db.collection('payments')
const subs = db.collection('subscriptions')
const client = fakeRazorpay()
const provider = new RazorpayPaymentProvider({ client })
const opts = { provider, sleep: async () => {} }
const subSig = (paymentId, subscriptionId) => hmac(`${paymentId}|${subscriptionId}`, process.env.RAZORPAY_KEY_SECRET)
const code = async (fn) => { try { await fn(); return null } catch (e) { return { code: e.code, status: e.status, message: e.message, extra: e.extra } } }

// ---------------------------------------------------------------- start

await t.test('with no payment keys on the server, checkout says payments open soon and touches nothing', async () => {
  const before = client.calls.orders.length + client.calls.subsCreate.length + client.calls.plansCreate.length
  const e = await code(() => startCheckout(uid('nokeys'), { planCode: 'basic_monthly' }, { provider, configured: false }))
  t.eq([e.code, e.status], ['PAYMENTS_NOT_CONFIGURED', 503])
  t.ok(/billing@notcookedjobs\.com/.test(e.message), e.message)
  t.eq(client.calls.orders.length + client.calls.subsCreate.length + client.calls.plansCreate.length, before)
})

await t.test('the extra voice interview is a Rs 99 order, priced by the server whatever the browser sends', async () => {
  const u = uid('co-voice')
  const r = await startCheckout(u, { planCode: 'voice_pack_1', amount: 1, price_paise: 1, amountPaise: 1 }, opts)
  t.eq([r.kind, r.amount, r.currency, r.plan.code, r.plan.price_paise, r.plan.credits], ['order', 9900, 'INR', 'voice_pack_1', 9900, 1])
  t.ok(r.order_id && r.key_id === process.env.RAZORPAY_KEY_ID, 'order id and the public key id')
  const row = await payments.findOne({ provider_order_id: r.order_id })
  t.eq([row.userId, row.plan_code, row.amount_paise, row.kind], [u, 'voice_pack_1', 9900, 'order'])
  t.ok(!JSON.stringify(client.calls.orders.at(-1)).includes('"ip"'), 'no IP address leaves for Razorpay')
})

await t.test('the Trial Pass is a one-time order at the catalog price; a subscription plan is a Razorpay subscription on a plan made at the catalog price', async () => {
  const u = uid('co-trial')
  const tr = await startCheckout(u, { planCode: 'trial_pass' }, opts)
  t.eq([tr.kind, tr.amount, tr.plan.code], ['order', price('trial_pass'), 'trial_pass'])
  const b = uid('co-basic')
  const plansBefore = client.calls.plansCreate.length
  const s = await startCheckout(b, { planCode: 'basic_monthly', amount: 1 }, opts)
  t.eq([s.kind, s.plan.code, s.plan.price_paise, s.status], ['subscription', 'basic_monthly', price('basic_monthly'), 'created'])
  t.ok(s.subscription_id && s.key_id)
  const made = client.calls.plansCreate.slice(plansBefore)
  t.eq(made.length, 1, 'the Razorpay plan was made on this first checkout')
  t.eq([made[0].item.amount, made[0].period], [price('basic_monthly'), 'monthly'])
  await startCheckout(uid('co-basic-2'), { planCode: 'basic_monthly' }, opts)
  t.eq(client.calls.plansCreate.length, plansBefore + 1, 'the next checkout reuses it')
  const row = await subs.findOne({ provider_subscription_id: s.subscription_id })
  t.eq([row.userId, row.plan_code, row.status, row.cancel_at_cycle_end], [b, 'basic_monthly', 'created', false])
})

await t.test('unknown plans, the free plan and retired plan codes cannot be bought', async () => {
  const u = uid('co-bad')
  t.eq((await code(() => startCheckout(u, { planCode: 'platinum_forever' }, opts))).code, 'UNKNOWN_PLAN')
  t.eq((await code(() => startCheckout(u, { planCode: 'free' }, opts))).code, 'FREE_PLAN_NO_CHECKOUT')
  t.eq((await code(() => startCheckout(u, { planCode: 'annual' }, opts))).code, 'UNKNOWN_PLAN', 'a retired code')
  t.eq((await code(() => startCheckout(u, {}, opts))).code, 'PLAN_REQUIRED')
  t.eq((await code(() => startCheckout(u, { planCode: { $ne: '' } }, opts))).code, 'PLAN_REQUIRED', 'an object is not a plan code')
})

await t.test('a second subscription is refused while one runs (or is paid up), but a Trial Pass can be followed by a paid plan', async () => {
  const a = uid('co-dupe')
  await giveSubscription(a, 'basic_monthly')
  const e = await code(() => startCheckout(a, { planCode: 'premium_monthly' }, opts))
  t.eq([e.code, e.status], ['ALREADY_SUBSCRIBED', 409])
  t.ok(/Settings/.test(e.message) && /Basic Monthly/.test(e.message), e.message)
  t.eq((await code(() => startCheckout(a, { planCode: 'trial_pass' }, opts))).code, 'ALREADY_SUBSCRIBED', 'no Trial Pass on top of a paid plan')
  t.eq(await code(() => startCheckout(a, { planCode: 'voice_pack_1' }, opts)), null, 'but the extra voice interview is always available')

  const paidUp = uid('co-paidup')
  await giveSubscription(paidUp, 'basic_monthly', { status: 'cancelled', daysLeft: 9, extra: { cancel_at_cycle_end: true } })
  const e2 = await code(() => startCheckout(paidUp, { planCode: 'premium_monthly' }, opts))
  t.eq(e2.code, 'ALREADY_SUBSCRIBED')
  t.ok(/runs until/.test(e2.message), e2.message)

  const pass = uid('co-pass-first')
  await giveSubscription(pass, 'trial_pass', { daysLeft: 3, extra: { kind: 'one_time', provider_subscription_id: null } })
  t.eq(await code(() => startCheckout(pass, { planCode: 'basic_monthly' }, opts)), null, 'a paid plan while the pass is still running')
  t.eq((await code(() => startCheckout(pass, { planCode: 'trial_pass' }, opts))).code, 'ALREADY_SUBSCRIBED', 'not a second pass')

  for (const [label, row] of [['ended', { status: 'cancelled', daysLeft: -2, extra: { cancel_at_cycle_end: true } }], ['halted', { status: 'halted' }], ['completed', { status: 'completed' }], ['unpaid', { status: 'created' }]]) {
    const u = uid(`co-${label}`)
    await giveSubscription(u, 'basic_monthly', row)
    t.eq(await code(() => startCheckout(u, { planCode: 'premium_monthly' }, opts)), null, `a ${label} subscription does not block a new one`)
  }
})

await t.test('when Razorpay or our database fails, the person gets a plain message and nothing is left half-made', async () => {
  const down = new RazorpayPaymentProvider({ client: fakeRazorpay({ failOrders: true }) })
  const u = uid('co-down')
  const e = await code(() => startCheckout(u, { planCode: 'voice_pack_1' }, { provider: down }))
  t.eq([e.code, e.status], ['CHECKOUT_FAILED', 502])
  t.ok(!/razorpay is down|\.js|stack trace/i.test(e.message), 'no internals in the message: ' + e.message)
  t.eq(await payments.countDocuments({ userId: u }), 0)
  const noPlan = new RazorpayPaymentProvider({ client: fakeRazorpay({ failPlanCreate: true }) })
  const e2 = await code(() => startCheckout(uid('co-noplan'), { planCode: 'premium_yearly' }, { provider: noPlan }))
  t.eq([e2.code, e2.status], ['CHECKOUT_UNAVAILABLE', 503])
})

// ---------------------------------------------------------------- verify

const sign = (orderId, paymentId) => signCheckout(orderId, paymentId)

await t.test('verify: a paid voice order credits the interview at once; verify twice, then the webhook, adds nothing more', async () => {
  const u = uid('vf-voice')
  const o = await startCheckout(u, { planCode: 'voice_pack_1' }, opts)
  const pay = paymentEntity({ order_id: o.order_id, amount: 9900 })
  client.state.payments[pay.id] = pay
  const body = { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: sign(o.order_id, pay.id) }
  const r = await verifyCheckout(u, body, opts)
  t.eq([r.verified, r.status, r.kind, r.credited, r.balance], [true, 'complete', 'voice_pack', true, 1])
  const again = await verifyCheckout(u, body, opts)
  t.eq([again.verified, again.status, again.credited], [true, 'complete', false])
  await razorpayEventHandler.handle('payment.captured', webhookEvent('payment.captured', { payment: pay }))
  await razorpayEventHandler.handle('order.paid', webhookEvent('order.paid', { payment: pay }))
  t.eq((await voiceCredits.getBalance(u)).balance, 1)
  const row = await payments.findOne({ provider_order_id: o.order_id, kind: 'order' })
  t.eq([row.status, row.paid_payment_id, row.verify_signature_valid], ['paid', pay.id, true])
})

await t.test('verify: a bad signature is refused and never reaches Razorpay', async () => {
  const u = uid('vf-sig')
  const o = await startCheckout(u, { planCode: 'voice_pack_1' }, opts)
  const pay = paymentEntity({ order_id: o.order_id, amount: 9900 })
  client.state.payments[pay.id] = pay
  const fetches = client.calls.paymentsFetch.length
  const e = await code(() => verifyCheckout(u, { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: 'a'.repeat(64) }, opts))
  t.eq([e.code, e.status], ['BAD_SIGNATURE', 400])
  t.eq(client.calls.paymentsFetch.length, fetches)
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
})

await t.test('verify: someone else\'s order cannot be confirmed by another signed-in person', async () => {
  const owner = uid('vf-owner'); const other = uid('vf-other')
  const o = await startCheckout(owner, { planCode: 'voice_pack_1' }, opts)
  const pay = paymentEntity({ order_id: o.order_id, amount: 9900 })
  client.state.payments[pay.id] = pay
  const e = await code(() => verifyCheckout(other, { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: sign(o.order_id, pay.id) }, opts))
  t.eq([e.code, e.status], ['NOT_FOUND', 404])
  t.eq([(await voiceCredits.getBalance(other)).balance, (await voiceCredits.getBalance(owner)).balance], [0, 0])
  const row = await payments.findOne({ provider_order_id: o.order_id, kind: 'order' })
  t.eq([row.userId, row.verify_signature_valid], [owner, undefined], 'the order row was not touched or re-owned')
})

await t.test('verify: required fields are checked, and an order id plus a subscription id together is refused', async () => {
  const u = uid('vf-fields')
  t.eq((await code(() => verifyCheckout(u, { razorpay_payment_id: 'pay_x' }, opts))).code, 'MISSING_FIELDS')
  t.eq((await code(() => verifyCheckout(u, { razorpay_order_id: 'order_x', razorpay_payment_id: 'pay_x' }, opts))).code, 'MISSING_FIELDS')
  t.eq((await code(() => verifyCheckout(u, { razorpay_order_id: 'order_x', razorpay_subscription_id: 'sub_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'x' }, opts))).code, 'MISSING_FIELDS')
  t.eq((await code(() => verifyCheckout(u, { razorpay_order_id: { $ne: 1 }, razorpay_payment_id: 'pay_x', razorpay_signature: 'x' }, opts))).code, 'MISSING_FIELDS', 'objects are not ids')
})

await t.test('verify: a payment still "authorized" is waited for briefly, then reported as pending (the webhook finishes it)', async () => {
  const u = uid('vf-auth')
  const o = await startCheckout(u, { planCode: 'voice_pack_1' }, opts)
  const id = paymentEntity().id
  let n = 0
  client.state.payments[id] = () => paymentEntity({ id, order_id: o.order_id, amount: 9900, status: ++n < 3 ? 'authorized' : 'captured' })
  const ok = await verifyCheckout(u, { razorpay_order_id: o.order_id, razorpay_payment_id: id, razorpay_signature: sign(o.order_id, id) }, opts)
  t.eq([ok.status, ok.credited, n >= 3], ['complete', true, true])

  const u2 = uid('vf-auth-stuck')
  const o2 = await startCheckout(u2, { planCode: 'voice_pack_1' }, opts)
  const id2 = paymentEntity().id
  client.state.payments[id2] = paymentEntity({ id: id2, order_id: o2.order_id, amount: 9900, status: 'authorized' })
  const stuck = await verifyCheckout(u2, { razorpay_order_id: o2.order_id, razorpay_payment_id: id2, razorpay_signature: sign(o2.order_id, id2) }, opts)
  t.eq([stuck.verified, stuck.status, stuck.credited], [true, 'pending', false])
  t.eq((await voiceCredits.getBalance(u2)).balance, 0)
  client.state.payments[id2] = paymentEntity({ id: id2, order_id: o2.order_id, amount: 9900, status: 'captured' })
  await razorpayEventHandler.handle('payment.captured', webhookEvent('payment.captured', { payment: client.state.payments[id2] }))
  t.eq((await voiceCredits.getBalance(u2)).balance, 1, 'the webhook credits it when the money is captured')
})

await t.test('verify: if Razorpay cannot be asked right now, the signed payment is reported as pending, not as an error', async () => {
  const u = uid('vf-nofetch')
  const o = await startCheckout(u, { planCode: 'voice_pack_1' }, opts)
  const id = paymentEntity().id // not known to the stand-in: fetching it fails
  const r = await verifyCheckout(u, { razorpay_order_id: o.order_id, razorpay_payment_id: id, razorpay_signature: sign(o.order_id, id) }, opts)
  t.eq([r.verified, r.status], [true, 'pending'])
})

await t.test('verify: Razorpay\'s own record decides the amount; a payment that does not match the order is not credited', async () => {
  const u = uid('vf-amount')
  const o = await startCheckout(u, { planCode: 'voice_pack_1' }, opts)
  const pay = paymentEntity({ order_id: o.order_id, amount: 100 })
  client.state.payments[pay.id] = pay
  const r = await verifyCheckout(u, { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: sign(o.order_id, pay.id) }, opts)
  t.eq([r.verified, r.status, r.credited], [true, 'rejected', false])
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
})

await t.test('verify: a paid Trial Pass starts at once, and the webhook after it does not stretch it', async () => {
  const u = uid('vf-trial')
  const o = await startCheckout(u, { planCode: 'trial_pass' }, opts)
  const pay = paymentEntity({ order_id: o.order_id, amount: price('trial_pass') })
  client.state.payments[pay.id] = pay
  const r = await verifyCheckout(u, { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: sign(o.order_id, pay.id) }, opts)
  t.eq([r.status, r.kind, r.activated], ['complete', 'trial_pass', true])
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'trial_pass')
  const first = await subs.findOne({ provider_payment_id: pay.id })
  await new Promise((res) => setTimeout(res, 20))
  await razorpayEventHandler.handle('payment.captured', webhookEvent('payment.captured', { payment: pay }))
  const after = await subs.find({ provider_payment_id: pay.id }).toArray()
  t.eq([after.length, after[0].current_end], [1, first.current_end])
})

await t.test('verify: a paid subscription becomes active at once when Razorpay says so (the signature is payment|subscription)', async () => {
  const u = uid('vf-sub')
  const s = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  const pay = paymentEntity({ order_id: 'order_INVOICE_V1', invoice_id: 'inv_v1', amount: price('basic_monthly') })
  client.state.payments[pay.id] = pay
  client.state.subscriptions[s.subscription_id] = { id: s.subscription_id, status: 'active', current_start: epochIn(0), current_end: epochIn(30) }
  const body = { razorpay_subscription_id: s.subscription_id, razorpay_payment_id: pay.id, razorpay_signature: subSig(pay.id, s.subscription_id) }
  const r = await verifyCheckout(u, body, opts)
  t.eq([r.verified, r.status, r.kind], [true, 'complete', 'subscription'])
  const row = await subs.findOne({ provider_subscription_id: s.subscription_id })
  t.eq([row.status, row.userId, !!row.current_end], ['active', u, true])
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'basic_monthly')
  const pr = await payments.findOne({ provider_payment_id: pay.id })
  t.eq([pr.userId, pr.plan_code, pr.provider_subscription_id, pr.amount_paise], [u, 'basic_monthly', s.subscription_id, price('basic_monthly')])
  const again = await verifyCheckout(u, body, opts)
  t.eq(again.status, 'complete')
})

await t.test('verify: a subscription Razorpay has not activated yet stays pending; someone else\'s subscription cannot be confirmed', async () => {
  const u = uid('vf-sub-pending')
  const s = await startCheckout(u, { planCode: 'premium_monthly' }, opts)
  const pay = paymentEntity({ order_id: 'order_INVOICE_V2', amount: price('premium_monthly') })
  client.state.payments[pay.id] = pay
  client.state.subscriptions[s.subscription_id] = { id: s.subscription_id, status: 'authenticated', current_start: null, current_end: null }
  const body = { razorpay_subscription_id: s.subscription_id, razorpay_payment_id: pay.id, razorpay_signature: subSig(pay.id, s.subscription_id) }
  const r = await verifyCheckout(u, body, opts)
  t.eq([r.verified, r.status], [true, 'pending'])
  t.eq((await subs.findOne({ provider_subscription_id: s.subscription_id })).status, 'created', 'nothing is activated on a guess')
  const e = await code(() => verifyCheckout(uid('vf-sub-thief'), body, opts))
  t.eq([e.code, e.status], ['NOT_FOUND', 404])
  t.eq((await subs.findOne({ provider_subscription_id: s.subscription_id })).userId, u)
})

await t.test('verify: a subscription that has already ended is not brought back by a late verify', async () => {
  const u = uid('vf-sub-ended')
  const s = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  await subs.updateOne({ provider_subscription_id: s.subscription_id }, { $set: { status: 'cancelled' } })
  const pay = paymentEntity({ order_id: 'order_INVOICE_V3', amount: price('basic_monthly') })
  client.state.payments[pay.id] = pay
  client.state.subscriptions[s.subscription_id] = { id: s.subscription_id, status: 'active', current_start: epochIn(0), current_end: epochIn(30) }
  await verifyCheckout(u, { razorpay_subscription_id: s.subscription_id, razorpay_payment_id: pay.id, razorpay_signature: subSig(pay.id, s.subscription_id) }, opts)
  t.eq((await subs.findOne({ provider_subscription_id: s.subscription_id })).status, 'cancelled')
})

// ---------------------------------------------------------------- cancel

async function activeSub(planCode = 'basic_monthly', userId = uid('cx')) {
  const s = await startCheckout(userId, { planCode }, opts)
  await subs.updateOne({ provider_subscription_id: s.subscription_id }, { $set: { status: 'active', current_start: new Date(Date.now() - 5 * 86400e3).toISOString(), current_end: new Date(Date.now() + 25 * 86400e3).toISOString() } })
  return { userId, id: s.subscription_id }
}

await t.test('cancel renewal always stops at the end of the paid cycle, whatever the browser asks for, and the plan stays until then', async () => {
  const { userId, id } = await activeSub()
  const calls = client.calls.cancel.length
  const r = await cancelOwnSubscription(userId, { providerSubscriptionId: id, cancel_at_cycle_end: false, immediate: true }, opts)
  t.eq([r.ok, r.cancel_at_cycle_end], [true, true])
  const sent = client.calls.cancel.at(-1)
  t.eq([client.calls.cancel.length, sent[0], sent[1].cancel_at_cycle_end], [calls + 1, id, 1])
  const row = await subs.findOne({ provider_subscription_id: id })
  t.eq([row.status, row.cancel_at_cycle_end, !!row.cancel_requested_at], ['active', true, true])
  const snap = await entitlementEngine.snapshot(userId)
  t.eq([snap.plan.code, snap.subscription.cancel_at_cycle_end, snap.subscription.renews_at], ['basic_monthly', true, null])
  // when Razorpay later reports the cancellation, the paid-up days are still honoured
  await razorpayEventHandler.handle('subscription.cancelled', webhookEvent('subscription.cancelled', { subscription: { id, status: 'cancelled', ended_at: Math.floor(Date.now() / 1000) } }))
  t.eq((await entitlementEngine.snapshot(userId)).plan.code, 'basic_monthly', 'still Basic until the paid cycle ends')
})

await t.test('cancel renewal twice: the second is a no-op and Razorpay is asked once', async () => {
  const { userId, id } = await activeSub('premium_monthly')
  const calls = client.calls.cancel.length
  await cancelOwnSubscription(userId, { providerSubscriptionId: id }, opts)
  const again = await cancelOwnSubscription(userId, { providerSubscriptionId: id }, opts)
  t.eq([again.ok, again.already, client.calls.cancel.length], [true, true, calls + 1])
})

await t.test('cancel renewal without naming a subscription finds the person\'s own', async () => {
  const { userId, id } = await activeSub('basic_yearly')
  const r = await cancelOwnSubscription(userId, {}, opts)
  t.eq([r.ok, client.calls.cancel.at(-1)[0]], [true, id])
})

await t.test('cancel renewal: not someone else\'s, not a Trial Pass, not an ended subscription, not nothing', async () => {
  const { id } = await activeSub()
  const calls = client.calls.cancel.length
  t.eq((await code(() => cancelOwnSubscription(uid('cx-thief'), { providerSubscriptionId: id }, opts))).code, 'NOT_FOUND')
  const pass = uid('cx-pass')
  await giveSubscription(pass, 'trial_pass', { daysLeft: 4, extra: { kind: 'one_time', provider_subscription_id: null } })
  const e = await code(() => cancelOwnSubscription(pass, {}, opts))
  t.eq(e.code, 'NO_SUBSCRIPTION')
  const ended = uid('cx-ended')
  const sub = await giveSubscription(ended, 'basic_monthly', { status: 'cancelled', daysLeft: -3 })
  t.eq((await code(() => cancelOwnSubscription(ended, { providerSubscriptionId: sub.provider_subscription_id }, opts))).code, 'NOT_CANCELLABLE')
  t.eq((await code(() => cancelOwnSubscription(uid('cx-none'), {}, opts))).code, 'NO_SUBSCRIPTION')
  t.eq(client.calls.cancel.length, calls, 'Razorpay was not asked for any of these')
})

await t.test('cancel renewal: if Razorpay refuses, the person is told, and nothing is marked as cancelled', async () => {
  const { userId, id } = await activeSub()
  const refusing = new RazorpayPaymentProvider({ client: fakeRazorpay({ failSubscriptionCancel: true }) })
  const e = await code(() => cancelOwnSubscription(userId, { providerSubscriptionId: id }, { provider: refusing }))
  t.eq([e.code, e.status], ['CANCEL_FAILED', 502])
  t.ok(!/not cancellable in the current status/.test(e.message), 'the provider\'s own wording is not passed on')
  t.eq((await subs.findOne({ provider_subscription_id: id })).cancel_at_cycle_end, false)
})

await t.test('an operator can end a subscription at once; the person loses the plan straight away', async () => {
  const { userId, id } = await activeSub('premium_monthly')
  const r = await adminCancelSubscription({ providerSubscriptionId: id, actor: 'admin_1', reason: 'chargeback', immediate: true }, opts)
  t.eq([r.ok, r.immediate], [true, true])
  t.eq(client.calls.cancel.at(-1)[1].cancel_at_cycle_end, 0)
  const row = await subs.findOne({ provider_subscription_id: id })
  t.eq([row.status, row.cancel_at_cycle_end, row.cancelled_by], ['cancelled', false, 'admin_1'])
  t.eq((await entitlementEngine.snapshot(userId)).plan.code, 'free')
})

await t.done()
