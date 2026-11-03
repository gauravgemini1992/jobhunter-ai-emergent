// What an operator can do: look at a person's extra voice interviews, give or take them with a reason, give an interview back,
// preview or run the plan-catalog upgrade, and end a subscription. Each call that changes something comes back with the entry
// the route writes to the audit log. The routes themselves must sit behind the admin guard.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/admin-billing.test.mjs
import { readFileSync } from 'node:fs'
import { suite, dbSetup, uid, giveSubscription, fakeRazorpay } from './_helpers.mjs'

const t = suite('admin-billing')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { seedFeatureRegistry } = await import('@/services/entitlements/feature.registry')
const { catalogPlan } = await import('@/services/entitlements/plan.catalog')
const { adminBillingRoute } = await import('@/services/payments/admin-billing')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const gate = await import('@/services/entitlements/interview-limits')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
await seedPlans(); await seedFeatureRegistry()

const client = fakeRazorpay()
const provider = new RazorpayPaymentProvider({ client })
const ACTOR = 'admin_user_1'
const call = (method, route, body = {}, query = '') => adminBillingRoute({ route, method, url: `https://x.test/api${route}${query}`, readBody: async () => body, actor: ACTOR, provider })
const post = (route, body) => call('POST', route, body)
const get = (route, query) => call('GET', route, {}, query)
let n = 0
const sid = () => `sess_ab_${++n}_${Math.random().toString(36).slice(2, 7)}`

await t.test('routes that are not billing routes are left alone (null), whatever the method', async () => {
  for (const [m, r] of [['GET', '/admin/users/list'], ['POST', '/admin/voice-credits/unknown'], ['GET', '/admin/voice-credits/grant'], ['GET', '/admin/entitlements/upgrade-plans'], ['GET', '/admin/payments/subscription/cancel'], ['DELETE', '/admin/voice-credits']]) {
    t.eq(await call(m, r), null, `${m} ${r}`)
  }
})

await t.test('voice credits: the view shows balance, totals, ledger and a check that the ledger adds up', async () => {
  const u = uid('ab-view')
  const none = await get('/admin/voice-credits')
  t.eq([none.status, none.body.code], [400, 'USER_REQUIRED'])
  const empty = await get('/admin/voice-credits', `?user_id=${u}`)
  t.eq([empty.status, empty.body.balance, empty.body.ledger.length, empty.body.reconcile.ok], [200, 0, 0, true])
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_AB_V1', orderId: 'order_AB_V1', amountPaise: 9900 })
  const v = await get('/admin/voice-credits', `?user_id=${u}`)
  t.eq([v.body.user_id, v.body.balance, v.body.totals.granted, v.body.ledger.length, v.body.reconcile.ok, v.body.open_flags], [u, 1, 1, 1, true, 0])
  t.eq(v.audit, undefined, 'looking is not audited as a change')
})

await t.test('voice credits: grant needs a reason and a whole number of credits, and is safe to repeat with the same key', async () => {
  const u = uid('ab-grant')
  t.eq((await post('/admin/voice-credits/grant', { credits: 1, reason: 'sorry' })).body.code, 'USER_REQUIRED')
  const noReason = await post('/admin/voice-credits/grant', { user_id: u, credits: 1 })
  t.eq([noReason.status, noReason.body.code], [400, 'REASON_REQUIRED'])
  for (const credits of [0, -1, 1.5, '2', null, undefined, 21, 1000]) {
    const r = await post('/admin/voice-credits/grant', { user_id: u, credits, reason: 'x' })
    t.eq([r.status, r.body.code], [400, 'BAD_AMOUNT'], `credits ${String(credits)}`)
  }
  t.eq((await voiceCredits.getBalance(u)).balance, 0, 'refusals changed nothing')
  const a = await post('/admin/voice-credits/grant', { user_id: u, credits: 2, reason: 'Interview dropped; support ticket 41', idempotency_key: 'ticket-41' })
  t.eq([a.status, a.body.ok, a.body.applied, a.body.balance], [200, true, true, 2])
  t.eq([a.audit.action, a.audit.resource, a.audit.details.credits, a.audit.details.reason, a.audit.details.balance], ['voice_credit.grant', u, 2, 'Interview dropped; support ticket 41', 2])
  const again = await post('/admin/voice-credits/grant', { user_id: u, credits: 2, reason: 'Interview dropped; support ticket 41', idempotency_key: 'ticket-41' })
  t.eq([again.status, again.body.applied, again.body.replay, again.body.balance], [200, false, true, 2])
  const other = await post('/admin/voice-credits/grant', { user_id: u, credits: 1, reason: 'goodwill', idempotency_key: 'ticket-42' })
  t.eq(other.body.balance, 3)
  const ledger = (await voiceCredits.listLedger(u)).map((r) => [r.type, r.delta, r.actor])
  t.eq(ledger, [['admin_grant', 2, ACTOR], ['admin_grant', 1, ACTOR]], 'the operator is on every ledger row')
  const badKey = await post('/admin/voice-credits/grant', { user_id: u, credits: 1, reason: 'x', idempotency_key: 'has spaces and / slashes' })
  t.eq([badKey.status, badKey.body.code], [400, 'BAD_IDEMPOTENCY_KEY'])
})

await t.test('voice credits: remove takes credits back with a reason, and never below zero', async () => {
  const u = uid('ab-remove')
  await post('/admin/voice-credits/grant', { user_id: u, credits: 2, reason: 'seed' })
  t.eq((await post('/admin/voice-credits/remove', { user_id: u, credits: 1 })).body.code, 'REASON_REQUIRED')
  const r = await post('/admin/voice-credits/remove', { user_id: u, credits: 1, reason: 'granted twice by mistake' })
  t.eq([r.status, r.body.balance, r.audit.action], [200, 1, 'voice_credit.remove'])
  const tooMany = await post('/admin/voice-credits/remove', { user_id: u, credits: 5, reason: 'oops' })
  t.eq([tooMany.status, tooMany.body.ok, tooMany.body.code, tooMany.body.balance], [409, false, 'NO_CREDIT', 1])
  t.ok(tooMany.audit && tooMany.audit.details.ok === false, 'the refused attempt is audited too')
  t.eq((await voiceCredits.getBalance(u)).balance, 1)
})

await t.test('voice credits: restore gives back one spend, once; an unknown spend is a 404', async () => {
  const u = uid('ab-restore')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_AB_R1', orderId: 'order_AB_R1', amountPaise: 9900 })
  await voiceCredits.use(u, { key: 'use:chg_ab_1', sessionId: 'sess_ab_r1', reason: 'interview' })
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
  t.eq((await post('/admin/voice-credits/restore', { user_id: u, use_key: 'use:chg_ab_1' })).body.code, 'REASON_REQUIRED')
  const r = await post('/admin/voice-credits/restore', { user_id: u, use_key: 'use:chg_ab_1', reason: 'video would not start' })
  t.eq([r.status, r.body.applied, r.body.balance, r.audit.action], [200, true, 1, 'voice_credit.restore'])
  const again = await post('/admin/voice-credits/restore', { user_id: u, use_key: 'use:chg_ab_1', reason: 'video would not start' })
  t.eq([again.status, again.body.applied, again.body.replay, again.body.balance], [200, false, true, 1])
  const unknown = await post('/admin/voice-credits/restore', { user_id: u, use_key: 'use:never_happened', reason: 'x' })
  t.eq([unknown.status, unknown.body.code], [404, 'NOT_SPENT'])
  const wrongPerson = await post('/admin/voice-credits/restore', { user_id: uid('ab-else'), use_key: 'use:chg_ab_1', reason: 'x' })
  t.eq([wrongPerson.status, wrongPerson.body.code], [404, 'NOT_SPENT'])
})

await t.test('voice credits: a refund after the credit was spent leaves a flag; the operator resolves it and the view shows it closed', async () => {
  const u = uid('ab-flag')
  await voiceCredits.grantForPayment(u, { paymentId: 'pay_AB_F1', orderId: 'order_AB_F1', amountPaise: 9900 })
  await voiceCredits.use(u, { key: 'use:chg_ab_f1', sessionId: 'sess_ab_f1' })
  await voiceCredits.revokeForRefund(u, { paymentId: 'pay_AB_F1', refundId: 'rfnd_AB_F1', refundedPaise: 9900 })
  const open = await get('/admin/voice-credits', `?user_id=${u}`)
  t.eq([open.body.open_flags, open.body.flags.length, open.body.flags[0].type], [1, 1, 'refund_after_spend'])
  const flagId = open.body.flags[0].id
  t.eq((await post('/admin/voice-credits/resolve-flag', { user_id: u })).body.code, 'FLAG_REQUIRED')
  const missing = await post('/admin/voice-credits/resolve-flag', { user_id: u, flag_id: 'flag_nope', note: 'x' })
  t.eq([missing.status, missing.body.code], [404, 'FLAG_NOT_FOUND'])
  const done = await post('/admin/voice-credits/resolve-flag', { user_id: u, flag_id: flagId, note: 'Interview was already taken; refund was goodwill' })
  t.eq([done.status, done.body.ok, done.audit.action], [200, true, 'voice_credit.resolve_flag'])
  const closed = await get('/admin/voice-credits', `?user_id=${u}`)
  t.eq([closed.body.open_flags, closed.body.flags[0].resolved, closed.body.flags[0].resolved_by], [0, true, ACTOR])
})

await t.test('interview charges: an operator gives an interview back by session id, once, and the allowance or credit returns', async () => {
  const u = uid('ab-chg')
  await giveSubscription(u, 'trial_pass', { daysLeft: 4, extra: { kind: 'one_time', provider_subscription_id: null } }) // Free has no typed interview; the pass has two
  const s1 = sid()
  const text = await gate.runInterviewStart({ userId: u, mode: 'text', via: 'test' }, async () => ({ id: s1 }))
  t.eq(text.denied, false)
  t.eq((await gate.runInterviewStart({ userId: u, mode: 'text' }, async () => ({ id: sid() }))).denied, false, 'the second one of the pass')
  const blocked = await gate.runInterviewStart({ userId: u, mode: 'text' }, async () => ({ id: sid() }))
  t.eq(blocked.denied, true, 'both typed interviews of the pass are used up')

  const look = await get('/admin/interview-charges', `?session_id=${s1}`)
  t.eq([look.status, look.body.charge.feature, look.body.charge.status, look.body.charge.userId], [200, 'text_interviews', 'committed', u])
  t.eq((await get('/admin/interview-charges', '?session_id=sess_unknown')).status, 404)
  t.eq((await get('/admin/interview-charges')).body.code, 'SESSION_REQUIRED')

  t.eq((await post('/admin/interview-charges/restore', { session_id: s1 })).body.code, 'REASON_REQUIRED')
  const r = await post('/admin/interview-charges/restore', { session_id: s1, reason: 'Interviewer never spoke; ticket 77' })
  t.eq([r.status, r.body.applied, r.body.feature, r.body.source, r.audit.action, r.audit.resource], [200, true, 'text_interviews', 'plan', 'interview_charge.restore', s1])
  const again = await post('/admin/interview-charges/restore', { session_id: s1, reason: 'again' })
  t.eq([again.status, again.body.applied, again.body.replay], [200, false, true])
  const next = await gate.runInterviewStart({ userId: u, mode: 'text' }, async () => ({ id: sid() }))
  t.eq(next.denied, false, 'the typed interview is available again')

  // an interview paid for with an extra voice interview gives that back
  const v = uid('ab-chg-credit')
  await voiceCredits.grantForPayment(v, { paymentId: 'pay_AB_C1', orderId: 'order_AB_C1', amountPaise: 9900 })
  const s2 = sid()
  const voice = await gate.runInterviewStart({ userId: v, mode: 'audio' }, async () => ({ id: s2 }))
  t.eq([voice.denied, voice.charge.source, (await voiceCredits.getBalance(v)).balance], [false, 'credit', 0])
  const back = await post('/admin/interview-charges/restore', { session_id: s2, reason: 'audio failed' })
  t.eq([back.status, back.body.source, (await voiceCredits.getBalance(v)).balance], [200, 'credit', 1])

  t.eq((await post('/admin/interview-charges/restore', { session_id: 'sess_none', reason: 'x' })).status, 404)
  t.eq((await post('/admin/interview-charges/restore', { reason: 'x' })).body.code, 'SESSION_REQUIRED')
})

await t.test('plan upgrade: with no instruction it only shows what would change; only an explicit dry_run:false applies it', async () => {
  const plans = db.collection('pricing_plans')
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { catalog_version: 1, price_paise: 19900 } })
  const preview = await post('/admin/entitlements/upgrade-plans', {})
  t.eq([preview.status, preview.body.ok, preview.body.dry_run, preview.body.applied], [200, true, true, false])
  t.eq(preview.body.plans.find((p) => p.code === 'basic_monthly').action, 'upgrade')
  t.eq(preview.audit, undefined, 'a preview is not audited')
  t.eq((await plans.findOne({ code: 'basic_monthly' })).price_paise, 19900, 'the preview changed nothing')
  for (const body of [{ dry_run: true }, { dry_run: 'false' }, { dry_run: 0 }, { dry_run: null }]) {
    const r = await post('/admin/entitlements/upgrade-plans', body)
    t.eq([r.body.dry_run, r.body.applied], [true, false], JSON.stringify(body))
  }
  t.eq((await plans.findOne({ code: 'basic_monthly' })).price_paise, 19900, 'nothing but a real false applied it')
  const run = await post('/admin/entitlements/upgrade-plans', { dry_run: false })
  t.eq([run.status, run.body.applied, run.audit.action, run.audit.details.dry_run], [200, true, 'entitlements.upgrade_plans', false])
  t.eq((await plans.findOne({ code: 'basic_monthly' })).price_paise, catalogPlan('basic_monthly').price_paise, 'the catalog price is back')
  const quiet = await post('/admin/entitlements/upgrade-plans', { dry_run: false })
  t.eq(quiet.body.applied, true, 'running it again is safe')
  t.eq((await plans.findOne({ code: 'basic_monthly' })).price_paise, catalogPlan('basic_monthly').price_paise)
})

await t.test('subscription cancel: an operator needs a subscription id and a reason; by default the plan runs to the end of the paid cycle', async () => {
  const u = uid('ab-sub')
  const sub = await giveSubscription(u, 'basic_monthly')
  t.eq((await post('/admin/payments/subscription/cancel', { reason: 'x' })).body.code, 'SUBSCRIPTION_REQUIRED')
  t.eq((await post('/admin/payments/subscription/cancel', { provider_subscription_id: sub.provider_subscription_id })).body.code, 'REASON_REQUIRED')
  const calls = client.calls.cancel.length
  const r = await post('/admin/payments/subscription/cancel', { provider_subscription_id: sub.provider_subscription_id, reason: 'asked by email' })
  t.eq([r.status, r.body.ok, r.body.immediate, r.body.user_id], [200, true, false, u])
  t.eq([client.calls.cancel.length, client.calls.cancel.at(-1)[1].cancel_at_cycle_end], [calls + 1, 1])
  const row = await db.collection('subscriptions').findOne({ provider_subscription_id: sub.provider_subscription_id })
  t.eq([row.status, row.cancel_at_cycle_end, row.cancel_requested_by], ['active', true, ACTOR])
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'basic_monthly', 'still on the plan they paid for')
  t.eq([r.audit.action, r.audit.resource, r.audit.details.immediate, r.audit.details.reason], ['subscription.admin_cancel', sub.provider_subscription_id, false, 'asked by email'])
})

await t.test('subscription cancel: only an explicit immediate:true ends the plan at once', async () => {
  const u = uid('ab-sub-now')
  const sub = await giveSubscription(u, 'premium_monthly')
  for (const immediate of ['true', 1, 'yes']) {
    const probe = uid('ab-probe')
    const s = await giveSubscription(probe, 'basic_monthly')
    await post('/admin/payments/subscription/cancel', { provider_subscription_id: s.provider_subscription_id, reason: 'x', immediate })
    t.eq(client.calls.cancel.at(-1)[1].cancel_at_cycle_end, 1, `immediate ${JSON.stringify(immediate)} is not enough`)
  }
  const r = await post('/admin/payments/subscription/cancel', { provider_subscription_id: sub.provider_subscription_id, reason: 'chargeback', immediate: true })
  t.eq([r.status, r.body.immediate, r.audit.details.immediate], [200, true, true])
  t.eq(client.calls.cancel.at(-1)[1].cancel_at_cycle_end, 0)
  const row = await db.collection('subscriptions').findOne({ provider_subscription_id: sub.provider_subscription_id })
  t.eq([row.status, row.cancelled_by, row.cancel_reason], ['cancelled', ACTOR, 'chargeback'])
  t.eq((await entitlementEngine.snapshot(u)).plan.code, 'free')
})

await t.test('subscription cancel: unknown ids, Trial Passes and a Razorpay refusal each get a plain answer without provider text', async () => {
  const unknown = await post('/admin/payments/subscription/cancel', { provider_subscription_id: 'sub_nope', reason: 'x' })
  t.eq([unknown.status, unknown.body.code], [404, 'NOT_FOUND'])
  const p = uid('ab-pass')
  const pass = await giveSubscription(p, 'trial_pass', { daysLeft: 3, extra: { kind: 'one_time' } })
  const noRenewal = await post('/admin/payments/subscription/cancel', { provider_subscription_id: pass.provider_subscription_id, reason: 'x' })
  t.eq([noRenewal.status, noRenewal.body.code], [404, 'NO_SUBSCRIPTION'])
  const u = uid('ab-sub-refused')
  const sub = await giveSubscription(u, 'basic_monthly')
  const refusing = new RazorpayPaymentProvider({ client: fakeRazorpay({ failSubscriptionCancel: true }) })
  const r = await adminBillingRoute({ route: '/admin/payments/subscription/cancel', method: 'POST', url: 'https://x.test', readBody: async () => ({ provider_subscription_id: sub.provider_subscription_id, reason: 'x' }), actor: ACTOR, provider: refusing })
  t.eq([r.status, r.body.code], [502, 'CANCEL_FAILED'])
  t.ok(!/not cancellable in the current status/.test(JSON.stringify(r.body)), 'the provider wording stays in the logs')
  t.eq((await db.collection('subscriptions').findOne({ provider_subscription_id: sub.provider_subscription_id })).cancel_at_cycle_end ?? false, false)
})

await t.test('attention: one list of everything waiting for a person, open chargebacks by deadline first, with no personal details', async () => {
  const pay = db.collection('payments'); const subs = db.collection('subscriptions')
  const tag = uid('ab-att')
  const day = (n) => new Date(Date.now() + n * 86400e3).toISOString()
  const base = { kind: 'payment', provider: 'razorpay', plan_code: 'voice_pack_1', amount_paise: 9900, status: 'captured', email: 'payer@example.com', contact: '******2345', created_at: day(-9), updated_at: day(-9) }
  await pay.insertMany([
    { ...base, id: `${tag}-late`, provider_payment_id: `pay_${tag}_late`, userId: `${tag}-u1`, needs_attention: 'dispute_open', dispute_id: 'disp_late', dispute_status: 'open', dispute_phase: 'chargeback', dispute_amount: 9900, dispute_respond_by: day(9), dispute_updated_at: day(-1) },
    { ...base, id: `${tag}-soon`, provider_payment_id: `pay_${tag}_soon`, userId: `${tag}-u2`, needs_attention: 'dispute_open', dispute_id: 'disp_soon', dispute_status: 'under_review', dispute_amount: 9900, dispute_respond_by: day(2), dispute_updated_at: day(-1) },
    { ...base, id: `${tag}-lost`, provider_payment_id: `pay_${tag}_lost`, userId: `${tag}-u3`, status: 'refunded', needs_attention: 'dispute_lost', dispute_id: 'disp_lost', dispute_status: 'lost', dispute_amount: 9900, dispute_updated_at: day(-3) },
    { ...base, id: `${tag}-fine`, provider_payment_id: `pay_${tag}_fine`, userId: `${tag}-u4` }, // nothing to do
    { ...base, id: `${tag}-won`, provider_payment_id: `pay_${tag}_won`, userId: `${tag}-u4`, needs_attention: null, dispute_id: 'disp_won', dispute_status: 'won' }, // settled
  ])
  await subs.insertMany([
    { id: `${tag}-s1`, userId: `${tag}-u5`, provider_subscription_id: `sub_${tag}_1`, plan_code: 'basic_monthly', status: 'active', needs_attention: 'payment_refunded', refunded_payment_id: `pay_${tag}_x`, needs_attention_at: day(-4), updated_at: day(-4) },
    { id: `${tag}-s2`, userId: `${tag}-u6`, provider_subscription_id: `sub_${tag}_2`, plan_code: 'premium_monthly', status: 'active', needs_attention: 'duplicate_subscription', duplicate_of: `sub_${tag}_9`, duplicate_flagged_at: day(-5), updated_at: day(-5) },
  ])
  const u7 = `${tag}-u7`
  await voiceCredits.grantForPayment(u7, { paymentId: `pay_${tag}_v`, orderId: `order_${tag}_v`, amountPaise: 9900 })
  await voiceCredits.revokeForRefund(u7, { paymentId: `pay_${tag}_v`, refundId: 'rfnd_att', refundedPaise: 4000 }) // a part refund: a flag for a person

  const r = await get('/admin/billing/attention')
  t.eq([r.status, r.body.ok, r.audit], [200, true, undefined])
  const mine = (body) => body.items.filter((i) => String(i.user_id).startsWith(tag)).map((i) => `${i.kind}:${i.reason}:${i.user_id.slice(tag.length + 1)}`)
  t.eq(mine(r.body), [
    'payment:dispute_open:u2', 'payment:dispute_open:u1', // the nearest deadline first
    'voice_credit:partial_refund:u7', 'payment:dispute_lost:u3', 'subscription:payment_refunded:u5', 'subscription:duplicate_subscription:u6', // then newest first
  ])
  const soon = r.body.items.find((i) => i.payment_id === `pay_${tag}_soon`)
  t.eq([soon.dispute.status, soon.dispute.amount_paise, soon.plan_code, soon.amount_paise], ['under_review', 9900, 'voice_pack_1', 9900])
  t.ok(Date.parse(soon.dispute.respond_by) > Date.now(), 'with the day to answer by')
  const sub = r.body.items.find((i) => i.provider_subscription_id === `sub_${tag}_1`)
  t.eq([sub.payment_id, sub.status], [`pay_${tag}_x`, 'active'])
  t.eq(r.body.items.find((i) => i.provider_subscription_id === `sub_${tag}_2`).duplicate_of, `sub_${tag}_9`)
  t.ok(!/payer@example\.com|2345/.test(JSON.stringify(r.body)), 'no email address or phone number anywhere in it')

  // A flag a person has dealt with drops off the list; so does everything that was never marked.
  const flag = (await voiceCredits.getBalance(u7)).flags[0]
  await post('/admin/voice-credits/resolve-flag', { user_id: u7, flag_id: flag.id, note: 'checked' })
  t.eq(mine((await get('/admin/billing/attention')).body).includes('voice_credit:partial_refund:u7'), false)
  t.eq(await call('POST', '/admin/billing/attention'), null, 'it is a read: other methods are not this route')
})

await t.test('a body that is not an object, or that cannot be read, is treated as empty and answered with a 400, not a crash', async () => {
  for (const body of ['text', 5, null, [1, 2]]) {
    const r = await adminBillingRoute({ route: '/admin/voice-credits/grant', method: 'POST', url: 'https://x.test', readBody: async () => body, actor: ACTOR, provider })
    t.eq([r.status, r.body.code], [400, 'USER_REQUIRED'], JSON.stringify(body))
  }
  const broken = await adminBillingRoute({ route: '/admin/voice-credits/grant', method: 'POST', url: 'https://x.test', readBody: async () => { throw new Error('bad json') }, actor: ACTOR, provider })
  t.eq([broken.status, broken.body.code], [400, 'USER_REQUIRED'])
})

await t.test('the billing routes sit inside the admin guard in route.js, and the whole block is not reachable before it', async () => {
  const src = readFileSync(new URL('../../app/api/[[...path]]/route.js', import.meta.url), 'utf8')
  const guard = src.indexOf("if (route.startsWith('/admin/')) {")
  const call = src.indexOf('adminBillingRoute(')
  t.ok(guard > 0 && call > guard, 'the dispatch comes after the admin check')
  const between = src.slice(guard, call)
  t.ok(/canOpenAdmin\(/.test(between) && /Forbidden/.test(between) && /checkLimit\(userId, 'admin'\)/.test(between), 'admin check (the single canOpenAdmin gate), 403 and rate limit come first')
  t.eq(src.split('adminBillingRoute(').length - 1, 1, 'one dispatch')
  const block = src.slice(call, call + 900)
  t.ok(/auditLog\(/.test(block) && /actor: userId/.test(block), 'audited, and the actor is the signed-in admin, not anything from the request')
  t.ok(!/\{\s*userId\s*,\s*\.\.\./.test(block), 'no { userId, ...spread }')
})

await t.done()
