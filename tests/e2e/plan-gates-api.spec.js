// The Release 18 plan gates over real HTTP: the REAL route handler (app/api/[[...path]]/route.js) on a real dev server, with a real (throwaway)
// MongoDB database. Only sign-in is stubbed (the person is always "user_test"); no payment provider, AI service or job board is contacted
// (every request here is either refused at the door, or fails the route's own plain validation before any work starts).
//
// The story it tells, in order:
//   1. Production today: every stored plan is from before the plan update. The new checks are INERT: the job tracker, the Studio, the resume
//      check and job search doors behave exactly as they always did, and nothing is counted or audited.
//   2. The plan update is applied through the REAL admin route (POST /api/admin/entitlements/upgrade-plans). The Free person's two days start.
//   3. The two days are over: every gated door refuses with the plain 402 a page can read (FREE_WINDOW_ENDED, `error`, `upgrade_url`), before any
//      work, and nothing is counted; reading and removing what the person saved stays open.
//   4. A paid plan never meets the two-day window: the same doors work again.
//
// RUNNING IT (the harness copies the app, stubs sign-in and starts the server in the same environment as this command):
//   npm run test:e2e:plan-gates-api        (needs the throwaway MongoDB on 127.0.0.1:27018; E2E_PORT=<port> picks another port)
// which is
//   MONGO_URL=mongodb://127.0.0.1:27018 DB_NAME=ncj_gating_e2e_$RANDOM ADMIN_USER_IDS=user_test \
//   bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/plan-gates-api.spec.js
// The database is dropped at the end, and only when its name starts with ncj_gating_e2e_.
import { MongoClient } from 'mongodb'
import { test, expect } from '@playwright/test'

const CAN_RUN = (!!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1') && /^ncj_gating_e2e_/.test(process.env.DB_NAME || '') && !!process.env.MONGO_URL && process.env.ADMIN_USER_IDS === 'user_test'
const SKIP_WHY = 'Needs the stubbed-auth harness and MONGO_URL, DB_NAME=ncj_gating_e2e_<anything> and ADMIN_USER_IDS=user_test in the environment (see the header of this file).'
const USER = 'user_test'
const DAY = 86400e3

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
  if (/^ncj_gating_e2e_/.test(process.env.DB_NAME || '')) await db.dropDatabase().catch(() => {})
  await client.close()
})

test.describe('Plan gates (Release 18)', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  test.setTimeout(240000)
  test.describe.configure({ mode: 'serial' })

  const json = (request, path, data) => request.post(path, { data, headers: { 'content-type': 'application/json' } })
  const iso = (ms) => new Date(ms).toISOString()
  const plans = () => db.collection('pricing_plans')
  const usageRows = () => db.collection('feature_usage').find({ userId: USER, feature: { $nin: ['text_interviews', 'voice_interviews'] } }).toArray()
  const decisions = () => db.collection('audit_logs').find({ userId: USER, event: 'entitlement.decision' }).toArray()
  let applicationId = null

  // The doors that must be shut once the two days are over. Each is refused BEFORE any work: a body that would fail validation is still a 402.
  const SHUT = [
    ['POST', '/api/applications', { company: 'Acme', role: 'Engineer' }, 'the job tracker (add)'],
    ['POST', '/api/applications/apply', { job: { external_id: 'x', title: 'Engineer', company: 'Acme' } }, 'the job tracker (apply)'],
    ['POST', '/api/offers', {}, 'the job tracker (offers)'],
    ['POST', '/api/studio/session', {}, 'the resume builder (opening the Studio)'],
    ['POST', '/api/resume/upload', {}, 'the resume check'],
    ['GET', '/api/jobs/search?q=nurse&location=Pune', null, 'job search'],
    ['GET', '/api/jobs/similar?external_id=abc', null, 'similar jobs'],
    ['POST', '/api/intelligence/cover-letter', {}, 'an AI cover letter'],
    ['POST', '/api/intelligence/career-score', {}, 'the career score'],
    ['POST', '/api/opportunity/analyze', {}, 'the opportunity analysis'],
  ]
  const call = (request, method, path, data) => (method === 'GET' ? request.get(path) : data === undefined ? request.post(path) : json(request, path, data))

  test('the server is up, the plans are stored, and this person is on Free', async ({ request }) => {
    let s = null
    for (let i = 0; i < 60 && !s; i++) {
      const res = await request.get('/api/billing/summary')
      const body = await res.json().catch(() => ({}))
      if (res.ok() && body.plan) s = body
      else await new Promise((r) => setTimeout(r, 2000))
    }
    expect(s?.plan?.code).toBe('free')
    expect(await plans().countDocuments({})).toBeGreaterThanOrEqual(6)
  })

  test('1. production today: with every stored plan from before the plan update the new doors behave as they always did, and nothing is counted or audited', async ({ request }) => {
    // The state of the live database: every plan stamped with an older catalog version, the Free plan without its two-day rule, an old account.
    await plans().updateMany({}, { $set: { catalog_version: 3 } })
    await plans().updateOne({ code: 'free' }, { $unset: { access_days: '', access_window_from: '' } })
    await db.collection('account_opened').updateOne({ _id: USER }, { $set: { userId: USER, opened_at: iso(Date.now() - 400 * DAY), source: 'clerk' } }, { upsert: true })

    const add = await json(request, '/api/applications', { company: 'Acme', role: 'Engineer' })
    expect(add.status(), await add.text()).toBe(200)
    applicationId = (await add.json()).id
    expect(applicationId).toBeTruthy()

    // Doors that fail their own plain validation (nothing to analyse, no file, no id) when nothing stands in front of them.
    const noFile = await request.post('/api/resume/upload', { multipart: {} })
    expect([noFile.status(), (await noFile.json()).error]).toEqual([400, 'file required'])
    const noId = await request.get('/api/jobs/similar')
    expect([noId.status(), (await noId.json()).error]).toEqual([400, 'external_id required'])
    const noResume = await json(request, '/api/studio/session', {})
    expect(noResume.status(), 'the Studio opens or says what is missing, it does not say "plan"').not.toBe(402)

    expect(await usageRows(), 'nothing was counted').toEqual([])
    expect(await decisions(), 'nothing was audited').toEqual([])
  })

  test('2. the plan update, through the real admin route: a preview changes nothing, the apply stamps the plans and starts the two Free days', async ({ request }) => {
    const preview = await json(request, '/api/admin/entitlements/upgrade-plans', {})
    expect(preview.status(), await preview.text()).toBe(200)
    const p = await preview.json()
    expect([p.dry_run, p.applied]).toEqual([true, false])
    expect(p.plans.map((x) => [x.code, x.action, x.stored_catalog_version]).filter((x) => x[1] !== 'upgrade'), 'every plan is due for the upgrade').toEqual([])
    expect(await plans().countDocuments({ catalog_version: 3 })).toBeGreaterThanOrEqual(6)

    const applied = await json(request, '/api/admin/entitlements/upgrade-plans', { dry_run: false })
    expect(applied.status(), await applied.text()).toBe(200)
    expect((await applied.json()).applied).toBe(true)
    const free = await plans().findOne({ code: 'free' })
    expect([free.catalog_version, free.access_days]).toEqual([5, 2])
    expect(Number.isFinite(Date.parse(free.access_window_from))).toBe(true)

    // The two days have just started: the job tracker is an unlimited Free tool, so it still works.
    const add = await json(request, '/api/applications', { company: 'Globex', role: 'Analyst' })
    expect(add.status(), await add.text()).toBe(200)
  })

  test('3. the two days are over: every gated door answers the plain 402 a page can read, before any work, and nothing is counted', async ({ request }) => {
    await plans().updateOne({ code: 'free' }, { $set: { access_window_from: iso(Date.now() - 5 * DAY) } })
    for (const [method, path, data, what] of SHUT) {
      const res = await call(request, method, path, data)
      const body = await res.json().catch(() => ({}))
      expect([res.status(), body.code], `${what}: ${method} ${path}`).toEqual([402, 'FREE_WINDOW_ENDED'])
      expect(typeof body.error === 'string' && /free days are over/i.test(body.error), `${what}: the sentence under "error" (${body.error})`).toBe(true)
      expect(body.upgrade_url, what).toBe('/pricing')
      expect(JSON.stringify(body), `${what}: no internals`).not.toMatch(/enforced|"mode"|stack|at \w+ \(/)
    }
    expect(await usageRows(), 'a refusal counts nothing').toEqual([])
    const rows = await decisions()
    expect(rows.length, 'every refusal is audited').toBeGreaterThanOrEqual(SHUT.length)
    expect(rows.every((r) => r.allowed === false), 'and nothing was allowed').toBe(true)
  })

  test('3b. what the person saved stays open: reading it, and removing their own record', async ({ request }) => {
    const list = await request.get('/api/applications')
    expect(list.status()).toBe(200)
    const items = (await list.json()).items || []
    expect(items.some((a) => a.id === applicationId), 'the application saved before the two days ended is still listed').toBe(true)
    expect((await request.get('/api/resume/list')).status()).toBe(200)
    expect((await request.get('/api/billing/summary')).status()).toBe(200)
    const del = await request.delete(`/api/applications/${applicationId}`)
    expect(del.status(), await del.text()).toBe(200)
  })

  test('4. a paid plan never meets the two days: the same doors work again', async ({ request }) => {
    const now = Date.now()
    await db.collection('subscriptions').insertOne({
      id: 'sub_e2e_gating_1', userId: USER, provider: 'razorpay', plan_code: 'premium_monthly', provider_subscription_id: 'sub_e2e_gating_1', status: 'active',
      current_start: iso(now - 86400e3), current_end: iso(now + 20 * 86400e3), created_at: iso(now), updated_at: iso(now),
    })
    const add = await json(request, '/api/applications', { company: 'Initech', role: 'Designer' })
    expect(add.status(), await add.text()).toBe(200)
    const noId = await request.get('/api/jobs/similar')
    expect([noId.status(), (await noId.json()).error], 'past the gate, on to the route\'s own check').toEqual([400, 'external_id required'])
    const noFile = await request.post('/api/resume/upload', { multipart: {} })
    expect([noFile.status(), (await noFile.json()).error]).toEqual([400, 'file required'])
  })
})
