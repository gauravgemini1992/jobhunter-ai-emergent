// The entitlement engine with the approved allowances: interviews have their own monthly limits, a voice interview spends the
// plan's allowance first and then an extra-voice-interview credit, the AI pool is shared only by AI actions, and a subscription
// that was cancelled at the end of the cycle keeps working until that day.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/engine.test.mjs
import { suite, dbSetup, uid, giveSubscription } from './_helpers.mjs'

const t = suite('engine')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { seedFeatureRegistry, FEATURES } = await import('@/services/entitlements/feature.registry')
const { SEED_PLANS, planPriceLabel, planLimits } = await import('@/services/entitlements/plan.catalog')
// A plan's video / voice interview allowance, read from the catalog (the approved numbers are pinned in catalog.test.mjs), so a decision to
// change one does not need this file changed: the behaviour under test is "the allowance first, then credits, then nothing".
const videoOf = (code) => planLimits(SEED_PLANS.find((p) => p.code === code)).voiceInterviews
// What a refusal quotes for a plan, read from the catalog ("₹199 for 7 days"), so a price change does not need this file changed.
const priceOf = (code) => planPriceLabel(SEED_PLANS.find((p) => p.code === code))
const { entitlementEngine: engine } = await import('@/services/entitlements/entitlement.engine')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const { usageService } = await import('@/services/usage/usage.service')
await seedPlans(); await seedFeatureRegistry()

const bucketNow = () => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}` }
// The AI pool counter of a person, whichever bucket it is in (a calendar month, or the window of the Free plan).
const poolCount = async (u) => (await db.collection('feature_usage').find({ userId: u, feature: 'ai_fair_usage' }).toArray()).reduce((n, r) => n + (r.count || 0), 0)
const setCount = (u, feature, count, bucket = bucketNow()) => db.collection('feature_usage').updateOne({ userId: u, feature, bucket }, { $set: { count, id: 'x' } }, { upsert: true })
let n = 0
const charge = () => `chg_${++n}_${Math.random().toString(36).slice(2, 7)}`

await t.test('Free: no typed, voice or video interview; each refusal says what is missing and where to get it', async () => {
  const u = uid('free')
  const text = await engine.canUseFeature(u, 'text_interviews')
  t.eq([text.ok, text.code, text.status, text.plan, text.feature, text.limit, text.remaining], [false, 'TEXT_NOT_INCLUDED', 402, 'free', 'text_interviews', 0, 0])
  t.ok(text.message.includes('Typed interviews are not part of your plan') && text.message.includes('Trial Pass') && text.message.includes(priceOf('trial_pass')), text.message)
  t.eq([text.can_buy_voice_pack, text.upgrade_url], [undefined, '/pricing'], 'no voice pack on a typed interview')
  const voice = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([voice.ok, voice.code, voice.status, voice.can_buy_voice_pack], [false, 'VOICE_NOT_INCLUDED', 402, true])
  t.eq(voice.upgrade_url, '/pricing')
})

await t.test('Free: the paid-only tools say they are part of a pass or plan (a 402 with a message), not "disabled"', async () => {
  const u = uid('free-gated')
  // The message names the cheapest plan that really has the tool, from the catalog: the Trial Pass for these three ...
  for (const [f, label] of [['resume_rewrite', 'Resume Rewrite'], ['pdf_export', 'PDF Export'], ['cover_letter_generation', 'Cover Letter']]) {
    const d = await engine.canUseFeature(u, f)
    t.eq([d.ok, d.code, d.status], [false, 'PLAN_REQUIRED', 402], f)
    t.ok(d.message.startsWith(`${label}`) && d.message.includes('is not part of your plan') && d.message.includes(`the Trial Pass (${priceOf('trial_pass')})`), `${f}: ${d.message}`)
    t.eq(d.feature, f)
  }
  // ... and Premium Monthly for the career coach, which the Trial Pass and Basic do not include.
  const coach = await engine.canUseFeature(u, 'career_coach')
  t.eq([coach.ok, coach.code, coach.status], [false, 'PLAN_REQUIRED', 402])
  t.ok(coach.message.includes(`Premium Monthly (${priceOf('premium_monthly')})`) && !coach.message.includes('Trial Pass'), coach.message)
  const ok = await engine.canUseFeature(u, 'resume_analysis')
  t.eq([ok.ok, ok.limit, ok.remaining], [true, 2, 2], 'the two Free tools still work')
})

await t.test('an extra voice interview credit makes voice possible on Free, and the decision says it comes from a credit', async () => {
  const u = uid('free-credit')
  await voiceCredits.grantForPayment(u, { paymentId: `pay_${u}`, amountPaise: 9900 })
  const d = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([d.ok, d.source, d.credits], [true, 'credit', 1])
})

await t.test('a voice interview spends the plan allowance first, then a credit, then nothing', async () => {
  const u = uid('order')
  await giveSubscription(u, 'basic_monthly')
  await voiceCredits.grantForPayment(u, { paymentId: `pay_${u}`, amountPaise: 9900 })
  const N = videoOf('basic_monthly')
  const first = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([first.ok, first.source, first.remaining, first.credits], [true, 'plan', N, 1])
  for (let i = 1; i <= N; i++) {
    const a = await engine.consumeUsage(u, 'voice_interviews', { test: i })
    t.eq([a.ok, a.source], [true, 'plan'], `interview ${i} of ${N} comes from the plan`)
    t.eq((await voiceCredits.getBalance(u)).balance, 1, 'the credit is untouched while the plan still has allowance')
  }
  const b = await engine.consumeUsage(u, 'voice_interviews', { test: N + 1 })
  t.eq([b.ok, b.source], [true, 'credit'])
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
  const c = await engine.consumeUsage(u, 'voice_interviews', { test: N + 2 })
  t.eq(c.ok, false)
  const d = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([d.ok, d.code, d.status, d.credits, d.can_buy_voice_pack], [false, 'QUOTA_EXCEEDED', 402, 0, true])
})

await t.test('remaining quota for voice reports the plan part, the credits, the total and where the next one comes from', async () => {
  const u = uid('remaining')
  await giveSubscription(u, 'premium_monthly')
  await voiceCredits.adminGrant(u, { credits: 3, reason: 'test', actor: 'a' })
  const N = videoOf('premium_monthly')
  let q = await engine.getRemainingQuota(u, 'voice_interviews')
  t.eq([q.limit, q.used, q.remaining, q.credits, q.total_available, q.source], [N, 0, N, 3, N + 3, 'plan'])
  t.eq(q.resets_at, new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString(), 'first day of next month, UTC')
  await setCount(u, 'voice_interviews', N)
  q = await engine.getRemainingQuota(u, 'voice_interviews')
  t.eq([q.remaining, q.credits, q.total_available, q.source], [0, 3, 3, 'credit'])
})

await t.test('the snapshot shows the credit balance and the renewal date', async () => {
  const u = uid('snapshot')
  const sub = await giveSubscription(u, 'basic_yearly')
  await voiceCredits.adminGrant(u, { credits: 2, reason: 'test', actor: 'a' })
  const s = await engine.snapshot(u)
  t.eq([s.plan.code, s.voice_credits.balance, s.features.voice_interviews.credits, s.features.text_interviews.limit], ['basic_yearly', 2, 2, 5])
  t.eq(s.subscription.ends_at, sub.current_end)
  t.eq(s.subscription.cancel_at_cycle_end, false)
})

await t.test('allowances reset on the first day of the month: last month\'s usage does not count', async () => {
  const u = uid('month')
  await giveSubscription(u, 'basic_monthly')
  await setCount(u, 'text_interviews', 5, '2020-01')
  const N = videoOf('basic_monthly')
  await setCount(u, 'voice_interviews', N, '2020-01')
  const text = await engine.canUseFeature(u, 'text_interviews')
  const voice = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([text.ok, text.remaining, voice.ok, voice.remaining], [true, 5, true, N])
})

await t.test('the AI pool: only AI actions draw from it, for every catalog plan', async () => {
  const aiCodes = FEATURES.filter((f) => f.category === 'ai').map((f) => f.code)
  t.ok(aiCodes.includes('resume_analysis') && aiCodes.includes('ats_analysis'))
  for (const plan of SEED_PLANS) {
    const u = uid(`pool-${plan.code}`)
    if (plan.code !== 'free') await giveSubscription(u, plan.code)
    const r0 = await engine.remainingUsage(u)
    t.eq(r0.ai_fair_usage.limit, plan.fair_usage_monthly, `${plan.code} pool size`)
    await engine.consumeUsage(u, 'resume_analysis'); await engine.consumeUsage(u, 'ats_analysis')
    t.eq(await poolCount(u), 2, `${plan.code}: resume and ATS analysis draw from the pool`)
    await engine.consumeUsage(u, 'text_interviews')
    await engine.consumeUsage(u, 'pdf_export'); await engine.consumeUsage(u, 'job_search')
    t.eq(await poolCount(u), 2, `${plan.code}: interviews, PDF exports and job searches do not`)
    if (plan.entitlements.voice_interviews.quota > 0) {
      await engine.consumeUsage(u, 'voice_interviews')
      t.eq(await poolCount(u), 2, `${plan.code}: voice interviews do not`)
    }
  }
})

await t.test('an empty AI pool stops AI actions but not interviews, and the pool reset does not touch interview allowances', async () => {
  const u = uid('pool-empty')
  await giveSubscription(u, 'basic_monthly')
  await setCount(u, 'ai_fair_usage', 150)
  const ai = await engine.canUseFeature(u, 'resume_analysis')
  t.eq([ai.ok, ai.code, ai.status], [false, 'FAIR_USAGE_EXCEEDED', 402])
  t.eq((await engine.canUseFeature(u, 'text_interviews')).ok, true)
  t.eq((await engine.canUseFeature(u, 'voice_interviews')).ok, true)
  await setCount(u, 'ai_fair_usage', 149)
  t.eq((await engine.canUseFeature(u, 'ats_analysis')).ok, true)
})

await t.test('reserving is atomic: more parallel voice interview starts than the allowance get exactly the allowance, no more', async () => {
  const u = uid('reserve-plan')
  await giveSubscription(u, 'basic_monthly')
  const N = videoOf('basic_monthly')
  const rs = await Promise.all(Array.from({ length: N + 7 }, () => engine.reserveUsage(u, 'voice_interviews', { chargeId: charge() })))
  t.eq(rs.filter((r) => r.ok).length, N)
  t.eq(rs.filter((r) => !r.ok).every((r) => r.decision.code === 'QUOTA_EXCEEDED' && r.decision.status === 402), true)
  t.eq(await usageService.getCount(u, 'voice_interviews', 'monthly'), N)
})

await t.test('reserving spends the allowance and then the credits, never more than there are', async () => {
  const u = uid('reserve-credits')
  await giveSubscription(u, 'basic_monthly')
  await voiceCredits.adminGrant(u, { credits: 3, reason: 'test', actor: 'a' })
  const N = videoOf('basic_monthly')
  const rs = await Promise.all(Array.from({ length: N + 7 }, () => engine.reserveUsage(u, 'voice_interviews', { chargeId: charge() })))
  t.eq(rs.filter((r) => r.ok).length, N + 3)
  t.eq([rs.filter((r) => r.ok && r.source === 'plan').length, rs.filter((r) => r.ok && r.source === 'credit').length], [N, 3])
  t.eq([(await voiceCredits.getBalance(u)).balance, await usageService.getCount(u, 'voice_interviews', 'monthly')], [0, N])
})

await t.test('a first-ever reservation racing itself creates one counter, not several', async () => {
  const u = uid('reserve-first')
  await giveSubscription(u, 'premium_monthly')
  await Promise.all(Array.from({ length: 6 }, () => engine.reserveUsage(u, 'text_interviews', { chargeId: charge() })))
  t.eq(await db.collection('feature_usage').countDocuments({ userId: u, feature: 'text_interviews', bucket: bucketNow() }), 1)
  t.eq(await usageService.getCount(u, 'text_interviews', 'monthly'), 6)
})

await t.test('releasing a reservation gives back the allowance or the credit it took', async () => {
  const u = uid('release')
  await giveSubscription(u, 'basic_monthly')
  await voiceCredits.adminGrant(u, { credits: 1, reason: 'test', actor: 'a' })
  const N = videoOf('basic_monthly')
  const fromPlan = []
  for (let i = 0; i < N; i++) fromPlan.push(await engine.reserveUsage(u, 'voice_interviews', { chargeId: charge() })) // the whole allowance
  const b = await engine.reserveUsage(u, 'voice_interviews', { chargeId: charge() }) // then the credit
  t.eq([fromPlan.every((r) => r.source === 'plan'), b.source], [true, 'credit'])
  await engine.releaseUsage(u, 'voice_interviews', b, { reason: 'creation failed' })
  t.eq((await voiceCredits.getBalance(u)).balance, 1)
  await engine.releaseUsage(u, 'voice_interviews', fromPlan[N - 1], { reason: 'creation failed' })
  t.eq(await usageService.getCount(u, 'voice_interviews', 'monthly'), N - 1)
  const again = await engine.reserveUsage(u, 'voice_interviews', { chargeId: charge() })
  t.eq([again.ok, again.source], [true, 'plan'])
})

await t.test('cancelled at the end of the cycle: the plan stays until the paid period ends, then Free', async () => {
  const paid = uid('cancel-paid')
  await giveSubscription(paid, 'basic_monthly', { status: 'cancelled', daysLeft: 12, extra: { cancel_at_cycle_end: true } })
  t.eq((await engine.getEffectivePlan(paid)).plan.code, 'basic_monthly')
  t.eq((await engine.snapshot(paid)).subscription.cancel_at_cycle_end, true)
  const over = uid('cancel-over')
  await giveSubscription(over, 'basic_monthly', { status: 'cancelled', daysLeft: -1, extra: { cancel_at_cycle_end: true } })
  t.eq((await engine.getEffectivePlan(over)).plan.code, 'free')
  const now = uid('cancel-now')
  await giveSubscription(now, 'basic_monthly', { status: 'cancelled', daysLeft: 12 })
  t.eq((await engine.getEffectivePlan(now)).plan.code, 'free', 'cancelled straight away (no cycle-end flag) means no plan')
})

await t.test('plans keep working for AI features as before: a paid plan is unlimited inside the pool', async () => {
  const u = uid('unlimited')
  await giveSubscription(u, 'premium_monthly')
  const d = await engine.canUseFeature(u, 'resume_rewrite')
  t.eq([d.ok, d.unlimited], [true, true])
  t.eq((await engine.canUseFeature(u, 'made_up_feature')).code, 'UNKNOWN_FEATURE')
})

await t.test('a Trial Pass and then a paid plan before it ends: the better plan is the one in force, whichever row is newer', async () => {
  const u = uid('pass-then-paid')
  // The pass is the NEWER row on purpose (created_at / createdAt), so a "newest wins" rule would get this wrong.
  await giveSubscription(u, 'basic_monthly', { daysLeft: 25, extra: { created_at: new Date(Date.now() - 3 * 86400e3).toISOString(), createdAt: new Date(Date.now() - 3 * 86400e3).toISOString() } })
  await giveSubscription(u, 'trial_pass', { daysLeft: 4, extra: { kind: 'one_time', provider_subscription_id: null, created_at: new Date().toISOString(), createdAt: new Date().toISOString() } })
  const snap = await engine.snapshot(u)
  t.eq(snap.plan.code, 'basic_monthly')
  t.eq(snap.subscription.plan_code, 'basic_monthly')
  const reverse = uid('paid-then-pass')
  await giveSubscription(reverse, 'trial_pass', { daysLeft: 4, extra: { kind: 'one_time', createdAt: new Date(Date.now() - 86400e3).toISOString() } })
  await giveSubscription(reverse, 'premium_monthly', { daysLeft: 28, extra: { createdAt: new Date().toISOString() } })
  t.eq((await engine.snapshot(reverse)).plan.code, 'premium_monthly')
  const lonePass = uid('lone-pass')
  await giveSubscription(lonePass, 'trial_pass', { daysLeft: 4, extra: { kind: 'one_time' } })
  t.eq((await engine.snapshot(lonePass)).plan.code, 'trial_pass', 'a pass on its own is still a pass')
  const expiredPass = uid('expired-pass')
  await giveSubscription(expiredPass, 'trial_pass', { daysLeft: -1, extra: { kind: 'one_time' } })
  t.eq((await engine.snapshot(expiredPass)).plan.code, 'free', 'an ended pass is the free plan again')
})

await t.done()
