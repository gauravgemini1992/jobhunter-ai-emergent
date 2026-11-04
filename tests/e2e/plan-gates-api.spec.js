// The Release 18 plan gates over real HTTP: the REAL route handler (app/api/[[...path]]/route.js) on a real dev server, with a real (throwaway)
// MongoDB database. Only sign-in is stubbed (the person is always "user_test"); no payment provider, AI service or job board is contacted
// (every request here is either refused at the door, or fails the route's own plain validation / does its small database write before any
// outside service would be asked).
//
// NOTHING LEAVES THE MACHINE. The AI client of the app falls back to a placeholder key and the real OpenAI address when no key is set, so a door that
// reaches the model would send a real request. This file therefore refuses to run (it reports every test as skipped) unless OPENAI_BASE_URL and
// GEMINI_BASE_URL point at this machine (the npm scripts below point them at a closed local port, so a request that slipped through would fail at once,
// locally). The doors called here are refused, fail their own plain validation, or do a small database write: none asks a model, a job board or a
// payment service. (A first version of the unset-switch run called the daily briefing, which asks the model for its polish when the plan allows it,
// and one placeholder-key request reached api.openai.com and was answered 401. The briefing is no longer called in that run, and the guard is what
// keeps it from happening again.)
//
// THE MASTER SWITCH: the gates are off unless the server starts with NCJ_PLAN_GATES=on (services/gating/feature-gate.js). The server reads it once,
// so the story is told in TWO runs of this one file, and each run does only its own part (the other part is reported as skipped):
//
//   NCJ_PLAN_GATES=on     the gates as they will work once switched on:
//     1. Production today: every stored plan is from before the plan update. The new checks are INERT: the job tracker, the Studio, the resume
//        check and job search doors behave exactly as they always did, and nothing is counted or audited.
//     2. The plan update is applied through the REAL admin route (POST /api/admin/entitlements/upgrade-plans). The Free person's two days start.
//     3. The two days are over: every gated door refuses with the plain 402 a page can read (FREE_WINDOW_ENDED, `error`, `upgrade_url`), before any
//        work, and nothing is counted; reading and removing what the person saved stays open.
//     4. A paid plan never meets the two-day window: the same doors work again.
//   NCJ_PLAN_GATES unset  the state of a deploy of Release 18 before anybody switches anything on, AFTER the plan update has been applied:
//     1. and 2. exactly as above (the stored plans are old, then the real plan update is applied and the Free two days start and end).
//     3. Plans are on the current catalog and the two days are over, and still NOTHING is refused, counted or audited, on any gated door. This is
//        the case the switch exists for: without it the plan update alone would have turned every gate on.
//
// RUNNING IT (the harness copies the app, stubs sign-in and starts the server in the same environment as this command):
//   npm run test:e2e:plan-gates-api         switch ON   (needs the throwaway MongoDB on 127.0.0.1:27018; E2E_PORT=<port> picks another port)
//   npm run test:e2e:plan-gates-api-off     switch UNSET (the variable is removed from the environment of the run)
// which are
//   NCJ_PLAN_GATES=on OPENAI_BASE_URL=http://127.0.0.1:9/v1 GEMINI_BASE_URL=http://127.0.0.1:9/v1 MONGO_URL=mongodb://127.0.0.1:27018 \
//   DB_NAME=ncj_gating_e2e_$RANDOM ADMIN_USER_IDS=user_test bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/plan-gates-api.spec.js
//   env -u NCJ_PLAN_GATES OPENAI_BASE_URL=... GEMINI_BASE_URL=... MONGO_URL=... DB_NAME=ncj_gating_e2e_$RANDOM ADMIN_USER_IDS=user_test \
//   bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/plan-gates-api.spec.js
// The database is dropped at the end, and only when its name starts with ncj_gating_e2e_.
//
// Job search and the daily briefing are not called over HTTP in the unset-switch run: with nothing in front of them they ask the real job boards and
// the model, which no test here may do.
// (Its behaviour with the switch off, with the boards stubbed, is covered by tests/billing/gating-master-switch.test.mjs and gating-route-work.test.mjs.)
import { MongoClient } from 'mongodb'
import { test, expect } from '@playwright/test'

const LOCAL_ONLY = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/
const AI_STAYS_HOME = ['OPENAI_BASE_URL', 'GEMINI_BASE_URL'].every((k) => LOCAL_ONLY.test(process.env[k] || ''))
const CAN_RUN = (!!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1') && /^ncj_gating_e2e_/.test(process.env.DB_NAME || '') && !!process.env.MONGO_URL && process.env.ADMIN_USER_IDS === 'user_test' && AI_STAYS_HOME
const SKIP_WHY = 'Needs the stubbed-auth harness and MONGO_URL, DB_NAME=ncj_gating_e2e_<anything>, ADMIN_USER_IDS=user_test and OPENAI_BASE_URL / GEMINI_BASE_URL pointing at this machine in the environment (see the header of this file).'
// The run's own copy of the switch: the server was started from the same environment, so both read the same value.
const SWITCH_ON = String(process.env.NCJ_PLAN_GATES ?? '').trim().toLowerCase() === 'on'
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

const json = (request, path, data) => request.post(path, { data, headers: { 'content-type': 'application/json' } })
const iso = (ms) => new Date(ms).toISOString()
const plans = () => db.collection('pricing_plans')
const usageRows = () => db.collection('feature_usage').find({ userId: USER, feature: { $nin: ['text_interviews', 'voice_interviews'] } }).toArray()
const decisions = () => db.collection('audit_logs').find({ userId: USER, event: 'entitlement.decision' }).toArray()
let applicationId = null

// ---- the steps both runs share ------------------------------------------------------------------------------------------------------------
async function stepServerIsUp(request) {
  let s = null
  for (let i = 0; i < 60 && !s; i++) {
    const res = await request.get('/api/billing/summary')
    const body = await res.json().catch(() => ({}))
    if (res.ok() && body.plan) s = body
    else await new Promise((r) => setTimeout(r, 2000))
  }
  expect(s?.plan?.code).toBe('free')
  expect(await plans().countDocuments({})).toBeGreaterThanOrEqual(6)
}

async function stepProductionToday(request) {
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
}

async function stepPlanUpdate(request) {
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
}

const endTheTwoDays = () => plans().updateOne({ code: 'free' }, { $set: { access_window_from: iso(Date.now() - 5 * DAY) } })

// ==================================================================================================================== the switch is ON
test.describe('Plan gates (Release 18), NCJ_PLAN_GATES=on', () => {
  test.skip(!CAN_RUN || !SWITCH_ON, SKIP_WHY + ' This part runs with NCJ_PLAN_GATES=on (npm run test:e2e:plan-gates-api).')
  test.setTimeout(240000)
  test.describe.configure({ mode: 'serial' })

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

  test('the server is up, the plans are stored, and this person is on Free', async ({ request }) => { await stepServerIsUp(request) })

  test('1. production today: with every stored plan from before the plan update the new doors behave as they always did, and nothing is counted or audited', async ({ request }) => { await stepProductionToday(request) })

  test('2. the plan update, through the real admin route: a preview changes nothing, the apply stamps the plans and starts the two Free days', async ({ request }) => { await stepPlanUpdate(request) })

  test('3. the two days are over: every gated door answers the plain 402 a page can read, before any work, and nothing is counted', async ({ request }) => {
    await endTheTwoDays()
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

  test('3c. the soft door stays quiet: the daily briefing for a plan that has no coach any more is not a refusal and writes no audit row', async ({ request }) => {
    const before = (await decisions()).length
    const brief = await request.get('/api/nova/briefing')
    expect(brief.status(), await brief.text()).toBe(200)
    const after = (await decisions()).length
    expect(after, 'a briefing for a person whose plan has no coach is not a refusal and is not audited').toBe(before)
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

// ==================================================================================================================== the switch is UNSET
test.describe('Plan gates (Release 18), NCJ_PLAN_GATES unset', () => {
  test.skip(!CAN_RUN || SWITCH_ON, SKIP_WHY + ' This part runs with NCJ_PLAN_GATES removed from the environment (npm run test:e2e:plan-gates-api-off).')
  test.setTimeout(240000)
  test.describe.configure({ mode: 'serial' })

  // The same doors as the ON run, each with a request that fails its own plain validation or does its small database write, so no outside service is
  // asked when nothing stands in front of it. Job search and the daily briefing are left out on purpose (with nothing in front of them they ask the real
  // job boards and the model; see the header of this file).
  const OPEN = [
    ['POST', '/api/applications', { company: 'Acme', role: 'Engineer' }, 'the job tracker (add)'],
    ['POST', '/api/applications/apply', { job: { external_id: 'x', title: 'Engineer', company: 'Acme' } }, 'the job tracker (apply)'],
    ['POST', '/api/offers', {}, 'the job tracker (offers)'],
    ['POST', '/api/studio/session', {}, 'the resume builder (opening the Studio)'],
    ['POST', '/api/resume/upload', 'multipart', 'the resume check'],
    ['GET', '/api/jobs/similar', null, 'similar jobs'],
    ['POST', '/api/intelligence/cover-letter', {}, 'an AI cover letter'],
    ['POST', '/api/intelligence/career-score', {}, 'the career score'],
    ['POST', '/api/opportunity/analyze', {}, 'the opportunity analysis'],
  ]
  const call = (request, method, path, data) => (method === 'GET' ? request.get(path) : data === 'multipart' ? request.post(path, { multipart: {} }) : json(request, path, data))

  test('the server is up, the plans are stored, and this person is on Free', async ({ request }) => { await stepServerIsUp(request) })

  test('1. production today: stored plans from before the plan update, the switch unset: the doors behave as they always did and nothing is counted or audited', async ({ request }) => { await stepProductionToday(request) })

  test('2. the plan update is applied (plans on the current catalog, the Free two days started) while the switch is still unset', async ({ request }) => { await stepPlanUpdate(request) })

  test('3. plans on the current catalog, the two days over, the switch unset: no door refuses, counts or audits anything', async ({ request }) => {
    await endTheTwoDays()
    const free = await plans().findOne({ code: 'free' })
    expect([free.catalog_version, free.access_days], 'the plan update really is in place').toEqual([5, 2])
    expect(Date.parse(free.access_window_from) < Date.now() - 4 * DAY, 'and the two days really are over').toBe(true)

    for (const [method, path, data, what] of OPEN) {
      const res = await call(request, method, path, data)
      const body = await res.json().catch(() => ({}))
      expect(res.status(), `${what}: ${method} ${path} -> ${res.status()} ${JSON.stringify(body).slice(0, 200)}`).not.toBe(402)
      expect(body.code, `${what}: no plan refusal`).not.toBe('FREE_WINDOW_ENDED')
      expect(JSON.stringify(body), `${what}: no plan wording`).not.toMatch(/free days are over|FEATURE_NOT_IN_PLAN|QUOTA_EXCEEDED/)
    }
    // The ones with a known plain answer, so a door that failed for some other reason cannot hide behind "not 402".
    const add = await json(request, '/api/applications', { company: 'Hooli', role: 'Engineer' })
    expect(add.status(), await add.text()).toBe(200)
    const noFile = await request.post('/api/resume/upload', { multipart: {} })
    expect([noFile.status(), (await noFile.json()).error]).toEqual([400, 'file required'])
    const noId = await request.get('/api/jobs/similar')
    expect([noId.status(), (await noId.json()).error]).toEqual([400, 'external_id required'])
    const score = await json(request, '/api/intelligence/career-score', {})
    expect([score.status(), (await score.json()).code], 'the career score gets as far as asking for a resume').toEqual([400, 'NO_RESUME'])

    expect(await usageRows(), 'nothing was counted').toEqual([])
    expect(await decisions(), 'nothing was audited').toEqual([])
  })

  test('3b. what the person saved is open as ever', async ({ request }) => {
    expect((await request.get('/api/applications')).status()).toBe(200)
    expect((await request.get('/api/resume/list')).status()).toBe(200)
    expect((await request.get('/api/billing/summary')).status()).toBe(200)
  })
})
