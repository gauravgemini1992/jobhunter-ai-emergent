// One person, one renewing plan: a second click while the first payment is still being confirmed must not start (and bill) a second
// subscription, and "Cancel renewal" must stop EVERY renewal the person has, not just the one it happens to find first.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/duplicate-subscription.test.mjs
//
// Facts from Razorpay's documentation that the behaviour rests on: a subscription is `created` until the customer authenticates,
// `authenticated` once the first payment is made (which may be only a small authorisation charge), `active` when billing runs;
// `cancel_at_cycle_end` only means something while a billing cycle is running, so a subscription that has not been charged yet
// (created / authenticated) or whose charges have stopped (pending / halted) is cancelled straight away.
import { suite, dbSetup, uid, giveSubscription, fakeRazorpay, webhookEvent, epochIn } from './_helpers.mjs'

const t = suite('duplicate-subscription')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { startCheckout } = await import('@/services/payments/checkout.service')
const { cancelOwnSubscription, adminCancelSubscription } = await import('@/services/payments/subscription-cancel')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
await seedPlans()

const subs = db.collection('subscriptions')
const client = fakeRazorpay()
const provider = new RazorpayPaymentProvider({ client })
const opts = { provider, sleep: async () => {} }
const code = async (fn) => { try { await fn(); return null } catch (e) { return { code: e.code, status: e.status, message: e.message } } }
const row = (id) => subs.findOne({ provider_subscription_id: id })
const NOW = Math.floor(Date.now() / 1000)
const entity = (id, over = {}) => ({ id, entity: 'subscription', status: 'active', quantity: 1, paid_count: 1, remaining_count: 119, current_start: epochIn(-1), current_end: epochIn(29), ...over })
const deliver = (event, ent, at = NOW) => razorpayEventHandler.handle(event, webhookEvent(event, { subscription: ent, created_at: at }))
const remote = (id, over) => { client.state.subscriptions[id] = entity(id, over) }

// ------------------------------------------------------------------ starting a checkout while an earlier one is open

await t.test('a second click on the same plan re-opens the same checkout instead of making another subscription', async () => {
  const u = uid('dup-reuse')
  const a = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  remote(a.subscription_id, { status: 'created', current_end: null, current_start: null, paid_count: 0 })
  const made = client.calls.subsCreate.length
  const b = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  t.eq([b.kind, b.subscription_id, client.calls.subsCreate.length], ['subscription', a.subscription_id, made])
  t.eq([b.short_url, b.plan.code, !!b.key_id], [a.short_url, 'basic_monthly', true])
  t.eq(await subs.countDocuments({ userId: u }), 1)
})

await t.test('choosing another plan is fine while the earlier checkout is still unpaid at Razorpay', async () => {
  const u = uid('dup-switch')
  const a = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  remote(a.subscription_id, { status: 'created', current_end: null, current_start: null, paid_count: 0 })
  const b = await startCheckout(u, { planCode: 'premium_monthly' }, opts)
  t.ok(b.subscription_id && b.subscription_id !== a.subscription_id)
  t.eq(await subs.countDocuments({ userId: u }), 2)
})

await t.test('when the earlier checkout WAS paid (not recorded yet), no second subscription is made and the person is told to wait', async () => {
  for (const [label, wanted] of [['other', 'premium_monthly'], ['same', 'basic_monthly']]) {
    const u = uid(`dup-paid-${label}`)
    const a = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
    remote(a.subscription_id, { status: 'authenticated', current_end: null, current_start: null, paid_count: 0 })
    const made = client.calls.subsCreate.length
    const e = await code(() => startCheckout(u, { planCode: wanted }, opts))
    t.eq([e.code, e.status], ['PAYMENT_IN_PROGRESS', 409], label)
    t.ok(/do not pay again/i.test(e.message) && /billing@notcookedjobs\.com/.test(e.message), e.message)
    t.eq(client.calls.subsCreate.length, made, `nothing new was created (${label})`)
    t.eq((await row(a.subscription_id)).status, 'authenticated', 'the step is on the record')
    t.eq((await entitlementEngine.getEffectivePlan(u)).plan.code, 'free', 'and nothing is switched on by it')
  }
})

await t.test('if Razorpay already has it active, the plan is switched on right then and the second purchase is refused', async () => {
  const u = uid('dup-heal')
  const a = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  remote(a.subscription_id, { status: 'active' })
  const e = await code(() => startCheckout(u, { planCode: 'premium_monthly' }, opts))
  t.eq([e.code, e.status], ['ALREADY_SUBSCRIBED', 409])
  t.eq([(await row(a.subscription_id)).status, (await entitlementEngine.getEffectivePlan(u)).plan.code], ['active', 'basic_monthly'])
})

await t.test('an abandoned checkout (half an hour old, never paid) is forgotten: a fresh one is made without asking Razorpay', async () => {
  const u = uid('dup-old')
  const a = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  const longAgo = new Date(Date.now() - 2 * 3600e3).toISOString()
  await subs.updateOne({ provider_subscription_id: a.subscription_id }, { $set: { created_at: longAgo, updated_at: longAgo } })
  const fetches = client.calls.subsFetch.length
  const b = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  t.ok(b.subscription_id !== a.subscription_id)
  t.eq(client.calls.subsFetch.length, fetches)
})

await t.test('if Razorpay cannot be asked about the earlier checkout, nothing new is made (better to wait than to bill twice)', async () => {
  const u = uid('dup-unsure')
  const a = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  client.state.subscriptions[a.subscription_id] = () => { throw Object.assign(new Error('gateway timeout'), { statusCode: 503 }) }
  const made = client.calls.subsCreate.length
  const e = await code(() => startCheckout(u, { planCode: 'premium_monthly' }, opts))
  t.eq([e.code, e.status], ['CHECKOUT_UNAVAILABLE', 503])
  t.eq(client.calls.subsCreate.length, made)
})

await t.test('an earlier checkout Razorpay has never heard of, or has closed, does not stand in the way', async () => {
  const u = uid('dup-gone')
  const a = await startCheckout(u, { planCode: 'basic_monthly' }, opts) // not in the stand-in's records: "not found"
  const b = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  t.ok(b.subscription_id !== a.subscription_id)
  remote(b.subscription_id, { status: 'expired', current_end: null })
  const c = await startCheckout(u, { planCode: 'basic_monthly' }, opts)
  t.ok(c.subscription_id !== b.subscription_id)
})

// ------------------------------------------------------------------ two live renewals

await t.test('a second renewing plan that goes live while one already runs is flagged for a person, and nothing else changes', async () => {
  const u = uid('dup-flag')
  const first = await giveSubscription(u, 'basic_monthly')
  const second = await giveSubscription(u, 'premium_monthly', { status: 'created', daysLeft: 0, extra: { current_end: null } })
  await deliver('subscription.activated', entity(second.provider_subscription_id, { current_end: epochIn(30) }))
  const r = await row(second.provider_subscription_id)
  t.eq([r.status, r.duplicate_of, r.needs_attention], ['active', first.provider_subscription_id, 'duplicate_subscription'])
  const f = await row(first.provider_subscription_id)
  t.eq([f.status, f.needs_attention ?? null], ['active', null], 'the plan that was there first is untouched')
})

await t.test('a Trial Pass next to a paid plan, or an old plan that is already ending, is not a duplicate', async () => {
  const u = uid('dup-ok')
  await giveSubscription(u, 'trial_pass', { daysLeft: 3, extra: { kind: 'one_time', provider_subscription_id: null } })
  const paid = await giveSubscription(u, 'basic_monthly', { status: 'created', daysLeft: 0, extra: { current_end: null } })
  await deliver('subscription.activated', entity(paid.provider_subscription_id))
  t.eq((await row(paid.provider_subscription_id)).needs_attention ?? null, null)
  const v = uid('dup-ending')
  await giveSubscription(v, 'basic_monthly', { status: 'cancelled', daysLeft: 9, extra: { cancel_at_cycle_end: true } })
  const next = await giveSubscription(v, 'premium_monthly', { status: 'created', daysLeft: 0, extra: { current_end: null } })
  await deliver('subscription.activated', entity(next.provider_subscription_id))
  t.eq((await row(next.provider_subscription_id)).needs_attention ?? null, null)
})

// ------------------------------------------------------------------ cancel

await t.test('"Cancel renewal" stops every renewal the person has, and asking again changes nothing', async () => {
  const u = uid('cx-two')
  const a = await giveSubscription(u, 'basic_monthly', { daysLeft: 12 })
  const b = await giveSubscription(u, 'premium_monthly', { daysLeft: 27 })
  const calls = client.calls.cancel.length
  const r = await cancelOwnSubscription(u, {}, opts)
  t.eq([r.ok, r.already, r.cancel_at_cycle_end, r.count], [true, false, true, 2])
  t.eq(client.calls.cancel.slice(calls).map((c) => [c[0], c[1].cancel_at_cycle_end]).sort(), [[a.provider_subscription_id, 1], [b.provider_subscription_id, 1]].sort())
  t.eq([(await row(a.provider_subscription_id)).cancel_at_cycle_end, (await row(b.provider_subscription_id)).cancel_at_cycle_end], [true, true])
  const again = await cancelOwnSubscription(u, {}, opts)
  t.eq([again.ok, again.already, client.calls.cancel.length], [true, true, calls + 2])
  t.eq((await entitlementEngine.getEffectivePlan(u)).plan.code, 'premium_monthly', 'both plans stay until the cycle they paid for ends')
})

await t.test('a renewal that is not being billed (not charged yet, failing, or given up on) is cancelled at once; the running one at the end of its cycle', async () => {
  const u = uid('cx-mixed')
  const live = await giveSubscription(u, 'basic_monthly', { daysLeft: 15 })
  const halted = await giveSubscription(u, 'premium_monthly', { status: 'halted', daysLeft: -20 })
  const auth = await giveSubscription(u, 'basic_yearly', { status: 'authenticated', daysLeft: 0, extra: { current_end: null } })
  const calls = client.calls.cancel.length
  const r = await cancelOwnSubscription(u, {}, opts)
  t.eq([r.ok, r.count], [true, 3])
  const sent = Object.fromEntries(client.calls.cancel.slice(calls).map((c) => [c[0], c[1].cancel_at_cycle_end]))
  t.eq(sent[live.provider_subscription_id], 1, 'the running plan: end of cycle')
  t.eq(sent[halted.provider_subscription_id], 0, 'nothing is being billed: now')
  t.eq(sent[auth.provider_subscription_id], 0, 'not charged yet: now')
  t.eq([(await row(halted.provider_subscription_id)).status, (await row(auth.provider_subscription_id)).status, (await row(live.provider_subscription_id)).status], ['cancelled', 'cancelled', 'active'])
  t.eq((await entitlementEngine.getEffectivePlan(u)).plan.code, 'basic_monthly', 'the paid plan keeps running to the end of its cycle')
})

await t.test('naming a subscription cancels only that one', async () => {
  const u = uid('cx-named')
  const a = await giveSubscription(u, 'basic_monthly', { daysLeft: 10 })
  const b = await giveSubscription(u, 'premium_monthly', { daysLeft: 20 })
  const r = await cancelOwnSubscription(u, { providerSubscriptionId: a.provider_subscription_id }, opts)
  t.eq([r.ok, r.count], [true, 1])
  t.eq([!!(await row(a.provider_subscription_id)).cancel_at_cycle_end, !!(await row(b.provider_subscription_id)).cancel_at_cycle_end], [true, false])
})

await t.test('if Razorpay took the cancellation but our record missed it, asking again repairs the record instead of failing for ever', async () => {
  const u = uid('cx-repair')
  const a = await giveSubscription(u, 'basic_monthly', { daysLeft: 18 })
  const refusing = new RazorpayPaymentProvider({ client: fakeRazorpay({ failSubscriptionCancel: true, subscriptions: { [a.provider_subscription_id]: entity(a.provider_subscription_id, { has_scheduled_changes: true, change_scheduled_at: epochIn(18) }) } }) })
  const r = await cancelOwnSubscription(u, {}, { provider: refusing })
  t.eq([r.ok, r.cancel_at_cycle_end], [true, true])
  const saved = await row(a.provider_subscription_id)
  t.eq([saved.cancel_at_cycle_end, !!saved.cancel_requested_at], [true, true])
  // but a refusal with nothing scheduled at Razorpay is still a failure, and nothing is marked
  const b = await giveSubscription(u, 'premium_monthly', { daysLeft: 18 })
  const refusing2 = new RazorpayPaymentProvider({ client: fakeRazorpay({ failSubscriptionCancel: true, subscriptions: { [b.provider_subscription_id]: entity(b.provider_subscription_id) } }) })
  const e = await code(() => cancelOwnSubscription(u, { providerSubscriptionId: b.provider_subscription_id }, { provider: refusing2 }))
  t.eq(e.code, 'CANCEL_FAILED')
  t.eq(!!(await row(b.provider_subscription_id)).cancel_at_cycle_end, false)
})

await t.test('an operator\'s cancel ends the plan at the end of the cycle unless "now" is asked for in so many words', async () => {
  const u = uid('cx-admin')
  const a = await giveSubscription(u, 'basic_monthly', { daysLeft: 14 })
  await adminCancelSubscription({ providerSubscriptionId: a.provider_subscription_id, actor: 'admin_1', reason: 'asked nicely' }, opts)
  t.eq(client.calls.cancel.at(-1)[1].cancel_at_cycle_end, 1)
  t.eq((await row(a.provider_subscription_id)).status, 'active')
  const b = await giveSubscription(u, 'premium_monthly', { daysLeft: 14 })
  await adminCancelSubscription({ providerSubscriptionId: b.provider_subscription_id, actor: 'admin_1', reason: 'chargeback', immediate: true }, opts)
  t.eq(client.calls.cancel.at(-1)[1].cancel_at_cycle_end, 0)
  t.eq((await row(b.provider_subscription_id)).status, 'cancelled')
})

await t.done()
