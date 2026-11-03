// The Free plan is two days of the resume tools from sign-up; then the tools lock (services/entitlements/free-window.js).
// What this proves, for someone who signs up after the switch, someone who was already here, and someone who pays:
//   * until the plan update is applied nothing changes for anybody (the rule needs a stamp that only the explicit upgrade writes);
//   * a person's two days start at the LATER of their sign-up and the switch;
//   * the Free allowances are counted in the person's own window, not in a calendar month;
//   * after the two days every tool refuses with FREE_WINDOW_ENDED, the dashboard stays, an extra video interview that was paid for still works;
//   * a person with a paid plan never meets the window, and the window never moves once it exists.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/free-window.test.mjs
import { suite, dbSetup, uid, giveSubscription } from './_helpers.mjs'

const t = suite('free-window')
const db = await dbSetup()
const { seedPlans, applyCatalogToStored, getPlanByCode } = await import('@/services/entitlements/plan.registry')
const { seedFeatureRegistry } = await import('@/services/entitlements/feature.registry')
const catalog = await import('@/services/entitlements/plan.catalog')
const { SEED_PLANS, catalogPlan } = catalog
const { entitlementEngine: engine } = await import('@/services/entitlements/entitlement.engine')
const { voiceCredits } = await import('@/services/entitlements/voice-credits.service')
const { upgradeCatalog, previewCatalogUpgrade } = await import('@/services/entitlements/catalog-upgrade')
const win = await import('@/services/entitlements/free-window')
const errorsModule = await import('@/services/entitlements/errors')
const { getBillingSummary } = await import('@/services/payments/billing-summary')

const DAY = 86400e3
const hours = (n) => n * 3600e3
const plans = () => db.collection('pricing_plans')
const iso = (ms) => new Date(ms).toISOString()
// Put a person's account-opened time where the engine reads it (as if Clerk had said so), forgetting what this process remembers.
async function openedAt(userId, ms) { win._forgetAccounts(); await db.collection('account_opened').updateOne({ _id: userId }, { $set: { userId, opened_at: iso(ms), source: 'clerk' } }, { upsert: true }) }
// Move the switch (the stamp on the stored Free plan).
async function stampAt(ms) { win._forgetAccounts(); await plans().updateOne({ code: 'free' }, { $set: { access_window_from: ms === null ? null : iso(ms) } }) }
const freePlan = () => plans().findOne({ code: 'free' })

await seedPlans(); await seedFeatureRegistry()

// ------------------------------------------------------------------------------------------------------------------ the pure rule

await t.test('the rule is in force only for a stored Free plan that has both the days and the stamp', () => {
  const base = { code: 'free', access_days: 2, access_window_from: '2026-11-03T00:00:00.000Z' }
  t.ok(win.freeWindowRule(base), 'both present')
  t.eq(win.freeWindowRule({ ...base, access_window_from: undefined }), null, 'no stamp: nothing changes for anyone')
  t.eq(win.freeWindowRule({ ...base, access_window_from: 'nonsense' }), null, 'an unreadable stamp is no stamp')
  t.eq(win.freeWindowRule({ ...base, access_days: undefined }), null, 'no days')
  t.eq(win.freeWindowRule({ ...base, access_days: 0 }), null, 'zero days')
  t.eq(win.freeWindowRule({ ...base, code: 'trial_pass' }), null, 'only the Free plan has a window')
  t.eq(win.freeWindowRule(null), null)
  t.eq(win.freeWindowState({ code: 'free' }, 1, 2), { enforced: false }, 'a plan without the rule has no window')
})

await t.test('a window starts at the later of sign-up and the switch, lasts the plan\'s days, and has a bucket of its own', () => {
  const stamp = Date.parse('2026-11-10T06:00:00.000Z')
  const plan = { code: 'free', access_days: 2, access_window_from: iso(stamp) }
  // already here before the switch: two days from the switch
  const old = win.freeWindowState(plan, stamp - 90 * DAY, stamp + hours(5))
  t.eq([old.starts_at, old.ends_at, old.open, old.locked], [iso(stamp), iso(stamp + 2 * DAY), true, false])
  // joined after the switch: two days from sign-up
  const joined = stamp + 3 * DAY
  const fresh = win.freeWindowState(plan, joined, joined + hours(1))
  t.eq([fresh.starts_at, fresh.ends_at, fresh.open], [iso(joined), iso(joined + 2 * DAY), true])
  t.ok(fresh.bucket.startsWith('window:') && fresh.bucket !== old.bucket, 'one bucket per person window')
  // the edges: open one millisecond before the end, locked at the end
  t.eq(win.freeWindowState(plan, joined, joined + 2 * DAY - 1).open, true)
  const over = win.freeWindowState(plan, joined, joined + 2 * DAY)
  t.eq([over.open, over.locked, over.ms_left], [false, true, 0])
  // an account whose opening cannot be known starts its window now, never locked by a guess
  t.eq(win.freeWindowState(plan, null, stamp + 9 * DAY).locked, false)
})

await t.test('after the window only what shows saved results stays; the pool is closed; the plan itself is untouched', () => {
  const free = catalogPlan('free')
  const live = { ...free, access_window_from: '2026-11-03T00:00:00.000Z' }
  const state = win.freeWindowState(live, Date.parse('2026-11-03T00:00:00.000Z'), Date.parse('2026-11-09T00:00:00.000Z'))
  const locked = win.planInWindow(live, state)
  const open = Object.entries(locked.entitlements).filter(([, e]) => e.enabled).map(([code]) => code)
  t.eq(open, win.KEEPS_AFTER_WINDOW.slice(), 'only the dashboard is still open')
  t.eq(locked.fair_usage_monthly, 0)
  t.eq(live.entitlements.resume_analysis.enabled, true, 'the stored plan was not changed')
  t.eq(win.windowSummary(state), { days: 2, starts_at: state.starts_at, ends_at: state.ends_at, open: false, locked: true })
  t.eq(win.windowSummary({ enforced: false }), null)
})

// ------------------------------------------------------------------------------------------------------------------ the switch

await t.test('before the upgrade nothing changes: a stored Free plan without the stamp behaves as it always did, even for an old account', async () => {
  // This is production today: the plans are stored under catalog version 3 and have neither field.
  await plans().updateOne({ code: 'free' }, { $unset: { access_days: '', access_window_from: '' }, $set: { catalog_version: 3 } })
  const u = uid('before')
  await openedAt(u, Date.now() - 400 * DAY)
  const d = await engine.canUseFeature(u, 'resume_analysis')
  t.eq([d.ok, d.limit, d.remaining], [true, 2, 2])
  const snap = await engine.snapshot(u)
  t.eq(snap.free_window, null, 'no window to show')
  // starting the app (insertOnly) must not turn it on either: that is a deliberate step
  await seedPlans({ insertOnly: true })
  const after = await freePlan()
  t.eq([after.access_days, after.access_window_from], [undefined, undefined], 'not backfilled at start')
  t.eq((await engine.canUseFeature(u, 'ats_analysis')).ok, true)
})

await t.test('the explicit upgrade switches it on: the stamp is the moment of the upgrade, and a later forced upgrade keeps it', async () => {
  const preview = await previewCatalogUpgrade()
  const free = preview.plans.find((p) => p.code === 'free')
  t.eq(free.action, 'upgrade')
  t.ok(free.changes.includes('access_days') && free.changes.includes('access_window_from'), `the preview names the change: ${free.changes}`)
  const before = Date.now()
  const done = await upgradeCatalog({ dryRun: false })
  t.eq(done.applied, true)
  const stored = await freePlan()
  t.eq(stored.access_days, 2)
  const stamp = Date.parse(stored.access_window_from)
  t.ok(stamp >= before - 1000 && stamp <= Date.now() + 1000, 'stamped when the upgrade ran')
  await new Promise((r) => setTimeout(r, 25))
  await upgradeCatalog({ dryRun: false, force: true })
  t.eq((await freePlan()).access_window_from, stored.access_window_from, 'a re-applied catalog does not hand everybody a new two days')
  // plans that have no window carry none
  t.eq((await plans().findOne({ code: 'basic_monthly' })).access_window_from, null)
  // a plan taken off the window loses the stamp (pure function: no database write)
  const { doc } = applyCatalogToStored({ ...stored }, { ...catalogPlan('free'), access_days: null }, iso(Date.now()))
  t.eq([doc.access_days, doc.access_window_from], [null, null])
})

// ------------------------------------------------------------------------------------------------------------------ what a person meets

await t.test('somebody who was here before the switch has two days from the switch, with fresh allowances', async () => {
  const u = uid('old')
  await stampAt(Date.now() - hours(1)) // the switch was turned on an hour ago
  await openedAt(u, Date.now() - 200 * DAY)
  // they had used this month's allowance before the switch
  const d = new Date()
  const month = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
  await db.collection('feature_usage').insertMany([
    { userId: u, feature: 'resume_analysis', bucket: month, count: 2, id: 'x1' },
    { userId: u, feature: 'ai_fair_usage', bucket: month, count: 4, id: 'x2' },
  ])
  const ok = await engine.canUseFeature(u, 'resume_analysis')
  t.eq([ok.ok, ok.limit, ok.remaining, ok.resets_at], [true, 2, 2, null], 'fresh two days: this month\'s old counters are not counted')
  const snap = await engine.snapshot(u)
  t.eq([snap.free_window.open, snap.free_window.locked, snap.free_window.days], [true, false, 2])
  const ends = Date.parse(snap.free_window.ends_at)
  t.near(ends, Date.now() - hours(1) + 2 * DAY, 5000, 'ends two days after the switch')
})

await t.test('the allowances are counted in the person\'s window: the third resume check of a window is refused whatever the calendar says', async () => {
  const u = uid('count')
  await stampAt(Date.now() - hours(2))
  await openedAt(u, Date.now() - 1000)
  for (let i = 0; i < 2; i++) {
    t.eq((await engine.canUseFeature(u, 'resume_analysis')).ok, true, `check ${i + 1} is allowed`)
    t.eq((await engine.consumeUsage(u, 'resume_analysis')).ok, true)
  }
  const third = await engine.canUseFeature(u, 'resume_analysis')
  t.eq([third.ok, third.code, third.status], [false, 'QUOTA_EXCEEDED', 402])
  // nothing "starts again on the 1st" for a window counter, so the sentence must not say so
  t.ok(third.message.includes('everything the Free plan allows') && third.message.includes('in these 2 days') && third.message.includes('Trial Pass'), third.message)
  t.ok(!/month|1st/i.test(third.message), `no talk of a month: ${third.message}`)
  t.eq(third.resets_at, null, 'no date it starts again')
  const rows = await db.collection('feature_usage').find({ userId: u }).toArray()
  t.ok(rows.length >= 2 && rows.every((r) => r.bucket.startsWith('window:')), `every counter is in the window bucket: ${rows.map((r) => r.bucket)}`)
  t.eq(rows.filter((r) => /^\d{4}-\d{2}$/.test(r.bucket)).length, 0, 'nothing is counted in a calendar month')
  // the pool is the same two checks plus ATS matches: 4 in all
  t.eq((await engine.remainingUsage(u)).ai_fair_usage.limit, 4)
  const q = await engine.getRemainingQuota(u, 'resume_analysis')
  t.eq([q.used, q.remaining, q.resets_at], [2, 0, null])
})

await t.test('somebody who joins after the switch has two days from sign-up', async () => {
  const u = uid('new')
  await stampAt(Date.now() - 30 * DAY)
  const joined = Date.now() - hours(47)
  await openedAt(u, joined)
  const snap = await engine.snapshot(u)
  t.eq(snap.free_window.starts_at, iso(joined))
  t.eq([snap.free_window.open, (await engine.canUseFeature(u, 'job_search')).ok], [true, true], 'one hour left: still open')
})

await t.test('after the two days every tool refuses with FREE_WINDOW_ENDED and says what to do; sign-in data stays', async () => {
  const u = uid('over')
  await stampAt(Date.now() - 30 * DAY)
  await openedAt(u, Date.now() - hours(49))
  for (const f of ['resume_analysis', 'ats_analysis', 'job_search', 'resume_rewrite', 'pdf_export', 'cover_letter_generation', 'text_interviews', 'career_coach']) {
    const d = await engine.canUseFeature(u, f)
    t.eq([d.ok, d.code, d.status, d.plan, d.feature], [false, 'FREE_WINDOW_ENDED', 402, 'free', f], f)
    t.eq(d.upgrade_url, '/pricing', f)
  }
  const d = await engine.canUseFeature(u, 'ats_analysis')
  t.ok(d.message.startsWith('Your 2 free days are over') && d.message.includes('Trial Pass') && d.message.includes('still here'), d.message)
  t.eq([d.free_window.open, d.free_window.locked], [false, true])
  // the body of an interview start's 402 carries the window, as lib/billing/limit-error.js documents (the page shows "Your N free days")
  const { limitErrorBody } = await import('@/services/entitlements/interview-limits')
  const body = limitErrorBody((await engine.canUseFeature(u, 'voice_interviews')), { feature: 'voice_interviews', mode: 'video' })
  t.eq([body.code, body.limit_reached, body.free_window.days, body.free_window.locked], ['FREE_WINDOW_ENDED', true, 2, true])
  t.eq(limitErrorBody({ code: 'QUOTA_EXCEEDED', message: 'x' }, { feature: 'text_interviews', mode: 'text' }).free_window, undefined, 'other refusals carry no window')
  // the dashboard only shows what is saved: it stays
  t.eq((await engine.canUseFeature(u, 'analytics_dashboard')).ok, true)
  // reserving is refused the same way (this is what an interview start does)
  const r = await engine.reserveUsage(u, 'text_interviews')
  t.eq([r.ok, r.decision.code], [false, 'FREE_WINDOW_ENDED'])
  t.eq(await engine.hasFeature(u, 'resume_analysis'), false)
  const snap = await engine.snapshot(u)
  t.eq([snap.plan.code, snap.is_premium, snap.free_window.locked], ['free', false, true])
  t.eq((await engine.remainingUsage(u)).resume_analysis.disabled, true)
})

await t.test('after the two days, video is still possible with an extra video interview that was paid for, and only then', async () => {
  const u = uid('over-credit')
  await stampAt(Date.now() - 30 * DAY)
  await openedAt(u, Date.now() - 5 * DAY)
  const no = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([no.ok, no.code, no.can_buy_voice_pack, no.voice_pack?.price_paise], [false, 'FREE_WINDOW_ENDED', true, 9900])
  await voiceCredits.grantForPayment(u, { paymentId: `pay_${u}`, amountPaise: 9900 })
  const yes = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([yes.ok, yes.source, yes.credits], [true, 'credit', 1])
  const r = await engine.reserveUsage(u, 'voice_interviews')
  t.eq([r.ok, r.source], [true, 'credit'])
  t.eq((await voiceCredits.getBalance(u)).balance, 0)
  t.eq((await engine.canUseFeature(u, 'voice_interviews')).code, 'FREE_WINDOW_ENDED', 'used it: locked again')
})

await t.test('a person with a paid plan never meets the window; when the plan ends they are on Free, and Free is locked if their two days are long gone', async () => {
  const u = uid('paid')
  await stampAt(Date.now() - 30 * DAY)
  await openedAt(u, Date.now() - 100 * DAY)
  await giveSubscription(u, 'basic_monthly')
  const d = await engine.canUseFeature(u, 'resume_rewrite')
  t.eq([d.ok, d.plan], [true, 'basic_monthly'])
  t.eq((await engine.snapshot(u)).free_window, null, 'no window on a paid plan')
  const gone = uid('paid-ended')
  await openedAt(gone, Date.now() - 100 * DAY)
  await giveSubscription(gone, 'trial_pass', { status: 'active', daysLeft: -1 }) // ended yesterday
  const after = await engine.canUseFeature(gone, 'resume_analysis')
  t.eq([after.ok, after.code], [false, 'FREE_WINDOW_ENDED'])
})

await t.test('the Trial Pass opens everything again for a locked person, including its video interviews, and no more than it includes', async () => {
  const u = uid('pass')
  await stampAt(Date.now() - 30 * DAY)
  await openedAt(u, Date.now() - 20 * DAY)
  t.eq((await engine.canUseFeature(u, 'pdf_export')).code, 'FREE_WINDOW_ENDED')
  await giveSubscription(u, 'trial_pass', { daysLeft: 6 })
  const pdf = await engine.canUseFeature(u, 'pdf_export')
  t.eq([pdf.ok, pdf.plan], [true, 'trial_pass'])
  // the number the Trial Pass includes is read from the catalog (the approved number is pinned in catalog.test.mjs)
  const N = catalog.planLimits(catalog.catalogPlan('trial_pass')).voiceInterviews
  const v = await engine.canUseFeature(u, 'voice_interviews')
  t.eq([v.ok, v.source, v.limit, v.remaining], [true, 'plan', N, N], `the Trial Pass includes ${N} video interviews`)
  for (let i = 0; i < N; i++) {
    const r = await engine.reserveUsage(u, 'voice_interviews')
    t.eq([r.ok, r.source], [true, 'plan'], `video interview ${i + 1} of ${N}`)
  }
  t.eq((await engine.canUseFeature(u, 'voice_interviews')).code, 'QUOTA_EXCEEDED', 'and no more than that')
})

// ------------------------------------------------------------------------------------------------------------------ the account clock

await t.test('the time an account opened is asked of Clerk once and kept; an answer Clerk could not give is never written down', async () => {
  win._forgetAccounts()
  const a = uid('clock-a')
  const calls = []
  const at = Date.parse('2026-05-01T10:00:00.000Z')
  const first = await win.accountOpenedAt(a, { lookup: async (id) => { calls.push(id); return at }, nowMs: Date.now() })
  t.eq([first, calls.length], [at, 1])
  t.eq((await db.collection('account_opened').findOne({ _id: a })).source, 'clerk')
  win._forgetAccounts() // a new process: it reads what was kept, and does not ask Clerk again
  t.eq(await win.accountOpenedAt(a, { lookup: async () => { throw new Error('must not be asked') } }), at)

  // Clerk cannot answer: the window counts from now for that request, NOTHING is written (an old account must not be handed a fresh two
  // days for good because of one failed call), and Clerk is asked again after a short wait, not on every request.
  win._forgetAccounts()
  const b = uid('clock-b')
  const now = Date.now()
  let asked = 0
  const down = async () => { asked++; return null }
  t.eq(await win.accountOpenedAt(b, { lookup: down, nowMs: now }), null, 'Clerk could not say: unknown')
  t.eq(await db.collection('account_opened').findOne({ _id: b }), null, 'a failed lookup is not written down')
  t.eq(await win.accountOpenedAt(b, { lookup: down, nowMs: now + 5_000 }), null)
  t.eq(asked, 1, 'asked again only after a short wait, not on every request')
  t.eq(await win.accountOpenedAt(b, { lookup: async () => { asked++; return at }, nowMs: now + win.ASK_AGAIN_AFTER_MS + 1 }), at, 'when Clerk answers later, that is the date')
  t.eq([asked, (await db.collection('account_opened').findOne({ _id: b })).opened_at], [2, iso(at)], 'and it is kept for good')
  t.eq(await win.accountOpenedAt(b, { lookup: async () => { throw new Error('must not be asked') }, nowMs: now + 9 * DAY }), at, 'never moved by a later answer')

  // a nonsense answer, a thrown error and a missing user are all "no answer"
  win._forgetAccounts()
  const c = uid('clock-c')
  t.eq(await win.accountOpenedAt(c, { lookup: async () => 'garbage', nowMs: now }), null, 'a nonsense answer is no answer')
  win._forgetAccounts()
  t.eq(await win.accountOpenedAt(c, { lookup: async () => { throw new Error('clerk exploded') }, nowMs: now }), null, 'a failing lookup is no answer, and never throws')
  t.eq(await db.collection('account_opened').findOne({ _id: c }), null, 'nothing written for either')
  t.eq(await win.accountOpenedAt(''), null)
  t.eq(await win.resolveClerkCreatedAt('user_that_clerk_cannot_reach'), null, 'with no Clerk keys it answers null instead of throwing')
  t.ok(win.CLERK_ASK_TIMEOUT_MS > 0 && win.CLERK_ASK_TIMEOUT_MS <= 5000, 'a slow Clerk is given up on quickly: this runs on the request path')
})

await t.test('a stored date that cannot be read is repaired from Clerk, and left alone while Clerk is down', async () => {
  win._forgetAccounts()
  const d = uid('clock-d')
  const at = Date.parse('2026-04-01T00:00:00.000Z')
  const now = Date.now()
  await db.collection('account_opened').insertOne({ _id: d, userId: d, opened_at: 'not a date', source: 'clerk' })
  t.eq(await win.accountOpenedAt(d, { lookup: async () => null, nowMs: now }), null, 'unreadable and Clerk is down: unknown, so the window counts from now')
  t.eq((await db.collection('account_opened').findOne({ _id: d })).opened_at, 'not a date', 'nothing was overwritten with a guess')
  win._forgetAccounts()
  t.eq(await win.accountOpenedAt(d, { lookup: async () => at, nowMs: now }), at, 'Clerk answers: that is the date')
  t.eq((await db.collection('account_opened').findOne({ _id: d })).opened_at, iso(at), 'and the damaged row is repaired')
  // the window of an old account is therefore the switch plus two days, however many times the lookup failed before
  const stamp = Date.parse('2026-11-10T06:00:00.000Z')
  const plan = { code: 'free', access_days: 2, access_window_from: iso(stamp) }
  const s1 = win.freeWindowState(plan, at, stamp + 30 * DAY)
  t.eq([s1.starts_at, s1.locked], [iso(stamp), true], 'locked 30 days after the switch')
})

await t.test('ten requests at once for a person Clerk has not been asked about yet ask Clerk once', async () => {
  win._forgetAccounts()
  const e = uid('clock-e')
  const at = Date.parse('2026-03-03T03:03:03.000Z')
  let n = 0
  const slow = async () => { n++; await new Promise((r) => setTimeout(r, 60)); return at }
  const all = await Promise.all(Array.from({ length: 10 }, () => win.accountOpenedAt(e, { lookup: slow })))
  t.eq([n, [...new Set(all)]], [1, [at]])
  t.eq(await db.collection('account_opened').countDocuments({ _id: e }), 1)
})

await t.test('the words a Free account is told when its free days are running and an allowance is used up', () => {
  const { freeWindowQuotaMessage } = errorsModule
  const m = freeWindowQuotaMessage('ATS Analysis', 2)
  t.eq(m, 'You have used everything the Free plan allows for ATS Analysis in these 2 days. The Trial Pass (₹199 for 7 days) or a plan gives you more.')
  t.ok(freeWindowQuotaMessage('AI actions', 2).includes('AI actions'))
  t.ok(freeWindowQuotaMessage(undefined, undefined).includes('this feature') && freeWindowQuotaMessage(undefined, undefined).includes('free days'), 'and it never prints undefined')
})

await t.test('Settings -> Billing says whether the days are running or over', async () => {
  const open = uid('sum-open'), over = uid('sum-over')
  await stampAt(Date.now() - 30 * DAY)
  await openedAt(open, Date.now() - hours(3))
  await openedAt(over, Date.now() - 10 * DAY)
  const a = await getBillingSummary(open)
  t.eq([a.status, a.free_window.open, a.free_window.days, a.plan.code], ['free', true, 2, 'free'])
  t.ok(a.usage.find((m) => m.key === 'voice_interviews').label === 'Video interviews', 'the meter is called Video interviews')
  const b = await getBillingSummary(over)
  t.eq([b.status, b.free_window.locked], ['free', true])
  // without the stamp there is no window at all
  await stampAt(null)
  t.eq((await getBillingSummary(over)).free_window, null)
})

await t.test('the stored Free plan reads from the catalog like every plan, and no other plan carries a window', async () => {
  await stampAt(Date.now() - DAY)
  const free = await getPlanByCode('free')
  t.eq([free.code, free.access_days], ['free', 2])
  for (const p of SEED_PLANS.filter((x) => x.code !== 'free')) t.eq((await getPlanByCode(p.code)).access_window_from ?? null, null, p.code)
})

await t.done()
