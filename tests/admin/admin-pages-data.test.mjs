#!/usr/bin/env node
// Admin pages that crashed, or showed nothing or zero, because the page and the data behind it disagreed.
//
//   A. Security Audit   the report gives the page the `summary`, `checks` and `encryption` it draws (the page crashed without them)
//   B. AI Usage         the totals count the last 7 days when the cut-off is a Date (rows hold createdAt as an ISO string)
//   C. Logs             the events list sorts and returns strings even when one row carries a real Date
//   D. Business         "Active subs" ignores passes whose period has ended; the MRR figure counts renewing plans, scaled to a
//                       month, and passes are not in it; provider latency is read from the right field
//   E. Payments         the page reads a current plan (price_paise, duration_days) and an old one (amount_paise, interval), and an
//                       edited price goes back into the field that plan really uses
//   F. wiring           the two pages no longer touch the names they used to trip on
//
// Everything runs against the REAL services and a REAL MongoDB (the sandbox's throwaway server on 127.0.0.1:27018, a random
// database that is dropped at the end), so the query shapes are checked by the server itself.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/admin/admin-pages-data.test.mjs
import { readFileSync } from 'node:fs'
import { suite, dbSetup } from '../billing/_helpers.mjs'

const t = suite('admin-pages-data')
const db = await dbSetup()
const DAY = 86400000
const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString()
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8')

// ---------------------------------------------------------------- A. Security Audit
const { securityAudit } = await import('@/services/security/audit.js')
const KEY = 'RESUME_ENCRYPTION_KEY'
const savedKey = process.env[KEY]
const savedEnv = process.env.NODE_ENV
const restoreEnv = () => {
  if (savedKey === undefined) delete process.env[KEY]; else process.env[KEY] = savedKey
  if (savedEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = savedEnv
}

await t.test('A. the audit report has the summary, the checks and the encryption state the page draws', async () => {
  delete process.env[KEY]
  delete process.env.NODE_ENV
  const a = await securityAudit()
  t.ok(['pass', 'warning', 'fail'].every((k) => Number.isInteger(a.summary?.[k])), 'summary has a whole number of passes, warnings and failures')
  t.ok(Array.isArray(a.checks) && a.checks.length >= 5, 'there is a list of checks')
  t.ok(a.checks.every((c) => c.name && ['PASS', 'WARNING', 'FAIL'].includes(c.status)), 'every check has a name and one of the three statuses')
  t.eq(a.summary.pass + a.summary.warning + a.summary.fail, a.checks.length, 'the three counts add up to the list')
  t.ok(a.checks.filter((c) => c.status !== 'PASS').every((c) => typeof c.fix === 'string' || c.fix === undefined), 'a fix, when given, is text')
  t.eq(a.encryption, { enabled: false, source: 'none' }, 'no key set')
  t.ok(typeof a.generated_at === 'string', 'a generated_at stamp')
  // What the report already held is still there.
  t.ok(Array.isArray(a.findings) && 'admin_bootstrap_enabled' in a && 'admin_roster_count' in a && 'rate_limits_in_effect' in a, 'the earlier fields are kept')
})

await t.test('A. the encryption check follows the key: set passes, unset warns, unset in production fails', async () => {
  const keyCheck = (a) => a.checks.find((c) => c.name === 'Resume encryption key')
  try {
    process.env[KEY] = 'unit-test-value-not-a-real-key'
    let a = await securityAudit()
    t.eq([keyCheck(a).status, a.encryption], ['PASS', { enabled: true, source: 'passphrase' }], 'key set (a passphrase; the key itself is never shown)')
    t.ok(!JSON.stringify(a).includes('unit-test-value-not-a-real-key'), 'and the key never appears in the report')
    delete process.env[KEY]
    process.env.NODE_ENV = 'development'
    a = await securityAudit()
    t.eq(keyCheck(a).status, 'WARNING', 'key missing outside production')
    process.env.NODE_ENV = 'production'
    a = await securityAudit()
    t.eq(keyCheck(a).status, 'FAIL', 'key missing in production')
    t.ok(a.summary.fail >= 1, 'and the failure is counted')
  } finally { restoreEnv() }
})

await t.test('A. a switched-on bootstrap shows as a failing check', async () => {
  const had = process.env.ADMIN_BOOTSTRAP_ENABLED
  try {
    process.env.ADMIN_BOOTSTRAP_ENABLED = 'true'
    const a = await securityAudit()
    const c = a.checks.find((x) => x.name === 'Admin bootstrap is switched off')
    t.eq(c.status, 'FAIL')
    t.ok(c.fix && /ADMIN_BOOTSTRAP_ENABLED/.test(c.fix), 'it says what to remove')
    t.ok(a.findings.some((f) => f.severity === 'high'), 'and the earlier finding is still raised')
  } finally { if (had === undefined) delete process.env.ADMIN_BOOTSTRAP_ENABLED; else process.env.ADMIN_BOOTSTRAP_ENABLED = had }
})

// ---------------------------------------------------------------- B. AI Usage
const { repos } = await import('@/repositories')

await t.test('B. AI Usage totals count the last 7 days, whether the cut-off is a Date or a string', async () => {
  await repos.aiUsage.logCall({ userId: 'u_usage', provider: 'openai', model: 'm1', operation: 'resume_analysis', prompt_chars: 100, response_chars: 50, latency_ms: 800 })
  await repos.aiUsage.logCall({ userId: 'u_usage', provider: 'openai', model: 'm1', operation: 'resume_analysis', prompt_chars: 200, response_chars: 70, latency_ms: 1000, error: 'boom' })
  await db.collection('ai_usage').insertOne({ id: 'old_usage', userId: 'u_usage', provider: 'openai', model: 'm1', operation: 'resume_analysis', prompt_chars: 999, response_chars: 999, latency_ms: 5, error: null, createdAt: iso(-40 * DAY) })
  const stored = await db.collection('ai_usage').findOne({ userId: 'u_usage', error: 'boom' })
  t.eq(typeof stored.createdAt, 'string', 'the premise: createdAt is stored as an ISO string')

  const pick = (rows) => rows.find((r) => r._id.provider === 'openai' && r._id.operation === 'resume_analysis')
  const byDate = pick(await repos.aiUsage.aggregate({ since: new Date(Date.now() - 7 * DAY) }))
  t.eq([byDate.count, byDate.total_prompt_chars, byDate.total_response_chars, byDate.errors, Math.round(byDate.avg_latency)], [2, 300, 120, 1, 900], 'a Date cut-off (what the admin route sends)')
  const byString = pick(await repos.aiUsage.aggregate({ since: iso(-7 * DAY) }))
  t.eq(byString.count, 2, 'an ISO string cut-off')
  const everything = pick(await repos.aiUsage.aggregate({}))
  t.eq(everything.count, 3, 'no cut-off counts every row')
  const mine = await repos.aiUsage.aggregate({ userId: 'someone_else', since: new Date(Date.now() - 7 * DAY) })
  t.eq(mine.length, 0, 'another user has none')
})

// ---------------------------------------------------------------- C. Logs
const { adminService } = await import('@/services/admin/admin.service.js')

await t.test('C. the Logs list sorts newest first and returns strings, even when a row carries a real Date', async () => {
  await db.collection('client_errors').insertMany([
    { message: 'older error', createdAt: iso(-3000) },
    { message: 'newest error, stored as a Date', createdAt: new Date(Date.now() - 1000) },
    { message: 'an error with no time at all' },
  ])
  await db.collection('ai_feedback').insertOne({ feature: 'ats', rating: 'down', note: 'too slow', createdAt: iso(-2000) })
  await db.collection('activity').insertOne({ type: 'resume_uploaded', title: 'Uploaded a resume', createdAt: iso(-4000) })
  const { events } = await adminService.logs({ limit: 10 })
  t.eq(events.map((e) => e.message), ['newest error, stored as a Date', 'ats · down — too slow', 'older error', 'Uploaded a resume', 'an error with no time at all'])
  t.ok(events.slice(0, 4).every((e) => typeof e.createdAt === 'string' && !Number.isNaN(Date.parse(e.createdAt))), 'every dated event has an ISO string')
  t.eq(events[4].createdAt, null, 'an event with no time has none, and goes last')
  t.eq((await adminService.logs({ limit: 2 })).events.length, 2, 'the limit still applies')
})

// ---------------------------------------------------------------- D. Business page
const { computeBusinessIntelligence } = await import('@/services/intelligence/momentum.service.js')

await t.test('D. active subs ignore ended passes; MRR counts renewing plans scaled to a month; passes are not in it', async () => {
  const sub = (id, over) => ({ id, userId: `u_${id}`, provider: 'razorpay', plan_code: 'basic_monthly', created_at: iso(-DAY), updated_at: iso(-DAY), ...over })
  const start = Date.now() - 10 * DAY
  const T0 = new Date(start).toISOString()
  await db.collection('subscriptions').insertMany([
    // renewing, a 30 day period: counts once
    sub('monthly', { status: 'active', kind: 'subscription', amount_paise: 49900, current_start: T0, current_end: new Date(start + 30 * DAY).toISOString() }),
    // renewing, a 365 day period: counts 30/365 of its price
    sub('yearly', { status: 'active', kind: 'subscription', plan_code: 'basic_yearly', amount_paise: 250000, current_start: T0, current_end: new Date(start + 365 * DAY).toISOString() }),
    // renewing, no dates known: counted as it stands
    sub('nodates', { status: 'active', amount_paise: 1000 }),
    // a live pass: an active sub, but one payment, so not MRR
    sub('livepass', { status: 'active', kind: 'one_time', plan_code: 'trial_pass', amount_paise: 19900, current_start: iso(-DAY), current_end: iso(6 * DAY) }),
    // a pass whose week is over but whose status still says active
    sub('endedpass', { status: 'active', kind: 'one_time', plan_code: 'trial_pass', amount_paise: 19900, current_start: iso(-20 * DAY), current_end: iso(-13 * DAY) }),
    // a renewing plan whose paid period has ended
    sub('endedsub', { status: 'active', kind: 'subscription', amount_paise: 49900, current_start: iso(-60 * DAY), current_end: iso(-30 * DAY) }),
    // a live trial: counted as active, no income
    sub('trial', { status: 'trial', kind: 'subscription', amount_paise: 0, current_start: T0, current_end: iso(5 * DAY) }),
    sub('cancelled', { status: 'cancelled', kind: 'subscription', amount_paise: 49900, current_start: T0, current_end: iso(5 * DAY) }),
  ])
  const bi = await computeBusinessIntelligence({ days: 30 })
  t.eq(bi.subscriptions.active, 5, 'monthly, yearly, no-dates, live pass and the live trial')
  const expected = Math.round(49900 + (250000 * 30) / 365 + 1000)
  t.eq(bi.subscriptions.monthly_recurring_paise, expected, 'MRR = monthly + yearly/12.17 + the undated one, without the passes')
  t.ok(expected > 0, 'and it is no longer zero')
})

await t.test('D. provider health reads latency from latency_ms and counts errors', async () => {
  const bi = await computeBusinessIntelligence({ days: 30 })
  const openai = bi.provider_health.find((p) => p._id === 'openai')
  t.eq([openai.total, openai.errors, Math.round(openai.avgLatency)], [2, 1, 900])
  t.eq(bi.provider_usage.find((p) => p._id === 'openai').total, 2)
  t.eq(bi.ai_features.find((f) => f.operation === 'resume_analysis').count, 2)
})

// ---------------------------------------------------------------- E. Payments page helpers
const F = await import('../../app/(dashboard)/admin/payments/plan-fields.js')
const catalog = await import('@/services/entitlements/plan.catalog')
const cat = Object.fromEntries(catalog.SEED_PLANS.map((p) => [p.code, p]))
const LEGACY = {
  intro: { code: 'intro_7d', amount_paise: 2000, interval: 'day', interval_count: 7, active: true },
  monthly: { code: 'monthly', amount_paise: 49900, interval: 'month', interval_count: 1, active: true },
  quarterly: { code: 'quarterly', amount_paise: 119900, interval: 'month', interval_count: 3, active: true },
  annual: { code: 'annual', amount_paise: 359900, interval: 'year', interval_count: 1, active: true },
  enterprise: { code: 'enterprise', amount_paise: 0, interval: 'custom', interval_count: 0, active: true },
}

await t.test('E. a current plan shows its real price and period (it used to show NaN)', async () => {
  t.eq(F.priceAndPeriod(cat.basic_monthly), '₹499 · 30 days')
  t.eq(F.priceAndPeriod(cat.premium_monthly), '₹600 · 30 days')
  t.eq(F.priceAndPeriod(cat.basic_yearly), '₹2,500 · a year')
  t.eq(F.priceAndPeriod(cat.premium_yearly), '₹3,500 · a year')
  t.eq(F.priceAndPeriod(cat.trial_pass), '₹199 · 7 days')
  t.eq(F.priceAndPeriod(cat.free), '₹0 · 2 days of access')
  for (const p of catalog.SEED_PLANS) t.ok(!/NaN|undefined/.test(F.priceAndPeriod(p)), `${p.code} shows no NaN`)
})

await t.test('E. an old-style plan still shows correctly', async () => {
  t.eq(F.priceAndPeriod(LEGACY.intro), '₹20 · 7 days')
  t.eq(F.priceAndPeriod(LEGACY.monthly), '₹499 · 1 month')
  t.eq(F.priceAndPeriod(LEGACY.quarterly), '₹1,199 · 3 months')
  t.eq(F.priceAndPeriod(LEGACY.annual), '₹3,599 · 1 year')
  t.eq(F.priceAndPeriod(LEGACY.enterprise), '₹0')
})

await t.test('E. "Cheapest" is the cheapest paid plan, and a dash when none costs anything', async () => {
  t.eq(F.cheapestPaidLabel(catalog.SEED_PLANS), '₹199')
  t.eq(F.cheapestPaidLabel(Object.values(LEGACY)), '₹20')
  t.eq(F.cheapestPaidLabel([...catalog.SEED_PLANS, ...Object.values(LEGACY)]), '₹20')
  t.eq(F.cheapestPaidLabel([cat.free]), '—')
  t.eq(F.cheapestPaidLabel([]), '—')
  t.eq(F.cheapestPaidLabel(undefined), '—')
})

await t.test('E. an edited price goes back into the field the plan really uses', async () => {
  t.eq([F.priceKeyOf(cat.basic_monthly), F.priceKeyOf(cat.free), F.priceKeyOf(LEGACY.monthly), F.priceKeyOf({})], ['price_paise', 'price_paise', 'amount_paise', 'price_paise'])
  for (const p of [cat.basic_monthly, cat.free, LEGACY.monthly]) {
    const edited = { ...p, [F.priceKeyOf(p)]: 12300 }
    t.eq(F.paiseOf(edited), 12300, `${p.code} edited`)
    t.eq(Object.keys(edited).filter((k) => k === 'amount_paise' || k === 'price_paise').length, 1, `${p.code} keeps a single price field`)
  }
  t.eq([F.usesLegacyInterval(cat.basic_monthly), F.usesLegacyInterval(cat.free), F.usesLegacyInterval(LEGACY.quarterly)], [false, false, true])
  const fresh = F.newPlanTemplate(5)
  t.eq([fresh.price_paise, fresh.duration_days, fresh.order, fresh.display_order, fresh.active, 'amount_paise' in fresh], [0, 30, 6, 6, true, false])
  t.eq(F.priceAndPeriod(fresh), '₹0 · 30 days')
})

// ---------------------------------------------------------------- F. wiring
await t.test('F. the Payments and Security Audit pages no longer touch the names they tripped on', async () => {
  const pay = read('app/(dashboard)/admin/payments/page.jsx')
  t.ok(!/p\.amount_paise|editing\.amount_paise|p\.interval/.test(pay), 'Payments reads prices and periods through the helpers')
  t.ok(/from '\.\/plan-fields'/.test(pay), 'and imports them')
  const sec = read('app/(dashboard)/admin/security-audit/page.jsx')
  t.ok(!/data\.summary\.|data\.checks\.map/.test(sec), 'Security Audit does not dereference summary or checks unguarded')
  t.ok(/could not be loaded/.test(sec) && /Try again/.test(sec), 'and says so when the report cannot be loaded')
})

await t.done()
