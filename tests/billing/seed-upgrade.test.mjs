// seedPlans(): inserting the catalog, the versioned upgrade of stored plans, and what an upgrade must never touch.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/seed-upgrade.test.mjs
import { suite, dbSetup } from './_helpers.mjs'

const t = suite('seed-upgrade')
const db = await dbSetup()
const registry = await import('@/services/entitlements/plan.registry')
const featureRegistry = await import('@/services/entitlements/feature.registry')
const catalog = await import('@/services/entitlements/plan.catalog')
const plans = db.collection('pricing_plans')
const byCode = async (code) => { const d = await plans.findOne({ code }); if (d) delete d._id; return d }
const V = catalog.PLAN_CATALOG_VERSION
// Basic Monthly's interview allowances, read from the catalog (the approved numbers are pinned in catalog.test.mjs).
const BASIC = catalog.planLimits(catalog.catalogPlan('basic_monthly'))

// What a database that predates this change looks like: no catalog_version, old limits, the old fair-usage numbers.
async function oldPlan(code, patch = {}) {
  const p = catalog.catalogPlan(code)
  await plans.deleteOne({ code })
  await plans.insertOne({
    ...JSON.parse(JSON.stringify(p)), fair_usage_monthly: 200, seeded: true, createdAt: '2026-09-01T00:00:00.000Z',
    entitlements: Object.fromEntries(Object.entries(p.entitlements).filter(([k]) => !['text_interviews', 'voice_interviews'].includes(k)).map(([k, v]) => [k, { ...v, quota: v.unlimited ? -1 : 20 }])),
    ...patch,
  })
}

await t.test('a fresh database gets every catalog plan, stamped with the catalog version', async () => {
  const r = await registry.seedPlans()
  t.eq([r.inserted, r.total], [6, 6])
  for (const p of catalog.SEED_PLANS) {
    const d = await byCode(p.code)
    t.eq(d.catalog_version, V, `${p.code} version`)
    t.eq([d.price_paise, d.fair_usage_monthly, d.duration_days], [p.price_paise, p.fair_usage_monthly, p.duration_days], p.code)
    t.eq(d.entitlements.voice_interviews.quota, p.entitlements.voice_interviews.quota, `${p.code} voice`)
  }
})

await t.test('running it again changes nothing', async () => {
  const before = await plans.find({}).project({ _id: 0 }).sort({ code: 1 }).toArray()
  const r = await registry.seedPlans()
  t.eq([r.inserted, r.upgraded, r.updated], [0, 0, 0])
  const after = await plans.find({}).project({ _id: 0 }).sort({ code: 1 }).toArray()
  t.eq(after, before, 'documents are byte-for-byte the same')
})

await t.test('an older stored plan is upgraded once: limits and fair-usage number come from the catalog', async () => {
  await oldPlan('basic_monthly', { razorpay_plan_id: 'plan_KEEPME', active: true, visible: true })
  const r = await registry.seedPlans()
  t.eq(r.upgraded, 1)
  const d = await byCode('basic_monthly')
  t.eq(d.fair_usage_monthly, 150)
  t.eq([d.entitlements.text_interviews.quota, d.entitlements.voice_interviews.quota], [BASIC.textInterviews, BASIC.voiceInterviews])
  t.eq(d.entitlements.resume_analysis.unlimited, true, 'paid AI features are now "unlimited within the pool"')
  t.eq(d.catalog_version, V)
  t.eq(d.createdAt, '2026-09-01T00:00:00.000Z', 'createdAt is not rewritten')
})

await t.test('an upgrade keeps razorpay_plan_id when the price and period are unchanged, and keeps active / visible', async () => {
  await oldPlan('premium_monthly', { razorpay_plan_id: 'plan_PREMIUM_OK', razorpay_plan_synced_at: '2026-10-01T00:00:00.000Z', active: true, visible: false })
  await registry.seedPlans()
  const d = await byCode('premium_monthly')
  t.eq(d.razorpay_plan_id, 'plan_PREMIUM_OK')
  t.eq(d.visible, false, 'a plan an admin hid stays hidden')
  t.eq(d.active, true)
  await oldPlan('basic_yearly', { active: false })
  await registry.seedPlans()
  t.eq((await byCode('basic_yearly')).active, false, 'a plan an admin switched off stays off')
  await plans.updateOne({ code: 'basic_yearly' }, { $set: { active: true } })
})

await t.test('a changed price clears razorpay_plan_id (Razorpay plans are immutable) and remembers the old id', async () => {
  await oldPlan('basic_monthly', { price_paise: 19900, razorpay_plan_id: 'plan_OLD_199', razorpay_plan_synced_at: '2026-10-01T00:00:00.000Z' })
  const r = await registry.seedPlans()
  t.eq(r.razorpay_ids_cleared, 1)
  const d = await byCode('basic_monthly')
  t.eq(d.price_paise, catalog.catalogPlan('basic_monthly').price_paise)
  t.eq(d.razorpay_plan_id ?? null, null, 'a stale id must never be able to charge the old amount')
  t.eq(d.previous_razorpay_plan_ids, ['plan_OLD_199'])
})

await t.test('a changed billing period also clears razorpay_plan_id', async () => {
  await oldPlan('premium_yearly', { duration_days: 360, razorpay_plan_id: 'plan_OLD_360' })
  await registry.seedPlans()
  const d = await byCode('premium_yearly')
  t.eq([d.duration_days, d.razorpay_plan_id ?? null], [365, null])
})

await t.test('after an upgrade, later admin edits survive further seeds', async () => {
  await plans.updateOne({ code: 'trial_pass' }, { $set: { description: 'Edited by an admin' } })
  await registry.seedPlans()
  t.eq((await byCode('trial_pass')).description, 'Edited by an admin')
})

await t.test('a plan stored with a NEWER catalog version is never downgraded', async () => {
  await plans.updateOne({ code: 'free' }, { $set: { catalog_version: V + 5, fair_usage_monthly: 31 } })
  await registry.seedPlans()
  t.eq((await byCode('free')).fair_usage_monthly, 31)
  await plans.updateOne({ code: 'free' }, { $set: { catalog_version: V, fair_usage_monthly: catalog.catalogPlan('free').fair_usage_monthly } })
})

await t.test('entitlement keys the catalog does not know are preserved on upgrade', async () => {
  await oldPlan('trial_pass')
  const d0 = await byCode('trial_pass')
  d0.entitlements.custom_admin_feature = { enabled: true, quota: 7, unlimited: false, priority: 'standard', fair_usage: false }
  await plans.updateOne({ code: 'trial_pass' }, { $set: { entitlements: d0.entitlements } })
  await registry.seedPlans()
  const d = await byCode('trial_pass')
  t.eq(d.entitlements.custom_admin_feature.quota, 7)
  t.eq(d.entitlements.text_interviews.quota, 2)
})

await t.test('legacy plan codes are switched off, never deleted, and a custom plan is left alone', async () => {
  await plans.insertOne({ code: 'monthly', name: 'Pro Monthly', amount_paise: 49900, active: true, visible: true, razorpay_plan_id: 'plan_LEGACY' })
  await plans.insertOne({ code: 'custom_partner', name: 'Partner deal', price_paise: 100, active: true, visible: true })
  const r = await registry.seedPlans()
  t.ok(r.deprecated >= 1)
  const legacy = await byCode('monthly')
  t.eq([legacy.active, legacy.visible, legacy.deprecated, legacy.razorpay_plan_id], [false, false, true, 'plan_LEGACY'])
  t.eq((await byCode('custom_partner')).active, true)
  const again = await registry.seedPlans()
  t.eq(again.deprecated, 0, 'idempotent')
})

await t.test('force re-applies the catalog now, still keeping active / visible / an unchanged razorpay_plan_id', async () => {
  await plans.updateOne({ code: 'premium_monthly' }, { $set: { fair_usage_monthly: 999, visible: false, razorpay_plan_id: 'plan_FORCE_KEEP' } })
  const r = await registry.seedPlans({ force: true })
  t.ok(r.upgraded >= 1)
  const d = await byCode('premium_monthly')
  t.eq([d.fair_usage_monthly, d.visible, d.razorpay_plan_id], [400, false, 'plan_FORCE_KEEP'])
  await plans.updateOne({ code: 'premium_monthly' }, { $set: { visible: true } })
})

await t.test('the visible, active list holds the catalog plans in display order and no legacy plan', async () => {
  const codes = (await registry.getActivePlans()).map((p) => p.code)
  t.eq(codes.filter((c) => catalog.SEED_PLANS.some((p) => p.code === c)), ['free', 'trial_pass', 'basic_monthly', 'premium_monthly', 'basic_yearly', 'premium_yearly'])
  t.ok(!codes.includes('monthly') && !codes.includes('annual'), 'legacy plans are not offered')
})

await t.test('getPlanByCode fills in catalog features a not-yet-upgraded stored plan lacks (safe if auto-seed is off)', async () => {
  await oldPlan('basic_monthly')
  const p = await registry.getPlanByCode('basic_monthly')
  t.eq([p.entitlements.text_interviews.quota, p.entitlements.voice_interviews.quota], [BASIC.textInterviews, BASIC.voiceInterviews], 'text and voice interviews available even before the upgrade runs')
  t.eq(p.fair_usage_monthly, 200, 'stored numbers are not rewritten by a read')
  t.eq(registry.planFeatureLimit(p, 'text_interviews'), 5)
})

await t.test('the feature registry re-applies a changed definition once (resume_analysis moved to the AI category)', async () => {
  const col = db.collection('feature_registry')
  await col.deleteMany({})
  await col.insertOne({ ...featureRegistry.FEATURE_BY_CODE.resume_analysis, category: 'resume', id: 'old', registry_version: undefined })
  const r = await featureRegistry.seedFeatureRegistry()
  t.ok(r.updated >= 1 && r.inserted >= 15)
  t.eq((await col.findOne({ code: 'resume_analysis' })).category, 'ai')
  t.ok(await col.findOne({ code: 'voice_interviews' }))
  const r2 = await featureRegistry.seedFeatureRegistry()
  t.eq([r2.inserted, r2.updated], [0, 0])
})

async function seedAll() { await registry.seedPlans({ force: true }); await featureRegistry.seedFeatureRegistry({ force: true }) }

await t.test('insertOnly (what the app does when it starts): missing rows are inserted, stored plans and features keep their numbers', async () => {
  const col = db.collection('feature_registry')
  await seedAll()
  await oldPlan('basic_monthly')
  await plans.deleteOne({ code: 'trial_pass' })
  await col.updateOne({ code: 'resume_analysis' }, { $set: { category: 'resume', registry_version: 1 } })
  await col.deleteOne({ code: 'voice_interviews' })
  const r = await registry.seedPlans({ insertOnly: true })
  t.eq([r.upgraded, r.inserted], [0, 1], 'the missing plan is inserted, the old one is not upgraded')
  const d = await byCode('basic_monthly')
  t.eq([d.fair_usage_monthly, d.catalog_version], [200, undefined], 'numbers untouched')
  t.ok(d.entitlements.text_interviews && d.entitlements.voice_interviews, 'features the plan lacks altogether are still backfilled')
  const fr = await featureRegistry.seedFeatureRegistry({ insertOnly: true })
  t.eq(fr.inserted, 1, 'the missing feature row is inserted')
  t.eq((await col.findOne({ code: 'resume_analysis' })).category, 'resume', 'an old feature row is not re-applied')
  const up = await registry.seedPlans()
  t.eq(up.upgraded, 1, 'the deliberate upgrade (no insertOnly) still applies the catalog')
  t.eq((await byCode('basic_monthly')).fair_usage_monthly, 150)
})

await t.test('bootstrapEntitlements() at app start never upgrades a stored plan; an explicit force does', async () => {
  const col = db.collection('feature_registry')
  await oldPlan('premium_monthly')
  await col.updateOne({ code: 'ats_analysis' }, { $set: { category: 'resume', registry_version: 1 } })
  const saved = process.env.ENTITLEMENTS_AUTO_SEED
  process.env.ENTITLEMENTS_AUTO_SEED = '1'
  try {
    const { bootstrapEntitlements } = await import('@/services/entitlements/bootstrap')
    const boot = await bootstrapEntitlements()
    t.eq(boot.ok, true)
    t.eq(boot.plans.upgraded, 0, 'start-up upgrades nothing')
    t.eq((await byCode('premium_monthly')).fair_usage_monthly, 200, 'premium keeps its stored pool')
    t.eq((await col.findOne({ code: 'ats_analysis' })).category, 'resume')
    const forced = await bootstrapEntitlements({ force: true })
    t.ok(forced.plans.upgraded >= 1, 'force applies the catalog')
    t.eq((await byCode('premium_monthly')).fair_usage_monthly, 400)
    t.eq((await col.findOne({ code: 'ats_analysis' })).category, 'ai')
  } finally { if (saved === undefined) delete process.env.ENTITLEMENTS_AUTO_SEED; else process.env.ENTITLEMENTS_AUTO_SEED = saved }
})

await t.done()
