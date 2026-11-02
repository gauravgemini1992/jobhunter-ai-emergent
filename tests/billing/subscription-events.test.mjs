// How a renewing plan's life is recorded from Razorpay's messages, when those messages are early, late, repeated or out of order.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/subscription-events.test.mjs
//
// Razorpay's own documentation says "authenticated" fires when the FIRST PAYMENT is made, and that payment may be only a small
// authorisation charge: it is not yet a paid plan. A plan is switched on when Razorpay calls the subscription active AND says until
// when the paid period runs. And since messages are retried and can overtake each other, an old one must never undo a newer one.
import { suite, dbSetup, uid, fakeRazorpay, webhookEvent, epochIn } from './_helpers.mjs'

const t = suite('subscription-events')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { startCheckout } = await import('@/services/payments/checkout.service')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
await seedPlans()

const subs = db.collection('subscriptions')
const provider = new RazorpayPaymentProvider({ client: fakeRazorpay() })
const opts = { provider, sleep: async () => {} }

const row = (id) => subs.findOne({ provider_subscription_id: id })
const planOf = async (userId) => (await entitlementEngine.getEffectivePlan(userId)).plan.code
const iso = (sec) => new Date(sec * 1000).toISOString()
const NOW = Math.floor(Date.now() / 1000)

async function fresh(label, planCode = 'basic_monthly') {
  const u = uid(label)
  const s = await startCheckout(u, { planCode }, opts)
  return { u, id: s.subscription_id }
}
const entity = (id, over = {}) => ({ id, entity: 'subscription', status: 'active', plan_id: 'plan_x', quantity: 1, paid_count: 1, remaining_count: 119, current_start: epochIn(-1), current_end: epochIn(29), ...over })
const deliver = (event, ent, at) => razorpayEventHandler.handle(event, webhookEvent(event, { subscription: ent, created_at: at }))
const AUTH = { status: 'authenticated', current_start: null, current_end: null, paid_count: 0 }

await t.test('"authenticated" records the step and switches nothing on', async () => {
  const { u, id } = await fresh('ev-auth')
  await deliver('subscription.authenticated', entity(id, AUTH), NOW)
  const r = await row(id)
  t.eq(r.status, 'authenticated')
  t.eq(r.current_end ?? null, null, 'no paid period was invented')
  t.eq(await planOf(u), 'free', 'the person is still on the Free plan until Razorpay says active')
})

await t.test('"authenticated" with a made-up end date still switches nothing on', async () => {
  const { u, id } = await fresh('ev-auth-end')
  await deliver('subscription.authenticated', entity(id, { status: 'authenticated', current_end: epochIn(30) }), NOW)
  t.eq((await row(id)).status, 'authenticated')
  t.eq(await planOf(u), 'free')
})

await t.test('"activated" switches the plan on, with the period Razorpay gives', async () => {
  const { u, id } = await fresh('ev-act')
  await deliver('subscription.authenticated', entity(id, AUTH), NOW)
  const end = epochIn(30)
  await deliver('subscription.activated', entity(id, { current_end: end }), NOW + 5)
  const r = await row(id)
  t.eq([r.status, r.current_end], ['active', iso(end)])
  t.eq(await planOf(u), 'basic_monthly')
})

await t.test('"activated" without an end date, or for a subscription Razorpay does not call active, switches nothing on', async () => {
  const a = await fresh('ev-noend')
  await deliver('subscription.activated', entity(a.id, { current_end: null }), NOW)
  t.eq([(await row(a.id)).status, await planOf(a.u)], ['created', 'free'])
  const b = await fresh('ev-notactive')
  await deliver('subscription.activated', entity(b.id, { status: 'authenticated' }), NOW)
  t.eq([(await row(b.id)).status, await planOf(b.u)], ['created', 'free'])
})

await t.test('a late copy of "authenticated" does not undo an active plan or wipe its period', async () => {
  const { u, id } = await fresh('ev-late-auth')
  const end = epochIn(30)
  await deliver('subscription.authenticated', entity(id, AUTH), NOW)
  await deliver('subscription.activated', entity(id, { current_end: end }), NOW + 10)
  await deliver('subscription.authenticated', entity(id, AUTH), NOW) // the retry of the first message, arriving last
  const r = await row(id)
  t.eq([r.status, r.current_end], ['active', iso(end)])
  t.eq(await planOf(u), 'basic_monthly')
})

await t.test('"authenticated" stamped in the very same second as "activated" cannot undo it either', async () => {
  const { id } = await fresh('ev-same-second')
  const end = epochIn(30)
  await deliver('subscription.activated', entity(id, { current_end: end }), NOW + 20)
  await deliver('subscription.authenticated', entity(id, AUTH), NOW + 20)
  const r = await row(id)
  t.eq([r.status, r.current_end], ['active', iso(end)])
})

await t.test('an old "activated" cannot pull a renewed period back, whatever order the messages arrive in', async () => {
  const { id } = await fresh('ev-period')
  const first = epochIn(30), second = epochIn(60)
  await deliver('subscription.charged', entity(id, { current_end: second, paid_count: 2 }), NOW + 100)
  await deliver('subscription.activated', entity(id, { current_end: first }), NOW + 50)
  t.eq((await row(id)).current_end, iso(second), 'by the time the message was written')
  // and even a message with a newer stamp but an older picture of the period changes nothing
  await deliver('subscription.charged', entity(id, { current_end: first }), NOW + 150)
  t.eq((await row(id)).current_end, iso(second), 'by the period it describes')
})

await t.test('an old "halted" or "paused" cannot undo a newer renewal; a newer one still applies', async () => {
  const { u, id } = await fresh('ev-halt')
  await deliver('subscription.charged', entity(id, { current_end: epochIn(30) }), NOW + 100)
  await deliver('subscription.halted', entity(id, { status: 'halted' }), NOW + 90)
  t.eq((await row(id)).status, 'active', 'the stale halt is ignored')
  await deliver('subscription.paused', entity(id, { status: 'paused' }), NOW + 80)
  t.eq((await row(id)).status, 'active', 'and so is a stale pause')
  await deliver('subscription.halted', entity(id, { status: 'halted' }), NOW + 110)
  t.eq([(await row(id)).status, await planOf(u)], ['halted', 'free'], 'a genuine, newer halt ends the access')
  await deliver('subscription.activated', entity(id, { current_end: epochIn(30) }), NOW + 105)
  t.eq((await row(id)).status, 'halted', 'an "activated" older than the halt does not bring it back')
  await deliver('subscription.charged', entity(id, { current_end: epochIn(31) }), NOW + 120)
  t.eq([(await row(id)).status, await planOf(u)], ['active', 'basic_monthly'], 'a payment after the halt does')
})

await t.test('a message that is repeated exactly changes nothing the second time', async () => {
  const { id } = await fresh('ev-repeat')
  const e = entity(id, { current_end: epochIn(30) })
  await deliver('subscription.activated', e, NOW + 5)
  const once = await row(id)
  await deliver('subscription.activated', e, NOW + 5)
  const twice = await row(id)
  t.eq([twice.status, twice.current_end, twice.current_start], [once.status, once.current_end, once.current_start])
})

await t.test('an ended subscription stays ended whatever arrives afterwards', async () => {
  const { u, id } = await fresh('ev-ended')
  await deliver('subscription.activated', entity(id, { current_end: epochIn(30) }), NOW + 5)
  await deliver('subscription.cancelled', entity(id, { status: 'cancelled', ended_at: NOW + 6 }), NOW + 6)
  for (const ev of ['subscription.activated', 'subscription.charged', 'subscription.resumed', 'subscription.authenticated', 'subscription.halted']) {
    await deliver(ev, entity(id, { current_end: epochIn(40) }), NOW + 50)
  }
  t.eq([(await row(id)).status, await planOf(u)], ['cancelled', 'free'])
})

await t.test('a failed renewal charge ("pending") is noted without cutting a period that is already paid for', async () => {
  const { u, id } = await fresh('ev-pending')
  await deliver('subscription.activated', entity(id, { current_end: epochIn(10) }), NOW + 5)
  await deliver('subscription.pending', entity(id, { status: 'pending' }), NOW + 10)
  const r = await row(id)
  t.eq(r.status, 'active', 'access runs to the end of the paid period')
  t.ok(r.pending_since, 'the failed charge is on the record')
  t.eq(await planOf(u), 'basic_monthly')
  await deliver('subscription.charged', entity(id, { current_end: epochIn(40) }), NOW + 20)
  t.eq((await row(id)).pending_since ?? null, null, 'the next successful charge clears it')
})

await t.done()
