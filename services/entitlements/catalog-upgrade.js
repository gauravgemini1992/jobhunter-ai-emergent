// The explicit, reviewable way to move a database onto the current plan catalog and feature registry.
//
// The app never upgrades stored plans by itself: when it starts it only inserts plans and features that are missing
// (bootstrap.js, insertOnly), so a deploy cannot change what anybody's plan allows. An operator runs this instead, either through
// POST /api/admin/entitlements/upgrade-plans or `node scripts/billing/upgrade-plans.mjs`:
//
//   previewCatalogUpgrade()   read-only. Per plan: insert / upgrade / current, what would change, and whether the stored Razorpay
//                             plan id would be dropped (it is when the price or period changes: Razorpay plans are immutable).
//   upgradeCatalog({dryRun})  the preview, or the real thing: seedPlans() + seedFeatureRegistry(), which are versioned and
//                             idempotent (a second run changes nothing; an admin edit made after an upgrade survives).
//
// Changing a price later is the same procedure: edit plan.catalog.js, bump PLAN_CATALOG_VERSION, run this.
import { repos } from '@/repositories'
import {
  SEED_PLANS, DEPRECATED_PLAN_CODES, PLAN_CATALOG_VERSION, applyCatalogToStored, seedPlans,
} from './plan.registry.js'
import { FEATURES, FEATURE_REGISTRY_VERSION, seedFeatureRegistry } from './feature.registry.js'

const FIELDS = ['name', 'description', 'price_paise', 'currency', 'duration_days', 'access_days', 'access_window_from', 'trial', 'renewable', 'display_order', 'priority', 'fair_usage_monthly']
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export async function previewCatalogUpgrade({ force = false } = {}) {
  const now = new Date().toISOString()
  const plans = []
  for (const wanted of SEED_PLANS) {
    const stored = await repos.pricing.findByCode(wanted.code)
    if (!stored) { plans.push({ code: wanted.code, action: 'insert', stored_catalog_version: null, price_paise: { from: null, to: wanted.price_paise }, changes: ['new plan'], razorpay_plan_id_dropped: false }); continue }
    const due = force || (stored.catalog_version || 0) < PLAN_CATALOG_VERSION
    if (!due) { plans.push({ code: wanted.code, action: 'current', stored_catalog_version: stored.catalog_version, changes: [], razorpay_plan_id_dropped: false }); continue }
    const { doc, razorpayCleared } = applyCatalogToStored(stored, wanted, now)
    const changes = FIELDS.filter((k) => !same(stored[k], doc[k]))
    for (const [code, v] of Object.entries(doc.entitlements || {})) if (!same(stored.entitlements?.[code], v)) changes.push(`entitlements.${code}`)
    plans.push({ code: wanted.code, action: 'upgrade', stored_catalog_version: stored.catalog_version || 0, price_paise: { from: stored.price_paise ?? null, to: doc.price_paise }, changes, razorpay_plan_id_dropped: razorpayCleared })
  }
  const deprecated = []
  for (const code of DEPRECATED_PLAN_CODES) {
    const stored = await repos.pricing.findByCode(code)
    if (stored && stored.active !== false) deprecated.push(code)
  }
  const col = await repos.featureRegistry.col()
  const rows = await col.find({}, { projection: { code: 1, registry_version: 1 } }).toArray()
  const byCode = new Map(rows.map((r) => [r.code, r]))
  const toApply = FEATURES.filter((f) => force || !byCode.has(f.code) || (byCode.get(f.code).registry_version || 0) < FEATURE_REGISTRY_VERSION).length
  return {
    catalog_version: PLAN_CATALOG_VERSION,
    plans,
    deprecated,
    features: { registry_version: FEATURE_REGISTRY_VERSION, stored_rows: rows.length, to_apply: toApply },
  }
}

export async function upgradeCatalog({ dryRun = true, force = false, actor = null } = {}) {
  const preview = await previewCatalogUpgrade({ force })
  if (dryRun) return { dry_run: true, applied: false, ...preview }
  const plans = await seedPlans({ force })
  const features = await seedFeatureRegistry({ force })
  return { dry_run: false, applied: true, actor, catalog_version: PLAN_CATALOG_VERSION, before: preview, plans, features, at: new Date().toISOString() }
}
