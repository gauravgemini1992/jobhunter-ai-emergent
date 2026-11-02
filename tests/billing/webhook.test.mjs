// The Razorpay webhook endpoint's logic: signature, replay window, "seen this event before", and above all that an event whose
// first attempt FAILED is processed on Razorpay's retry instead of being dropped as a duplicate.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/webhook.test.mjs
import { suite, dbSetup, uid, fakeRazorpay, paymentEntity, webhookEvent, signWebhook } from './_helpers.mjs'

const t = suite('webhook')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { RazorpayPaymentProvider } = await import('@/services/payments/providers/razorpay/razorpay.provider')
const { razorpayEventHandler } = await import('@/services/payments/providers/razorpay/event-handler')
const { processRazorpayWebhook, STALE_AFTER_SECONDS } = await import('@/services/payments/webhook.service')
const { createVoicePackOrder } = await import('@/services/payments/voice-pack.service')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
await seedPlans()

const events = db.collection('payment_events')
const provider = new RazorpayPaymentProvider({ client: fakeRazorpay() })
const balance = async (u) => (await voiceCredits.getBalance(u)).balance
let n = 0
const eid = () => `evt_wh_${Date.now().toString(36)}_${++n}`

function delivery(body, { eventId, signature } = {}) {
  const rawBody = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  const headers = new Headers({ 'x-razorpay-signature': signature ?? signWebhook(rawBody), ...(eventId ? { 'x-razorpay-event-id': eventId } : {}) })
  return { rawBody, headers }
}
const send = (body, opts = {}, extra = {}) => processRazorpayWebhook({ ...delivery(body, opts), provider, ...extra })
async function paidOrder(userId) {
  const o = await createVoicePackOrder(userId, { provider })
  return paymentEntity({ order_id: o.order_id, amount: 9900 })
}

await t.test('a webhook with a wrong or missing signature is refused and leaves no trace', async () => {
  const u = uid('wh-sig')
  const p = await paidOrder(u)
  const id = eid()
  const bad = await send(webhookEvent('payment.captured', { payment: p }), { eventId: id, signature: 'f'.repeat(64) })
  t.eq([bad.status, bad.body.ok], [400, false])
  const none = await processRazorpayWebhook({ ...delivery(webhookEvent('payment.captured', { payment: p }), { eventId: id }), headers: new Headers({ 'x-razorpay-event-id': id }), provider })
  t.eq(none.status, 400)
  const raw = Buffer.from(JSON.stringify(webhookEvent('payment.captured', { payment: p })))
  const tampered = await processRazorpayWebhook({ rawBody: Buffer.from(raw.toString().replace('9900', '1')), headers: new Headers({ 'x-razorpay-signature': signWebhook(raw), 'x-razorpay-event-id': id }), provider })
  t.eq(tampered.status, 400, 'a body changed after signing')
  t.eq([await events.countDocuments({ eventId: id }), await balance(u)], [0, 0])
})

await t.test('a genuine payment.captured credits the person and the event is stored as processed', async () => {
  const u = uid('wh-ok')
  const p = await paidOrder(u)
  const id = eid()
  const r = await send(webhookEvent('payment.captured', { payment: p }), { eventId: id })
  t.eq([r.status, r.body.ok, r.body.event], [200, true, 'payment.captured'])
  t.eq(await balance(u), 1)
  const ev = await events.findOne({ eventId: id })
  t.eq([ev.processed, ev.event, ev.attempts], [true, 'payment.captured', 1])
})

await t.test('the same event delivered again is acknowledged and not processed twice', async () => {
  const u = uid('wh-dup')
  const p = await paidOrder(u)
  const id = eid()
  let handled = 0
  const spy = { handle: async (...a) => { handled++; return razorpayEventHandler.handle(...a) } }
  const body = webhookEvent('payment.captured', { payment: p })
  const first = await send(body, { eventId: id }, { handler: spy })
  const second = await send(body, { eventId: id }, { handler: spy })
  t.eq([first.status, second.status, second.body.duplicate, handled], [200, 200, true, 1])
  t.eq(await balance(u), 1)
})

await t.test('an event whose first attempt failed is processed when Razorpay retries it', async () => {
  const u = uid('wh-retry')
  const p = await paidOrder(u)
  const id = eid()
  const body = webhookEvent('payment.captured', { payment: p })
  const broken = { handle: async () => { throw new Error('database blip') } }
  const first = await send(body, { eventId: id }, { handler: broken })
  t.eq([first.status, first.body.ok, first.body.error], [500, false, 'processing_failed'])
  t.ok(!JSON.stringify(first.body).includes('database blip'), 'the cause is not sent back')
  let ev = await events.findOne({ eventId: id })
  t.eq([ev.processed, !!ev.error], [false, true])
  t.eq(await balance(u), 0)
  const retry = await send(body, { eventId: id })
  t.eq([retry.status, retry.body.ok, retry.body.duplicate], [200, true, undefined])
  t.eq(await balance(u), 1, 'the retry did the work')
  ev = await events.findOne({ eventId: id })
  t.eq([ev.processed, ev.attempts, ev.error], [true, 2, undefined])
  const third = await send(body, { eventId: id })
  t.eq([third.status, third.body.duplicate], [200, true])
  t.eq(await balance(u), 1)
})

await t.test('two copies of one event arriving together still credit once', async () => {
  const u = uid('wh-parallel')
  const p = await paidOrder(u)
  const id = eid()
  const body = webhookEvent('payment.captured', { payment: p })
  const rs = await Promise.all([send(body, { eventId: id }), send(body, { eventId: id }), send(body, { eventId: id })])
  t.ok(rs.every((r) => r.status === 200), 'all acknowledged')
  t.eq(await balance(u), 1)
})

await t.test('events are accepted for days, because Razorpay retries for a day: an old retry is processed, a very old replay is ignored', async () => {
  t.ok(STALE_AFTER_SECONDS >= 48 * 3600, 'the replay window is at least two days')
  const u = uid('wh-old')
  const p = await paidOrder(u)
  const yesterday = Math.floor(Date.now() / 1000) - 26 * 3600
  const r = await send(webhookEvent('payment.captured', { payment: p, created_at: yesterday }), { eventId: eid() })
  t.eq([r.status, r.body.stale], [200, undefined])
  t.eq(await balance(u), 1)
  const u2 = uid('wh-ancient')
  const p2 = await paidOrder(u2)
  const old = await send(webhookEvent('payment.captured', { payment: p2, created_at: Math.floor(Date.now() / 1000) - (STALE_AFTER_SECONDS + 3600) }), { eventId: eid() })
  t.eq([old.status, old.body.stale], [200, true])
  t.eq(await balance(u2), 0)
})

await t.test('an event with no id cannot be made safe to repeat and is refused; the header id wins over the body', async () => {
  const p = await paidOrder(uid('wh-noid'))
  const body = webhookEvent('payment.captured', { payment: p })
  const none = await send(body, {})
  t.eq([none.status, none.body.reason], [400, 'missing_event_id'])
  const u = uid('wh-bodyid')
  const p2 = await paidOrder(u)
  const header = eid()
  await send({ ...webhookEvent('payment.captured', { payment: p2 }), id: 'evt_in_the_body' }, { eventId: header })
  t.eq([await events.countDocuments({ eventId: header }), await events.countDocuments({ eventId: 'evt_in_the_body' })], [1, 0])
  const viaBody = await send({ ...webhookEvent('payment.authorized', { payment: p2 }), id: eid() }, {})
  t.eq(viaBody.status, 200, 'the body id is used when there is no header')
})

await t.test('a signed body replayed under a different event id is recognised and not processed again', async () => {
  const u = uid('wh-replay')
  const p = await paidOrder(u)
  let handled = 0
  const spy = { handle: async (...a) => { handled++; return razorpayEventHandler.handle(...a) } }
  const body = webhookEvent('payment.captured', { payment: p })
  const first = await send(body, { eventId: eid() }, { handler: spy })
  // the event id is an unsigned header: whoever holds a captured copy of the body can put any id on it
  const replay = await send(body, { eventId: eid() }, { handler: spy })
  t.eq([first.status, replay.status, replay.body.duplicate, handled], [200, 200, true, 1])
  t.eq(await balance(u), 1)
  // a body whose first attempt FAILED is still worked on when it comes again (under any id)
  const u2 = uid('wh-replay-failed')
  const p2 = await paidOrder(u2)
  const b2 = webhookEvent('payment.captured', { payment: p2 })
  const broken = { handle: async () => { throw new Error('database blip') } }
  t.eq((await send(b2, { eventId: eid() }, { handler: broken })).status, 500)
  t.eq((await send(b2, { eventId: eid() })).status, 200)
  t.eq(await balance(u2), 1)
})

await t.test('events we do not act on are acknowledged so Razorpay stops sending them', async () => {
  const r = await send({ entity: 'event', event: 'invoice.paid', payload: {}, created_at: Math.floor(Date.now() / 1000) }, { eventId: eid() })
  t.eq([r.status, r.body.ok], [200, true])
})

await t.done()
