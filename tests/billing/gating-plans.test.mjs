// The plan gates added in Release 18 (planGuard / planSettle in services/gating/feature-gate.js), plan by plan.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-plans.test.mjs
//
// Two promises are proved here, and the first matters more than the second:
//
//   1. INERT UNTIL THE PLAN UPDATE. For every plan that has not been through the explicit catalog upgrade, every new gate answers "ok,
//      not enforced" and leaves NO trace: nothing refused, no use counted, no audit row, no document written anywhere in the database.
//      This is checked for every plan of the catalog x every gated tool x both modes, for every older catalog stamp (none, 1, 2, 3, 4),
//      with the allowances already used up, so a gate that wrongly woke up would have plenty to refuse. Shipping the code therefore
//      changes nothing for any existing account until the plan update (docs/billing.md, section 11).
//   2. CORRECT ONCE SWITCHED ON. After the explicit upgrade each plan gets exactly what its catalog row says: tools it includes work, tools
//      it does not include are refused with a plain sentence and the way to unlock them, an allowance of N lets N uses through and refuses
//      the next one, the Free plan's two days end every tool, and a use is taken only when the work is settled, never by checking.
import { suite, dbSetup, uid } from './_helpers.mjs'
import { gatingKit } from './_gating-kit.mjs'

const t = suite('gating-plans')
const db = await dbSetup()
const { seedPlans, SEED_PLANS } = await import('@/services/entitlements/plan.registry')
const { PLAN_CATALOG_VERSION } = await import('@/services/entitlements/plan.catalog')
const { planGuard, planSettle, denialBody } = await import('@/services/gating/feature-gate')

const kit = await gatingKit(db)
const { GATED, DAY, iso, plans, openedAt, setFreeStamp, personOn, setUsage, exhaust, countOf, auditRows, snapshot, changed, storeAsProductionToday } = kit
const PLAN_CODES = SEED_PLANS.map((p) => p.code)

// What each plan of the catalog includes among the gated tools, written out by hand (not read back from the catalog, so a wrong catalog row fails here).
const NOT_INCLUDED = {
  free: ['career_coach', 'cover_letter_generation', 'interview_preparation', 'linkedin_analysis', 'pdf_export', 'resume_rewrite', 'skill_gap_analysis'],
  trial_pass: ['career_coach', 'linkedin_analysis'],
  basic_monthly: ['career_coach'],
  basic_yearly: ['career_coach'],
  premium_monthly: [],
  premium_yearly: [],
}
const ALLOWANCE = { // numbered allowances among the gated tools (everything else included is unlimited, inside the plan's AI pool)
  free: { resume_analysis: 2, ats_analysis: 2, job_search: 5 },
  trial_pass: { job_search: 20, pdf_export: 5 },
  basic_monthly: { job_search: 200, pdf_export: 50 },
  basic_yearly: { job_search: 200, pdf_export: 50 },
  premium_monthly: {},
  premium_yearly: {},
}

// ============================================================================================ 1. INERT BEFORE THE PLAN UPDATE

await t.test('the plans of the catalog are the six this suite knows (a new plan needs a line in the tables above)', () => {
  t.eq([...PLAN_CODES].sort(), ['basic_monthly', 'basic_yearly', 'free', 'premium_monthly', 'premium_yearly', 'trial_pass'])
  t.eq(Object.keys(NOT_INCLUDED).sort(), [...PLAN_CODES].sort())
  t.ok(GATED.length >= 12, `${GATED.length} gated tools`)
})

for (const stamp of [undefined, 1, 2, 3, 4]) {
  await t.test(`INERT: plans stored under catalog version ${stamp ?? '(none)'} -- every plan x every gated tool x both modes: ok, not enforced, and not one byte written`, async () => {
    await storeAsProductionToday(stamp)
    let calls = 0
    for (const code of PLAN_CODES) {
      const u = await personOn(code, { label: `inert_${code}` })
      await exhaust(u) // every allowance and the AI pool already used up
      const before = await snapshot()
      for (const feature of GATED) {
        for (const mode of ['use', 'access']) {
          const g = await planGuard(u, feature, { mode })
          t.eq([g.ok, g.enforced, g.code], [true, false, 'NOT_ENFORCED'], `${code} / ${feature} / ${mode}`)
          const s = await planSettle(g, u, feature, { kind: 'inert-test' })
          t.eq(s, { ok: true, counted: false }, `${code} / ${feature} / ${mode}: settling an inert guard`)
          calls++
        }
      }
      t.eq(changed(before, await snapshot()), [], `${code}: collections written by the gates`)
    }
    t.eq(calls, PLAN_CODES.length * GATED.length * 2)
  })
}

await t.test('INERT: starting the app does not switch anything on (the boot only inserts plans that are missing)', async () => {
  await storeAsProductionToday(3)
  await seedPlans({ insertOnly: true })
  const u = await personOn('free', { label: 'boot' })
  const g = await planGuard(u, 'linkedin_analysis')
  t.eq([g.ok, g.enforced], [true, false])
  t.eq((await plans().findOne({ code: 'free' })).catalog_version, 3, 'the stored Free plan was not upgraded by the boot')
})

await t.test('INERT: the same person is refused after the explicit upgrade and not before it (the upgrade is the one switch)', async () => {
  await storeAsProductionToday(3)
  const u = await personOn('free', { label: 'switch' })
  const before = await planGuard(u, 'linkedin_analysis')
  t.eq([before.ok, before.enforced, before.code], [true, false, 'NOT_ENFORCED'])
  const r = await kit.applyPlanUpdate()
  t.eq(r.applied, true)
  const after = await planGuard(u, 'linkedin_analysis')
  t.eq([after.ok, after.enforced, after.code, after.status], [false, true, 'PLAN_REQUIRED', 402])
})

await t.test('known edge: a plan that is not stored at all counts as current (the catalog IS the plan), so the plan-update checklist lists every stored plan\'s catalog version first', async () => {
  await plans().deleteMany({})
  const u = uid('nostore')
  const g = await planGuard(u, 'linkedin_analysis')
  t.eq([g.ok, g.enforced, g.code], [false, true, 'PLAN_REQUIRED'], 'no stored Free plan: enforced')
  // ... and a row first inserted by this build is stamped current, which is the same thing
  await seedPlans({ insertOnly: true })
  t.eq((await plans().findOne({ code: 'free' })).catalog_version, PLAN_CATALOG_VERSION)
})

// ============================================================================================ 2. CORRECT ONCE SWITCHED ON
// From here every plan has been through the explicit upgrade, exactly as the plan update will do it.
await storeAsProductionToday(3)
const upgraded = await kit.applyPlanUpdate()
await t.test('the explicit upgrade stamps every stored plan as current', async () => {
  t.eq(upgraded.applied, true)
  t.eq(await plans().countDocuments({ catalog_version: PLAN_CATALOG_VERSION, code: { $in: PLAN_CODES } }), PLAN_CODES.length)
  const free = await plans().findOne({ code: 'free' })
  t.eq(free.access_days, 2)
  t.ok(Number.isFinite(Date.parse(free.access_window_from)), 'the Free plan has its window start')
})

for (const code of PLAN_CODES) {
  await t.test(`${code}: every tool it includes is allowed, every tool it does not include is refused with a plain sentence (402, PLAN_REQUIRED), in both modes`, async () => {
    const u = await personOn(code, { label: `matrix_${code}` })
    const out = NOT_INCLUDED[code]
    for (const feature of GATED) {
      for (const mode of ['use', 'access']) {
        const g = await planGuard(u, feature, { mode })
        t.ok(g.enforced, `${code} / ${feature} / ${mode}: enforced`)
        if (out.includes(feature)) {
          t.eq([g.ok, g.status, g.code], [false, 402, 'PLAN_REQUIRED'], `${code} / ${feature} / ${mode}`)
          t.ok(typeof g.message === 'string' && g.message.length > 20 && !/undefined|null|\[object/i.test(g.message), `${feature}: a plain sentence, got "${g.message}"`)
          t.eq(g.upgrade_url, '/pricing')
          const body = denialBody(g)
          t.eq([body.error, 'enforced' in body, 'mode' in body, body.code], [g.message, false, false, 'PLAN_REQUIRED'], 'the body every page reads')
        } else {
          t.eq([g.ok, g.code], [true, 'ALLOWED'], `${code} / ${feature} / ${mode}`)
        }
      }
    }
  })
}

await t.test('checking takes nothing: a guard, however often it is asked, counts no use; only planSettle() on an allowed use does, once', async () => {
  const u = await personOn('basic_monthly', { label: 'settle' })
  for (let i = 0; i < 5; i++) { const g = await planGuard(u, 'ats_analysis'); t.ok(g.ok) }
  t.eq([await countOf(u, 'ats_analysis'), await countOf(u, 'ai_fair_usage')], [0, 0], 'five checks, nothing counted')

  const g = await planGuard(u, 'ats_analysis')
  const s = await planSettle(g, u, 'ats_analysis', { kind: 'test' })
  t.eq([s.ok, s.counted], [true, true])
  t.eq([await countOf(u, 'ats_analysis'), await countOf(u, 'ai_fair_usage')], [1, 1], 'one use of the tool and one of the AI pool')

  const access = await planGuard(u, 'ats_analysis', { mode: 'access' })
  t.eq(await planSettle(access, u, 'ats_analysis'), { ok: true, counted: false }, 'an access check takes nothing')
  const denied = await planGuard(u, 'career_coach')
  t.eq(await planSettle(denied, u, 'career_coach'), { ok: true, counted: false }, 'a refused check takes nothing')
  t.eq(await planSettle(null, u, 'ats_analysis'), { ok: true, counted: false }, 'no guard, nothing to settle')
  t.eq([await countOf(u, 'ats_analysis'), await countOf(u, 'career_coach'), await countOf(u, 'ai_fair_usage')], [1, 0, 1])

  // a tool outside the AI pool counts only itself
  const pdf = await planGuard(u, 'pdf_export')
  await planSettle(pdf, u, 'pdf_export')
  t.eq([await countOf(u, 'pdf_export'), await countOf(u, 'ai_fair_usage')], [1, 1], 'pdf_export is not an AI action')
})

await t.test('Free, during its days: two resume checks, then the third is refused (QUOTA_EXCEEDED) -- but the person may still open what they already ran (access)', async () => {
  const u = await personOn('free', { label: 'free_quota' })
  for (let i = 1; i <= 2; i++) {
    const g = await planGuard(u, 'resume_analysis')
    t.eq([g.ok, g.remaining, g.limit], [true, 3 - i, 2], `use ${i}`)
    t.eq((await planSettle(g, u, 'resume_analysis')).counted, true)
  }
  const third = await planGuard(u, 'resume_analysis')
  t.eq([third.ok, third.status, third.code, third.limit, third.used, third.remaining], [false, 402, 'QUOTA_EXCEEDED', 2, 2, 0])
  t.ok(/free/i.test(third.message) && !/1st|next month|every month/i.test(third.message), `says what is true for the free days: "${third.message}"`)
  const access = await planGuard(u, 'resume_analysis', { mode: 'access' })
  t.eq([access.ok, access.access_only], [true, true], 'used up is not a reason to refuse an access check')
  // the other tools are not touched by this one running out
  t.eq((await planGuard(u, 'ats_analysis')).ok, true)
  t.eq((await planGuard(u, 'job_tracker', { mode: 'access' })).ok, true)
  t.eq((await planGuard(u, 'resume_builder', { mode: 'access' })).ok, true)
})

await t.test('Free, during its days: the resume builder and the job tracker are open and unlimited (they are the free tools)', async () => {
  const u = await personOn('free', { label: 'free_open' })
  for (const feature of ['resume_builder', 'job_tracker']) {
    const g = await planGuard(u, feature, { mode: 'access' })
    t.eq([g.ok, g.unlimited], [true, true], feature)
  }
})

await t.test('Free, after its two days: every gated tool is refused (FREE_WINDOW_ENDED) in both modes, and says the days are over', async () => {
  const u = uid('free_over')
  await setFreeStamp(Date.now() - 5 * DAY)
  await openedAt(u, Date.now() - 400 * DAY) // an old account: its two days started at the switch, five days ago
  for (const feature of GATED) {
    for (const mode of ['use', 'access']) {
      const g = await planGuard(u, feature, { mode })
      t.eq([g.ok, g.status, g.code], [false, 402, 'FREE_WINDOW_ENDED'], `${feature} / ${mode}`)
      t.eq(g.free_window?.locked, true, 'the decision carries the window')
      t.ok(/free days are over/i.test(denialBody(g).error), `${feature}: "${denialBody(g).error}"`)
    }
  }
  await setFreeStamp(Date.now()) // back to a fresh window for the tests below
})

await t.test('a paid person never meets the Free window, however old their account or stale the switch', async () => {
  await setFreeStamp(Date.now() - 30 * DAY)
  const u = await personOn('basic_monthly', { label: 'paid_old' })
  await openedAt(u, Date.now() - 900 * DAY)
  for (const feature of GATED.filter((f) => !NOT_INCLUDED.basic_monthly.includes(f))) t.eq((await planGuard(u, feature)).ok, true, feature)
  await setFreeStamp(Date.now())
})

await t.test('numbered allowances: a plan with N uses of a tool lets N through and refuses the next (Trial Pass pdf_export 5)', async () => {
  const u = await personOn('trial_pass', { label: 'trial_pdf' })
  for (let i = 1; i <= ALLOWANCE.trial_pass.pdf_export; i++) {
    const g = await planGuard(u, 'pdf_export')
    t.eq([g.ok, g.remaining], [true, ALLOWANCE.trial_pass.pdf_export - i + 1], `download ${i}`)
    await planSettle(g, u, 'pdf_export', { kind: 'test' })
  }
  const g = await planGuard(u, 'pdf_export')
  t.eq([g.ok, g.code, g.limit, g.used], [false, 'QUOTA_EXCEEDED', 5, 5])
  t.eq((await planGuard(u, 'pdf_export', { mode: 'access' })).ok, true, 'access is still open')
})

await t.test('the AI pool: when it is used up the AI tools are refused (FAIR_USAGE_EXCEEDED) but access checks and the non-AI tools still work', async () => {
  const u = await personOn('trial_pass', { label: 'trial_pool' })
  const pool = SEED_PLANS.find((p) => p.code === 'trial_pass').fair_usage_monthly
  t.eq(pool, 20)
  for (let i = 0; i < pool; i++) {
    const g = await planGuard(u, 'ats_analysis')
    t.ok(g.ok, `AI use ${i + 1} of ${pool}`)
    await planSettle(g, u, 'ats_analysis', { kind: 'test' })
  }
  t.eq(await countOf(u, 'ai_fair_usage'), pool)
  const next = await planGuard(u, 'resume_rewrite')
  t.eq([next.ok, next.status, next.code], [false, 402, 'FAIR_USAGE_EXCEEDED'])
  t.eq((await planGuard(u, 'resume_rewrite', { mode: 'access' })).ok, true, 'finishing and reading what was started is not refused')
  t.eq((await planGuard(u, 'job_tracker', { mode: 'access' })).ok, true, 'the tracker is not an AI action')
  t.eq((await planGuard(u, 'pdf_export')).ok, true, 'a download is not an AI action')
})

await t.test('Basic has LinkedIn and not the Career Coach; Premium has both; the yearly plans match their monthly ones', async () => {
  for (const [code, linkedin, coach] of [['basic_monthly', true, false], ['basic_yearly', true, false], ['premium_monthly', true, true], ['premium_yearly', true, true], ['trial_pass', false, false], ['free', false, false]]) {
    const u = await personOn(code, { label: `tiers_${code}` })
    t.eq([(await planGuard(u, 'linkedin_analysis')).ok, (await planGuard(u, 'career_coach')).ok], [linkedin, coach], code)
  }
})

await t.test('the sentence of a refusal says which plan has the tool (so the page can say how to unlock it)', async () => {
  const free = await personOn('free', { label: 'words_free' })
  const trial = await personOn('trial_pass', { label: 'words_trial' })
  const coachFree = await planGuard(free, 'career_coach')
  const linkedinTrial = await planGuard(trial, 'linkedin_analysis')
  t.ok(/not part of your plan/i.test(coachFree.message) && /starts with/i.test(coachFree.message), coachFree.message)
  t.ok(/premium/i.test(coachFree.message), `Career Coach starts with Premium: "${coachFree.message}"`)
  t.ok(/basic/i.test(linkedinTrial.message), `LinkedIn starts with Basic: "${linkedinTrial.message}"`)
})

await t.test('audit: every use and every refusal is recorded, a passing access check is not; and a person\'s record is theirs alone', async () => {
  const u = await personOn('basic_monthly', { label: 'audit' })
  const other = await personOn('basic_monthly', { label: 'audit_other' })
  await planGuard(u, 'ats_analysis') // a use that is allowed
  await planGuard(u, 'job_tracker', { mode: 'access' }) // a passing access check: not worth a row
  await planGuard(u, 'career_coach') // refused
  await planGuard(u, 'career_coach', { mode: 'access' }) // refused
  const rows = await auditRows(u)
  t.eq(rows.length, 3, `audit rows: ${rows.map((r) => `${r.feature}:${r.allowed}`).join(', ')}`)
  t.eq(rows.map((r) => [r.feature, r.allowed]).sort().join('|'), [['ats_analysis', true], ['career_coach', false], ['career_coach', false]].sort().join('|'))
  t.eq((await auditRows(other)).length, 0)
})

await t.test('an unknown tool name is refused for everybody (a typo in a gate can never open a door)', async () => {
  const u = await personOn('premium_monthly', { label: 'typo' })
  const g = await planGuard(u, 'resume_analisis')
  t.eq([g.ok, g.code], [false, 'UNKNOWN_FEATURE'])
})

await t.done()
