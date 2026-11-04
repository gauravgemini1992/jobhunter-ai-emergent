// Plan Registry — the stored side of the plan catalog.
//
// WHAT the plans are (prices, periods, monthly allowances) is written ONCE, in plan.catalog.js. This file only
//   * stores them in the `pricing_plans` collection (seedPlans), including the versioned upgrade of plans that were stored
//     under an older catalog, and
//   * looks them up (getPlanByCode, getActivePlans, planFeatureLimit).
//
// Every plan.entitlements[featureCode] is an object with the full shape:
//   { enabled, quota, unlimited, priority, fair_usage }
// so downstream code never needs to guess.
import { repos } from '@/repositories'
import {
  UNLIMITED, SEED_PLANS, DEPRECATED_PLAN_CODES, PLAN_CATALOG_VERSION, catalogPlan,
} from './plan.catalog.js'

// Re-exported so existing callers keep working: `import { SEED_PLANS, UNLIMITED } from './plan.registry'`.
export { UNLIMITED, SEED_PLANS, DEPRECATED_PLAN_CODES, PLAN_CATALOG_VERSION }

// The top-level fields the catalog owns. A catalog upgrade rewrites these; it never touches anything else on the stored
// plan (razorpay_* ids, active, visible, createdAt, coupons, notes an admin added, ...).
const CATALOG_FIELDS = ['name', 'description', 'price_paise', 'currency', 'duration_days', 'access_days', 'trial', 'renewable', 'display_order', 'priority', 'fair_usage_monthly']

// Written only by an explicit upgrade (or when a plan is first inserted), never backfilled when the app starts: they switch the Free
// plan's two-day window on (see free-window.js), and that must be a deliberate step.
const NEVER_BACKFILLED = new Set(['access_days', 'access_window_from'])

// Razorpay plans are immutable: an id made for 19,900 paise can never charge 20,000. So when the price, currency or period of
// a plan changes, the stored razorpay_plan_id is stale and must go. A new Razorpay plan is then made lazily, on the first
// checkout (services/payments/providers/razorpay/sync-plans.js: ensureRazorpayPlan).
function razorpayShapeChanged(existing, wanted) {
  return (existing.price_paise ?? null) !== (wanted.price_paise ?? null)
    || (existing.duration_days ?? null) !== (wanted.duration_days ?? null)
    || (existing.currency || 'INR') !== (wanted.currency || 'INR')
}

// Applies the catalog definition `wanted` onto a stored plan document. Pure: returns the new document and whether a stale
// Razorpay id was dropped.
export function applyCatalogToStored(existing, wanted, nowIso) {
  const doc = { ...existing }
  for (const k of CATALOG_FIELDS) doc[k] = wanted[k]
  // The Free plan's window (free-window.js): `access_days` comes from the catalog; the window is stamped to start the moment it is first
  // switched on, and keeps that date through every later upgrade (a re-applied catalog must not give everybody a new two days).
  doc.access_days = wanted.access_days ?? null
  doc.access_window_from = doc.access_days > 0 ? (existing.access_window_from || nowIso) : null
  // Catalog features overwrite; features the catalog does not know (added by an admin) are kept.
  doc.entitlements = { ...(existing.entitlements || {}), ...wanted.entitlements }
  if (doc.active === undefined) doc.active = wanted.active
  if (doc.visible === undefined) doc.visible = wanted.visible
  let razorpayCleared = false
  if (existing.razorpay_plan_id && razorpayShapeChanged(existing, wanted)) {
    doc.previous_razorpay_plan_ids = [...(existing.previous_razorpay_plan_ids || []), existing.razorpay_plan_id]
    doc.razorpay_plan_id = null
    doc.razorpay_plan_synced_at = null
    doc.razorpay_plan_amount_paise = null
    doc.razorpay_plan_period = null
    razorpayCleared = true
  }
  doc.catalog_version = PLAN_CATALOG_VERSION
  doc.catalog_applied_at = nowIso
  return { doc, razorpayCleared }
}

// -------------------- Idempotent seed --------------------
// * a catalog plan that is not stored yet is inserted;
// * a stored plan with an older (or no) catalog_version is upgraded ONCE to the catalog (see applyCatalogToStored) and
//   stamped, so admin edits made after the upgrade survive every later seed;
// * `force` re-applies the catalog now whatever the stored version;
// * `insertOnly` skips that versioned upgrade: plans that are missing are still inserted and missing fields still backfilled,
//   but a stored plan keeps its numbers. The app uses it when it starts (bootstrap.js), so putting new code on the server never
//   changes what anyone's plan allows. The upgrade is a deliberate step (catalog-upgrade.js, scripts/billing/upgrade-plans.mjs);
// * anything else is left alone except for backfilling fields and features that are missing altogether;
// * legacy plan codes are switched off, never deleted, so old subscriptions keep resolving.
export async function seedPlans({ force = false, insertOnly = false } = {}) {
  const now = new Date().toISOString()
  let inserted = 0, updated = 0, upgraded = 0, skipped = 0, deprecated = 0, razorpay_ids_cleared = 0
  for (const p of SEED_PLANS) {
    const existing = await repos.pricing.findByCode(p.code)
    if (!existing) {
      await repos.pricing.upsert({ ...p, access_days: p.access_days ?? null, access_window_from: p.access_days > 0 ? now : null, seeded: true, seeded_at: now, catalog_version: PLAN_CATALOG_VERSION, catalog_applied_at: now })
      inserted++
    } else if (force || (!insertOnly && (existing.catalog_version || 0) < PLAN_CATALOG_VERSION)) {
      const { doc, razorpayCleared } = applyCatalogToStored(existing, p, now)
      await repos.pricing.upsert(doc)
      upgraded++
      if (razorpayCleared) {
        razorpay_ids_cleared++
        console.warn(`[billing] plan ${p.code}: price or period changed, stored Razorpay plan id dropped (a new one is made on the next checkout)`)
      }
    } else {
      // Preserve admin edits — only backfill missing top-level fields and missing entitlements.
      const patch = {}
      for (const k of Object.keys(p)) if (existing[k] === undefined && !NEVER_BACKFILLED.has(k)) patch[k] = p[k]
      // Backfill any entitlement rows the admin hasn't customised yet.
      if (existing.entitlements && p.entitlements) {
        const mergedEnt = { ...p.entitlements, ...existing.entitlements }
        let missing = false
        for (const [code, val] of Object.entries(p.entitlements)) if (!existing.entitlements[code]) { mergedEnt[code] = val; missing = true }
        if (missing) patch.entitlements = mergedEnt
      } else if (!existing.entitlements) {
        patch.entitlements = p.entitlements
      }
      if (Object.keys(patch).length) { await repos.pricing.upsert({ ...existing, ...patch }); updated++ }
      else skipped++
    }
  }
  // Deactivate deprecated plans without deleting them (keeps historical subs intact).
  for (const code of DEPRECATED_PLAN_CODES) {
    const existing = await repos.pricing.findByCode(code)
    if (existing && existing.active !== false) {
      await repos.pricing.upsert({ ...existing, active: false, visible: false, deprecated: true, deprecated_at: now })
      deprecated++
    }
  }
  return { inserted, updated, upgraded, skipped, deprecated, razorpay_ids_cleared, total: SEED_PLANS.length, catalog_version: PLAN_CATALOG_VERSION }
}

// -------------------- Lookups --------------------
// A stored plan that predates a catalog feature (the database has not been upgraded yet, for example because
// ENTITLEMENTS_AUTO_SEED=0) would read that feature as "not included". Fill the gap from the catalog's plan of the same
// code, so a missing upgrade can never lock people out of a feature the plan promises. Reads only; nothing is written.
function withCatalogDefaults(plan) {
  if (!plan || !plan.entitlements) return plan
  const cat = catalogPlan(plan.code)
  if (!cat) return plan
  let ents = null
  for (const [code, value] of Object.entries(cat.entitlements)) {
    if (!plan.entitlements[code]) { ents = ents || { ...plan.entitlements }; ents[code] = value }
  }
  return ents ? { ...plan, entitlements: ents } : plan
}

export async function getActivePlans() {
  const all = await repos.pricing.listAll()
  return all.filter(p => p.active !== false && p.visible !== false).map(withCatalogDefaults).sort((a, b) => (a.display_order || a.order || 0) - (b.display_order || b.order || 0))
}

export async function getPlanByCode(code) {
  const fromDb = await repos.pricing.findByCode(code)
  if (fromDb) return withCatalogDefaults(fromDb)
  // No stored copy at all: the catalog IS the plan, so it is current by definition (see planOnCurrentCatalog).
  const fromCatalog = catalogPlan(code)
  return fromCatalog ? { ...fromCatalog, catalog_version: PLAN_CATALOG_VERSION, from_catalog: true } : null
}

// True when the plan a person is on carries the numbers of the CURRENT catalog (PLAN_CATALOG_VERSION). A stored plan that has not been
// through the explicit catalog upgrade reports an older number (or none). The tools that had no plan check before catalog version 4
// (see services/gating/route-policy.js) only enforce a plan that is current: the upgrade is the single switch, so putting that code
// on the server changes nothing for anybody until the plans themselves change.
export function planOnCurrentCatalog(plan) {
  return Number(plan?.catalog_version) >= PLAN_CATALOG_VERSION
}

// Helper: numeric limit for a feature on a plan (-1 unlimited, 0 disabled).
export function planFeatureLimit(plan, featureCode) {
  if (!plan) return 0
  // Preferred: new entitlements shape
  const e = plan.entitlements?.[featureCode]
  if (e) {
    if (!e.enabled) return 0
    return e.unlimited ? UNLIMITED : (Number.isFinite(e.quota) ? e.quota : 0)
  }
  // Fallback for legacy plans with a flat `features` map.
  if (plan.features && typeof plan.features[featureCode] === 'number') return plan.features[featureCode]
  return 0
}

export function planIsPremium(plan) { return !!plan && plan.code !== 'free' && plan.active !== false }
