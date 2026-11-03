// The gate in front of "start an interview": which allowance a mode uses, one charge per start, the atomic limit, giving the
// charge back when the start fails or an interview is lost to a technical fault, the 402 body, and the kill switch.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/interview-gate.test.mjs
import { suite, dbSetup, uid, giveSubscription } from './_helpers.mjs'

const t = suite('interview-gate')
const db = await dbSetup()
const { seedPlans } = await import('@/services/entitlements/plan.registry')
const { seedFeatureRegistry } = await import('@/services/entitlements/feature.registry')
const gate = await import('@/services/entitlements/interview-limits')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const { usageService } = await import('@/services/usage/usage.service')
const { parseLimitError } = await import('@/lib/billing/limit-error')
const { normalizeInterviewMode } = await import('@/services/interview/video-session-model')
const { catalogPlan, planPriceLabel, planLimits } = await import('@/services/entitlements/plan.catalog')
// The mechanics below (the atomic limit, the plan-then-credit order, giving a charge back) are clearest on a plan with exactly ONE video
// interview a month, which is Basic Yearly. The approved numbers are pinned in catalog.test.mjs; the first test below says plainly what to
// do if no plan with exactly one is left. A second set of tests runs the same gate on a plan with several (Basic Monthly), from the catalog.
const ONE_VIDEO_PLAN = 'basic_yearly'
const videoOf = (code) => planLimits(catalogPlan(code)).voiceInterviews
await seedPlans(); await seedFeatureRegistry()

const charges = db.collection('interview_charges')
let n = 0
const sid = () => `sess_${++n}_${Math.random().toString(36).slice(2, 7)}`
const make = (id = sid()) => async () => ({ id, status: 'in_progress' })
const count = (u, f) => usageService.getCount(u, f, 'monthly')

await t.test('typed interviews use the text allowance; audio, video, a missing mode and nonsense all use the voice allowance', () => {
  t.eq(gate.featureForMode('text'), 'text_interviews')
  for (const m of ['audio', 'video', 'voice', undefined, null, '', 'bogus', 'TEXT']) t.eq(gate.featureForMode(m), 'voice_interviews', String(m))
  // The interview service treats anything that is not text/audio/video as audio: the gate must agree with it.
  for (const m of ['text', 'audio', 'video', undefined, null, '', 'bogus']) {
    t.eq(gate.featureForMode(m) === 'text_interviews', normalizeInterviewMode(m) === 'text', `parity for ${String(m)}`)
  }
})

await t.test('the switch is one variable, OFF unless it is explicitly turned on (a deploy must not start the limits by itself)', () => {
  for (const v of ['on', 'ON', ' on ', '1', 'true', 'yes', 'enabled']) t.eq(gate.interviewLimitsEnabled({ NCJ_INTERVIEW_LIMITS: v }), true, String(v))
  for (const v of [undefined, '', 'off', 'OFF', '0', 'false', 'no', 'disabled', 'anything', 'onn']) t.eq(gate.interviewLimitsEnabled({ NCJ_INTERVIEW_LIMITS: v }), false, String(v))
  t.eq(gate.interviewLimitsEnabled({}), false, 'unset')
})

await t.test('Free: a typed interview is not included; the 402 says so and nothing is created or charged', async () => {
  const u = uid('free-text')
  let called = false
  const r = await gate.runInterviewStart({ userId: u, mode: 'text', via: 'test' }, async () => { called = true; return { id: sid() } })
  t.eq([r.denied, r.status, r.body.code, r.body.feature, r.body.limit, r.body.used, r.body.remaining, r.body.limit_reached], [true, 402, 'TEXT_NOT_INCLUDED', 'text_interviews', 0, 0, 0, true])
  t.eq(called, false, 'nothing is created')
  t.eq([await count(u, 'text_interviews'), await charges.countDocuments({ userId: u })], [0, 0], 'nothing is charged')
  t.eq([r.body.can_buy_voice_pack, r.body.upgrade_url], [false, '/pricing'], 'no voice pack on a typed interview')
  t.ok(r.body.error.includes('Typed interviews are not part of your plan') && r.body.error.includes(planPriceLabel(catalogPlan('trial_pass'))), r.body.error)
  const limit = parseLimitError(r.body, r.status)
  t.eq([limit.kind, limit.code, limit.headline, limit.canBuyVoicePack], ['text', 'TEXT_NOT_INCLUDED', 'Typed interviews are not part of your plan', false])
})

await t.test('Trial Pass: two typed interviews start and are charged to their sessions; the third is a 402 with the reset date', async () => {
  const u = uid('pass-text')
  await giveSubscription(u, 'trial_pass', { daysLeft: 4, extra: { kind: 'one_time', provider_subscription_id: null } })
  const s = sid()
  const a = await gate.runInterviewStart({ userId: u, mode: 'text', via: 'test' }, make(s))
  t.eq([a.denied, a.result.id], [false, s])
  t.eq(await count(u, 'text_interviews'), 1)
  const row = await charges.findOne({ userId: u })
  t.eq([row.status, row.sessionId, row.feature, row.source], ['committed', s, 'text_interviews', 'plan'])
  const second = await gate.runInterviewStart({ userId: u, mode: 'text' }, make())
  t.eq(second.denied, false)
  let called = false
  const b = await gate.runInterviewStart({ userId: u, mode: 'text' }, async () => { called = true; return { id: sid() } })
  t.eq([b.denied, b.status, b.body.code, b.body.feature, b.body.limit, b.body.used, b.body.remaining, b.body.limit_reached], [true, 402, 'QUOTA_EXCEEDED', 'text_interviews', 2, 2, 0, true])
  t.eq(called, false, 'nothing is created when the allowance is used up')
  t.ok(/^\d{4}-\d{2}-01T00:00:00\.000Z$/.test(b.body.resets_at), 'reset on the first of a month, UTC')
  t.eq(b.body.can_buy_voice_pack, false, 'no voice pack on a text limit')
})

await t.test('Free: voice and video are not included; the 402 offers the Rs 99 interview', async () => {
  const u = uid('free-voice')
  for (const mode of ['audio', 'video']) {
    let called = false
    const r = await gate.runInterviewStart({ userId: u, mode }, async () => { called = true; return { id: sid() } })
    t.eq([r.denied, r.status, r.body.code, r.body.feature, r.body.can_buy_voice_pack], [true, 402, 'VOICE_NOT_INCLUDED', 'voice_interviews', true], mode)
    t.eq([r.body.voice_pack.code, r.body.voice_pack.price_paise, r.body.voice_pack.price_label], ['voice_pack_1', 9900, '₹99'])
    t.eq(called, false)
  }
  t.eq(await count(u, 'voice_interviews'), 0)
})

await t.test('the plan these tests use has exactly one video interview a month (if the catalog changes that, pick another plan with one)', () => {
  t.eq(videoOf(ONE_VIDEO_PLAN), 1, `${ONE_VIDEO_PLAN} includes exactly one video interview a month`)
})

await t.test('a plan with several video interviews a month: audio and video share them, then the next one is a 402', async () => {
  const N = videoOf('basic_monthly')
  t.ok(N > 1, 'Basic Monthly includes more than one video interview a month')
  const u = uid('several')
  await giveSubscription(u, 'basic_monthly')
  for (let i = 0; i < N; i++) {
    const r = await gate.runInterviewStart({ userId: u, mode: i % 2 ? 'audio' : 'video' }, make())
    t.eq(r.denied, false, `interview ${i + 1} of ${N} is allowed`)
  }
  t.eq(await count(u, 'voice_interviews'), N)
  const over = await gate.runInterviewStart({ userId: u, mode: 'video' }, make())
  t.eq([over.denied, over.body.code, over.body.used, over.body.limit, over.body.can_buy_voice_pack], [true, 'QUOTA_EXCEEDED', N, N, true])
  t.eq(await count(u, 'voice_interviews'), N, 'the refusal took nothing')
  const c = await gate.runInterviewStart({ userId: u, mode: 'text' }, make())
  t.eq(c.denied, false, 'a text interview has its own allowance')
})

await t.test('several starts at once on a plan with several video interviews create exactly as many sessions as the allowance', async () => {
  const N = videoOf('basic_monthly')
  const u = uid('several-parallel')
  await giveSubscription(u, 'basic_monthly')
  let created = 0
  const rs = await Promise.all(Array.from({ length: N + 4 }, () => gate.runInterviewStart({ userId: u, mode: 'video' }, async () => { created++; await new Promise((r) => setTimeout(r, 30)); return { id: sid() } })))
  t.eq([created, rs.filter((r) => !r.denied).length, rs.filter((r) => r.denied).length], [N, N, 4])
  t.eq(await count(u, 'voice_interviews'), N)
})

await t.test('a plan with one video interview a month: audio and video share it; the next one is a 402', async () => {
  const u = uid('basic')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  const a = await gate.runInterviewStart({ userId: u, mode: 'video' }, make())
  t.eq(a.denied, false)
  const b = await gate.runInterviewStart({ userId: u, mode: 'audio' }, make())
  t.eq([b.denied, b.body.code, b.body.used, b.body.limit, b.body.can_buy_voice_pack], [true, 'QUOTA_EXCEEDED', 1, 1, true])
  t.eq(await count(u, 'text_interviews'), 0, 'voice did not touch the text allowance')
  const c = await gate.runInterviewStart({ userId: u, mode: 'text' }, make())
  t.eq(c.denied, false, 'typed interviews have their own allowance')
  t.eq(await count(u, 'voice_interviews'), 1)
})

await t.test('plan allowance first, then an extra voice interview credit, then a 402', async () => {
  const u = uid('plan-then-credit')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  await voiceCredits.adminGrant(u, { credits: 1, reason: 'test', actor: 'a' })
  const s1 = sid(), s2 = sid()
  await gate.runInterviewStart({ userId: u, mode: 'audio' }, make(s1))
  await gate.runInterviewStart({ userId: u, mode: 'video' }, make(s2))
  const rows = await charges.find({ userId: u }).sort({ createdAt: 1, _id: 1 }).toArray()
  t.eq(rows.map((r) => [r.source, r.sessionId, r.status]), [['plan', s1, 'committed'], ['credit', s2, 'committed']])
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
  const third = await gate.runInterviewStart({ userId: u, mode: 'audio' }, make())
  t.eq([third.denied, third.body.code, third.body.credits], [true, 'QUOTA_EXCEEDED', 0])
})

await t.test('Free with a bought credit can run one voice interview', async () => {
  const u = uid('free-bought')
  await voiceCredits.grantForPayment(u, { paymentId: `pay_${u}`, amountPaise: 9900 })
  const r = await gate.runInterviewStart({ userId: u, mode: 'video' }, make())
  t.eq(r.denied, false)
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
  const again = await gate.runInterviewStart({ userId: u, mode: 'video' }, make())
  t.eq([again.denied, again.body.code], [true, 'VOICE_NOT_INCLUDED'])
})

await t.test('if creating the session fails, the allowance or credit comes back and the error reaches the caller untouched', async () => {
  const u = uid('fail')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  await voiceCredits.adminGrant(u, { credits: 1, reason: 'test', actor: 'a' })
  const boom = Object.assign(new Error('Upload a resume first'), { code: 'NO_RESUME' })
  for (let i = 0; i < 3; i++) {
    let caught = null
    try { await gate.runInterviewStart({ userId: u, mode: 'audio' }, async () => { throw boom }) } catch (e) { caught = e }
    t.ok(caught === boom && caught.code === 'NO_RESUME', 'same error object')
  }
  t.eq([await count(u, 'voice_interviews'), (await voiceCredits.getBalance(u)).balance], [0, 1])
  t.eq((await charges.find({ userId: u }).toArray()).map((r) => r.status), ['released', 'released', 'released'])
  // and the allowance is genuinely still there
  const ok = await gate.runInterviewStart({ userId: u, mode: 'audio' }, make())
  t.eq(ok.denied, false)
  // a failure after spending a CREDIT gives the credit back
  const u2 = uid('fail-credit')
  await voiceCredits.adminGrant(u2, { credits: 1, reason: 'test', actor: 'a' })
  await gate.runInterviewStart({ userId: u2, mode: 'video' }, async () => { throw new Error('model down') }).catch(() => {})
  t.eq((await voiceCredits.getBalance(u2)).balance, 1)
})

await t.test('five starts at once on a plan with one voice interview create exactly one session', async () => {
  const u = uid('parallel')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  let created = 0
  const rs = await Promise.all(Array.from({ length: 5 }, () => gate.runInterviewStart({ userId: u, mode: 'video' }, async () => { created++; await new Promise((r) => setTimeout(r, 30)); return { id: sid() } })))
  t.eq([created, rs.filter((r) => !r.denied).length, rs.filter((r) => r.denied).length], [1, 1, 4])
  t.eq(await count(u, 'voice_interviews'), 1)
})

await t.test('an interview lost to a technical fault is given back, once, to wherever it came from', async () => {
  const u = uid('fault')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  await voiceCredits.adminGrant(u, { credits: 1, reason: 'test', actor: 'a' })
  const s1 = sid(), s2 = sid()
  await gate.runInterviewStart({ userId: u, mode: 'video' }, make(s1))
  await gate.runInterviewStart({ userId: u, mode: 'video' }, make(s2))
  t.eq([await count(u, 'voice_interviews'), (await voiceCredits.getBalance(u)).balance], [1, 0])
  const r1 = await gate.restoreInterviewForSession(s1, { reason: 'video never connected', actor: 'admin_1' })
  t.eq([r1.ok, r1.applied, r1.source], [true, true, 'plan'])
  const r1b = await gate.restoreInterviewForSession(s1, { reason: 'again' })
  t.eq([r1b.ok, r1b.applied, r1b.replay], [true, false, true])
  const r2 = await gate.restoreInterviewForSession(s2, { reason: 'video never connected', actor: 'admin_1' })
  t.eq([r2.ok, r2.applied, r2.source], [true, true, 'credit'])
  t.eq([await count(u, 'voice_interviews'), (await voiceCredits.getBalance(u)).balance], [0, 1], 'each restore gave back exactly one')
  const none = await gate.restoreInterviewForSession('sess_that_never_existed', { reason: 'x' })
  t.eq([none.ok, none.reason], [false, 'NO_CHARGE'])
  // and the person can run an interview again
  t.eq((await gate.runInterviewStart({ userId: u, mode: 'audio' }, make())).denied, false)
})

await t.test('a start that died halfway (charge never committed) is released by the next start, so nobody pays for nothing', async () => {
  const u = uid('stale')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  const first = await gate.reserveInterview(u, { mode: 'video', via: 'test' })
  t.eq(first.ok, true)
  t.eq((await gate.reserveInterview(u, { mode: 'video' })).ok, false, 'while the first is in flight the allowance is taken')
  await charges.updateOne({ id: first.charge.id }, { $set: { createdAt: new Date(Date.now() - 30 * 60 * 1000).toISOString() } })
  const next = await gate.runInterviewStart({ userId: u, mode: 'video' }, make())
  t.eq(next.denied, false, 'the stale charge was released')
  t.eq((await charges.findOne({ id: first.charge.id })).status, 'released')
  t.eq(await count(u, 'voice_interviews'), 1)
})

await t.test('committing twice or releasing a committed charge does nothing', async () => {
  const u = uid('idem')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  const r = await gate.reserveInterview(u, { mode: 'audio' })
  await gate.commitInterview(r.charge.id, 'sess_idem')
  await gate.commitInterview(r.charge.id, 'sess_idem')
  const rel = await gate.releaseInterview(r.charge.id, { reason: 'late' })
  t.eq(rel.released, false)
  t.eq(await count(u, 'voice_interviews'), 1)
})

await t.test('with the switch off or unset the new gate is bypassed entirely: nothing is checked or charged', async () => {
  for (const setting of ['off', undefined]) {
    if (setting === undefined) delete process.env.NCJ_INTERVIEW_LIMITS; else process.env.NCJ_INTERVIEW_LIMITS = setting
    try {
      const u = uid(`killswitch-${setting}`)
      for (const mode of ['text', 'audio', 'video', 'text']) {
        const r = await gate.runInterviewStart({ userId: u, mode }, make())
        t.eq([r.denied, r.bypassed], [false, true], `${setting} ${mode}`)
      }
      t.eq([await count(u, 'text_interviews'), await count(u, 'voice_interviews'), await charges.countDocuments({ userId: u })], [0, 0, 0])
    } finally { process.env.NCJ_INTERVIEW_LIMITS = 'on' }
  }
  const u2 = uid('switch-back-on')
  t.eq((await gate.runInterviewStart({ userId: u2, mode: 'video' }, make())).denied, true, 'on again: a Free user is refused voice')
})

await t.test('the 402 body and the page-side parser agree', async () => {
  const u = uid('contract')
  const voice = await gate.runInterviewStart({ userId: u, mode: 'audio' }, make())
  const lim = parseLimitError(voice.body, 402)
  t.eq([lim.kind, lim.code, lim.canBuyVoicePack, lim.voicePack.priceLabel, lim.upgradeUrl], ['voice', 'VOICE_NOT_INCLUDED', true, '₹99', '/pricing'])
  t.ok(/not part of your plan/i.test(lim.headline))
  const b = uid('contract-basic')
  await giveSubscription(b, ONE_VIDEO_PLAN)
  await gate.runInterviewStart({ userId: b, mode: 'audio' }, make())
  const denied = await gate.runInterviewStart({ userId: b, mode: 'audio' }, make())
  const lim2 = parseLimitError(denied.body, 402)
  t.eq([lim2.code, lim2.limit, lim2.used, lim2.remaining, lim2.canBuyVoicePack], ['QUOTA_EXCEEDED', 1, 1, 0, true])
  t.ok(/starts again on 1 \w+ \d{4}/.test(lim2.detail) && /₹99/.test(lim2.detail), lim2.detail)
  t.eq(parseLimitError({ error: 'something else' }, 500), null)
  t.eq(parseLimitError(null, 402), null)
})

await t.test('every denial is written to the audit log with the reason', async () => {
  const u = uid('audit')
  await gate.runInterviewStart({ userId: u, mode: 'video' }, make())
  const row = await db.collection('audit_logs').findOne({ userId: u, event: 'entitlement.decision' })
  t.eq([row.allowed, row.reason, row.feature], [false, 'VOICE_NOT_INCLUDED', 'voice_interviews'])
})

// ------------------------------------------------------------------ giving a charge back must survive a failure halfway
//
// The charge row used to be marked "released" first and the allowance handed back second, so a database hiccup between the two left
// the person with a "released" row and an allowance that never came back. Now the allowance goes back FIRST (once per charge, however
// many times it is tried) and the row is closed after it; a failure in the middle leaves the charge open for the next try.

const { entitlementEngine } = await import('@/services/entitlements/entitlement.engine')
const { decrementSlot, incrementWithin, usageBucket } = await import('@/services/entitlements/atomic-usage')

// Makes the next `times` calls to give an allowance back fail, then behave normally. Returns what to call to undo it.
function breakGiveBack(times = 1) {
  const real = entitlementEngine.releaseUsage
  let left = times
  entitlementEngine.releaseUsage = async function (...args) {
    if (left-- > 0) throw new Error('the database blinked')
    return real.apply(this, args)
  }
  return () => { entitlementEngine.releaseUsage = real }
}

await t.test('a give-back that fails leaves the charge open, so the next try returns the allowance exactly once', async () => {
  const u = uid('giveback-retry')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  const r = await gate.reserveInterview(u, { mode: 'video', via: 'test' })
  t.eq(await count(u, 'voice_interviews'), 1)
  const undo = breakGiveBack(1)
  try {
    const first = await gate.releaseInterview(r.charge.id, { reason: 'start failed' })
    t.eq(first.released, false, 'it does not claim to have given anything back')
    t.eq((await charges.findOne({ id: r.charge.id })).status, 'held', 'the charge stays open')
    t.eq(await count(u, 'voice_interviews'), 1, 'and the allowance is still taken')
    const second = await gate.releaseInterview(r.charge.id, { reason: 'retry' })
    t.eq([second.released, second.source], [true, 'plan'])
    t.eq([await count(u, 'voice_interviews'), (await charges.findOne({ id: r.charge.id })).status], [0, 'released'])
    const third = await gate.releaseInterview(r.charge.id, { reason: 'again' })
    t.eq([third.released, await count(u, 'voice_interviews')], [false, 0], 'a third try finds nothing to do')
  } finally { undo() }
})

await t.test('the sweep that runs before the next start finishes a give-back that failed', async () => {
  const u = uid('giveback-sweep')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  const r = await gate.reserveInterview(u, { mode: 'audio' })
  const undo = breakGiveBack(1)
  try { await gate.releaseInterview(r.charge.id, { reason: 'start failed' }) } finally { undo() }
  t.eq(await count(u, 'voice_interviews'), 1)
  await charges.updateOne({ id: r.charge.id }, { $set: { createdAt: new Date(Date.now() - 30 * 60 * 1000).toISOString() } })
  const next = await gate.runInterviewStart({ userId: u, mode: 'audio' }, make())
  t.eq(next.denied, false, 'the person can start: the sweep gave the allowance back')
  t.eq([(await charges.findOne({ id: r.charge.id })).status, await count(u, 'voice_interviews')], ['released', 1])
})

await t.test('restoring a lost interview that fails halfway can be run again, and gives back once', async () => {
  const u = uid('restore-retry')
  await giveSubscription(u, ONE_VIDEO_PLAN)
  const s = sid()
  await gate.runInterviewStart({ userId: u, mode: 'video' }, make(s))
  t.eq(await count(u, 'voice_interviews'), 1)
  const undo = breakGiveBack(1)
  try {
    await t.rejects(() => gate.restoreInterviewForSession(s, { reason: 'never connected', actor: 'admin_1' }), 'the failure reaches the caller')
    t.eq([(await gate.getInterviewCharge(s)).status, await count(u, 'voice_interviews')], ['committed', 1], 'nothing was marked restored, nothing came back')
    const again = await gate.restoreInterviewForSession(s, { reason: 'never connected', actor: 'admin_1' })
    t.eq([again.ok, again.applied, again.source], [true, true, 'plan'])
    t.eq([(await gate.getInterviewCharge(s)).status, await count(u, 'voice_interviews')], ['restored', 0])
    const replay = await gate.restoreInterviewForSession(s, { reason: 'again' })
    t.eq([replay.ok, replay.applied, replay.replay, await count(u, 'voice_interviews')], [true, false, true, 0])
  } finally { undo() }
})

await t.test('giving the same charge back many times at once returns one allowance, never someone else\'s', async () => {
  const u = uid('giveback-race')
  await giveSubscription(u, 'premium_monthly') // several voice interviews a month
  const a = await gate.reserveInterview(u, { mode: 'audio' })
  const b = await gate.reserveInterview(u, { mode: 'audio' })
  t.eq([a.ok, b.ok, await count(u, 'voice_interviews')], [true, true, 2])
  await Promise.all([1, 2, 3, 4, 5].map((i) => gate.releaseInterview(a.charge.id, { reason: `race ${i}` })))
  t.eq(await count(u, 'voice_interviews'), 1, 'only the first interview came back; the second is still counted')
  const s = sid()
  await gate.commitInterview(b.charge.id, s)
  await Promise.all([1, 2, 3, 4].map((i) => gate.restoreInterviewForSession(s, { reason: `race ${i}` })))
  t.eq(await count(u, 'voice_interviews'), 0, 'and the second one came back once')
})

await t.test('the counter gives an allowance back once per charge id (a second call with the same id is a replay)', async () => {
  const u = uid('slot')
  const first = await incrementWithin(u, 'voice_interviews', 5, { reset: 'monthly' })
  await incrementWithin(u, 'voice_interviews', 5, { reset: 'monthly' })
  const bucket = first.bucket
  t.eq(bucket, usageBucket('monthly'))
  const a = await decrementSlot(u, 'voice_interviews', bucket, { chargeId: 'chg_one' })
  t.eq([a.ok, a.applied, a.count], [true, true, 1])
  const b = await decrementSlot(u, 'voice_interviews', bucket, { chargeId: 'chg_one' })
  t.eq([b.ok, b.applied, b.replay, b.count], [true, false, true, 1], 'same charge again: nothing more is taken off')
  const c = await decrementSlot(u, 'voice_interviews', bucket, { chargeId: 'chg_two' })
  t.eq([c.ok, c.applied, c.count], [true, true, 0], 'another charge still comes off')
  const d = await decrementSlot(u, 'voice_interviews', bucket, { chargeId: 'chg_three' })
  t.eq([d.ok, d.applied], [false, false], 'and it never goes below zero')
  t.eq(await count(u, 'voice_interviews'), 0)
  // without a charge id it behaves as it always did
  await incrementWithin(u, 'voice_interviews', 5, { reset: 'monthly' })
  t.eq((await decrementSlot(u, 'voice_interviews', bucket)).applied, true)
})

await t.done()
