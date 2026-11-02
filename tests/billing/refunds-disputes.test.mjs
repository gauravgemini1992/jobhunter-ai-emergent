// Money that goes back out: refunds (one, or several parts) and chargebacks (disputes).
//
// Razorpay reports each refund on its own, by id, and a payment can be refunded in several parts. "Refunded in full" therefore has to
// mean the parts ADD UP to what was paid; one refund's own size says nothing. A refund that fails counts for nothing and undoes what
// it had caused. A chargeback is a refund the customer's bank takes without asking, so a LOST dispute is accounted exactly like a
// processed refund; while it is open it only marks the payment for a person, who has until `respond_by` to answer it.
// Documented shapes: https://razorpay.com/docs/webhooks/disputes (payload.dispute.entity: id, payment_id, amount, amount_deducted,
// status open|under_review|won|lost|closed, phase, respond_by, created_at).
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/refunds-disputes.test.mjs
import { suite, dbSetup, uid, fakeRazorpay, paymentEntity, webhookEvent, refundEntity, disputeEntity, epochIn } from './_helpers.mjs'

const t = suite('refunds-disputes')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { seedFeatureRegistry } = await import('@/services/entitlements/feature.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const { createVoicePackOrder } = await import('@/services/payments/voice-pack.service')
const { getBillingSummary } = await import('@/services/payments/billing-summary')
const { formatResetDate } = await import('@/lib/billing/limit-error')
await seedPlans(); await seedFeatureRegistry()

const payments = db.collection('payments')
const subs = db.collection('subscriptions')
const provider = new RazorpayPaymentProvider({ client: fakeRazorpay() })
const NOW = Math.floor(Date.now() / 1000)
const handle = (event, parts) => razorpayEventHandler.handle(event, webhookEvent(event, parts))
const row = (paymentId) => payments.findOne({ provider_payment_id: paymentId })
const pass = (paymentId) => subs.findOne({ provider_payment_id: paymentId, kind: 'one_time' })
const balance = async (u) => (await voiceCredits.getBalance(u)).balance
const captured = (order, extra = {}) => paymentEntity({ order_id: order.order_id || order.id, amount: order.amount, status: 'captured', ...extra })

async function takePass(userId) {
  const o = await provider.createOrder({ userId, planCode: 'trial_pass', amountPaise: 2000, currency: 'INR', metadata: { source: 'checkout' } })
  const p = captured(o)
  await handle('payment.captured', { payment: p })
  return p
}
async function takeVoice(userId) {
  const p = captured(await createVoicePackOrder(userId, { provider }))
  await handle('payment.captured', { payment: p })
  return p
}
async function takeSubscriptionPayment(userId, amount = 20000) {
  const sub = await provider.createSubscription({ userId, planCode: 'basic_monthly', metadata: {} })
  const p = paymentEntity({ order_id: `order_INV_${sub.id}`, invoice_id: `inv_${sub.id}`, amount })
  await handle('subscription.charged', { payment: p, subscription: { id: sub.id, status: 'active', current_start: epochIn(0), current_end: epochIn(30) } })
  return { sub, p }
}
const subRow = (id) => subs.findOne({ provider_subscription_id: id })

// What was logged while `fn` ran (the logger writes one JSON object per line to the console).
async function logged(fn) {
  const lines = []
  const real = console.log
  console.log = (...a) => { try { lines.push(JSON.parse(a[0])) } catch { lines.push({ raw: String(a[0]) }) } }
  try { await fn() } finally { console.log = real }
  return lines
}

// ------------------------------------------------------------------ refunds in parts

await t.test('Trial Pass: a part refund leaves the pass running and the payment shows what has come back', async () => {
  const u = uid('rf-part'); const p = await takePass(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_p1', payment_id: p.id, amount: 500 }) })
  t.eq((await pass(p.id)).status, 'active', 'the pass is not withdrawn for a part refund')
  const r = await row(p.id)
  t.eq([r.status, r.refund_total, r.amount_paise], ['partially_refunded', 500, 2000])
})

await t.test('Trial Pass: refunds that add up to the price withdraw it; the same refund reported again is not counted twice', async () => {
  const u = uid('rf-parts'); const p = await takePass(u)
  const first = refundEntity({ id: 'rfnd_a', payment_id: p.id, amount: 1000, status: 'created' })
  await handle('refund.created', { refund: first })
  await handle('refund.processed', { refund: { ...first, status: 'processed' } })
  await handle('refund.processed', { refund: { ...first, status: 'processed' } })
  t.eq((await pass(p.id)).status, 'active', 'half of the price is not the whole price')
  let r = await row(p.id)
  t.eq([r.status, r.refund_total, r.refunds.length], ['partially_refunded', 1000, 1])
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_b', payment_id: p.id, amount: 1000 }) })
  t.eq((await pass(p.id)).status, 'refunded', 'together they are the whole price')
  r = await row(p.id)
  t.eq([r.status, r.refund_total, r.refunds.length, r.amount_paise], ['refunded', 2000, 2, 2000])
})

await t.test('Trial Pass: one refund for the whole price withdraws it at once (as before)', async () => {
  const u = uid('rf-full'); const p = await takePass(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_full', payment_id: p.id, amount: 2000 }) })
  t.eq([(await pass(p.id)).status, (await row(p.id)).status], ['refunded', 'refunded'])
})

await t.test('Trial Pass: a refund that fails gives the pass back, with its original end', async () => {
  const u = uid('rf-fail'); const p = await takePass(u)
  const end = (await pass(p.id)).current_end
  const rf = refundEntity({ id: 'rfnd_f', payment_id: p.id, amount: 2000, status: 'created' })
  await handle('refund.created', { refund: rf })
  t.eq((await pass(p.id)).status, 'refunded')
  await handle('refund.failed', { refund: { ...rf, status: 'failed' } })
  const back = await pass(p.id)
  t.eq([back.status, back.current_end, back.ended_at ?? null], ['active', end, null])
  const r = await row(p.id)
  t.eq([r.status, r.refund_total, r.refund_status], ['captured', 0, 'failed'])
  await handle('refund.failed', { refund: { ...rf, status: 'failed' } })
  t.eq((await pass(p.id)).status, 'active', 'hearing it again changes nothing')
})

await t.test('Trial Pass: when one of two refunds fails, the other still counts', async () => {
  const u = uid('rf-fail-one'); const p = await takePass(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_x', payment_id: p.id, amount: 1000 }) })
  const second = refundEntity({ id: 'rfnd_y', payment_id: p.id, amount: 1000, status: 'created' })
  await handle('refund.created', { refund: second })
  t.eq((await pass(p.id)).status, 'refunded')
  await handle('refund.failed', { refund: { ...second, status: 'failed' } })
  t.eq((await pass(p.id)).status, 'active', 'only half was ever returned')
  const r = await row(p.id)
  t.eq([r.status, r.refund_total], ['partially_refunded', 1000])
})

await t.test('voice interview: part refunds that add up to the price take the credit back (the first part only raises a flag)', async () => {
  const u = uid('rf-vp'); const p = await takeVoice(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_v1', payment_id: p.id, amount: 4000 }) })
  const mid = await voiceCredits.getBalance(u)
  t.eq([mid.balance, mid.flags.map((f) => f.type)], [1, ['partial_refund']])
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_v2', payment_id: p.id, amount: 5900 }) })
  t.eq(await balance(u), 0, 'the rest of the price came back, so the credit goes')
  const r = await row(p.id)
  t.eq([r.status, r.refund_total], ['refunded', 9900])
  t.eq((await voiceCredits.reconcile(u)).ok, true)
})

await t.test('voice interview: if the refund that completed the total fails, the credit comes back', async () => {
  const u = uid('rf-vp-fail'); const p = await takeVoice(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_w1', payment_id: p.id, amount: 4000 }) })
  const second = refundEntity({ id: 'rfnd_w2', payment_id: p.id, amount: 5900, status: 'created' })
  await handle('refund.created', { refund: second })
  t.eq(await balance(u), 0)
  await handle('refund.failed', { refund: { ...second, status: 'failed' } })
  t.eq(await balance(u), 1)
  const r = await row(p.id)
  t.eq([r.status, r.refund_total], ['partially_refunded', 4000])
})

await t.test('subscription payment: refunding all of a charge marks the subscription for a person and does NOT cancel it', async () => {
  const u = uid('rf-sub')
  const { sub, p } = await takeSubscriptionPayment(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_s1', payment_id: p.id, amount: 5000 }) })
  let s = await subRow(sub.id)
  t.eq([s.status, s.needs_attention ?? null], ['active', null], 'a part refund is a goodwill adjustment, not an alarm')
  const rest = refundEntity({ id: 'rfnd_s2', payment_id: p.id, amount: 15000, status: 'created' })
  const lines = await logged(async () => { await handle('refund.created', { refund: rest }) })
  s = await subRow(sub.id)
  t.eq([s.status, s.needs_attention, s.refunded_payment_id], ['active', 'payment_refunded', p.id])
  t.ok(lines.some((l) => l.level === 'error' && /refund/i.test(l.msg || '')), 'and an error line says a person has to decide')
  await handle('refund.failed', { refund: { ...rest, status: 'failed' } })
  s = await subRow(sub.id)
  t.eq([s.status, s.needs_attention ?? null], ['active', null], 'the mark goes when that refund fails')
})

await t.test('a refund reported for a payment we never recorded is still ignored without an error', async () => {
  const r = await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_nobody', payment_id: 'pay_NEVER_RECORDED', amount: 100 }) })
  t.eq(r.ok, true)
  t.eq(await row('pay_NEVER_RECORDED'), null)
})

await t.test('Settings -> Billing shows the total that has come back, not just the last refund', async () => {
  const u = uid('rf-summary'); const p = await takeVoice(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_m1', payment_id: p.id, amount: 500 }) })
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_m2', payment_id: p.id, amount: 300 }) })
  const s = await getBillingSummary(u)
  const line = s.payments.find((x) => x.payment_id === p.id)
  t.eq([line.status, line.status_label, line.refunded_label], ['partially_refunded', 'Partly refunded', '₹8'])
})

// ------------------------------------------------------------------ disputes (chargebacks)

await t.test('a dispute opens: the payment is marked for a person with the day to answer by; nothing is taken away yet', async () => {
  const u = uid('dp-open'); const p = await takeVoice(u)
  const d = disputeEntity({ payment_id: p.id, amount: 9900 })
  let out
  const lines = await logged(async () => { out = await handle('payment.dispute.created', { payment: p, dispute: d }) })
  const r = await row(p.id)
  t.eq([r.dispute_id, r.dispute_status, r.dispute_amount, r.needs_attention], [d.id, 'open', 9900, 'dispute_open'])
  t.eq(r.dispute_respond_by, new Date(d.respond_by * 1000).toISOString())
  t.eq(await balance(u), 1, 'the credit stays while the bank is still deciding')
  t.eq(r.status, 'captured')
  t.eq(out.dispute, 'flagged')
  const note = lines.find((l) => l.level === 'error' && /dispute|chargeback/i.test(l.msg || ''))
  t.ok(note, 'an error line asks for a person')
  // The day is written out ("12 November 2026"): the logger masks long digit runs, so an ISO timestamp would come out as asterisks.
  t.eq(note.respond_by, formatResetDate(r.dispute_respond_by))
  t.ok(/^\d{1,2} [A-Z][a-z]+ \d{4}$/.test(note.respond_by), 'in words, so it survives the log redaction')
  t.ok(!JSON.stringify(lines).includes('payer@example.com'), 'and carries no email address')
})

await t.test('a dispute moves on: under review and "action required" keep the mark; won and closed clear it and change nothing else', async () => {
  const u = uid('dp-move'); const p = await takeVoice(u)
  const base = disputeEntity({ payment_id: p.id, amount: 9900 })
  await handle('payment.dispute.created', { payment: p, dispute: base, created_at: NOW })
  await handle('payment.dispute.under_review', { payment: p, dispute: { ...base, status: 'under_review' }, created_at: NOW + 10 })
  let r = await row(p.id)
  t.eq([r.dispute_status, r.needs_attention], ['under_review', 'dispute_open'])
  await handle('payment.dispute.action_required', { payment: p, dispute: { ...base, status: 'open' }, created_at: NOW + 20 })
  r = await row(p.id)
  t.eq([r.dispute_status, r.needs_attention, r.dispute_last_event], ['open', 'dispute_open', 'payment.dispute.action_required'])
  await handle('payment.dispute.won', { payment: p, dispute: { ...base, status: 'won' }, created_at: NOW + 30 })
  r = await row(p.id)
  t.eq([r.dispute_status, r.needs_attention ?? null, r.status, await balance(u)], ['won', null, 'captured', 1])
  const closed = disputeEntity({ payment_id: (await takeVoice(uid('dp-closed'))).id, amount: 9900, status: 'closed' })
  await handle('payment.dispute.closed', { payment: { id: closed.payment_id, status: 'captured' }, dispute: closed })
  const rc = await row(closed.payment_id)
  t.eq([rc.dispute_status, rc.needs_attention ?? null, rc.status], ['closed', null, 'captured'])
})

await t.test('a lost dispute is a refund the bank took: an unspent voice credit is taken back, once', async () => {
  const u = uid('dp-lost'); const p = await takeVoice(u)
  const d = disputeEntity({ payment_id: p.id, amount: 9900 })
  await handle('payment.dispute.created', { payment: p, dispute: d, created_at: NOW })
  const lost = { ...d, status: 'lost', amount_deducted: 9900 }
  await handle('payment.dispute.lost', { payment: p, dispute: lost, created_at: NOW + 50 })
  await handle('payment.dispute.lost', { payment: p, dispute: lost, created_at: NOW + 50 })
  t.eq(await balance(u), 0)
  const r = await row(p.id)
  t.eq([r.status, r.refund_total, r.dispute_status, r.needs_attention], ['refunded', 9900, 'lost', 'dispute_lost'])
  const revokes = (await voiceCredits.listLedger(u, { limit: 20 })).filter((x) => x.type === 'revoke')
  t.eq(revokes.length, 1, 'the credit was taken back once however often the message came')
  t.eq((await voiceCredits.reconcile(u)).ok, true)
})

await t.test('a lost dispute after the credit was spent is flagged for a person', async () => {
  const u = uid('dp-lost-spent'); const p = await takeVoice(u)
  await voiceCredits.use(u, { key: 'use:dp-spent', sessionId: 'sess_dp_spent' })
  const d = disputeEntity({ payment_id: p.id, amount: 9900, status: 'lost' })
  await handle('payment.dispute.lost', { payment: p, dispute: d })
  const b = await voiceCredits.getBalance(u)
  t.eq([b.balance, b.flags.map((f) => f.type)], [0, ['refund_after_spend']])
})

await t.test('a lost dispute withdraws a Trial Pass; if the bank later sides with us (won) it comes back, and an older message cannot undo that', async () => {
  const u = uid('dp-pass'); const p = await takePass(u)
  const d = disputeEntity({ payment_id: p.id, amount: 2000 })
  const lost = { ...d, status: 'lost', amount_deducted: 2000 }
  await handle('payment.dispute.lost', { payment: p, dispute: lost, created_at: NOW + 10 })
  t.eq((await pass(p.id)).status, 'refunded')
  await handle('payment.dispute.won', { payment: p, dispute: { ...d, status: 'won', amount_deducted: 0 }, created_at: NOW + 20 })
  t.eq([(await pass(p.id)).status, (await row(p.id)).status, (await row(p.id)).dispute_status], ['active', 'captured', 'won'])
  await handle('payment.dispute.lost', { payment: p, dispute: lost, created_at: NOW + 10 })
  t.eq([(await pass(p.id)).status, (await row(p.id)).dispute_status], ['active', 'won'], 'a retry of the older "lost" is ignored')
})

await t.test('a lost dispute on a subscription charge marks the subscription for a person and does not cancel it', async () => {
  const u = uid('dp-sub')
  const { sub, p } = await takeSubscriptionPayment(u)
  const d = disputeEntity({ payment_id: p.id, amount: 20000, status: 'lost' })
  await handle('payment.dispute.lost', { payment: p, dispute: d })
  const s = await subRow(sub.id)
  t.eq([s.status, s.needs_attention, s.refunded_payment_id], ['active', 'payment_disputed', p.id])
})

await t.test('a refund and a lost dispute are added together: half refunded, the other half charged back, is the whole price', async () => {
  const u = uid('dp-plus-refund'); const p = await takePass(u)
  await handle('refund.processed', { refund: refundEntity({ id: 'rfnd_half', payment_id: p.id, amount: 1000 }) })
  t.eq((await pass(p.id)).status, 'active')
  await handle('payment.dispute.lost', { payment: p, dispute: disputeEntity({ payment_id: p.id, amount: 1000, status: 'lost' }) })
  t.eq((await pass(p.id)).status, 'refunded')
  const r = await row(p.id)
  t.eq([r.status, r.refund_total, r.refunds.length], ['refunded', 2000, 2])
})

await t.test('dispute messages that arrive out of order cannot reopen a finished dispute', async () => {
  const u = uid('dp-order'); const p = await takeVoice(u)
  const d = disputeEntity({ payment_id: p.id, amount: 9900 })
  await handle('payment.dispute.won', { payment: p, dispute: { ...d, status: 'won' }, created_at: NOW + 300 })
  await handle('payment.dispute.created', { payment: p, dispute: d, created_at: NOW + 100 })
  await handle('payment.dispute.under_review', { payment: p, dispute: { ...d, status: 'under_review' }, created_at: NOW + 200 })
  const r = await row(p.id)
  t.eq([r.dispute_status, r.needs_attention ?? null], ['won', null])
})

await t.test('voice interview: an earlier part that fails AFTER a later one completed the total still brings the credit back', async () => {
  const u = uid('rf-vp-other'); const p = await takeVoice(u)
  const a = refundEntity({ id: 'rfnd_oa', payment_id: p.id, amount: 4000, status: 'created' })
  await handle('refund.created', { refund: a })
  await handle('refund.created', { refund: refundEntity({ id: 'rfnd_ob', payment_id: p.id, amount: 5900, status: 'created' }) })
  t.eq(await balance(u), 0, 'together they are the whole price')
  await handle('refund.failed', { refund: { ...a, status: 'failed' } })
  t.eq(await balance(u), 1, 'one of the two never happened, so the credit goes back')
  const r = await row(p.id)
  t.eq([r.status, r.refund_total], ['partially_refunded', 5900])
  t.eq((await voiceCredits.reconcile(u)).ok, true)
  await handle('refund.failed', { refund: { ...a, status: 'failed' } })
  t.eq(await balance(u), 1, 'hearing it again changes nothing')
})

await t.test('a refund that has ended is not brought back by a late copy of its first message', async () => {
  const u = uid('rf-late'); const p = await takePass(u)
  const rf = refundEntity({ id: 'rfnd_late', payment_id: p.id, amount: 2000, status: 'created' })
  await handle('refund.created', { refund: rf })
  await handle('refund.failed', { refund: { ...rf, status: 'failed' } })
  t.eq((await pass(p.id)).status, 'active')
  await handle('refund.created', { refund: rf })
  t.eq((await pass(p.id)).status, 'active', 'the pass stays')
  const r = await row(p.id)
  t.eq([r.status, r.refund_total, r.refunds.length, r.refunds[0].status], ['captured', 0, 1, 'failed'])
})

await t.test('"closed" is not a verdict: it neither undoes a lost dispute nor clears its mark', async () => {
  const u = uid('dp-lost-closed'); const p = await takeVoice(u)
  const d = disputeEntity({ payment_id: p.id, amount: 9900, status: 'lost' })
  await handle('payment.dispute.lost', { payment: p, dispute: d, created_at: NOW + 10 })
  const out = await handle('payment.dispute.closed', { payment: p, dispute: { ...d, status: 'closed' }, created_at: NOW + 20 })
  t.eq(out.dispute, 'stale')
  const r = await row(p.id)
  t.eq([r.dispute_status, r.needs_attention, r.status, await balance(u)], ['lost', 'dispute_lost', 'refunded', 0])
})

await t.test('a dispute that is won without ever having been lost leaves no refund behind', async () => {
  const u = uid('dp-won-clean'); const p = await takeVoice(u)
  const d = disputeEntity({ payment_id: p.id, amount: 9900 })
  await handle('payment.dispute.created', { payment: p, dispute: d, created_at: NOW })
  const out = await handle('payment.dispute.won', { payment: p, dispute: { ...d, status: 'won' }, created_at: NOW + 5 })
  t.eq(out.dispute, 'won')
  const r = await row(p.id)
  t.eq([r.status, r.refunds ?? [], r.refund_total ?? 0, await balance(u)], ['captured', [], 0, 1])
})

await t.test('a dispute about a payment we never recorded is ignored without an error and no row is invented', async () => {
  const d = disputeEntity({ payment_id: 'pay_DISPUTE_NEVER_SEEN', amount: 100, status: 'lost' })
  const r = await handle('payment.dispute.lost', { payment: { id: d.payment_id, status: 'captured' }, dispute: d })
  t.eq(r.ok, true)
  t.eq(await row(d.payment_id), null)
  t.eq((await handle('payment.dispute.created', {})).ok, true)
})

await t.done()
