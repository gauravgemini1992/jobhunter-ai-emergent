// What a Razorpay payment is allowed to do once it arrives (browser verify or webhook): credit a voice interview, start a
// Trial Pass, record a refund. Every identity (who, which plan, how much) comes from OUR order / subscription rows, never from
// the notes a browser can edit. No network: a stand-in for the Razorpay SDK.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/fulfilment.test.mjs
import { suite, dbSetup, uid, fakeRazorpay, paymentEntity, webhookEvent, refundEntity, epochIn } from './_helpers.mjs'

const t = suite('fulfilment')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const { createVoicePackOrder, grantVoicePackForPayment } = await import('@/services/payments/voice-pack.service')
const { VOICE_PACK } = await import('@/services/entitlements/plan.catalog')
await seedPlans()

const payments = db.collection('payments')
const subs = db.collection('subscriptions')
const client = fakeRazorpay()
const provider = new RazorpayPaymentProvider({ client })
const handle = (event, parts) => razorpayEventHandler.handle(event, webhookEvent(event, parts))
const balance = async (u) => (await voiceCredits.getBalance(u)).balance
const row = (providerPaymentId) => payments.findOne({ provider_payment_id: providerPaymentId })
const oneTimePasses = (providerPaymentId) => subs.find({ provider_payment_id: providerPaymentId }).toArray()
async function voiceOrder(userId) { return createVoicePackOrder(userId, { provider }) }
async function trialOrder(userId) { return provider.createOrder({ userId, planCode: 'trial_pass', amountPaise: 2000, currency: 'INR', metadata: { source: 'checkout' } }) }
const captured = (order, extra = {}) => paymentEntity({ order_id: order.order_id || order.id, amount: order.amount, status: 'captured', ...extra })

await t.test('a voice pack order takes its amount from the catalog and records who ordered what', async () => {
  const u = uid('vp-order')
  const o = await voiceOrder(u)
  t.eq([o.amount, o.currency, o.kind], [VOICE_PACK.price_paise, 'INR', 'order'])
  const sent = client.calls.orders.at(-1)
  t.eq([sent.amount, sent.currency, sent.notes.kind, sent.notes.planCode], [9900, 'INR', 'voice_pack', 'voice_pack_1'])
  t.ok(!('ip' in sent.notes), 'no IP address goes to Razorpay')
  const r = await payments.findOne({ provider_order_id: o.order_id })
  t.eq([r.userId, r.kind, r.plan_code, r.amount_paise, r.status], [u, 'order', 'voice_pack_1', 9900, 'created'])
})

await t.test('payment.captured credits the user on OUR order row, whatever the notes say', async () => {
  const u = uid('vp-notes'); const other = uid('vp-other')
  const o = await voiceOrder(u)
  const p = captured(o, { notes: { userId: other, planCode: 'premium_yearly' } })
  const r = await handle('payment.captured', { payment: p })
  t.eq(r.ok, true)
  t.eq([await balance(u), await balance(other)], [1, 0])
  const pr = await row(p.id)
  t.eq([pr.userId, pr.plan_code, pr.status, pr.amount_paise, pr.provider_order_id], [u, 'voice_pack_1', 'captured', 9900, o.order_id])
})

await t.test('a payment for the wrong amount or currency credits nothing', async () => {
  const u = uid('vp-amount')
  const o = await voiceOrder(u)
  await handle('payment.captured', { payment: captured(o, { amount: 100 }) })
  await handle('payment.captured', { payment: captured(o, { currency: 'USD' }) })
  t.eq(await balance(u), 0)
  const direct = await grantVoicePackForPayment({ payment: captured(o, { amount: 9901 }), via: 'verify' })
  t.eq([direct.ok, direct.credited, direct.reason], [false, false, 'AMOUNT_MISMATCH'])
})

await t.test('a payment for an order we never made credits nothing and leaves no row behind', async () => {
  const u = uid('vp-unknown')
  const p = paymentEntity({ order_id: 'order_NEVER_MADE', amount: 9900, notes: { userId: u, planCode: 'voice_pack_1' } })
  const r = await handle('payment.captured', { payment: p })
  t.eq(r.ok, true)
  t.eq([await balance(u), await row(p.id)], [0, null])
})

await t.test('authorized is not paid: the credit comes when the payment is captured', async () => {
  const u = uid('vp-auth')
  const o = await voiceOrder(u)
  const id = paymentEntity().id
  await handle('payment.authorized', { payment: captured(o, { id, status: 'authorized' }) })
  t.eq(await balance(u), 0)
  const early = await grantVoicePackForPayment({ payment: captured(o, { id, status: 'authorized' }), via: 'verify' })
  t.eq([early.credited, early.reason], [false, 'NOT_CAPTURED'])
  await handle('payment.captured', { payment: captured(o, { id }) })
  t.eq(await balance(u), 1)
  t.eq((await row(id)).status, 'captured')
})

await t.test('payment.captured, order.paid and late retries of both give exactly one credit', async () => {
  const u = uid('vp-dup')
  const o = await voiceOrder(u)
  const p = captured(o)
  for (const ev of ['payment.captured', 'order.paid', 'payment.captured', 'order.paid']) await handle(ev, { payment: p })
  t.eq(await balance(u), 1)
  t.eq(await payments.countDocuments({ provider_payment_id: p.id }), 1, 'one payment row')
})

await t.test('browser verify, webhook and retries racing each other give exactly one credit', async () => {
  const u = uid('vp-race')
  const o = await voiceOrder(u)
  const p = captured(o)
  const results = await Promise.all([
    grantVoicePackForPayment({ payment: p, via: 'verify' }), grantVoicePackForPayment({ payment: p, via: 'verify' }),
    handle('payment.captured', { payment: p }), handle('order.paid', { payment: p }), handle('payment.captured', { payment: p }),
    grantVoicePackForPayment({ payment: p, via: 'webhook' }),
  ])
  t.eq(await balance(u), 1)
  t.eq(await payments.countDocuments({ provider_payment_id: p.id }), 1, 'one payment row')
  const direct = results.filter((r) => r && 'credited' in r)
  t.eq(direct.filter((r) => r.credited).length, 1, 'exactly one of the direct calls did the crediting')
})

await t.test('two paid orders give two credits, and the payment id is what is counted', async () => {
  const u = uid('vp-two')
  const a = await voiceOrder(u); const b = await voiceOrder(u)
  await handle('payment.captured', { payment: captured(a) })
  await handle('payment.captured', { payment: captured(b) })
  t.eq(await balance(u), 2)
})

await t.test('a failed payment credits nothing and is filed under the right user', async () => {
  const u = uid('vp-failed'); const liar = uid('vp-liar')
  const o = await voiceOrder(u)
  const p = captured(o, { status: 'failed', notes: { userId: liar, planCode: 'voice_pack_1' }, extra: { error_code: 'BAD_REQUEST_ERROR', error_description: 'Payment failed' } })
  await handle('payment.failed', { payment: p })
  t.eq([await balance(u), await balance(liar)], [0, 0])
  const pr = await row(p.id)
  t.eq([pr.userId, pr.status, pr.failure_reason], [u, 'failed', 'BAD_REQUEST_ERROR'])
  const log = await db.collection('subscription_logs').findOne({ payment_id: p.id, event: 'payment.failed' })
  t.eq(log?.userId, u, 'the failure is logged against the order owner')
  const later = await handle('payment.captured', { payment: captured(o, { id: p.id }) })
  t.eq([later.ok, await balance(u)], [true, 1], 'a retried payment that then succeeds is still credited')
})

await t.test('a payment row never goes backwards: a late "authorized" does not undo "captured"', async () => {
  const u = uid('vp-order-of-events')
  const o = await voiceOrder(u)
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  await handle('payment.authorized', { payment: { ...p, status: 'authorized', captured: false } })
  t.eq((await row(p.id)).status, 'captured')
})

await t.test('a full refund of an unspent voice credit takes it back; repeated and later events change nothing', async () => {
  const u = uid('vp-refund')
  const o = await voiceOrder(u)
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  const rf = refundEntity({ payment_id: p.id, amount: 9900, status: 'created' })
  await handle('refund.created', { refund: rf })
  t.eq(await balance(u), 0)
  await handle('refund.processed', { refund: { ...rf, status: 'processed' } })
  await handle('refund.created', { refund: rf })
  t.eq(await balance(u), 0, 'still zero, never negative')
  const pr = await row(p.id)
  t.eq([pr.amount_paise, pr.refund_amount, pr.userId], [9900, 9900, u], 'the refund does not overwrite the amount that was paid')
  t.eq((await voiceCredits.reconcile(u)).ok, true)
})

await t.test('a refund after the credit was spent is flagged for a person; the balance stays at zero', async () => {
  const u = uid('vp-refund-spent')
  const o = await voiceOrder(u)
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  await voiceCredits.use(u, { key: 'use:vp-spent', sessionId: 'sess_vp_spent' })
  await handle('refund.processed', { refund: refundEntity({ payment_id: p.id, amount: 9900 }) })
  const b = await voiceCredits.getBalance(u)
  t.eq([b.balance, b.flags.length, b.flags[0].type, b.flags[0].resolved], [0, 1, 'refund_after_spend', false])
})

await t.test('a refund that fails gives the credit back', async () => {
  const u = uid('vp-refund-failed')
  const o = await voiceOrder(u)
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  const rf = refundEntity({ payment_id: p.id, amount: 9900, status: 'created' })
  await handle('refund.created', { refund: rf })
  t.eq(await balance(u), 0)
  await handle('refund.failed', { refund: { ...rf, status: 'failed' } })
  t.eq(await balance(u), 1)
  await handle('refund.failed', { refund: { ...rf, status: 'failed' } })
  t.eq(await balance(u), 1, 'once')
  t.eq((await row(p.id)).refund_status, 'failed')
})

await t.test('a partial refund of a voice pack leaves the credit and raises a flag', async () => {
  const u = uid('vp-refund-partial')
  const o = await voiceOrder(u)
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  await handle('refund.processed', { refund: refundEntity({ payment_id: p.id, amount: 4000 }) })
  const b = await voiceCredits.getBalance(u)
  t.eq([b.balance, b.flags.map((f) => f.type)], [1, ['partial_refund']])
})

await t.test('a refund for a payment we never recorded is ignored without an error', async () => {
  const r = await handle('refund.processed', { refund: refundEntity({ payment_id: 'pay_NEVER_SEEN', amount: 100 }) })
  t.eq(r.ok, true)
  t.eq(await row('pay_NEVER_SEEN'), null, 'no row is invented for it')
})

await t.test('Trial Pass: started from OUR order row (user, plan, amount), not from the notes', async () => {
  const u = uid('tp'); const liar = uid('tp-liar')
  const o = await trialOrder(u)
  const p = captured(o, { notes: { userId: liar, planCode: 'premium_yearly' } })
  const before = Date.now()
  await handle('payment.captured', { payment: p })
  const passes = await oneTimePasses(p.id)
  t.eq(passes.length, 1)
  const s = passes[0]
  t.eq([s.userId, s.plan_code, s.kind, s.status, s.amount_paise, s.provider_order_id], [u, 'trial_pass', 'one_time', 'active', 2000, o.id])
  const days = (new Date(s.current_end) - before) / 86400e3
  t.ok(days > 6.99 && days < 7.01, `seven days, got ${days}`)
  t.eq(await subs.countDocuments({ userId: liar }), 0, 'nothing for the user named in the notes')
  t.eq((await row(p.id)).plan_code, 'trial_pass')
})

await t.test('Trial Pass: a replayed event or a late retry does not extend the pass, and races make one pass', async () => {
  const u = uid('tp-replay')
  const o = await trialOrder(u)
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  const first = (await oneTimePasses(p.id))[0]
  await new Promise((r) => setTimeout(r, 25))
  await handle('order.paid', { payment: p })
  await handle('payment.captured', { payment: p })
  const after = await oneTimePasses(p.id)
  t.eq([after.length, after[0].current_end, after[0].current_start], [1, first.current_end, first.current_start])
  const u2 = uid('tp-race')
  const o2 = await trialOrder(u2)
  const p2 = captured(o2)
  await Promise.all(Array.from({ length: 6 }, (_, i) => handle(i % 2 ? 'order.paid' : 'payment.captured', { payment: p2 })))
  t.eq((await oneTimePasses(p2.id)).length, 1, 'six parallel deliveries, one pass')
})

await t.test('Trial Pass: a payment for the wrong amount, or one that is not captured, starts nothing', async () => {
  const u = uid('tp-bad')
  const o = await trialOrder(u)
  await handle('payment.captured', { payment: captured(o, { amount: 100 }) })
  await handle('payment.authorized', { payment: captured(o, { status: 'authorized' }) })
  t.eq(await subs.countDocuments({ userId: u }), 0)
})

await t.test('a subscription payment never turns into a one-time pass, whatever its notes claim', async () => {
  const u = uid('sub-note')
  const p = paymentEntity({ order_id: 'order_INTERNAL_INVOICE', invoice_id: 'inv_X1', amount: 20000, notes: { userId: u, planCode: 'basic_monthly' } })
  await handle('payment.captured', { payment: p })
  await handle('order.paid', { payment: p })
  t.eq(await subs.countDocuments({ userId: u }), 0)
  t.eq(await row(p.id), null, 'and no row is filed for a payment we cannot place')
})

await t.test('Trial Pass: a refund withdraws the pass; the payment row keeps what was paid', async () => {
  const u = uid('tp-refund')
  const o = await trialOrder(u)
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  await handle('refund.processed', { refund: refundEntity({ payment_id: p.id, amount: 2000 }) })
  t.eq((await oneTimePasses(p.id))[0].status, 'refunded')
  t.eq((await row(p.id)).amount_paise, 2000)
})

await t.test('subscription.charged files the payment under the subscription owner and updates the period', async () => {
  const u = uid('sub-charged'); const liar = uid('sub-liar')
  const sub = await provider.createSubscription({ userId: u, planCode: 'basic_monthly', metadata: { source: 'checkout' } })
  const p = paymentEntity({ order_id: 'order_INVOICE_1', invoice_id: 'inv_1', amount: 20000, notes: { userId: liar, planCode: 'premium_yearly' } })
  const end = epochIn(30)
  await handle('subscription.charged', { payment: p, subscription: { id: sub.id, status: 'active', current_start: epochIn(0), current_end: end, notes: { userId: liar } } })
  const pr = await row(p.id)
  t.eq([pr.userId, pr.plan_code, pr.provider_subscription_id, pr.amount_paise, pr.status], [u, 'basic_monthly', sub.id, 20000, 'captured'])
  const s = await subs.findOne({ provider_subscription_id: sub.id })
  t.eq([s.status, s.userId, s.current_end], ['active', u, new Date(end * 1000).toISOString()])
  t.eq(await payments.countDocuments({ userId: liar }), 0)
})

await t.test('subscription.cancelled with an end date in the future keeps the "cancel at cycle end" flag', async () => {
  const u = uid('sub-cancelled')
  const sub = await provider.createSubscription({ userId: u, planCode: 'premium_monthly', metadata: {} })
  await handle('subscription.activated', { subscription: { id: sub.id, status: 'active', current_start: epochIn(-5), current_end: epochIn(25) } })
  await handle('subscription.cancelled', { subscription: { id: sub.id, status: 'cancelled', ended_at: epochIn(25), current_end: epochIn(25) } })
  const s = await subs.findOne({ provider_subscription_id: sub.id })
  t.eq([s.status, s.cancel_at_cycle_end], ['cancelled', true])
  const immediate = await provider.createSubscription({ userId: uid('sub-cancelled-now'), planCode: 'premium_monthly', metadata: {} })
  await handle('subscription.cancelled', { subscription: { id: immediate.id, status: 'cancelled', ended_at: Math.floor(Date.now() / 1000) } })
  t.eq((await subs.findOne({ provider_subscription_id: immediate.id })).cancel_at_cycle_end, false, 'a cancellation that took effect now stays immediate')
})

await t.test('our copy of each message keeps none of the payer\'s details: no email, phone, UPI id, card or bank reference', async () => {
  const u = uid('pii'); const o = await voiceOrder(u)
  const p = captured(o, { extra: {
    vpa: 'payer.name@okhdfcbank', upi: { vpa: 'payer.name@okhdfcbank', payer_account_type: 'bank_account' },
    card: { id: 'card_PII1', name: 'Pat Q Payer', last4: '4242', network: 'Visa', type: 'credit', issuer: 'HDFC' },
    acquirer_data: { rrn: '402877251234', upi_transaction_id: 'UPITXN9F3K2' }, notes: { source: 'checkout' },
  } })
  await handle('payment.captured', { payment: p })
  const entry = await db.collection('subscription_logs').findOne({ payment_id: p.id, event: 'payment.captured' })
  t.ok(entry, 'the message is on the audit trail')
  const text = JSON.stringify(entry)
  for (const secret of ['payer@example.com', '+919999912345', '9999912345', 'payer.name', 'okhdfcbank', 'Pat Q Payer', '4242', '402877251234', 'UPITXN9F3K2']) {
    t.ok(!text.includes(secret), `"${secret}" is not in it`)
  }
  const kept = entry.payload.payload.payment.entity
  t.eq([entry.userId, kept.id, kept.amount, kept.status, kept.order_id, kept.method, kept.notes.source], [u, p.id, 9900, 'captured', o.order_id, 'upi', 'checkout'], 'what an audit needs is still there')
  t.eq(kept.card, { network: 'Visa', type: 'credit' }, 'a card keeps only its network and type')
})

await t.test('events we do not handle, and events with nothing in them, are accepted quietly', async () => {
  t.eq((await razorpayEventHandler.handle('something.else', { payload: {} })).ignored, true)
  t.eq((await handle('payment.captured', {})).ok, true)
  t.eq((await handle('refund.processed', {})).ok, true)
})

await t.done()
