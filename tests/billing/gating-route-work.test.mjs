// The Release 18 review fixes, through the REAL API handler (app/api/[[...path]]/route.js, run in this process: no network, no model key; the model,
// the embeddings and the job boards are stubs -- see tests/billing/_route-harness.mjs).
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-route-work.test.mjs
//
// A use is taken only for PAID WORK THAT REALLY RAN, and the gates change nothing for anybody until they are switched on:
//   * Nova's coach takes a use only when the model wrote the answer (never for the canned reply after an AI failure);
//   * the salary estimate is a look-up in a dataset: an access door, no use;
//   * the skill comparison takes a use only when the embeddings answered (lexical-only costs nothing);
//   * the copilot with no resume (a fixed card) costs nothing;
//   * a job search that every job board failed is handed back; a search the boards answered with no results is still a search;
//   * the offer readiness score is numbers only: it makes no model call;
//   * the new rate limits (salary, briefing refresh) exist only while the gates are enforced; the 402 bodies of the doors that already had a check
//     differ from before by the extra `error` sentence and nothing else;
//   * a soft door whose plan check cannot answer (database error) keeps working instead of answering 500;
//   * with the flag off, EVERY door of the policy that carries one of the new gates refuses, counts and audits nothing; with it on, the same
//     people are refused (so the flag is what switches them).
import { suite, dbSetup } from './_helpers.mjs'
import { gatingKit } from './_gating-kit.mjs'
import { loadRoute, call, stubAI, aiCalls, resetAI, modelDown } from './_route-harness.mjs'

const t = suite('gating-route-work')
const db = await dbSetup()
const kit = await gatingKit(db)
const route = await loadRoute()
const { repos } = await import('@/repositories')
const { rateLimit, LIMITS } = await import('@/lib/rate-limit')
const { ROUTE_POLICY } = await import('@/services/gating/route-policy')
const { featureGate } = await import('@/services/gating/feature-gate')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
const { embeddingsService } = await import('@/services/ai/embeddings.service')
const { providerRegistry } = await import('@/services/jobs/providers/registry')

const { DAY, personOn, countOf, snapshot, changed, storeAsProductionToday } = kit
const seen = () => db.collection('job_search_seen')
const settle = () => new Promise((r) => setTimeout(r, 150)) // the event bus writes its rows without being awaited
const auditCount = (u) => db.collection('audit_logs').countDocuments({ userId: u })
const usageRows = (u) => db.collection('feature_usage').countDocuments({ userId: u })
async function withFlag(value, fn) {
  const before = process.env.NCJ_PLAN_GATES
  if (value === undefined) delete process.env.NCJ_PLAN_GATES; else process.env.NCJ_PLAN_GATES = value
  try { return await fn() } finally { if (before === undefined) delete process.env.NCJ_PLAN_GATES; else process.env.NCJ_PLAN_GATES = before }
}
const burn = (u, bucket) => { for (let i = 0; i < LIMITS[bucket].limit + 1; i++) rateLimit({ key: `${u}:${bucket}`, ...LIMITS[bucket] }) }
const RESUME_TEXT = 'Jane Doe\nPython SQL AWS Salesforce\n8 years of customer success, onboarding and renewals\n'.repeat(6)
const makeResume = (userId) => repos.resume.create({ userId, file_name: 'cv.txt', resume_text: RESUME_TEXT, job_title: 'Customer Success Manager', analysis: { skills: ['python'] } })
const goodAnswer = { content: 'Tighten your top three bullets with numbers.' }

// "Production today" first (to see that nothing happens), then the plan update.
await storeAsProductionToday(3)

// ============================================================================================ inert while the gates are not enforced

await t.test('FLAG OFF or plan not updated: Nova answers, the briefing and the salary look-up work, and nothing is counted, audited or rate-limited -- the new 429s are not there', async () => {
  for (const [label, flag] of [['flag off, plans stored under the old catalog', undefined], ['flag on, plans stored under the old catalog', 'on']]) {
    await withFlag(flag, async () => {
      await stubAI(modelDown())
      const u = await personOn('free', { label: `inert_${flag || 'off'}` })
      const before = await snapshot()
      const briefing = await call(route, u, 'GET', '/nova/briefing')
      t.eq(briefing.status, 200, `${label}: briefing`)
      const coach = await call(route, u, 'POST', '/nova/coach', { message: 'hello there', page: 'dashboard' })
      t.eq(coach.status, 200, `${label}: coach`)
      burn(u, 'ai_light') // the minute is used up: the NEW caps (salary, briefing refresh) must not exist yet
      const salary = await call(route, u, 'POST', '/career/salary', { targetRole: 'Product Manager' })
      t.ok(salary.status !== 429 && salary.status !== 402, `${label}: salary answered ${salary.status}`)
      const refresh = await call(route, u, 'POST', '/nova/briefing/refresh', {})
      t.eq(refresh.status, 200, `${label}: briefing refresh`)
      await settle()
      const diff = changed(before, await snapshot()).filter((c) => !['nova_conversations', 'nova_memory', 'nova_briefings', 'daily_briefings', 'context_cache', 'nova_events'].includes(c))
      t.eq(diff.filter((c) => ['feature_usage', 'usage_history', 'audit_logs'].includes(c)), [], `${label}: nothing counted, nothing audited`)
    })
  }
})

await kit.applyPlanUpdate()

// ============================================================================================ C(a): Nova's coach

await t.test('NOVA COACH: the model failed -> 200 with the canned reply and NO use is taken; the model answered -> one use; an empty message -> no model call, no use', async () => {
  const u = await personOn('premium_monthly', { label: 'coach_prem' })
  await stubAI(modelDown()); resetAI()
  const failed = await call(route, u, 'POST', '/nova/coach', { message: 'How do I improve my resume?', page: 'dashboard' })
  t.eq([failed.status, failed.body.authed], [200, true])
  t.ok(/temporary snag/.test(failed.body.reply), `the canned reply: ${failed.body.reply}`)
  t.eq(await countOf(u, 'career_coach'), 0, 'AI failure: nothing taken')
  t.ok(aiCalls() >= 1, 'the model was tried')
  t.ok(!('work_done' in failed.body) && !('ai_used' in failed.body), 'no new field in the response')

  await stubAI({ generate: async () => goodAnswer }); resetAI()
  const ok = await call(route, u, 'POST', '/nova/coach', { message: 'How do I improve my resume?', page: 'dashboard' })
  t.eq([ok.status, ok.body.reply], [200, goodAnswer.content])
  t.eq(await countOf(u, 'career_coach'), 1, 'the model answered: one use')
  const again = await call(route, u, 'POST', '/nova/coach', { message: 'And my LinkedIn?', page: 'dashboard' })
  t.eq(again.status, 200)
  t.eq(await countOf(u, 'career_coach'), 2)

  resetAI()
  const empty = await call(route, u, 'POST', '/nova/coach', { message: '   ', page: 'dashboard' })
  t.eq(empty.status, 200)
  t.eq([aiCalls(), await countOf(u, 'career_coach')], [0, 2], 'nothing to answer: no model call, no use')
})

await t.test('NOVA COACH, plan without the coach: the public guide answers, no use, and the switch to the guide writes no audit row (quiet)', async () => {
  await stubAI({ generate: async () => goodAnswer })
  for (const code of ['free', 'basic_monthly']) {
    const u = await personOn(code, { label: `coach_guide_${code}` })
    await settle()
    const before = await auditCount(u)
    for (let i = 0; i < 3; i++) {
      const r = await call(route, u, 'POST', '/nova/coach', { message: 'what can you do?', page: 'dashboard' })
      t.eq([r.status, r.body.authed, r.body.plan_limited], [200, false, true], `${code} #${i + 1}`)
    }
    await settle()
    t.eq(await auditCount(u), before, `${code}: three guide answers wrote no audit row`)
    t.eq(await countOf(u, 'career_coach'), 0)
  }
})

await t.test('NOVA COACH and BRIEFING, plan check cannot answer (database error): the door keeps working -- no 500 -- and takes nothing', async () => {
  const u = await personOn('premium_monthly', { label: 'coach_dberr' })
  await stubAI({ generate: async () => goodAnswer })
  const real = entitlementEngine.canUseFeature
  const realWarn = console.warn
  const warnings = []
  console.warn = (...a) => warnings.push(a.join(' '))
  entitlementEngine.canUseFeature = async () => { throw new Error('database unreachable') }
  try {
    const coach = await call(route, u, 'POST', '/nova/coach', { message: 'How do I improve?', page: 'dashboard' })
    t.eq(coach.status, 200, `coach answered ${coach.status}: ${coach.text.slice(0, 120)}`)
    t.eq(coach.body.reply, goodAnswer.content)
    const briefing = await call(route, u, 'GET', '/nova/briefing')
    t.eq(briefing.status, 200)
    const refresh = await call(route, u, 'POST', '/nova/briefing/refresh', {})
    t.eq(refresh.status, 200)
  } finally { entitlementEngine.canUseFeature = real; console.warn = realWarn }
  t.eq(await countOf(u, 'career_coach'), 0, 'nothing counted when the check could not answer')
  t.eq(warnings.filter((w) => /plan-gates/.test(w)).length, 1, 'one warning')
})

// ============================================================================================ C(b) salary, F rate limits

await t.test('SALARY: a look-up in the dataset is an ACCESS door -- Premium may ask any number of times and no use is taken; a plan without the Career Coach is refused', async () => {
  const prem = await personOn('premium_monthly', { label: 'sal_prem' })
  for (let i = 0; i < 3; i++) {
    const r = await call(route, prem, 'POST', '/career/salary', { targetRole: 'Product Manager' })
    t.eq(r.status, 200, `ask ${i + 1}: ${r.text.slice(0, 100)}`)
  }
  t.eq(await countOf(prem, 'career_coach'), 0, 'nothing taken')
  const basic = await personOn('basic_monthly', { label: 'sal_basic' })
  const denied = await call(route, basic, 'POST', '/career/salary', { targetRole: 'Product Manager' })
  t.eq([denied.status, typeof denied.body.error], [402, 'string'], 'Basic has no Career Coach')
})

await t.test('RATE LIMITS: the new per-minute caps on salary and briefing refresh apply while the gates are enforced and not otherwise; the cap is on the person, never on the page', async () => {
  const on = await personOn('premium_monthly', { label: 'rl_on' })
  burn(on, 'ai_light')
  const sal = await withFlag('on', () => call(route, on, 'POST', '/career/salary', { targetRole: 'Product Manager' }))
  t.eq(sal.status, 429, 'enforced: the minute is used up')
  const ref = await withFlag('on', () => call(route, on, 'POST', '/nova/briefing/refresh', {}))
  t.eq(ref.status, 429)

  const off = await personOn('premium_monthly', { label: 'rl_off' })
  burn(off, 'ai_light')
  for (const [path, body] of [['/career/salary', { targetRole: 'Product Manager' }], ['/nova/briefing/refresh', {}]]) {
    const r = await withFlag(undefined, () => call(route, off, 'POST', path, body))
    t.ok(r.status !== 429, `flag off ${path}: ${r.status}`)
  }
})

// ============================================================================================ C(c): skill comparison needs the embeddings

await t.test('SKILL-DIFF: embeddings down -> lexical-only answer, no use; embeddings up -> one use; nothing to embed -> no use', async () => {
  const u = await personOn('premium_monthly', { label: 'skilldiff' })
  const resume = await makeResume(u)
  const realEmbed = embeddingsService.embedMany
  const body = (jobDescription) => ({ resumeId: resume.id, jobDescription })
  try {
    embeddingsService.embedMany = async (arr) => arr.map(() => null)
    const down = await call(route, u, 'POST', '/ats/semantic/skill-diff', body('We use Kubernetes, Terraform and Docker every day.'))
    t.eq(down.status, 200, down.text.slice(0, 120))
    t.eq(down.body.semantic_matches, [], 'lexical only')
    t.ok(!('work_done' in down.body), 'no new field')
    t.eq(await countOf(u, 'ats_analysis'), 0, 'embeddings down: nothing taken')

    embeddingsService.embedMany = async (arr) => arr.map(() => [1, 0, 0])
    const up = await call(route, u, 'POST', '/ats/semantic/skill-diff', body('We use Kubernetes, Terraform and Docker every day.'))
    t.eq(up.status, 200)
    t.ok(up.body.semantic_matches.length > 0, 'the semantic comparison ran')
    t.eq(await countOf(u, 'ats_analysis'), 1, 'embeddings answered: one use')

    let embedCalls = 0
    embeddingsService.embedMany = async (arr) => { embedCalls++; return arr.map(() => [1, 0, 0]) }
    const lexical = await call(route, u, 'POST', '/ats/semantic/skill-diff', body('We use Python and SQL.'))
    t.eq([lexical.status, embedCalls], [200, 0], 'every skill matched by name: nothing to embed')
    t.eq(await countOf(u, 'ats_analysis'), 1, 'and nothing taken')
  } finally { embeddingsService.embedMany = realEmbed }
})

// ============================================================================================ C(d): copilot

await t.test('COPILOT: with no resume it is a fixed card (no model call, no use); with a resume the model answers and one use is taken', async () => {
  const u = await personOn('premium_monthly', { label: 'copilot' })
  await stubAI({ generateJSON: async () => ({ greeting: 'Hi', insight: 'Good start', recommendations: [{ title: 'Add numbers', reason: 'because', action: 'update_resume', priority: 'high', expected_impact: 'more calls' }], weekly_focus: 'Apply to five roles' }) }); resetAI()
  const none = await call(route, u, 'GET', '/intelligence/copilot')
  t.eq(none.status, 200)
  t.eq(none.body.recommendations[0].action, 'upload_resume')
  t.ok(!('work_done' in none.body))
  t.eq([aiCalls(), await countOf(u, 'career_coach')], [0, 0], 'no resume: no model call, no use')
  await makeResume(u)
  const some = await call(route, u, 'GET', '/intelligence/copilot')
  t.eq(some.status, 200)
  t.ok(aiCalls() >= 1, 'the model was asked')
  t.eq(await countOf(u, 'career_coach'), 1, 'with a resume: one use')
})

// ============================================================================================ D: offer readiness is numbers only

await t.test('OFFERS: the readiness score makes no model call at all (it is declared numbers-only), also with a resume linked', async () => {
  const u = await personOn('premium_monthly', { label: 'offers' })
  const resume = await makeResume(u)
  await stubAI(modelDown()); resetAI()
  const created = await call(route, u, 'POST', '/offers', { company: 'Acme', role: 'Customer Success Manager', currency: 'INR' })
  t.eq(created.status, 200, created.text.slice(0, 120))
  const id = created.body.id
  const linked = await call(route, u, 'POST', `/offers/${id}/link`, { links: { resumeId: resume.id } })
  t.eq(linked.status, 200, linked.text.slice(0, 120))
  resetAI()
  const r = await call(route, u, 'POST', `/offers/${id}/readiness`, {})
  t.eq(r.status, 200, r.text.slice(0, 160))
  t.eq(aiCalls(), 0, 'zero model calls for the readiness score')
  const c = await call(route, u, 'POST', `/offers/${id}/compensation`, {})
  t.eq([c.status, aiCalls()], [200, 0], 'and none for the compensation analysis')
  t.eq(await countOf(u, 'career_coach'), 0)
})

// ============================================================================================ H: job-board outage

await t.test('JOB SEARCH: every job board failed -> 200, an empty list, and the person is NOT charged (use handed back, claim forgotten); boards that answered with no results -> charged', async () => {
  const u = await personOn('trial_pass', { label: 'outage' })
  const realEnabled = providerRegistry.enabled
  const boards = (fn) => () => [1, 2, 3].map((n) => ({ countryLocked: false, p: { name: `stub_${n}`, search: fn } }))
  const path = (q, extra = '') => `/jobs/search?q=${encodeURIComponent(q)}&location=Pune&country=in&scope=country${extra}`
  try {
    providerRegistry.enabled = boards(async () => { throw new Error('upstream 503') })
    const a = await call(route, u, 'GET', path('outage analyst'))
    t.eq([a.status, a.body.items.length], [200, 0])
    t.ok(!('work_done' in a.body) && !('work_done' in a.body._meta), 'no new field')
    t.eq(await countOf(u, 'job_search'), 0, 'every board failed: not charged')
    t.eq(await seen().countDocuments({ userId: u }), 0, 'and no claim left')
    const b = await call(route, u, 'GET', path('outage analyst'))
    t.eq([b.status, b.body._meta.cache, await countOf(u, 'job_search')], [200, 'hit', 0], 'the same query again is served the cached empty list (unchanged, an hour) and is still not charged')
    const c = await call(route, u, 'GET', path('outage analyst', '&refresh=1'))
    t.eq([c.status, await countOf(u, 'job_search')], [200, 0], 'refresh during the outage: not charged either')

    providerRegistry.enabled = boards(async () => [])
    const healthy = await call(route, u, 'GET', path('healthy but nothing found'))
    t.eq([healthy.status, healthy.body.items.length, await countOf(u, 'job_search')], [200, 0, 1], 'healthy boards, zero results: a search is a search')
    t.eq(await seen().countDocuments({ userId: u }), 1)

    let n = 0
    providerRegistry.enabled = () => [
      { countryLocked: false, p: { name: 'down', search: async () => { throw new Error('upstream 503') } } },
      { countryLocked: false, p: { name: 'quiet', search: async () => { n++; return [] } } },
    ]
    const partial = await call(route, u, 'GET', path('one board down'))
    t.eq([partial.status, n, await countOf(u, 'job_search')], [200, 1, 2], 'one board answered: charged')
  } finally { providerRegistry.enabled = realEnabled }
})

await t.test('JOB SEARCH rate limit: the new 30-a-minute cap on counted searches applies only while the gates are enforced', async () => {
  const realEnabled = providerRegistry.enabled
  providerRegistry.enabled = () => [{ countryLocked: false, p: { name: 'quiet', search: async () => [] } }]
  try {
    const on = await personOn('trial_pass', { label: 'js_rl_on' }) // a limited plan: a use handed back is visible in the count
    burn(on, 'job_search')
    const r = await withFlag('on', () => call(route, on, 'GET', '/jobs/search?q=burned+out&location=Pune&country=in&scope=country'))
    t.eq(r.status, 429, 'enforced: refused with 429')
    t.eq([await countOf(on, 'job_search'), await seen().countDocuments({ userId: on })], [0, 0], 'and handed back: no use, no claim')
    const off = await personOn('premium_monthly', { label: 'js_rl_off' })
    burn(off, 'job_search')
    const r2 = await withFlag(undefined, () => call(route, off, 'GET', '/jobs/search?q=burned+out&location=Pune&country=in&scope=country'))
    t.eq(r2.status, 200, 'flag off: no cap')
  } finally { providerRegistry.enabled = realEnabled }
})

// ============================================================================================ F: the 402 bodies

await t.test('402 BODIES: the doors that already had a check answer exactly what they answered before, plus one `error` sentence (the same words as `message`)', async () => {
  const u = await personOn('free', { label: 'bodies' })
  for (const [path, feature] of [['/resume/cover-letter', 'cover_letter_generation'], ['/career/linkedin/analyze', 'linkedin_analysis'], ['/career/gap', 'skill_gap_analysis']]) {
    const direct = await featureGate(u, feature) // what the door answered before R18 (it returned this object as it was)
    t.eq(direct.ok, false, `${feature}: Free has not got it`)
    const r = await call(route, u, 'POST', path, {})
    t.eq(r.status, direct.status || 402, path)
    const { error, correlation_id: cid, ...rest } = r.body
    const { correlation_id: cid0, ...rest0 } = direct
    t.eq(rest, rest0, `${path}: every other field is byte for byte what it was`)
    t.eq(error, direct.message, `${path}: the added sentence is the message`)
    t.ok(cid && cid0 && cid !== cid0, 'a fresh correlation id each time, as before')
  }
})

// ============================================================================================ E: every door of the policy

const DOORS = ROUTE_POLICY.filter(([id, d]) => ['plan_use', 'plan_access'].includes(d.kind) && /^(GET|POST|PUT|PATCH|DELETE) \/[A-Za-z0-9/_:-]+$/.test(id))
  .map(([id, d]) => { const [method, path] = id.split(' '); return { id, method, path: path.replace(/:[a-z]+/g, 'x1'), kind: d.kind } })

async function tryDoor(u, door) {
  let timer
  const slow = new Promise((resolve) => { timer = setTimeout(() => resolve({ status: 'timeout', body: null }), 15000) })
  try { return await Promise.race([call(route, u, door.method, door.path, door.method === 'GET' ? undefined : {}), slow]) }
  catch (e) { return { status: `threw: ${e?.message || e}`, body: null } }
  finally { clearTimeout(timer) }
}

await t.test('EVERY DOOR, flag off: the person whose Free days are over is refused nowhere, and no door counts or audits anything -- while the flag is on every one of these doors refuses the same person', async () => {
  t.ok(DOORS.length >= 25, `${DOORS.length} doors with a plain path`)
  const quiet = { log: console.log, error: console.error, warn: console.warn } // the handlers log every bad request; this test sends many
  await kit.setFreeStamp(Date.now() - 5 * DAY)
  const off = await personOn('free', { label: 'doors_off' })
  await kit.openedAt(off, Date.now() - 400 * DAY)
  const on = await personOn('free', { label: 'doors_on' })
  await kit.openedAt(on, Date.now() - 400 * DAY)
  const offResults = []
  const onResults = []
  console.log = console.error = console.warn = () => {}
  try {
    await withFlag(undefined, async () => { for (const d of DOORS) offResults.push([d.id, (await tryDoor(off, d)).status]) })
    await withFlag('on', async () => { for (const d of DOORS) { const r = await tryDoor(on, d); onResults.push([d.id, r.status, r.body?.code]) } })
  } finally { Object.assign(console, quiet) }
  await settle()
  t.eq(offResults.filter(([, s]) => s === 402), [], 'flag off: not one 402')
  t.eq(offResults.filter(([, s]) => s === 429), [], 'flag off: not one 429')
  t.eq([await auditCount(off), await usageRows(off)], [0, 0], 'flag off: not one audit row, not one counter')
  const notRefused = onResults.filter(([, s, code]) => !(s === 402 && code === 'FREE_WINDOW_ENDED'))
  t.eq(notRefused, [], 'flag on: every one of these doors refuses a person whose free days are over')
  await kit.setFreeStamp(Date.now())
})

await t.done()
