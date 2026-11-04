// The master switch of the Release 18 plan gates (NCJ_PLAN_GATES, services/gating/feature-gate.js) and the two small rules that came with it.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-master-switch.test.mjs
//
// 1. UNSET OR OFF = INERT, FOR EVERYBODY. A deploy gets the flag unset. Then every gate (planGuard, planSettle, the job-search guard, the Studio's
//    step policy) answers "ok, not enforced" and leaves no trace -- even for a plan that IS on the current catalog. That matters because "the plan
//    is on the current catalog" is not a safe default on its own: a plan row first inserted by a server that already knew catalog version 5, or no
//    stored row at all, is current by definition and would have been enforced the moment the code was deployed. Checked here for every plan x
//    every gated tool x both modes, with the allowances used up, for a plan table that was upgraded, one that is missing, and one that a current
//    boot inserted. (tests/billing/gating-route-work.test.mjs does the same through the real API handler, door by door.)
// 2. ON = THE GATES, exactly as before: the same inputs are refused and counted, so the flag is what switches them, not luck.
// 3. QUIET SOFT CHECKS: a soft door (Nova's coach, the daily briefing) never writes audit rows for a check that merely changes the answer; a real
//    refusal still writes its row.
// 4. A SOFT CHECK THAT CANNOT ANSWER (a database error) is treated as inert, and logged once, instead of becoming a generic 500.
import { suite, dbSetup } from './_helpers.mjs'
import { gatingKit } from './_gating-kit.mjs'

const t = suite('gating-master-switch')
const db = await dbSetup()
const { seedPlans, SEED_PLANS } = await import('@/services/entitlements/plan.registry')
const { planGuard, planSettle, softGuard, planGatesEnabled, PLAN_GATES_ENV } = await import('@/services/gating/feature-gate')
const { jobSearchGuard } = await import('@/services/gating/job-search-guard')
const { studioStepPlan, STUDIO_STEP_POLICY } = await import('@/services/gating/studio-policy')
const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')

const kit = await gatingKit(db)
const { GATED, plans, personOn, exhaust, snapshot, changed, countOf } = kit
const PLAN_CODES = SEED_PLANS.map((p) => p.code)
const FLAG_OFF_VALUES = [undefined, '', 'off', 'OFF', '0', 'false', 'true', '1', 'yes', 'enabled', 'onn', 'on please']

function withFlag(value, fn) {
  const before = process.env[PLAN_GATES_ENV]
  if (value === undefined) delete process.env[PLAN_GATES_ENV]; else process.env[PLAN_GATES_ENV] = value
  const restore = () => { if (before === undefined) delete process.env[PLAN_GATES_ENV]; else process.env[PLAN_GATES_ENV] = before }
  return Promise.resolve().then(fn).finally(restore)
}
const settle = () => new Promise((r) => setTimeout(r, 120)) // the event bus writes its rows without being awaited
const auditCount = (u) => db.collection('audit_logs').countDocuments({ userId: u })

// ============================================================================================ the flag itself

await t.test('only the word "on" switches the gates on (any capitals, spaces around it ignored); unset and every other value is OFF', async () => {
  t.eq(PLAN_GATES_ENV, 'NCJ_PLAN_GATES')
  for (const v of ['on', 'ON', 'On', ' on ', '\ton\n']) t.eq(planGatesEnabled({ NCJ_PLAN_GATES: v }), true, JSON.stringify(v))
  for (const v of FLAG_OFF_VALUES) t.eq(planGatesEnabled({ NCJ_PLAN_GATES: v }), false, JSON.stringify(v))
  t.eq(planGatesEnabled({}), false, 'unset')
  t.eq(process.env.NCJ_PLAN_GATES, 'on', 'the billing suites switch the gates on in _helpers.mjs, as the interview limits are')
})

// ============================================================================================ 1. OFF = INERT, 2. ON = ENFORCED

await kit.storeAsProductionToday(3)
await kit.applyPlanUpdate() // the plan update HAS been applied: every stored plan is on the current catalog

for (const flag of FLAG_OFF_VALUES) {
  await t.test(`FLAG ${flag === undefined ? 'UNSET' : JSON.stringify(flag)}, plan update applied, allowances used up: every plan x every gated tool x both modes is ok, not enforced, and not one byte is written`, async () => {
    await withFlag(flag, async () => {
      let calls = 0
      for (const code of PLAN_CODES) {
        const u = await personOn(code, { label: `off_${code}` })
        await exhaust(u)
        const before = await snapshot()
        for (const feature of GATED) {
          for (const mode of ['use', 'access']) {
            const g = await planGuard(u, feature, { mode })
            t.eq([g.ok, g.enforced, g.code], [true, false, 'NOT_ENFORCED'], `${code} / ${feature} / ${mode}`)
            t.eq(await planSettle(g, u, feature, { kind: 'switch-test' }), { ok: true, counted: false }, `${code} / ${feature} / ${mode}: settle`)
            calls++
          }
        }
        await settle()
        t.eq(changed(before, await snapshot()), [], `${code}: collections written by the gates`)
      }
      t.eq(calls, PLAN_CODES.length * GATED.length * 2)
    })
  })
}

await t.test('FLAG ON (control): the same people and tools ARE enforced -- Free is refused a tool its plan lacks, a spent allowance is refused, a use is counted', async () => {
  await withFlag('on', async () => {
    const free = await personOn('free', { label: 'on_free' })
    const g = await planGuard(free, 'linkedin_analysis')
    t.eq([g.ok, g.enforced, g.status], [false, true, 402], 'a tool the Free plan does not include')
    const prem = await personOn('premium_monthly', { label: 'on_prem' })
    const p = await planGuard(prem, 'resume_rewrite')
    t.eq([p.ok, p.enforced], [true, true])
    t.eq(await countOf(prem, 'resume_rewrite'), 0, 'checking takes nothing')
    t.eq((await planSettle(p, prem, 'resume_rewrite')).counted, true)
    t.eq(await countOf(prem, 'resume_rewrite'), 1, 'settling takes one')
    const spent = await personOn('trial_pass', { label: 'on_spent' })
    await exhaust(spent)
    const r = await planGuard(spent, 'job_search')
    t.eq([r.ok, r.enforced, r.code], [false, true, 'QUOTA_EXCEEDED'], 'a spent allowance')
  })
})

await t.test('a guard made while the gates were on settles nothing once they are switched off (switching off stops counting at once)', async () => {
  const prem = await personOn('premium_monthly', { label: 'flip' })
  const g = await withFlag('on', () => planGuard(prem, 'resume_rewrite'))
  t.eq(g.enforced, true)
  await withFlag(undefined, async () => t.eq(await planSettle(g, prem, 'resume_rewrite'), { ok: true, counted: false }))
  t.eq(await countOf(prem, 'resume_rewrite'), 0)
})

for (const [label, prepare] of [
  ['NO STORED PLAN ROWS AT ALL (the catalog stands in, current by definition)', async () => { await plans().deleteMany({}) }],
  ['PLAN ROWS INSERTED BY A CURRENT BOOT (stamped current, the Free plan carries its two days)', async () => { await plans().deleteMany({}); await seedPlans({ insertOnly: true }) }],
]) {
  await t.test(`${label}: flag off = inert for every plan x tool x mode; flag on = enforced (so the hole is closed by the flag)`, async () => {
    await prepare()
    kit.win._forgetAccounts()
    await withFlag(undefined, async () => {
      for (const code of PLAN_CODES) {
        const u = await personOn(code, { label: `hole_${code}` })
        await exhaust(u)
        const before = await snapshot()
        for (const feature of GATED) for (const mode of ['use', 'access']) {
          const g = await planGuard(u, feature, { mode })
          t.eq([g.ok, g.enforced], [true, false], `${code} / ${feature} / ${mode}: off`)
        }
        await settle()
        t.eq(changed(before, await snapshot()), [], `${code}: nothing written while off`)
      }
    })
    await withFlag('on', async () => {
      const spent = await personOn('trial_pass', { label: 'hole_on' })
      await exhaust(spent)
      const g = await planGuard(spent, 'resume_analysis')
      t.eq([g.ok, g.enforced], [false, true], 'the same person is refused once the flag is on')
    })
  })
}

await kit.storeAsProductionToday(3)
await kit.applyPlanUpdate()

await t.test('FLAG OFF: job search is never refused, counted or remembered -- exhausted people, a new query, page 2, the refresh button -- and nothing is written', async () => {
  await withFlag(undefined, async () => {
    for (const code of PLAN_CODES) {
      const u = await personOn(code, { label: `js_off_${code}` })
      await exhaust(u)
      const before = await snapshot()
      for (const params of [{ q: 'x', location: 'Pune', country: 'in', scope: 'country', page: 1 }, { q: 'x', location: 'Pune', country: 'in', scope: 'country', page: 2 }, { q: 'y', page: 9 }, { q: 'x', refresh: true }]) {
        const g = await jobSearchGuard(u, params)
        t.eq([g.ok, g.counted], [true, false], `${code}: ${JSON.stringify(params)}`)
        t.eq(await g.settle(false), { ok: true, counted: false })
      }
      await settle()
      t.eq(changed(before, await snapshot()), [], `${code}: collections written`)
    }
  })
  await withFlag('on', async () => {
    const u = await personOn('trial_pass', { label: 'js_on' })
    await exhaust(u)
    const g = await jobSearchGuard(u, { q: 'x', location: 'Pune', country: 'in', scope: 'country', page: 2 })
    t.eq([g.ok, g.decision.code], [false, 'QUOTA_EXCEEDED'], 'on: the same request is refused')
  })
})

await t.test('FLAG OFF: the Studio never locks a step, takes nothing and writes nothing; flag on, the same person gets locked cards', async () => {
  const steps = Object.keys(STUDIO_STEP_POLICY)
  await withFlag(undefined, async () => {
    const u = await personOn('free', { label: 'studio_off' })
    await exhaust(u)
    const before = await snapshot()
    for (const step of steps) {
      const p = await studioStepPlan(u, {}, step, { jobDescription: 'a job description' })
      t.eq([p.ok, !!p.skip], [true, false], `${step}: not locked`)
      if (p.settle) await p.settle({ used: ['ats_analysis', 'resume_rewrite', 'career_coach'] })
    }
    await settle()
    t.eq(changed(before, await snapshot()), [], 'collections written')
  })
  await withFlag('on', async () => {
    const u = await personOn('free', { label: 'studio_on' })
    const p = await studioStepPlan(u, {}, 'linkedin', {})
    t.eq([p.ok, p.skip?.locked], [true, true], 'a tool the Free plan lacks is a locked card')
  })
})

// ============================================================================================ 3. QUIET SOFT CHECKS

await t.test('QUIET: a denied soft check writes no audit row and no bus event -- use mode and access mode, Free, Trial Pass and Basic; a hard refusal still writes its rows', async () => {
  await withFlag('on', async () => {
    for (const code of ['free', 'trial_pass', 'basic_monthly']) {
      const u = await personOn(code, { label: `quiet_${code}` })
      await settle()
      const before = await auditCount(u)
      for (let i = 0; i < 3; i++) {
        for (const mode of ['use', 'access']) {
          const g = await softGuard(u, 'career_coach', { mode })
          t.eq([g.ok, g.enforced], [false, true], `${code} / ${mode}: the soft check says no`)
        }
      }
      await settle()
      t.eq(await auditCount(u), before, `${code}: six denied soft checks wrote nothing`)

      const hard = await planGuard(u, 'career_coach') // the same refusal on a HARD door is audited
      t.eq(hard.ok, false)
      await settle()
      const rows = await kit.auditRows(u)
      t.eq(rows.length, 1, `${code}: the hard refusal wrote its decision row`)
      t.eq([rows[0].allowed, rows[0].feature], [false, 'career_coach'])
      t.ok((await auditCount(u)) > before + 1, `${code}: and its bus event`)
    }
    // the option on planGuard itself, and an allowed soft check
    const prem = await personOn('premium_monthly', { label: 'quiet_prem' })
    const b = await auditCount(prem)
    t.eq((await softGuard(prem, 'career_coach')).ok, true)
    t.eq((await planGuard(prem, 'career_coach', { audit: false })).ok, true)
    await settle()
    t.eq(await auditCount(prem), b, 'allowed, quiet: nothing written')
    await planGuard(prem, 'career_coach')
    await settle()
    t.ok((await auditCount(prem)) > b, 'allowed, not quiet: the use is audited as before')
  })
})

// ============================================================================================ 4. A SOFT CHECK THAT CANNOT ANSWER

await t.test('a soft check that throws (the database cannot be read) is treated as inert and logged once a minute, not turned into a 500; a hard check still throws', async () => {
  await withFlag('on', async () => {
    const real = entitlementEngine.canUseFeature
    const warnings = []
    const realWarn = console.warn
    console.warn = (...a) => warnings.push(a.join(' '))
    entitlementEngine.canUseFeature = async () => { throw new Error('database unreachable') }
    try {
      for (let i = 0; i < 3; i++) {
        const g = await softGuard('user_x', 'career_coach')
        t.eq([g.ok, g.enforced, g.code], [true, false, 'NOT_ENFORCED'], `failure ${i + 1}`)
        t.eq(await planSettle(g, 'user_x', 'career_coach'), { ok: true, counted: false })
      }
      t.eq(warnings.length, 1, 'one warning for three failures')
      t.ok(/career_coach/.test(warnings[0]) && /database unreachable/.test(warnings[0]), warnings[0])
      let threw = false
      try { await planGuard('user_x', 'career_coach') } catch { threw = true }
      t.eq(threw, true, 'a hard door still fails closed, as the pre-R18 doors do')
    } finally {
      entitlementEngine.canUseFeature = real
      console.warn = realWarn
    }
  })
})

// ============================================================================================ the doors' source
await t.test('SOURCE: route.js calls planGuard in one place only (planGate, the hard doors); the three soft doors call softGuard -- quiet, and a blip in the guard cannot become a 500', async () => {
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const src = readFileSync(join(process.cwd(), 'app/api/[[...path]]/route.js'), 'utf8')
  const code = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  t.eq((code.match(/\bplanGuard\(/g) || []).length, 1, 'planGuard( is called once in route.js')
  t.ok(/async function planGate\(userId, feature, opts\) \{\s*const g = await planGuard\(/.test(code), 'and that one call is inside planGate')
  t.eq((code.match(/\bsoftGuard\(/g) || []).length, 3, 'softGuard( is called by Nova\'s coach, the daily briefing and its refresh')
  // Job search is a hard door: its guard must not use the soft one.
  t.ok(!/softGuard/.test(readFileSync(join(process.cwd(), 'services/gating/job-search-guard.js'), 'utf8').replace(/\/\/.*$/gm, '')), 'job search is a hard door')
})

await t.done()
