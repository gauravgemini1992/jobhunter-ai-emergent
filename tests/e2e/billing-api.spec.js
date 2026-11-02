// The billing API over real HTTP: the REAL route handler (app/api/[[...path]]/route.js) on a real dev server, with a real (throwaway)
// MongoDB database. Only sign-in is stubbed (the person is always "user_test") and Razorpay is never contacted.
//
// What is checked, end to end: the summary the Billing page reads; checkout answering "payments open soon" when no keys are set; the
// old fake checkout answering 410; voice and video interview starts refused with the 402 the page reads; a typed interview that
// cannot start (no resume) giving its allowance back; a Razorpay webhook (HMAC-signed over the raw body) crediting an extra voice
// interview exactly once, and refusing a wrong signature or a changed body; a start that fails not spending the credit; the admin
// billing routes refusing a person who is not an admin.
//
// RUNNING IT (the harness copies the app, stubs sign-in and starts the server in the same environment as this command):
//   MONGO_URL=mongodb://127.0.0.1:27018 DB_NAME=ncj_billing_e2e_$RANDOM RAZORPAY_WEBHOOK_SECRET=whsec_e2e_api NCJ_INTERVIEW_LIMITS=on \
//   E2E_PORT=3413 bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/billing-api.spec.js
// (no RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET on purpose: that is the "payments not set up yet" state). The database is dropped at the
// end, and only when its name starts with ncj_billing_e2e_.
import crypto from 'node:crypto'
import { MongoClient } from 'mongodb'
import { test, expect } from '@playwright/test'

const CAN_RUN = (!!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1') && /^ncj_billing_e2e_/.test(process.env.DB_NAME || '') && !!process.env.RAZORPAY_WEBHOOK_SECRET && !!process.env.MONGO_URL && process.env.NCJ_INTERVIEW_LIMITS === 'on'
const SKIP_WHY = 'Needs the stubbed-auth harness and MONGO_URL, DB_NAME=ncj_billing_e2e_<anything>, RAZORPAY_WEBHOOK_SECRET and NCJ_INTERVIEW_LIMITS=on in the environment (see the header of this file).'
const SECRET = process.env.RAZORPAY_WEBHOOK_SECRET
const USER = 'user_test'

let client
let db
test.beforeAll(async () => {
  if (!CAN_RUN) return
  client = new MongoClient(process.env.MONGO_URL)
  await client.connect()
  db = client.db(process.env.DB_NAME)
})
test.afterAll(async () => {
  if (!client) return
  if (/^ncj_billing_e2e_/.test(process.env.DB_NAME || '')) await db.dropDatabase().catch(() => {})
  await client.close()
})

test.describe('Billing API', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  test.setTimeout(120000)
  // These tests share one server and one database and run in order: the webhook test adds the credit the next test looks for.
  // Serial mode also keeps a failure honest. Without it Playwright starts a NEW worker after a failing test, and the old worker's
  // afterAll drops the database under the still-running server (whose "indexes are created" memory then points at nothing), so one
  // real failure would be followed by misleading ones. In serial mode the rest are skipped and the database is dropped once, at the end.
  test.describe.configure({ mode: 'serial' })

  const summary = async (request) => {
    // The first request seeds the plans in the background; wait until the plan is there.
    for (let i = 0; i < 20; i++) {
      const res = await request.get('/api/billing/summary')
      const body = await res.json().catch(() => ({}))
      if (res.ok() && body.plan) return body
      await new Promise((r) => setTimeout(r, 1000))
    }
    throw new Error('the billing summary never came back with a plan')
  }
  const post = (request, path, data, headers = {}) => request.post(path, { data, headers: { 'content-type': 'application/json', ...headers } })

  test('a new person is on Free (4 AI actions, 5 job searches, nothing else), sees five meters, and payments are not enabled', async ({ request }) => {
    const s = await summary(request)
    expect([s.plan.code, s.status, s.payments_enabled, s.subscription]).toEqual(['free', 'free', false, null])
    // Plans are sold as one-time passes unless the operator turns renewing plans on (NCJ_BILLING_MODE=subscriptions, see docs/billing.md).
    expect([s.billing_mode, s.pass_period_label]).toEqual([/^\s*subscriptions\s*$/i.test(process.env.NCJ_BILLING_MODE || '') ? 'subscriptions' : 'passes', null])
    expect(s.usage.map((m) => m.key)).toEqual(['ai_actions', 'text_interviews', 'voice_interviews', 'job_search', 'pdf_export'])
    const by = Object.fromEntries(s.usage.map((m) => [m.key, m]))
    expect([by.ai_actions.limit, by.job_search.limit], 'what Free includes').toEqual([4, 5])
    expect([by.text_interviews.included, by.voice_interviews.included, by.pdf_export.included], 'typed interviews, voice and video, and downloads are not part of Free').toEqual([false, false, false])
    expect(s.voice_credits).toEqual({ balance: 0 })
    expect([s.voice_pack.code, s.voice_pack.price_label]).toEqual(['voice_pack_1', '₹99'])
    expect(s.payments).toEqual([])
  })

  test('checkout without payment keys is a clean "payments open soon"; the old fake checkout is gone', async ({ request }) => {
    const res = await post(request, '/api/payments/checkout', { planCode: 'basic_monthly' })
    const body = await res.json()
    expect([res.status(), body.code]).toEqual([503, 'PAYMENTS_NOT_CONFIGURED'])
    expect(body.error).toContain('billing@notcookedjobs.com')
    expect(JSON.stringify(body)).not.toMatch(/razorpay|stack|at \w+ \(/i)
    const old = await post(request, '/api/subscription/checkout', { plan_code: 'basic_monthly' })
    expect([old.status(), (await old.json()).code]).toEqual([410, 'LEGACY_CHECKOUT_RETIRED'])
    const cancel = await post(request, '/api/payments/subscription/cancel', {})
    expect([cancel.status(), (await cancel.json()).code]).toEqual([404, 'NO_SUBSCRIPTION'])
  })

  test('Free: audio and video starts are a 402 the page can read, offering the Rs 99 interview', async ({ request }) => {
    for (const [path, data] of [['/api/interview/start', { mode: 'video' }], ['/api/interview/start', { mode: 'audio' }], ['/api/voice/interview/start', {}]]) {
      const res = await post(request, path, data)
      const body = await res.json()
      // The realtime voice route checks that realtime voice is set up on the server BEFORE it reaches the allowance gate: with no
      // voice service configured (this harness) it answers 503 VOICE_DISABLED and nothing can start, so there is nothing to gate.
      if (path === '/api/voice/interview/start' && res.status() === 503) { expect(body.code, 'voice not configured here').toBe('VOICE_DISABLED'); continue }
      expect([res.status(), body.code, body.limit_reached, body.feature, body.can_buy_voice_pack], `${path} ${JSON.stringify(data)}`).toEqual([402, 'VOICE_NOT_INCLUDED', true, 'voice_interviews', true])
      expect([body.voice_pack.code, body.voice_pack.price_label, body.upgrade_url]).toEqual(['voice_pack_1', '₹99', '/pricing'])
    }
  })

  test('Free has no typed interview (a 402 the page can read); on a pass one that cannot start (no resume) is a 400 and the allowance is given back, every time', async ({ request }) => {
    const none = await post(request, '/api/interview/start', { mode: 'text', interview_type: 'behavioral' })
    const refusal = await none.json()
    expect([none.status(), refusal.code, refusal.feature, refusal.limit_reached, refusal.can_buy_voice_pack, refusal.upgrade_url], 'Free').toEqual([402, 'TEXT_NOT_INCLUDED', 'text_interviews', true, false, '/pricing'])
    expect(refusal.error).toContain('Typed interviews are not part of your plan')

    // A Trial Pass (two typed interviews), written the way the payment code writes a one-time pass.
    const now = Date.now()
    await db.collection('subscriptions').insertOne({
      id: 'sub_e2e_pass_1', userId: USER, provider: 'razorpay', plan_code: 'trial_pass', kind: 'one_time', provider_subscription_id: null, status: 'active',
      current_start: new Date(now - 86400e3).toISOString(), current_end: new Date(now + 5 * 86400e3).toISOString(),
      created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
    })
    for (let i = 0; i < 3; i++) {
      const res = await post(request, '/api/interview/start', { mode: 'text', interview_type: 'behavioral' })
      const body = await res.json()
      expect([res.status(), body.code], `try ${i + 1}`).toEqual([400, 'NO_RESUME'])
    }
    const s = await summary(request)
    expect([s.plan.code, s.status]).toEqual(['trial_pass', 'pass'])
    const typed = s.usage.find((m) => m.key === 'text_interviews')
    expect([typed.used, typed.remaining], 'both typed interviews of the pass are still there').toEqual([0, 2])
  })

  test('a signed webhook adds the extra voice interview once; a wrong signature or a changed body is refused', async ({ request }) => {
    const now = new Date().toISOString()
    await db.collection('payments').insertOne({ id: 'pay_order_E2EAPI1', userId: USER, provider: 'razorpay', kind: 'order', plan_code: 'voice_pack_1', provider_order_id: 'order_E2EAPI1', amount_paise: 9900, currency: 'INR', status: 'created', created_at: now, updated_at: now })
    const epoch = Math.floor(Date.now() / 1000)
    const event = { entity: 'event', account_id: 'acc_test', event: 'payment.captured', contains: ['payment'], created_at: epoch, payload: { payment: { entity: { id: 'pay_E2EAPI1', entity: 'payment', amount: 9900, currency: 'INR', status: 'captured', order_id: 'order_E2EAPI1', method: 'upi', captured: true, notes: {}, created_at: epoch } } } }
    const raw = JSON.stringify(event)
    const sign = (body) => crypto.createHmac('sha256', SECRET).update(body).digest('hex')
    const send = (body, signature, id) => request.post('/api/webhooks/razorpay', { data: body, headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': id } })

    const bad = await send(raw, 'f'.repeat(64), 'evt_e2e_api_bad')
    expect(bad.status()).toBe(400)
    const changed = await send(raw.replace('9900', '1'), sign(raw), 'evt_e2e_api_changed')
    expect(changed.status()).toBe(400)
    expect((await summary(request)).voice_credits.balance, 'refused events changed nothing').toBe(0)

    const ok = await send(raw, sign(raw), 'evt_e2e_api_1')
    expect([ok.status(), (await ok.json()).ok]).toEqual([200, true])
    const again = await send(raw, sign(raw), 'evt_e2e_api_1')
    const repeat = await again.json()
    expect([again.status(), repeat.duplicate]).toEqual([200, true])
    const sameButNewEventId = await send(raw, sign(raw), 'evt_e2e_api_2')
    expect(sameButNewEventId.status()).toBe(200)

    const s = await summary(request)
    expect(s.voice_credits.balance, 'one payment, one credit, however many deliveries').toBe(1)
    expect(s.payments.map((p) => [p.payment_id, p.amount_label, p.status_label])).toEqual([['pay_E2EAPI1', '₹99', 'Paid']])
  })

  test('with an extra voice interview in the account, a voice start that fails (no resume) does not spend it', async ({ request }) => {
    const res = await post(request, '/api/interview/start', { mode: 'audio' })
    const body = await res.json()
    expect([res.status(), body.code]).toEqual([400, 'NO_RESUME'])
    const s = await summary(request)
    expect(s.voice_credits.balance).toBe(1)
    const voice = s.usage.find((m) => m.key === 'voice_interviews')
    expect(voice.credits).toBe(1)
  })

  test('the admin billing routes refuse a person who is not an admin, and change nothing', async ({ request }) => {
    for (const [method, path, data] of [
      ['POST', '/api/admin/voice-credits/grant', { user_id: USER, credits: 5, reason: 'try it' }],
      ['GET', `/api/admin/voice-credits?user_id=${USER}`, null],
      ['POST', '/api/admin/entitlements/upgrade-plans', { dry_run: false }],
      ['POST', '/api/admin/payments/subscription/cancel', { provider_subscription_id: 'sub_x', reason: 'x', immediate: true }],
      ['POST', '/api/admin/interview-charges/restore', { session_id: 'sess_x', reason: 'x' }],
    ]) {
      const res = method === 'GET' ? await request.get(path) : await post(request, path, data)
      expect(res.status(), `${method} ${path}`).toBe(403)
    }
    expect((await summary(request)).voice_credits.balance).toBe(1)
  })
})
