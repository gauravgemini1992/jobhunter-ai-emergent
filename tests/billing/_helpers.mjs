// Shared helpers for the billing tests (tests/billing/*.test.mjs). TEST ONLY.
//
//   import { suite, dbSetup } from './_helpers.mjs'
//   const t = suite('engine')
//   await dbSetup()                          // random throwaway database on the shared test mongod
//   t.test('name', async () => { t.eq(a, b) })
//   await t.done()                           // prints "<name>: N passed, M failed", drops the database, sets the exit code
//
// Importing this file sets MONGO_URL / DB_NAME / ENTITLEMENTS_AUTO_SEED BEFORE any application module is loaded, so import it
// first. The default database server is the sandbox's throwaway mongod on 127.0.0.1:27018; a random database name per run keeps
// parallel runs apart, and only that database is ever dropped.
import crypto from 'node:crypto'

const RUN_ID = crypto.randomBytes(5).toString('hex')
export const TEST_DB_NAME = `ncj_billing_test_${RUN_ID}`

process.env.MONGO_URL = process.env.BILLING_TEST_MONGO_URL || 'mongodb://127.0.0.1:27018'
process.env.DB_NAME = TEST_DB_NAME
// The first getDb() fires a background seed; the tests seed explicitly, so switch the automatic one off.
process.env.ENTITLEMENTS_AUTO_SEED = '0'
// Fake credentials: they only sign test payloads. They never reach a real Razorpay (nothing here makes a network call).
process.env.RAZORPAY_KEY_ID = 'rzp_test_unitTestKey0001'
process.env.RAZORPAY_KEY_SECRET = 'unit_test_key_secret_not_real'
process.env.RAZORPAY_WEBHOOK_SECRET = 'unit_test_webhook_secret_not_real'
process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID = 'rzp_test_unitTestKey0001'
process.env.PAYMENT_PROVIDER = 'razorpay'
// The interview gate is opt-in in production (NCJ_INTERVIEW_LIMITS=on); the tests exercise it, so they switch it on.
process.env.NCJ_INTERVIEW_LIMITS = 'on'
// The Release 18 plan gates are opt-in in production (NCJ_PLAN_GATES=on, services/gating/feature-gate.js); the suites exercise them, so they switch it on.
// tests/billing/gating-master-switch.test.mjs flips it to prove that, unset or off, every gate is inert.
process.env.NCJ_PLAN_GATES = 'on'
// Production sells paid plans as passes (one payment, a fixed period, no renewal). Most suites here exercise the renewing path
// (Razorpay Subscriptions), which stays supported behind this variable, so they run in that mode; passes.test.mjs deletes it to
// run what production runs.
process.env.NCJ_BILLING_MODE = 'subscriptions'

export function suite(name) {
  const results = []
  const api = {
    name,
    async test(title, fn) {
      try { await fn(); results.push({ title, ok: true }); console.log(`  ok   ${title}`) }
      catch (e) { results.push({ title, ok: false, err: e }); console.log(`  FAIL ${title}\n       ${String(e?.message || e).split('\n').join('\n       ')}`) }
    },
    ok(cond, msg = 'expected a truthy value') { if (!cond) throw new Error(msg) },
    eq(actual, expected, msg = '') {
      const a = JSON.stringify(actual), b = JSON.stringify(expected)
      if (a !== b) throw new Error(`${msg ? msg + ': ' : ''}expected ${b} but got ${a}`)
    },
    near(actual, expected, tol, msg = '') { if (!(Math.abs(actual - expected) <= tol)) throw new Error(`${msg ? msg + ': ' : ''}expected ${expected} (+/- ${tol}) but got ${actual}`) },
    async rejects(fn, msg = 'expected a rejection') { let threw = false; try { await fn() } catch { threw = true } if (!threw) throw new Error(msg) },
    async done({ dropDb = true } = {}) {
      const failed = results.filter((r) => !r.ok).length
      const passed = results.length - failed
      if (dropDb) await dropTestDb()
      console.log(`\n${name}: ${passed} passed, ${failed} failed`)
      process.exit(failed ? 1 : 0)
    },
  }
  return api
}

export async function dbSetup() {
  const { getDb } = await import('@/repositories/mongo/mongo.client.js')
  const db = await getDb()
  await db.command({ ping: 1 })
  return db
}

export async function dropTestDb() {
  try {
    const g = globalThis.__jobhunter_mongo__
    if (g?.client) {
      if (g.db?.databaseName === TEST_DB_NAME) await g.db.dropDatabase()
      await g.client.close()
    }
  } catch { /* best effort */ }
}

// A subscription row in the shape the webhook/lifecycle code writes.
export async function giveSubscription(userId, planCode, { status = 'active', daysLeft = 20, extra = {} } = {}) {
  const { getDb } = await import('@/repositories/mongo/mongo.client.js')
  const db = await getDb()
  const now = Date.now()
  const doc = {
    id: `sub_test_${crypto.randomBytes(4).toString('hex')}`,
    userId, provider: 'razorpay', plan_code: planCode,
    provider_subscription_id: `sub_${crypto.randomBytes(5).toString('hex')}`,
    status,
    current_start: new Date(now - 10 * 86400e3).toISOString(),
    current_end: new Date(now + daysLeft * 86400e3).toISOString(),
    createdAt: new Date(now).toISOString(), created_at: new Date(now).toISOString(),
    ...extra,
  }
  await db.collection('subscriptions').insertOne(doc)
  return doc
}

export const uid = (label = 'u') => `test_${label}_${crypto.randomBytes(4).toString('hex')}`

// Razorpay-style signatures, made with the fake secrets above.
export function hmac(message, secret) { return crypto.createHmac('sha256', secret).update(message).digest('hex') }
export function signWebhook(rawBody) { return hmac(rawBody, process.env.RAZORPAY_WEBHOOK_SECRET) }
export function signCheckout(orderId, paymentId) { return hmac(`${orderId}|${paymentId}`, process.env.RAZORPAY_KEY_SECRET) }

// ---- A stand-in for the Razorpay SDK (no network). Pass it to `new RazorpayPaymentProvider({ client })`. ----
//   payments / subscriptions / remotePlans: what "Razorpay" already knows (by id). `calls` records what the code asked for.
export function fakeRazorpay({ payments = {}, subscriptions = {}, remotePlans = {}, failOrders = false, failPlanCreate = false, failSubscriptionCancel = false, cancelStatus = 'active' } = {}) {
  const state = { payments: { ...payments }, subscriptions: { ...subscriptions }, remotePlans: { ...remotePlans } }
  const calls = { orders: [], paymentsFetch: [], subsCreate: [], subsFetch: [], cancel: [], plansCreate: [], plansFetch: [], refunds: [] }
  let n = 0
  const notFound = (what) => Object.assign(new Error(`${what} not found`), { statusCode: 400, error: { description: `${what} not found` } })
  return {
    calls, state,
    orders: {
      async create(body) {
        calls.orders.push(body)
        if (failOrders) throw Object.assign(new Error('razorpay is down'), { statusCode: 502 })
        return { id: `order_T${++n}${crypto.randomBytes(2).toString('hex')}`, amount: body.amount, currency: body.currency, receipt: body.receipt, status: 'created' }
      },
    },
    payments: {
      async fetch(id) { calls.paymentsFetch.push(id); const p = state.payments[id]; if (!p) throw notFound('payment'); return typeof p === 'function' ? p() : p },
      async refund(id, body) { calls.refunds.push([id, body]); return { id: `rfnd_T${++n}`, status: 'processed', amount: body.amount || state.payments[id]?.amount, payment_id: id } },
    },
    subscriptions: {
      async create(body) { calls.subsCreate.push(body); const id = `sub_T${++n}${crypto.randomBytes(2).toString('hex')}`; return { id, status: 'created', short_url: `https://rzp.io/${id}` } },
      async fetch(id) { calls.subsFetch.push(id); const s = state.subscriptions[id]; if (!s) throw notFound('subscription'); return typeof s === 'function' ? s() : s },
      async cancel(id, body) {
        calls.cancel.push([id, body])
        if (failSubscriptionCancel) throw Object.assign(new Error('cannot cancel'), { statusCode: 400, error: { description: 'Subscription is not cancellable in the current status.' } })
        return { id, status: body?.cancel_at_cycle_end ? cancelStatus : 'cancelled', ended_at: null }
      },
    },
    plans: {
      async create(body) { calls.plansCreate.push(body); if (failPlanCreate) throw new Error('razorpay is down'); return { id: `plan_NEW${++n}`, ...body } },
      async fetch(id) { calls.plansFetch.push(id); if (!state.remotePlans[id]) throw notFound('plan'); return state.remotePlans[id] },
    },
  }
}

// Razorpay-shaped entities and webhook bodies, for the payment tests.
export function paymentEntity({ id = `pay_T${crypto.randomBytes(5).toString('hex')}`, order_id = null, subscription_id, invoice_id = null, amount = 9900, currency = 'INR', status = 'captured', notes = {}, method = 'upi', extra = {} } = {}) {
  return { id, entity: 'payment', amount, currency, status, order_id, invoice_id, method, captured: status === 'captured', notes, email: 'payer@example.com', contact: '+919999912345', created_at: Math.floor(Date.now() / 1000), ...(subscription_id ? { subscription_id } : {}), ...extra }
}
export function webhookEvent(event, { payment, subscription, refund, order, dispute, id, created_at } = {}) {
  const payload = {}
  if (payment) payload.payment = { entity: payment }
  if (subscription) payload.subscription = { entity: subscription }
  if (refund) payload.refund = { entity: refund }
  if (order) payload.order = { entity: order }
  if (dispute) payload.dispute = { entity: dispute }
  return { entity: 'event', account_id: 'acc_test', event, contains: Object.keys(payload), payload, created_at: created_at ?? Math.floor(Date.now() / 1000), ...(id ? { id } : {}) }
}
export function refundEntity({ id = `rfnd_T${crypto.randomBytes(4).toString('hex')}`, payment_id, amount = 9900, status = 'processed', currency = 'INR' } = {}) {
  return { id, entity: 'refund', payment_id, amount, currency, status, notes: [] }
}
// The dispute entity as Razorpay's documentation shows it (payload.dispute.entity): status open | under_review | won | lost | closed,
// amount_deducted is the whole amount only once it is lost.
export function disputeEntity({ id = `disp_T${crypto.randomBytes(4).toString('hex')}`, payment_id, amount = 9900, status = 'open', phase = 'chargeback', amount_deducted, respond_by = Math.floor(Date.now() / 1000) + 10 * 86400, currency = 'INR' } = {}) {
  return { id, entity: 'dispute', payment_id, amount, currency, amount_deducted: amount_deducted ?? (status === 'lost' ? amount : 0), reason_code: 'goods_or_services_not_received_or_partially_received', respond_by, status, phase, created_at: Math.floor(Date.now() / 1000) }
}
// Seconds since the epoch, n days from now (Razorpay timestamps are in seconds).
export const epochIn = (days) => Math.floor((Date.now() + days * 86400e3) / 1000)
