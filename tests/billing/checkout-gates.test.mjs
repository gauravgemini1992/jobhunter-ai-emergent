// Two things that must stop a checkout BEFORE any money is asked for:
//   1. a plan whose stored copy has not had the catalog upgrade (the page shows today's price, the database still holds an older
//      one): selling it would charge a price the person was never shown;
//   2. a Trial Pass bought by someone whose month of AI actions is already used up (the pass's pool is smaller than what they have
//      used, so the pass would give them nothing for what they paid).
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/checkout-gates.test.mjs
import { suite, dbSetup, uid, fakeRazorpay } from './_helpers.mjs'

const t = suite('checkout-gates')
const db = await dbSetup()
const { seedPlans, PLAN_CATALOG_VERSION } = await import('@/services/entitlements/plan.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { startCheckout } = await import('@/services/payments/checkout.service')
const { usageService } = await import('@/services/usage/usage.service')
const { AI_FAIR_USAGE_CODE } = await import('@/services/entitlements/feature.registry')
const { nextResetIso } = await import('@/services/entitlements/atomic-usage')
const { formatResetDate } = await import('@/lib/billing/limit-error')
const { catalogPlan } = await import('@/services/entitlements/plan.catalog')
await seedPlans()
const price = (code) => catalogPlan(code).price_paise // what the catalog charges today

const plans = db.collection('pricing_plans')
const client = fakeRazorpay()
const provider = new RazorpayPaymentProvider({ client })
const opts = { provider }
const code = async (fn) => { try { await fn(); return null } catch (e) { return { code: e.code, status: e.status, message: e.message, extra: e.extra } } }
const useAi = async (userId, n) => { for (let i = 0; i < n; i++) await usageService.increment(userId, AI_FAIR_USAGE_CODE, { reset: 'monthly' }) }

// What was logged while `fn` ran (the logger writes one JSON object per line to the console).
async function logged(fn) {
  const lines = []
  const real = console.log
  console.log = (...a) => { try { lines.push(JSON.parse(a[0])) } catch { lines.push({ raw: String(a[0]) }) } }
  try { await fn() } finally { console.log = real }
  return lines
}

// ------------------------------------------------------------------ 1. the catalog upgrade must have been applied

await t.test('a plan stored under an older catalog is not sold: nothing is asked of Razorpay and the operator is told why', async () => {
  const u = uid('gate-old')
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { catalog_version: PLAN_CATALOG_VERSION - 1 } })
  const made = client.calls.subsCreate.length, planMade = client.calls.plansCreate.length
  let err
  const lines = await logged(async () => { err = await code(() => startCheckout(u, { planCode: 'basic_monthly' }, opts)) })
  t.eq([err?.code, err?.status], ['CHECKOUT_UNAVAILABLE', 503])
  t.eq([client.calls.subsCreate.length, client.calls.plansCreate.length], [made, planMade], 'no subscription and no Razorpay plan was made')
  const note = lines.find((l) => l.level === 'error' && /catalog/i.test(l.msg || ''))
  t.ok(note, 'an error line tells the operator to run the catalog upgrade')
  t.ok(/upgrade/i.test(note.msg), note?.msg)
  t.eq(note.plan, 'basic_monthly')
})

await t.test('a stored plan with no catalog version at all is held back the same way', async () => {
  const u = uid('gate-none')
  await plans.updateOne({ code: 'basic_monthly' }, { $unset: { catalog_version: '' } })
  t.eq((await code(() => startCheckout(u, { planCode: 'basic_monthly' }, opts)))?.code, 'CHECKOUT_UNAVAILABLE')
})

await t.test('the one-time products are gated too (a Trial Pass stored under an older catalog)', async () => {
  const u = uid('gate-trial')
  await plans.updateOne({ code: 'trial_pass' }, { $set: { catalog_version: 1 } })
  const orders = client.calls.orders.length
  t.eq((await code(() => startCheckout(u, { planCode: 'trial_pass' }, opts)))?.code, 'CHECKOUT_UNAVAILABLE')
  t.eq(client.calls.orders.length, orders, 'no order was made')
})

await t.test('once the upgrade has been applied the same checkout goes through', async () => {
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { catalog_version: PLAN_CATALOG_VERSION } })
  await plans.updateOne({ code: 'trial_pass' }, { $set: { catalog_version: PLAN_CATALOG_VERSION } })
  const sub = await startCheckout(uid('gate-ok'), { planCode: 'basic_monthly' }, opts)
  t.eq([sub.kind, sub.plan.code, sub.plan.price_paise], ['subscription', 'basic_monthly', price('basic_monthly')])
  const order = await startCheckout(uid('gate-ok2'), { planCode: 'trial_pass' }, opts)
  t.eq([order.kind, order.amount], ['order', price('trial_pass')])
})

await t.test('the extra voice interview is not a stored plan, so it is never held back by this', async () => {
  const o = await startCheckout(uid('gate-voice'), { planCode: 'voice_pack_1' }, opts)
  t.eq([o.kind, o.amount], ['order', 9900])
})

await t.test('a plan the catalog does not know (one an operator added) is left to the operator', async () => {
  await plans.insertOne({ id: 'plan_custom', code: 'custom_pass', name: 'Custom pass', price_paise: 5000, currency: 'INR', duration_days: 10, trial: false, renewable: false, active: true, visible: false, priority: 1, entitlements: {} })
  const o = await startCheckout(uid('gate-custom'), { planCode: 'custom_pass' }, opts)
  t.eq([o.kind, o.amount], ['order', 5000])
})

// ------------------------------------------------------------------ 2. a Trial Pass must be worth buying

await t.test('a Trial Pass is refused to someone whose AI actions for the month are already used up, and nothing is ordered', async () => {
  const u = uid('trial-used')
  await useAi(u, 20) // the pass's pool is 20
  const orders = client.calls.orders.length
  const e = await code(() => startCheckout(u, { planCode: 'trial_pass' }, opts))
  t.eq([e?.code, e?.status], ['TRIAL_POOL_USED', 409])
  t.ok(e.message.includes(formatResetDate(nextResetIso('monthly'))), `the message names the day it starts again: ${e?.message}`)
  t.ok(/Trial Pass/.test(e.message) && !/undefined|null/.test(e.message), e.message)
  t.eq(e.extra.resets_at, nextResetIso('monthly'))
  t.eq(client.calls.orders.length, orders, 'no Razorpay order was made')
})

await t.test('more than the pass allows is refused too, and one action short of it is still sold', async () => {
  const over = uid('trial-over'); await useAi(over, 35)
  t.eq((await code(() => startCheckout(over, { planCode: 'trial_pass' }, opts)))?.code, 'TRIAL_POOL_USED')
  const near = uid('trial-near'); await useAi(near, 19)
  const o = await startCheckout(near, { planCode: 'trial_pass' }, opts)
  t.eq([o.kind, o.amount], ['order', price('trial_pass')])
})

await t.test('the same person can still buy the plans and the voice interview: only the Trial Pass is held back', async () => {
  const u = uid('trial-used-other'); await useAi(u, 25)
  t.eq((await startCheckout(u, { planCode: 'voice_pack_1' }, opts)).kind, 'order')
  t.eq((await startCheckout(u, { planCode: 'basic_monthly' }, opts)).kind, 'subscription')
})

await t.test('someone who has used nothing buys the pass as before', async () => {
  const o = await startCheckout(uid('trial-fresh'), { planCode: 'trial_pass' }, opts)
  t.eq([o.kind, o.plan.code, o.amount], ['order', 'trial_pass', price('trial_pass')])
})

await t.done()
