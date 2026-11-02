// Razorpay plans: made lazily on the first checkout, once even under a race, and never reused after the price changed.
// Also the provider's order / subscription / verify behaviour, against a stand-in for the Razorpay SDK (no network).
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/plan-sync.test.mjs
import { suite, dbSetup, uid, signCheckout, hmac } from './_helpers.mjs'

const t = suite('plan-sync')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { ensureRazorpayPlan } = await import('@/services/payments/providers/razorpay/plan-ensure')
const { syncPlans } = await import('@/services/payments/providers/razorpay/sync-plans')
const { catalogPlan } = await import('@/services/entitlements/plan.catalog')
await seedPlans()
const price = (code) => catalogPlan(code).price_paise // what the catalog charges today; these tests are about when a Razorpay plan is made, not what it costs
const plans = db.collection('pricing_plans')
const stored = async (code) => { const d = await plans.findOne({ code }); if (d) delete d._id; return d }

function fakeClient({ remotePlans = {}, failFetch = false, createDelay = 0, failCreate = false } = {}) {
  const calls = { plansCreate: [], plansFetch: [], orders: [], subs: [], cancel: [] }
  let n = 0
  return {
    calls,
    plans: {
      async create(body) { calls.plansCreate.push(body); if (createDelay) await new Promise((r) => setTimeout(r, createDelay)); if (failCreate) throw new Error('razorpay is down'); return { id: `plan_NEW${++n}`, ...body } },
      async fetch(id) { calls.plansFetch.push(id); if (failFetch) throw new Error('network'); if (!remotePlans[id]) throw new Error('not found'); return remotePlans[id] },
    },
    orders: { async create(body) { calls.orders.push(body); return { id: `order_T${++n}`, amount: body.amount, currency: body.currency, receipt: body.receipt, status: 'created' } } },
    subscriptions: {
      async create(body) { calls.subs.push(body); return { id: `sub_T${++n}`, status: 'created', short_url: 'https://rzp.io/x' } },
      async cancel(id, body) { calls.cancel.push([id, body]); return { id, status: 'active', ended_at: null } },
    },
  }
}
const providerFor = (client) => new RazorpayPaymentProvider({ client })

await t.test('the first checkout of a plan creates its Razorpay plan with the catalog price, and stamps what it was made for', async () => {
  const c = fakeClient(); const p = providerFor(c)
  const r = await ensureRazorpayPlan('basic_monthly', { provider: p })
  t.eq([r.created, r.razorpay_plan_id], [true, 'plan_NEW1'])
  const body = c.calls.plansCreate[0]
  t.eq([body.period, body.interval, body.item.amount, body.item.currency, body.item.name], ['monthly', 1, price('basic_monthly'), 'INR', 'Basic Monthly'])
  t.ok(/^Not Cooked Jobs/.test(body.item.description), body.item.description)
  t.ok(!/JobHunter/i.test(JSON.stringify(body)), 'old brand name is gone')
  const d = await stored('basic_monthly')
  t.eq([d.razorpay_plan_id, d.razorpay_plan_amount_paise, d.razorpay_plan_period, d.razorpay_plan_currency], ['plan_NEW1', price('basic_monthly'), 'monthly', 'INR'])
  const again = await ensureRazorpayPlan('basic_monthly', { provider: p })
  t.eq([again.created, again.razorpay_plan_id, c.calls.plansCreate.length, c.calls.plansFetch.length], [false, 'plan_NEW1', 1, 0], 'second checkout: no call to Razorpay at all')
})

await t.test('yearly plans are made with period yearly and their own price', async () => {
  const c = fakeClient(); const p = providerFor(c)
  await ensureRazorpayPlan('premium_yearly', { provider: p })
  t.eq([c.calls.plansCreate[0].period, c.calls.plansCreate[0].item.amount], ['yearly', price('premium_yearly')])
})

await t.test('five checkouts at once create exactly one Razorpay plan', async () => {
  const c = fakeClient({ createDelay: 60 }); const p = providerFor(c)
  const rs = await Promise.all(Array.from({ length: 5 }, () => ensureRazorpayPlan('premium_monthly', { provider: p })))
  t.eq(c.calls.plansCreate.length, 1)
  t.eq(new Set(rs.map((r) => r.razorpay_plan_id)).size, 1)
  t.eq(rs.filter((r) => r.created).length, 1)
})

await t.test('a price change makes a NEW plan; the old id is remembered and never used for the new price', async () => {
  const c = fakeClient(); const p = providerFor(c)
  await plans.updateOne({ code: 'basic_yearly' }, { $set: { razorpay_plan_id: 'plan_OLD_YEARLY', razorpay_plan_amount_paise: 150000, razorpay_plan_period: 'yearly', razorpay_plan_currency: 'INR' } })
  const r = await ensureRazorpayPlan('basic_yearly', { provider: p })
  t.eq([r.created, r.razorpay_plan_id === 'plan_OLD_YEARLY', r.replaced], [true, false, 'plan_OLD_YEARLY'])
  t.eq(c.calls.plansCreate[0].item.amount, price('basic_yearly'))
  const d = await stored('basic_yearly')
  t.eq([d.razorpay_plan_amount_paise, d.previous_razorpay_plan_ids], [price('basic_yearly'), ['plan_OLD_YEARLY']])
})

await t.test('an id the old sync made (price never recorded) is checked against Razorpay once, then trusted', async () => {
  const c = fakeClient({ remotePlans: { plan_LEGACY_OK: { item: { amount: price('premium_monthly'), currency: 'INR' }, period: 'monthly', interval: 1 } } }); const p = providerFor(c)
  await plans.updateOne({ code: 'premium_monthly' }, { $set: { razorpay_plan_id: 'plan_LEGACY_OK' }, $unset: { razorpay_plan_amount_paise: '', razorpay_plan_period: '', razorpay_plan_currency: '' } })
  const r = await ensureRazorpayPlan('premium_monthly', { provider: p })
  t.eq([r.created, r.razorpay_plan_id, r.verified, c.calls.plansCreate.length], [false, 'plan_LEGACY_OK', true, 0])
  await ensureRazorpayPlan('premium_monthly', { provider: p })
  t.eq(c.calls.plansFetch.length, 1, 'verified once, recorded')
  t.eq((await stored('premium_monthly')).razorpay_plan_amount_paise, price('premium_monthly'))
})

await t.test('an old id that charges a different amount is replaced, not used', async () => {
  const c = fakeClient({ remotePlans: { plan_LEGACY_BAD: { item: { amount: 19900, currency: 'INR' }, period: 'monthly', interval: 1 } } }); const p = providerFor(c)
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { razorpay_plan_id: 'plan_LEGACY_BAD' }, $unset: { razorpay_plan_amount_paise: '', razorpay_plan_period: '', razorpay_plan_currency: '' } })
  const r = await ensureRazorpayPlan('basic_monthly', { provider: p })
  t.eq([r.created, r.razorpay_plan_id !== 'plan_LEGACY_BAD', c.calls.plansCreate[0].item.amount], [true, true, price('basic_monthly')])
  t.eq((await stored('basic_monthly')).previous_razorpay_plan_ids, ['plan_LEGACY_BAD'])
})

await t.test('if Razorpay cannot be asked about an old id, the checkout fails instead of risking the wrong amount', async () => {
  const c = fakeClient({ failFetch: true }); const p = providerFor(c)
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { razorpay_plan_id: 'plan_UNKNOWN' }, $unset: { razorpay_plan_amount_paise: '', razorpay_plan_period: '', razorpay_plan_currency: '' } })
  let err = null
  try { await ensureRazorpayPlan('basic_monthly', { provider: p }) } catch (e) { err = e }
  t.eq([err?.code, c.calls.plansCreate.length], ['RZP_PLAN_UNVERIFIED', 0])
})

await t.test('only recurring catalog plans get a Razorpay plan', async () => {
  const p = providerFor(fakeClient())
  for (const [code, want] of [['free', 'PLAN_NOT_RECURRING'], ['trial_pass', 'PLAN_NOT_RECURRING'], ['no_such_plan', 'UNKNOWN_PLAN']]) {
    let err = null
    try { await ensureRazorpayPlan(code, { provider: p }) } catch (e) { err = e }
    t.eq(err?.code, want, code)
  }
})

await t.test('when Razorpay refuses to create the plan the lock is released and the next checkout can try again', async () => {
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { razorpay_plan_id: null, razorpay_plan_amount_paise: null } })
  let err = null
  try { await ensureRazorpayPlan('basic_monthly', { provider: providerFor(fakeClient({ failCreate: true })) }) } catch (e) { err = e }
  t.eq(err?.code, 'RZP_PLAN_CREATE_FAILED')
  const d = await stored('basic_monthly')
  t.eq([d.razorpay_plan_lock_until ?? null, d.razorpay_plan_lock_token ?? null], [null, null])
  const ok = await ensureRazorpayPlan('basic_monthly', { provider: providerFor(fakeClient()) })
  t.eq(ok.created, true)
})

await t.test('a plan someone else is making: wait for them and use their plan, or give up politely', async () => {
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { razorpay_plan_id: null, razorpay_plan_amount_paise: null, razorpay_plan_lock_until: new Date(Date.now() + 60000).toISOString(), razorpay_plan_lock_token: 'someone' } })
  const c = fakeClient()
  let slept = 0
  const sleep = async () => {
    if (++slept === 2) await plans.updateOne({ code: 'basic_monthly' }, { $set: { razorpay_plan_id: 'plan_BY_OTHER', razorpay_plan_amount_paise: price('basic_monthly'), razorpay_plan_period: 'monthly', razorpay_plan_currency: 'INR', razorpay_plan_lock_until: null, razorpay_plan_lock_token: null } })
  }
  const r = await ensureRazorpayPlan('basic_monthly', { provider: providerFor(c), sleep })
  t.eq([r.razorpay_plan_id, r.created, c.calls.plansCreate.length], ['plan_BY_OTHER', false, 0])
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { razorpay_plan_id: null, razorpay_plan_amount_paise: null, razorpay_plan_lock_until: new Date(Date.now() + 60000).toISOString(), razorpay_plan_lock_token: 'stuck' } })
  let err = null
  try { await ensureRazorpayPlan('basic_monthly', { provider: providerFor(fakeClient()), sleep: async () => {}, waitMs: 20 }) } catch (e) { err = e }
  t.eq(err?.code, 'RZP_PLAN_BUSY')
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { razorpay_plan_lock_until: null, razorpay_plan_lock_token: null } })
})

await t.test('the admin sync makes what is missing, skips what is current, and a dry run touches nothing', async () => {
  await plans.updateMany({ code: { $in: ['basic_monthly', 'premium_monthly', 'basic_yearly', 'premium_yearly'] } }, { $set: { razorpay_plan_id: null, razorpay_plan_amount_paise: null }, $unset: { razorpay_plan_period: '' } })
  const c = fakeClient(); const p = providerFor(c)
  const dry = await syncPlans({ dryRun: true, actor: 'test', provider: p })
  t.eq([dry.created.length, c.calls.plansCreate.length], [4, 0])
  const real = await syncPlans({ actor: 'test', provider: p })
  t.eq([real.created.map((x) => x.code).sort(), real.failed.length, real.skipped.map((x) => x.code).sort()], [['basic_monthly', 'basic_yearly', 'premium_monthly', 'premium_yearly'], 0, ['free', 'trial_pass']])
  const again = await syncPlans({ actor: 'test', provider: p })
  t.eq([again.created.length, c.calls.plansCreate.length], [0, 4])
})

await t.test('a subscription checkout uses the ensured plan id and records the subscription row', async () => {
  const c = fakeClient(); const p = providerFor(c)
  const u = uid('sub')
  const sub = await p.createSubscription({ userId: u, planCode: 'basic_monthly', metadata: { source: 'checkout' } })
  t.eq(c.calls.subs[0].plan_id, (await stored('basic_monthly')).razorpay_plan_id)
  const row = await db.collection('subscriptions').findOne({ provider_subscription_id: sub.id })
  t.eq([row.userId, row.plan_code, row.status, row.cancel_at_cycle_end], [u, 'basic_monthly', 'created', false])
  await t.rejects(() => p.createSubscription({ userId: u, planCode: 'trial_pass' }), 'a one-time plan is not a subscription')
  await t.rejects(() => p.createSubscription({ userId: u, planCode: 'nope' }), 'unknown plan')
})

await t.test('an order carries the amount the server chose and leaves a row saying who ordered it', async () => {
  const c = fakeClient(); const p = providerFor(c)
  const u = uid('order')
  const o = await p.createOrder({ userId: u, planCode: 'voice_pack_1', amountPaise: 9900, metadata: { kind: 'voice_pack' } })
  t.eq([c.calls.orders[0].amount, c.calls.orders[0].currency, c.calls.orders[0].notes], [9900, 'INR', { userId: u, planCode: 'voice_pack_1', kind: 'voice_pack' }])
  const row = await db.collection('payments').findOne({ provider_order_id: o.id })
  t.eq([row.userId, row.plan_code, row.amount_paise, row.status, row.kind], [u, 'voice_pack_1', 9900, 'created', 'order'])
  await t.rejects(() => p.createOrder({ userId: u, planCode: 'x', amountPaise: 0 }), 'zero amount')
  await t.rejects(() => p.createOrder({ userId: u, planCode: 'x', amountPaise: 9900.5 }), 'fractional amount')
  await t.rejects(() => p.createOrder({ userId: u, planCode: 'x', amountPaise: 9900, currency: 'USD' }), 'only INR')
})

await t.test('checkout signatures: orders sign order|payment, subscriptions payment|subscription (either order accepted), anything else is refused', async () => {
  const p = providerFor(fakeClient())
  const good = signCheckout('order_1', 'pay_1')
  t.eq((await p.verifyPayment({ orderId: 'order_1', paymentId: 'pay_1', signature: good })).valid, true)
  t.eq((await p.verifyPayment({ orderId: 'order_1', paymentId: 'pay_2', signature: good })).valid, false, 'different payment')
  t.eq((await p.verifyPayment({ orderId: 'order_2', paymentId: 'pay_1', signature: good })).valid, false, 'different order')
  t.eq((await p.verifyPayment({ orderId: 'order_1', paymentId: 'pay_1', signature: 'zz' })).valid, false, 'not hex')
  t.eq((await p.verifyPayment({ orderId: 'order_1', paymentId: 'pay_1', signature: '' })).valid, false, 'empty')
  const subSig = hmac('pay_9|sub_9', process.env.RAZORPAY_KEY_SECRET)
  t.eq((await p.verifyPayment({ subscriptionId: 'sub_9', paymentId: 'pay_9', signature: subSig })).valid, true, 'documented subscription order')
  t.eq((await p.verifyPayment({ subscriptionId: 'sub_9', paymentId: 'pay_9', signature: hmac('sub_9|pay_9', process.env.RAZORPAY_KEY_SECRET) })).valid, true, 'earlier order')
  t.eq((await p.verifyPayment({ subscriptionId: 'sub_8', paymentId: 'pay_9', signature: subSig })).valid, false, 'different subscription')
})

await t.test('the old brand is gone from the Razorpay provider and the checkout button', async () => {
  const fs = await import('node:fs')
  for (const f of ['services/payments/providers/razorpay/razorpay.provider.js', 'services/payments/providers/razorpay/plan-ensure.js', 'components/billing/razorpay-checkout-button.jsx']) {
    t.ok(!/JobHunter/i.test(fs.readFileSync(f, 'utf8')), `${f} still says JobHunter`)
  }
})

await t.done()
