// What Settings -> Billing is given: plan, renewal / end date, the usage meters, the extra voice interview balance and the
// person's own payment history.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/billing-summary.test.mjs
import { suite, dbSetup, uid, giveSubscription, fakeRazorpay, paymentEntity, webhookEvent } from './_helpers.mjs'

const t = suite('billing-summary')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { seedFeatureRegistry } = await import('@/services/entitlements/feature.registry')
const { catalogPlan, planPriceLabel, formatInr, VOICE_PACK } = await import('@/services/entitlements/plan.catalog')
const { getBillingSummary } = await import('@/services/payments/billing-summary')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { createVoicePackOrder } = await import('@/services/payments/voice-pack.service')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
await seedPlans(); await seedFeatureRegistry()

const provider = new RazorpayPaymentProvider({ client: fakeRazorpay() })
const meters = (s) => Object.fromEntries(s.usage.map((m) => [m.key, m]))

await t.test('a free account: plan, no renewal, the meters it really has, voice not included', async () => {
  const s = await getBillingSummary(uid('s-free'))
  t.eq([s.plan.code, s.plan.price_label, s.status, s.subscription, s.payments_enabled], ['free', 'Free', 'free', null, true])
  const m = meters(s)
  t.eq([m.ai_actions.limit, m.ai_actions.used, m.job_search.limit], [4, 0, 5])
  t.eq([m.text_interviews.included, m.pdf_export.included], [false, false], 'typed interviews and downloads are not part of Free')
  t.eq([m.voice_interviews.included, m.voice_interviews.credits], [false, 0])
  t.eq(s.voice_pack.price_label, '₹99')
  t.eq(s.support_email, 'billing@notcookedjobs.com')
  t.eq(s.payments, [])
})

await t.test('a renewing plan shows its renewal date and offers the cancel control', async () => {
  const u = uid('s-basic')
  await giveSubscription(u, 'basic_monthly', { daysLeft: 12 })
  const s = await getBillingSummary(u)
  t.eq([s.plan.code, s.plan.price_label, s.status, s.subscription.can_cancel, s.subscription.cancel_at_cycle_end], ['basic_monthly', `${formatInr(catalogPlan('basic_monthly').price_paise)} a month`, 'active', true, false])
  t.ok(s.subscription.renews_at && s.subscription.ends_at, 'renewal date given')
  const m = meters(s)
  t.eq([m.ai_actions.limit, m.text_interviews.limit, m.voice_interviews.limit], [150, 5, 3])
})

await t.test('after "cancel renewal" the plan shows it ends on a date, with no cancel control and no next payment', async () => {
  const u = uid('s-cancelling')
  await giveSubscription(u, 'premium_monthly', { daysLeft: 9, extra: { cancel_at_cycle_end: true } })
  const s = await getBillingSummary(u)
  t.eq([s.status, s.subscription.can_cancel, s.subscription.renews_at, !!s.subscription.ends_at], ['cancelling', false, null, true])
  const gone = uid('s-cancelled-paid')
  await giveSubscription(gone, 'premium_monthly', { status: 'cancelled', daysLeft: 5, extra: { cancel_at_cycle_end: true } })
  const g = await getBillingSummary(gone)
  t.eq([g.plan.code, g.status, g.subscription.can_cancel], ['premium_monthly', 'cancelling', false])
})

await t.test('a Trial Pass is a pass: it has an end date and nothing to cancel', async () => {
  const u = uid('s-pass')
  await giveSubscription(u, 'trial_pass', { daysLeft: 5, extra: { kind: 'one_time', provider_subscription_id: null } })
  const s = await getBillingSummary(u)
  t.eq([s.plan.code, s.status, s.subscription.can_cancel, s.subscription.renews_at], ['trial_pass', 'pass', false, null])
  t.ok(s.subscription.ends_at)
  t.eq(s.plan.price_label, planPriceLabel(catalogPlan('trial_pass')))
})

await t.test('the meters count what has been used, and the extra voice interview balance is shown on any plan', async () => {
  const u = uid('s-used')
  await giveSubscription(u, 'basic_monthly')
  const a = await entitlementEngine.reserveUsage(u, 'text_interviews', {})
  t.eq(a.ok, true)
  await voiceCredits.adminGrant(u, { credits: 2, reason: 'test', actor: 'a' })
  const s = await getBillingSummary(u)
  const m = meters(s)
  t.eq([m.text_interviews.used, m.text_interviews.remaining, s.voice_credits.balance, m.voice_interviews.credits], [1, 4, 2, 2])
  const free = uid('s-free-credit')
  await voiceCredits.adminGrant(free, { credits: 1, reason: 'test', actor: 'a' })
  const f = await getBillingSummary(free)
  t.eq([meters(f).voice_interviews.included, f.voice_credits.balance], [false, 1], 'the plan has no voice, the person still holds one credit')
})

await t.test('payment history is the person\'s own paid orders, newest first, without unpaid orders or anyone else\'s payments', async () => {
  const u = uid('s-hist'); const other = uid('s-hist-other')
  const pay = async (userId, amount = 9900) => {
    const o = await createVoicePackOrder(userId, { provider })
    const p = paymentEntity({ order_id: o.order_id, amount })
    await razorpayEventHandler.handle('payment.captured', webhookEvent('payment.captured', { payment: p }))
    return p
  }
  const first = await pay(u)
  await new Promise((r) => setTimeout(r, 5))
  const second = await pay(u)
  await createVoicePackOrder(u, { provider }) // started, never paid
  await pay(other)
  const s = await getBillingSummary(u)
  t.eq(s.payments.map((p) => p.payment_id), [second.id, first.id])
  const row = s.payments[0]
  t.eq([row.plan_code, row.plan_name, row.amount_paise, row.amount_label, row.status, row.status_label], ['voice_pack_1', VOICE_PACK.name, 9900, '₹99', 'captured', 'Paid'])
  t.ok(row.date && !Number.isNaN(Date.parse(row.date)))
  await razorpayEventHandler.handle('refund.processed', webhookEvent('refund.processed', { refund: { id: 'rfnd_s1', payment_id: first.id, amount: 9900, status: 'processed' } }))
  const after = await getBillingSummary(u)
  const refunded = after.payments.find((p) => p.payment_id === first.id)
  t.eq([refunded.status, refunded.status_label, refunded.refunded_label], ['refunded', 'Refunded', '₹99'])
})

await t.test('the summary carries no email, phone, signatures or other people\'s ids', async () => {
  const u = uid('s-privacy'); const other = uid('s-privacy-other')
  const o = await createVoicePackOrder(u, { provider })
  const p = paymentEntity({ order_id: o.order_id, amount: 9900 })
  await razorpayEventHandler.handle('payment.captured', webhookEvent('payment.captured', { payment: p }))
  const o2 = await createVoicePackOrder(other, { provider })
  await razorpayEventHandler.handle('payment.captured', webhookEvent('payment.captured', { payment: paymentEntity({ order_id: o2.order_id, amount: 9900 }) }))
  const text = JSON.stringify(await getBillingSummary(u))
  t.ok(!/payer@example|9999912345|signature|order_|\bsub_/.test(text), 'nothing private in: ' + text.slice(0, 200))
  t.ok(!text.includes(other), 'no other user id')
  t.ok(text.includes(p.id), 'but the person\'s own payment id is there for their records')
})

await t.done()
