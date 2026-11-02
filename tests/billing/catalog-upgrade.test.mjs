// The explicit upgrade path for production (ENTITLEMENTS_AUTO_SEED=0): a dry run that says what would change, and an apply that
// does it, once. The admin route and scripts/billing/upgrade-plans.mjs are thin wrappers over these two functions.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/catalog-upgrade.test.mjs
import { suite, dbSetup } from './_helpers.mjs'
import { execFileSync } from 'node:child_process'

const t = suite('catalog-upgrade')
const db = await dbSetup()
const { previewCatalogUpgrade, upgradeCatalog } = await import('@/services/entitlements/catalog-upgrade')
const catalog = await import('@/services/entitlements/plan.catalog')
const plans = db.collection('pricing_plans')
const features = db.collection('feature_registry')
const V = catalog.PLAN_CATALOG_VERSION
const BASIC = catalog.catalogPlan('basic_monthly').price_paise // whatever the catalog charges today; the stored price in these tests is an OLD one (19900)
const byCode = async (code) => { const d = await plans.findOne({ code }); if (d) delete d._id; return d }
const asOld = async (code, patch = {}) => {
  const p = catalog.catalogPlan(code)
  await plans.deleteOne({ code })
  await plans.insertOne({ ...JSON.parse(JSON.stringify(p)), catalog_version: undefined, seeded: true, createdAt: '2026-09-01T00:00:00.000Z', ...patch })
}

await t.test('the environment really has automatic seeding switched off (this is the case being tested)', async () => {
  t.eq(process.env.ENTITLEMENTS_AUTO_SEED, '0')
})

await t.test('on an empty database the preview lists every plan as an insert and writes nothing', async () => {
  const p = await previewCatalogUpgrade()
  t.eq([p.catalog_version, p.plans.length, p.plans.every((x) => x.action === 'insert')], [V, 6, true])
  const dry = await upgradeCatalog({ dryRun: true })
  t.eq([dry.dry_run, dry.applied], [true, false])
  t.eq(await plans.countDocuments({}), 0)
})

await t.test('the preview says what an upgrade changes, and which Razorpay plan ids it will drop', async () => {
  // basic_monthly: old price, with a Razorpay plan id made for it. premium_monthly: same price, with an id (must be kept).
  await asOld('basic_monthly', { price_paise: 19900, razorpay_plan_id: 'plan_OLD_BASIC', razorpay_plan_amount_paise: 19900, razorpay_plan_period: 'monthly', active: true })
  await asOld('premium_monthly', { razorpay_plan_id: 'plan_KEEP_PREMIUM', razorpay_plan_amount_paise: catalog.catalogPlan('premium_monthly').price_paise, razorpay_plan_period: 'monthly' })
  const p = await previewCatalogUpgrade()
  const basic = p.plans.find((x) => x.code === 'basic_monthly')
  const premium = p.plans.find((x) => x.code === 'premium_monthly')
  t.eq([basic.action, basic.razorpay_plan_id_dropped, basic.price_paise], ['upgrade', true, { from: 19900, to: BASIC }])
  t.eq([premium.action, premium.razorpay_plan_id_dropped], ['upgrade', false])
  t.ok(basic.changes.includes('price_paise'), 'lists the changed field')
  t.eq(p.plans.filter((x) => x.action === 'insert').length, 4, 'the rest are not stored yet')
  t.eq((await byCode('basic_monthly')).price_paise, 19900, 'a preview changes nothing')
})

await t.test('apply upgrades once, drops only the stale Razorpay id, keeps the rest, and a second apply does nothing', async () => {
  await plans.updateOne({ code: 'premium_monthly' }, { $set: { visible: false } }) // an admin's own choice
  const r = await upgradeCatalog({ dryRun: false, actor: 'admin_1' })
  t.eq([r.applied, r.plans.inserted, r.plans.upgraded, r.plans.razorpay_ids_cleared], [true, 4, 2, 1])
  const basic = await byCode('basic_monthly')
  const premium = await byCode('premium_monthly')
  t.eq([basic.price_paise, basic.razorpay_plan_id, basic.catalog_version], [BASIC, null, V])
  t.eq(basic.previous_razorpay_plan_ids, ['plan_OLD_BASIC'])
  t.eq([premium.razorpay_plan_id, premium.visible, premium.catalog_version], ['plan_KEEP_PREMIUM', false, V])
  const again = await upgradeCatalog({ dryRun: false, actor: 'admin_1' })
  t.eq([again.plans.inserted, again.plans.upgraded, again.plans.razorpay_ids_cleared], [0, 0, 0])
  const p = await previewCatalogUpgrade()
  t.ok(p.plans.every((x) => x.action === 'current'), 'nothing left to do')
})

await t.test('an admin edit made after the upgrade survives later runs; "force" is the only way to re-apply', async () => {
  await plans.updateOne({ code: 'basic_monthly' }, { $set: { price_paise: BASIC + 1000 } })
  await upgradeCatalog({ dryRun: false })
  t.eq((await byCode('basic_monthly')).price_paise, BASIC + 1000)
  const f = await upgradeCatalog({ dryRun: false, force: true })
  t.eq(f.plans.upgraded, 6)
  t.eq((await byCode('basic_monthly')).price_paise, BASIC)
})

await t.test('legacy plan codes are switched off, never deleted', async () => {
  await plans.insertOne({ code: 'monthly', name: 'Monthly (old)', price_paise: 49900, active: true, visible: true })
  const p = await previewCatalogUpgrade()
  t.eq(p.deprecated, ['monthly'])
  const before = await plans.countDocuments({})
  await upgradeCatalog({ dryRun: false })
  const old = await byCode('monthly')
  t.eq([old.active, old.visible, await plans.countDocuments({})], [false, false, before])
  t.eq((await previewCatalogUpgrade()).deprecated, [])
})

await t.test('the feature registry is part of the upgrade: old rows are re-applied once', async () => {
  await features.deleteMany({})
  await features.insertOne({ code: 'resume_analysis', label: 'Resume Analysis', category: 'resume', registry_version: undefined })
  const p = await previewCatalogUpgrade()
  t.eq([p.features.stored_rows, p.features.to_apply > 0], [1, true])
  const r = await upgradeCatalog({ dryRun: false })
  t.ok(r.features.inserted > 0 || r.features.updated > 0)
  const row = await features.findOne({ code: 'resume_analysis' })
  t.eq(row.category, 'ai', 'back on the AI pool')
  t.eq((await previewCatalogUpgrade()).features.to_apply, 0)
})

await t.test('the operator script prints the dry run by default and refuses to touch a database it was not pointed at', async () => {
  const out = execFileSync('node', ['--import', './scripts/lib/register-at-alias.mjs', 'scripts/billing/upgrade-plans.mjs'], { env: { ...process.env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  t.ok(/dry run/i.test(out) && /catalog version/i.test(out), out.slice(0, 300))
  t.ok(!/applied: true/i.test(out), 'nothing applied without --apply')
  let refused = false
  try { execFileSync('node', ['--import', './scripts/lib/register-at-alias.mjs', 'scripts/billing/upgrade-plans.mjs'], { env: { ...process.env, MONGO_URL: '', DB_NAME: '' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch { refused = true }
  t.ok(refused, 'no MONGO_URL: it stops instead of guessing')
})

await t.done()
