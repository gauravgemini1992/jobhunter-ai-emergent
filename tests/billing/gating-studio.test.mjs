// The plan rules for the Career Intelligence Studio (services/gating/studio-policy.js): each of its sixteen steps that does paid work draws on
// the same plan tool the stand-alone page uses, a step whose tool is not in the plan is shown LOCKED (and still counts as done, so the walk
// goes on), and a use is taken only for work that really happened, after the result was saved.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-studio.test.mjs
import { suite, dbSetup, uid } from './_helpers.mjs'
import { gatingKit } from './_gating-kit.mjs'

const t = suite('gating-studio')
const db = await dbSetup()
const { SEED_PLANS } = await import('@/services/entitlements/plan.registry')
const { isKnownFeature } = await import('@/services/entitlements/feature.registry')
const { STUDIO_STEP_POLICY, lockedMarker, studioDoor, studioStepPlan } = await import('@/services/gating/studio-policy')
const { STUDIO_STEPS, studioService, realResult } = await import('@/services/studio/studio.service')
const { planGuard, planSettle } = await import('@/services/gating/feature-gate')
const { repos } = await import('@/repositories')

const kit = await gatingKit(db)
const { DAY, personOn, openedAt, setFreeStamp, exhaust, countOf, snapshot, changed, storeAsProductionToday } = kit
const STEP_KEYS = STUDIO_STEPS.map((s) => s.key)
const JD = { jobDescription: 'We need a React engineer with TypeScript and testing experience.' }
const plan = (userId, step, payload = {}) => studioStepPlan(userId, {}, step, payload)

// ============================================================================================ the policy table

await t.test('the policy has one line for each of the Studio\'s sixteen steps, in its order, and the table cannot be changed at run time', () => {
  t.eq(STEP_KEYS.length, 16)
  t.eq(Object.keys(STUDIO_STEP_POLICY), STEP_KEYS)
  t.ok(Object.isFrozen(STUDIO_STEP_POLICY))
  for (const [key, p] of Object.entries(STUDIO_STEP_POLICY)) {
    t.ok(['any', 'all', 'never'].includes(p.lock), `${key}: lock ${p.lock}`)
    t.ok(typeof p.uses === 'function')
    for (const f of [...p.uses({}, {}), ...p.uses({}, JD)]) {
      t.ok(isKnownFeature(f), `${key}: ${f} is a known tool`)
      for (const plan of SEED_PLANS) t.ok(plan.entitlements[f], `${key}: ${plan.code} has a row for ${f}`)
    }
  }
})

await t.test('the tools of each step are the stand-alone page\'s tools (a plan without a tool does not get it through the Studio either)', () => {
  const uses = (k, payload = {}) => STUDIO_STEP_POLICY[k].uses({}, payload)
  t.eq(uses('scan'), ['ats_analysis'])
  t.eq(uses('interview'), ['interview_preparation'])
  t.eq(uses('achievements'), ['resume_rewrite'])
  t.eq(uses('jd'), [], 'no job description pasted: the step does no paid work')
  t.eq(uses('jd', JD), ['ats_analysis', 'skill_gap_analysis'])
  t.eq(uses('recruiter'), ['career_coach'])
  t.eq(uses('linkedin'), ['linkedin_analysis'])
  t.eq(uses('cover'), ['cover_letter_generation'])
  t.eq(uses('learning'), ['career_coach'])
  for (const k of ['skills', 'experience', 'sections', 'timeline', 'health', 'confidence', 'versions', 'deliverables']) t.eq(uses(k), [], `${k} does no paid work`)
  t.eq(STUDIO_STEP_POLICY.jd.lock, 'all', 'the job-description step is locked only when every tool it is made of is missing')
  t.eq(STUDIO_STEP_POLICY.recruiter.lock, 'never', 'the recruiter view still runs without the coach (the coach is one optional part)')
})

await t.test('a locked step stores a marker with the plain sentence, the way to unlock it and the plan, and is never mistaken for a result', () => {
  const m = lockedMarker({ code: 'PLAN_REQUIRED', message: 'LinkedIn Analysis is not part of your plan.', upgrade_url: '/pricing', plan: 'free', free_window: null }, { step: 'linkedin', feature: 'linkedin_analysis' })
  t.eq([m.locked, m.step, m.feature, m.code, m.message, m.upgrade_url, m.plan], [true, 'linkedin', 'linkedin_analysis', 'PLAN_REQUIRED', 'LinkedIn Analysis is not part of your plan.', '/pricing', 'free'])
  t.ok(Number.isFinite(Date.parse(m.lockedAt)))
  const bare = lockedMarker(null, { step: 'cover', feature: 'cover_letter_generation' })
  t.eq([bare.code, bare.upgrade_url, bare.plan], ['PLAN_REQUIRED', '/pricing', null])
  t.ok(bare.message.length > 10 && !/undefined|null/.test(bare.message), bare.message)
  t.eq(realResult(m), null, 'a marker is not a result')
  t.eq(realResult({ headline: 'x' }), { headline: 'x' })
  t.eq(realResult(null), null)
  t.eq(realResult('text'), null)
})

// ============================================================================================ inert before the plan update

await t.test('INERT: before the plan update every step runs, with every tool allowed, nothing is locked, nothing is counted -- for every plan, allowances used up', async () => {
  await storeAsProductionToday(3)
  for (const code of SEED_PLANS.map((p) => p.code)) {
    const u = await personOn(code, { label: `inert_${code}` })
    await exhaust(u)
    const before = await snapshot()
    const door = await studioDoor(u)
    t.eq([door.ok, door.enforced], [true, false], `${code}: the Studio's own door`)
    for (const step of STEP_KEYS) {
      const d = await plan(u, step, JD)
      t.eq([d.ok, d.skip, typeof d.settle], [true, undefined, 'function'], `${code} / ${step}`)
      for (const [feature, allowed] of Object.entries(d.allow)) t.eq(allowed, true, `${code} / ${step}: ${feature}`)
      t.eq(Object.keys(d.allow).sort(), [...new Set(STUDIO_STEP_POLICY[step].uses({}, JD))].sort(), `${code} / ${step}: every tool of the step is allowed`)
      await d.settle({ used: [...STUDIO_STEP_POLICY[step].uses({}, JD), 'cover_letter_generation', 'cover_letter_generation'] })
    }
    t.eq(changed(before, await snapshot()), [], `${code}: collections written by the Studio's plan checks`)
  }
})

// ============================================================================================ after the plan update
await kit.applyPlanUpdate()

await t.test('Free, during its days: ATS scan runs; the interview, bullets, LinkedIn, cover letter and learning plan are locked; steps without paid work just run', async () => {
  const u = await personOn('free', { label: 'free_steps' })
  const locked = { interview: 'interview_preparation', achievements: 'resume_rewrite', linkedin: 'linkedin_analysis', cover: 'cover_letter_generation', learning: 'career_coach' }
  for (const step of STEP_KEYS) {
    const d = await plan(u, step)
    t.eq(d.ok, true, step)
    if (locked[step]) {
      t.ok(d.skip, `${step} is locked`)
      t.eq([d.skip.locked, d.skip.step, d.skip.feature, d.skip.code], [true, step, locked[step], 'PLAN_REQUIRED'])
      t.ok(d.skip.message.length > 20 && d.skip.upgrade_url === '/pricing', `${step}: a sentence and the way to unlock it`)
      t.eq(d.settle, undefined, 'a locked step takes nothing afterwards')
    } else {
      t.ok(!d.skip, `${step} runs`)
      t.eq(typeof d.settle, 'function')
    }
  }
  t.eq((await plan(u, 'scan')).allow, { ats_analysis: true })
  t.eq((await plan(u, 'recruiter')).allow, { career_coach: false }, 'the recruiter view runs, leaving the coach out')
})

await t.test('the job-description step: with only one of its two tools in the plan it still runs (the other is left out); with neither it is locked', async () => {
  const u = await personOn('free', { label: 'free_jd' })
  const none = await plan(u, 'jd')
  t.eq([none.ok, none.skip, none.allow], [true, undefined, {}], 'no job description, no paid work')
  const one = await plan(u, 'jd', JD)
  t.eq([one.ok, one.skip, one.allow], [true, undefined, { ats_analysis: true, skill_gap_analysis: false }])
  for (let i = 0; i < 2; i++) { const g = await planGuard(u, 'ats_analysis'); t.ok(g.ok); await planSettle(g, u, 'ats_analysis') }
  const both = await plan(u, 'jd', JD)
  t.eq([both.ok, both.skip?.locked, both.skip?.feature], [true, true, 'ats_analysis'], 'both out of reach: locked, naming the first')
})

await t.test('Free, ATS allowance used up: the scan is locked as QUOTA_EXCEEDED and the person can still walk on', async () => {
  const u = await personOn('free', { label: 'free_scan_out' })
  const first = await plan(u, 'scan')
  t.eq(first.ok && !first.skip, true)
  await first.settle({ used: ['ats_analysis'] })
  const second = await plan(u, 'scan')
  await second.settle({ used: ['ats_analysis'] })
  const third = await plan(u, 'scan')
  t.eq([third.ok, third.skip.locked, third.skip.code, third.skip.feature], [true, true, 'QUOTA_EXCEEDED', 'ats_analysis'])
  t.eq((await plan(u, 'skills')).ok && !(await plan(u, 'skills')).skip, true, 'the next step is not blocked')
})

await t.test('uses are taken from what the step really did: once per tool reported, never for a tool that was left out, was not asked about, or was refused', async () => {
  const u = await personOn('free', { label: 'settle_exact' })
  const d = await plan(u, 'jd', JD) // ats allowed, skill gap left out
  await d.settle(null)
  await d.settle({})
  await d.settle({ used: [] })
  t.eq([await countOf(u, 'ats_analysis'), await countOf(u, 'skill_gap_analysis')], [0, 0], 'nothing reported, nothing taken')
  await d.settle({ used: ['skill_gap_analysis', 'pdf_export', 'career_coach'] })
  t.eq([await countOf(u, 'skill_gap_analysis'), await countOf(u, 'pdf_export'), await countOf(u, 'career_coach')], [0, 0, 0], 'refused or unasked tools are never taken')
  await d.settle({ used: ['ats_analysis'] })
  t.eq(await countOf(u, 'ats_analysis', await windowBucket(u)), 1, 'the tool that really ran')
})

// The Free plan counts a person's two days in a bucket of their own.
async function windowBucket(userId) { const { plan: p } = await (await import('@/services/entitlements/entitlement.engine')).entitlementEngine.getEffectivePlan(userId); return p.window.bucket }

await t.test('Free, after its two days: the Studio\'s own door is closed (FREE_WINDOW_ENDED) -- the whole request is refused, no step is run or locked', async () => {
  const u = uid('free_over')
  await setFreeStamp(Date.now() - 5 * DAY)
  await openedAt(u, Date.now() - 400 * DAY)
  const door = await studioDoor(u)
  t.eq([door.ok, door.code, door.status], [false, 'FREE_WINDOW_ENDED', 402])
  for (const step of STEP_KEYS) {
    const d = await plan(u, step, JD)
    t.eq([d.ok, d.decision?.code, d.skip, d.settle], [false, 'FREE_WINDOW_ENDED', undefined, undefined], step)
  }
  await setFreeStamp(Date.now())
})

await t.test('Basic: interview, bullets, LinkedIn and cover letters run; the learning plan is locked (it needs the Career Coach); both job-description tools are allowed', async () => {
  const u = await personOn('basic_monthly', { label: 'basic_steps' })
  for (const step of ['scan', 'interview', 'achievements', 'linkedin', 'cover']) { const d = await plan(u, step); t.eq([step, d.ok, !!d.skip], [step, true, false]) }
  const learning = await plan(u, 'learning')
  t.eq([learning.ok, learning.skip.locked, learning.skip.feature], [true, true, 'career_coach'])
  t.eq((await plan(u, 'recruiter')).allow, { career_coach: false })
  t.eq((await plan(u, 'jd', JD)).allow, { ats_analysis: true, skill_gap_analysis: true })
  // a coach use reported for a step that left the coach out is not taken
  const rec = await plan(u, 'recruiter')
  await rec.settle({ used: ['career_coach'] })
  t.eq(await countOf(u, 'career_coach'), 0)
})

await t.test('Premium: every step runs; a run that made six cover letters takes six uses of the tool (and six of the AI pool)', async () => {
  const u = await personOn('premium_monthly', { label: 'premium_steps' })
  for (const step of STEP_KEYS) { const d = await plan(u, step, JD); t.eq([step, d.ok, !!d.skip], [step, true, false]) }
  const cover = await plan(u, 'cover')
  await cover.settle({ used: Array(6).fill('cover_letter_generation') })
  t.eq([await countOf(u, 'cover_letter_generation'), await countOf(u, 'ai_fair_usage')], [6, 6])
  const learning = await plan(u, 'learning')
  await learning.settle({ used: ['career_coach'] })
  t.eq(await countOf(u, 'career_coach'), 1)
})

await t.test('the AI pool of a pass: when it is used up the paid steps are locked as FAIR_USAGE_EXCEEDED, the steps without paid work still run', async () => {
  const u = await personOn('trial_pass', { label: 'pool_steps' })
  for (let i = 0; i < 20; i++) { const g = await planGuard(u, 'ats_analysis'); await planSettle(g, u, 'ats_analysis') }
  const scan = await plan(u, 'scan')
  t.eq([scan.ok, scan.skip.locked, scan.skip.code], [true, true, 'FAIR_USAGE_EXCEEDED'])
  t.eq(!!(await plan(u, 'timeline')).skip, false)
})

// ============================================================================================ the Studio itself, with a real session

await t.test('end to end: a locked step is stored, counts as done and the walk goes on; the next step runs and takes its uses only after its result is saved', async () => {
  const u = await personOn('free', { label: 'e2e' })
  const resume = await repos.resume.create({ userId: u, filename: 'cv.txt', resume_text: 'Summary: engineer. Skills: React, Node.' })
  const { session } = await studioService.openSession(u, resume.id)
  const sid = session.id
  const policyFor = (step, payload = {}, tap = null) => async (s) => {
    const d = await studioStepPlan(u, s, step, payload)
    if (tap && d.settle) { const real = d.settle; d.settle = async (r) => { await tap(); return real(r) } }
    return d
  }

  // the scan is out of reach for this person (their two ATS uses are gone), the interview is not in the plan: both are stored locked
  for (let i = 0; i < 2; i++) { const g = await planGuard(u, 'ats_analysis'); await planSettle(g, u, 'ats_analysis') }
  const afterScan = await studioService.runStep(u, sid, 'scan', {}, { policy: policyFor('scan') })
  t.eq([afterScan.steps.scan.status, afterScan.steps.scan.data.locked, afterScan.steps.scan.data.feature, afterScan.currentStep], ['complete', true, 'ats_analysis', 'interview'])
  const afterInterview = await studioService.runStep(u, sid, 'interview', {}, { policy: policyFor('interview') })
  t.eq([afterInterview.steps.interview.status, afterInterview.steps.interview.data.locked, afterInterview.currentStep], ['complete', true, 'skills'])
  t.eq(await countOf(u, 'interview_preparation'), 0, 'a locked step takes nothing')

  // the skills step does no paid work: it runs, and its settle is called only once the step is saved
  const seen = []
  const afterSkills = await studioService.runStep(u, sid, 'skills', {}, { policy: policyFor('skills', {}, async () => { seen.push((await studioService.get(u, sid)).steps.skills.status) }) })
  t.eq(afterSkills.steps.skills.status, 'complete')
  t.eq(seen, ['complete'], 'settle ran after the result was stored')
  t.eq(realResult(afterSkills.steps.skills.data) !== null, true)
  t.eq(realResult(afterScan.steps.scan.data), null)

  // a locked LinkedIn / learning scene is not an export; a real one is
  await studioService.patch(u, sid, { steps: { ...afterSkills.steps, linkedin: { status: 'complete', data: lockedMarker(null, { step: 'linkedin', feature: 'linkedin_analysis' }), ranAt: new Date().toISOString() }, learning: { status: 'complete', data: { plan: 'Learn TypeScript' }, ranAt: new Date().toISOString() } } })
  const bundle = await studioService.exportBundle(u, sid)
  t.eq(bundle.items.some((i) => i.key === 'linkedin'), false, 'the locked LinkedIn scene is not offered as a download')
  t.eq(bundle.items.find((i) => i.key === 'learning')?.data, { plan: 'Learn TypeScript' })
})

await t.test('end to end: when the free days are over the request is refused (PLAN_BLOCKED) and the session is left exactly as it was', async () => {
  const u = uid('e2e_over')
  await openedAt(u, Date.now() - 400 * DAY)
  const resume = await repos.resume.create({ userId: u, filename: 'cv.txt', resume_text: 'Skills: Go.' })
  const { session } = await studioService.openSession(u, resume.id)
  await setFreeStamp(Date.now() - 5 * DAY)
  let err = null
  try { await studioService.runStep(u, session.id, 'scan', {}, { policy: (s) => studioStepPlan(u, s, 'scan', {}) }) } catch (e) { err = e }
  t.eq([err?.code, err?.decision?.code], ['PLAN_BLOCKED', 'FREE_WINDOW_ENDED'])
  t.ok(/free days are over/i.test(err.message), err.message)
  const after = await studioService.get(u, session.id)
  t.eq([after.steps.scan.status, after.currentStep], ['pending', 'scan'])
  await setFreeStamp(Date.now())
})

await t.done()
