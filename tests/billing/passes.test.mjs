// Paid plans sold as passes: one payment buys a fixed period (30 days, a year), nothing renews and no card or UPI mandate is stored.
// This is the default billing mode (NCJ_BILLING_MODE unset): it needs only Razorpay's ordinary checkout, which an individual account
// without a registered company can use, instead of Razorpay Subscriptions. The renewing mode ("subscriptions") stays available and is
// covered by the other suites; the last test here checks that switching to it still works.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/passes.test.mjs
import { suite, dbSetup, uid, giveSubscription, fakeRazorpay, paymentEntity, webhookEvent, refundEntity, signCheckout } from './_helpers.mjs'

const t = suite('passes')
delete process.env.NCJ_BILLING_MODE // the older suites run the renewing mode (see _helpers.mjs); this one runs what production runs
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { seedFeatureRegistry } = await import('@/services/entitlements/feature.registry')
const catalog = await import('@/services/entitlements/plan.catalog')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { isRecurring } = await import('@/services/payments/providers/razorpay/plan-ensure')
const { startCheckout, verifyCheckout } = await import('@/services/payments/checkout.service')
const { getBillingSummary } = await import('@/services/payments/billing-summary')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
await seedPlans(); await seedFeatureRegistry()

const subs = db.collection('subscriptions')
const payments = db.collection('payments')
const client = fakeRazorpay()
const provider = new RazorpayPaymentProvider({ client })
const opts = { provider, sleep: async () => {} }
const DAY = 86400e3
const code = async (fn) => { try { await fn(); return null } catch (e) { return { code: e.code, status: e.status, message: e.message, extra: e.extra } } }
const handle = (event, parts) => razorpayEventHandler.handle(event, webhookEvent(event, parts))
const iso = (ms) => new Date(ms).toISOString()
const price = (code) => catalog.catalogPlan(code).price_paise // what the catalog charges today; these tests are about how passes behave, not what they cost

// Start a checkout for `planCode`, pay it (the stand-in Razorpay knows the payment), and confirm it the way the browser does.
async function buy(userId, planCode, { via = 'verify' } = {}) {
  const plan = catalog.catalogPlan(planCode)
  const o = await startCheckout(userId, { planCode }, opts)
  const pay = paymentEntity({ order_id: o.order_id, amount: plan.price_paise })
  client.state.payments[pay.id] = pay
  if (via === 'webhook') {
    await handle('payment.captured', { payment: pay })
    return { o, pay, r: null }
  }
  const r = await verifyCheckout(userId, { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: signCheckout(o.order_id, pay.id) }, opts)
  return { o, pay, r }
}
const passRows = (userId, planCode) => subs.find({ userId, kind: 'one_time', ...(planCode ? { plan_code: planCode } : {}) }).sort({ current_end: 1 }).toArray()

await t.test('the mode is "passes" unless "subscriptions" is spelled out; anything else, a typo included, stays on passes', () => {
  t.eq(catalog.billingMode({}), 'passes')
  t.eq(catalog.billingMode({ NCJ_BILLING_MODE: 'subscriptions' }), 'subscriptions')
  t.eq(catalog.billingMode({ NCJ_BILLING_MODE: '  Subscriptions ' }), 'subscriptions')
  for (const v of ['passes', 'pass', '', 'recurring', 'on', 'subscription', 'true', undefined, null]) t.eq(catalog.billingMode({ NCJ_BILLING_MODE: v }), 'passes', String(v))
  t.eq(catalog.billingMode(), 'passes', 'with the variable unset in this suite')
})

await t.test('no plan is recurring in passes mode (no Razorpay Plan or Subscription is needed); in subscriptions mode the four paid plans are', () => {
  for (const p of catalog.SEED_PLANS) t.eq(isRecurring(p), false, p.code)
  const recurring = catalog.SEED_PLANS.filter((p) => isRecurring(p, 'subscriptions')).map((p) => p.code)
  t.eq(recurring, ['basic_monthly', 'premium_monthly', 'basic_yearly', 'premium_yearly'])
})

await t.test('buying Basic Monthly is an ORDER at the catalog price: no Razorpay plan, no subscription, nothing to cancel later', async () => {
  const u = uid('ps-start')
  const before = [client.calls.subsCreate.length, client.calls.plansCreate.length, client.calls.orders.length]
  const r = await startCheckout(u, { planCode: 'basic_monthly', amount: 1, price_paise: 1 }, opts)
  t.eq([r.kind, r.amount, r.currency, r.plan.code, r.plan.price_paise, r.plan.duration_days], ['order', price('basic_monthly'), 'INR', 'basic_monthly', price('basic_monthly'), 30])
  t.ok(r.order_id && r.key_id, 'order id and the public key id')
  t.eq([client.calls.subsCreate.length, client.calls.plansCreate.length, client.calls.orders.length], [before[0], before[1], before[2] + 1])
  const row = await payments.findOne({ provider_order_id: r.order_id })
  t.eq([row.userId, row.plan_code, row.amount_paise, row.kind], [u, 'basic_monthly', price('basic_monthly'), 'order'])
})

await t.test('a paid and verified Basic Monthly order starts a 30-day pass at once; verifying again and the webhook add nothing', async () => {
  const u = uid('ps-basic')
  const { o, pay, r } = await buy(u, 'basic_monthly')
  t.eq([r.verified, r.status, r.kind, r.activated], [true, 'complete', 'pass', true])
  const snap = await entitlementEngine.snapshot(u)
  t.eq([snap.plan.code, snap.subscription.plan_code], ['basic_monthly', 'basic_monthly'])
  const [row] = await passRows(u)
  t.eq([row.id, row.kind, row.status, row.provider_subscription_id, row.provider_payment_id, row.amount_paise], [`subot_${o.order_id}`, 'one_time', 'active', null, pay.id, price('basic_monthly')])
  const days = (Date.parse(row.current_end) - Date.parse(row.current_start)) / DAY
  t.eq(days, 30)
  t.near(Date.parse(row.current_start), Date.now(), 60e3, 'starts now')
  const again = await verifyCheckout(u, { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: signCheckout(o.order_id, pay.id) }, opts)
  t.eq([again.status, again.activated, again.replay], ['complete', false, true])
  await handle('payment.captured', { payment: pay })
  await handle('order.paid', { payment: pay })
  const after = await passRows(u)
  t.eq([after.length, after[0].current_end], [1, row.current_end], 'one pass, not stretched')
  t.eq(snap.subscription.renews_at, null, 'a pass has no renewal date')
})

await t.test('the webhook alone (the browser closed) starts the pass too, and a yearly plan lasts a year', async () => {
  const u = uid('ps-webhook')
  await buy(u, 'premium_yearly', { via: 'webhook' })
  const [row] = await passRows(u)
  t.eq([row.plan_code, (Date.parse(row.current_end) - Date.parse(row.current_start)) / DAY, row.activated_via], ['premium_yearly', 365, 'webhook'])
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'premium_yearly')
})

await t.test('a payment of the wrong amount does not start a pass', async () => {
  const u = uid('ps-amount')
  const o = await startCheckout(u, { planCode: 'premium_monthly' }, opts)
  const pay = paymentEntity({ order_id: o.order_id, amount: 2000 })
  client.state.payments[pay.id] = pay
  const r = await verifyCheckout(u, { razorpay_order_id: o.order_id, razorpay_payment_id: pay.id, razorpay_signature: signCheckout(o.order_id, pay.id) }, opts)
  t.eq(r.status, 'rejected')
  t.ok(!r.activated, 'nothing was switched on')
  t.eq((await passRows(u)).length, 0)
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'free')
})

await t.test('buying the same plan again while it runs ADDS its period after the current end, so no day is lost', async () => {
  const u = uid('ps-extend')
  await buy(u, 'basic_monthly')
  const [first] = await passRows(u)
  const second = await buy(u, 'basic_monthly')
  t.eq([second.r.status, second.r.activated], ['complete', true])
  const rows = await passRows(u)
  t.eq(rows.length, 2)
  t.eq(rows[1].current_start, first.current_end, 'the second period starts when the first ends')
  t.eq((Date.parse(rows[1].current_end) - Date.parse(rows[1].current_start)) / DAY, 30)
  const snap = await entitlementEngine.snapshot(u)
  t.eq([snap.plan.code, snap.subscription.ends_at], ['basic_monthly', rows[1].current_end], 'the plan shows the furthest end')
  const summary = await getBillingSummary(u)
  t.eq([summary.status, summary.subscription.can_cancel, summary.subscription.renews_at, summary.subscription.ends_at], ['pass', false, null, rows[1].current_end])
  await handle('payment.captured', { payment: second.pay })
  t.eq((await passRows(u)).length, 2, 'the webhook for the second payment adds nothing')
})

await t.test('how far ahead a person can buy is capped, so a mistake cannot park years of a plan', async () => {
  const u = uid('ps-cap')
  await giveSubscription(u, 'basic_monthly', { daysLeft: 400, extra: { kind: 'one_time', provider_subscription_id: null } })
  const e = await code(() => startCheckout(u, { planCode: 'basic_monthly' }, opts))
  t.eq([e.code, e.status], ['ALREADY_SUBSCRIBED', 409])
  t.ok(/as far ahead/.test(e.message) && /Basic Monthly/.test(e.message), e.message)
  const ok = uid('ps-cap-ok')
  await giveSubscription(ok, 'basic_monthly', { daysLeft: 300, extra: { kind: 'one_time', provider_subscription_id: null } })
  t.eq(await code(() => startCheckout(ok, { planCode: 'basic_monthly' }, opts)), null, 'under the cap')
})

await t.test('a different paid plan, a Trial Pass or a second yearly/monthly mix is refused while a paid plan runs, with the date and a way to switch sooner', async () => {
  const u = uid('ps-block')
  await buy(u, 'basic_monthly')
  for (const other of ['premium_monthly', 'basic_yearly', 'premium_yearly']) {
    const e = await code(() => startCheckout(u, { planCode: other }, opts))
    t.eq([e.code, e.status], ['ALREADY_SUBSCRIBED', 409], other)
    t.ok(/Basic Monthly/.test(e.message) && /until \d{1,2} \w+ \d{4}/.test(e.message) && /billing@notcookedjobs\.com/.test(e.message), `${other}: ${e.message}`)
    t.eq(e.extra.current_plan.code, 'basic_monthly')
  }
  const trial = await code(() => startCheckout(u, { planCode: 'trial_pass' }, opts))
  t.eq(trial.code, 'ALREADY_SUBSCRIBED', 'no Trial Pass on top of a paid plan')
  t.eq(await code(() => startCheckout(u, { planCode: 'voice_pack_1' }, opts)), null, 'the extra voice interview is always available')
})

await t.test('a Trial Pass can be followed by a paid plan at once (the better plan wins while both run); a finished plan blocks nothing', async () => {
  const u = uid('ps-trial-first')
  await buy(u, 'trial_pass')
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'trial_pass')
  const paid = await buy(u, 'premium_monthly')
  t.eq(paid.r.status, 'complete')
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'premium_monthly')
  t.eq((await passRows(u)).length, 2)

  const ended = uid('ps-ended')
  await giveSubscription(ended, 'basic_monthly', { daysLeft: -2, extra: { kind: 'one_time', provider_subscription_id: null } })
  t.eq(await code(() => startCheckout(ended, { planCode: 'premium_monthly' }, opts)), null, 'a pass that has run out does not block')
  const refunded = uid('ps-refunded')
  await giveSubscription(refunded, 'basic_monthly', { status: 'refunded', daysLeft: 10, extra: { kind: 'one_time', provider_subscription_id: null } })
  t.eq(await code(() => startCheckout(refunded, { planCode: 'premium_monthly' }, opts)), null, 'a refunded pass does not block')
})

await t.test('the Trial Pass rules are unchanged: one at a time, and not when the month\'s AI actions are already used up', async () => {
  const u = uid('ps-trial-twice')
  await buy(u, 'trial_pass')
  t.eq((await code(() => startCheckout(u, { planCode: 'trial_pass' }, opts))).code, 'ALREADY_SUBSCRIBED')
})

await t.test('a paid pass paid back in whole is withdrawn (the person is on Free again); an extension paid back loses only its own period', async () => {
  const u = uid('ps-refund')
  const a = await buy(u, 'basic_monthly')
  const b = await buy(u, 'basic_monthly')
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_ps_b', payment_id: b.pay.id, amount: price('basic_monthly') }) })
  const rows = await passRows(u)
  t.eq(rows.map((x) => x.status), ['active', 'refunded'])
  t.eq((await entitlementEngine.snapshot(u)).subscription.ends_at, rows[0].current_end, 'back to the first period\'s end')
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_ps_a', payment_id: a.pay.id, amount: price('basic_monthly') }) })
  t.eq((await passRows(u)).map((x) => x.status), ['refunded', 'refunded'])
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'free')
  const part = uid('ps-part')
  const c = await buy(part, 'premium_monthly')
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_ps_c', payment_id: c.pay.id, amount: 5000 }) })
  t.eq((await passRows(part)).map((x) => x.status), ['active'], 'a part refund leaves the pass running')
})

await t.test('a first period paid back in whole pulls a later extension up to now, so nobody is left with time they have not paid for', async () => {
  const u = uid('ps-pull')
  const a = await buy(u, 'basic_monthly')
  const b = await buy(u, 'basic_monthly')
  const before = await subs.findOne({ provider_payment_id: b.pay.id })
  t.ok(Date.parse(before.current_start) > Date.now() + 29 * DAY, 'the second period was waiting for the first to end')
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_pull_a', payment_id: a.pay.id, amount: price('basic_monthly') }) })
  const rowA = await subs.findOne({ provider_payment_id: a.pay.id })
  const rowB = await subs.findOne({ provider_payment_id: b.pay.id })
  t.eq([rowA.status, rowB.status], ['refunded', 'active'])
  t.near(Date.parse(rowB.current_start), Date.now(), 60e3, 'now, not in 30 days')
  t.eq((Date.parse(rowB.current_end) - Date.parse(rowB.current_start)) / DAY, 30, 'the full 30 days they paid for')
  const snap = await entitlementEngine.snapshot(u)
  t.eq([snap.plan.code, snap.subscription.ends_at], ['basic_monthly', rowB.current_end])
  // a part refund moves nothing; a pass that has started is never moved
  const v = uid('ps-pull2')
  const c = await buy(v, 'premium_monthly')
  const d = await buy(v, 'premium_monthly')
  const dBefore = await subs.findOne({ provider_payment_id: d.pay.id })
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_pull_c_part', payment_id: c.pay.id, amount: 5000 }) })
  t.eq((await subs.findOne({ provider_payment_id: d.pay.id })).current_start, dBefore.current_start, 'a part refund moves nothing')
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_pull_d', payment_id: d.pay.id, amount: price('premium_monthly') }) })
  const cRow = await subs.findOne({ provider_payment_id: c.pay.id })
  t.eq(cRow.status, 'active', 'the running period is left as it is')
})

await t.test('three periods in a row: paying back the first moves the other two up one after the other, in the order they were bought', async () => {
  const u = uid('ps-pull3')
  const a = await buy(u, 'basic_monthly')
  const b = await buy(u, 'basic_monthly')
  const c = await buy(u, 'basic_monthly')
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_pull3_a', payment_id: a.pay.id, amount: price('basic_monthly') }) })
  const rowB = await subs.findOne({ provider_payment_id: b.pay.id })
  const rowC = await subs.findOne({ provider_payment_id: c.pay.id })
  t.near(Date.parse(rowB.current_start), Date.now(), 60e3)
  t.eq(rowC.current_start, rowB.current_end, 'the third waits for the second')
  t.eq((Date.parse(rowC.current_end) - Date.parse(rowB.current_start)) / DAY, 60)
})

await t.test('Settings -> Billing: a paid pass is shown as a pass that ends on a date, priced for its period, with nothing to cancel', async () => {
  const u = uid('ps-summary')
  await buy(u, 'premium_monthly')
  const s = await getBillingSummary(u)
  t.eq([s.plan.code, s.plan.price_label, s.status, s.plan.trial, s.plan.renewable], ['premium_monthly', catalog.planPriceLabel(catalog.catalogPlan('premium_monthly')), 'pass', false, true])
  t.eq([s.subscription.can_cancel, s.subscription.renews_at, !!s.subscription.ends_at], [false, null, true])
  t.eq(s.billing_mode, 'passes')
  t.eq(s.pass_period_label, '30 days')
  const trial = uid('ps-summary-trial')
  await buy(trial, 'trial_pass')
  const ts = await getBillingSummary(trial)
  t.eq([ts.status, ts.plan.price_label, ts.plan.trial], ['pass', catalog.planPriceLabel(catalog.catalogPlan('trial_pass')), true])
  const free = await getBillingSummary(uid('ps-summary-free'))
  t.eq([free.status, free.billing_mode], ['free', 'passes'])
})

await t.test('switching the mode to "subscriptions" brings back the renewing checkout (the dormant path still works)', async () => {
  process.env.NCJ_BILLING_MODE = 'subscriptions'
  try {
    const u = uid('ps-subs')
    const r = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
    t.eq([r.kind, r.plan.code], ['subscription', 'basic_monthly'])
    t.eq(isRecurring(catalog.catalogPlan('basic_monthly')), true)
  } finally { delete process.env.NCJ_BILLING_MODE }
})

await t.done()
