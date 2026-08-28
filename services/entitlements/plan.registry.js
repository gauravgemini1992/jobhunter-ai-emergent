// Plan Registry — 6 production plans. Data-only; NO business logic here.
// User-approved v3.1.1a pricing (INR):
//   FREE            ₹0       —
//   TRIAL PASS      ₹20      7 days,   no renewal
//   BASIC MONTHLY   ₹200     30 days
//   PREMIUM MONTHLY ₹400     30 days
//   BASIC YEARLY    ₹1800    365 days
//   PREMIUM YEARLY  ₹2500    365 days
//
// Every plan.entitlements[featureCode] is an object with the full shape:
//   { enabled, quota, unlimited, priority, fair_usage }
// so downstream code never needs to guess.
import { repos } from '@/repositories'
import { FEATURES, AI_FAIR_USAGE_CODE } from './feature.registry.js'

export const UNLIMITED = -1 // sentinel — rendered as "Unlimited" everywhere

function ent(enabled, quota, { priority = 'standard', fair_usage = false } = {}) {
  const unlimited = quota === UNLIMITED
  return { enabled: !!enabled && (unlimited || quota > 0), quota: unlimited ? UNLIMITED : quota, unlimited, priority, fair_usage }
}

const _off = () => ent(false, 0)
const _on = (q, opts) => ent(true, q, opts)
const _unl = (opts) => ent(true, UNLIMITED, opts)

// -------------------- SEED --------------------
export const SEED_PLANS = [
  {
    code: 'free', name: 'Free', description: 'Get started with core tools at no cost.',
    price_paise: 0, currency: 'INR', duration_days: null, trial: false, renewable: false,
    display_order: 1, visible: true, active: true, priority: 0,
    fair_usage_monthly: 30,
    entitlements: {
      resume_analysis:         _on(3),
      ats_analysis:            _on(3),
      resume_rewrite:          _on(3,  { fair_usage: true }),
      cover_letter_generation: _off(),
      interview_preparation:   _off(),
      linkedin_analysis:       _off(),
      career_coach:            _off(),
      skill_gap_analysis:      _off(),
      job_search:              _on(5),
      resume_builder:          _unl(),
      job_tracker:             _unl(),
      pdf_export:              _on(2),
      analytics_dashboard:     _unl(),
      future_ai_features:      _off(),
    },
  },
  {
    code: 'trial_pass', name: 'Trial Pass', description: '7 days of paid-tier access to try the platform.',
    price_paise: 2000, currency: 'INR', duration_days: 7, trial: true, renewable: false,
    display_order: 2, visible: true, active: true, priority: 1,
    fair_usage_monthly: 60,
    entitlements: {
      resume_analysis:         _on(5),
      ats_analysis:            _on(5),
      resume_rewrite:          _on(5,  { fair_usage: true }),
      cover_letter_generation: _on(5,  { fair_usage: true }),
      interview_preparation:   _on(5,  { fair_usage: true }),
      linkedin_analysis:       _off(),
      career_coach:            _off(),
      skill_gap_analysis:      _on(2,  { fair_usage: true }),
      job_search:              _on(20),
      resume_builder:          _unl(),
      job_tracker:             _unl(),
      pdf_export:              _on(5),
      analytics_dashboard:     _unl(),
      future_ai_features:      _off(),
    },
  },
  {
    code: 'basic_monthly', name: 'Basic Monthly', description: 'Everyday tools for active job seekers.',
    price_paise: 20000, currency: 'INR', duration_days: 30, trial: false, renewable: true,
    display_order: 3, visible: true, active: true, priority: 2,
    fair_usage_monthly: 200,
    entitlements: {
      resume_analysis:         _on(20),
      ats_analysis:            _on(20),
      resume_rewrite:          _on(20, { fair_usage: true }),
      cover_letter_generation: _on(20, { fair_usage: true }),
      interview_preparation:   _on(20, { fair_usage: true }),
      linkedin_analysis:       _on(20, { fair_usage: true }),
      career_coach:            _off(),
      skill_gap_analysis:      _on(20, { fair_usage: true }),
      job_search:              _on(200),
      resume_builder:          _unl(),
      job_tracker:             _unl(),
      pdf_export:              _on(50),
      analytics_dashboard:     _unl(),
      future_ai_features:      _off(),
    },
  },
  {
    code: 'premium_monthly', name: 'Premium Monthly', description: 'Unlimited access to every premium feature.',
    price_paise: 40000, currency: 'INR', duration_days: 30, trial: false, renewable: true,
    display_order: 4, visible: true, active: true, priority: 3,
    fair_usage_monthly: 500,
    entitlements: {
      resume_analysis:         _unl({ priority: 'high' }),
      ats_analysis:            _unl({ priority: 'high' }),
      resume_rewrite:          _unl({ priority: 'high', fair_usage: true }),
      cover_letter_generation: _unl({ priority: 'high', fair_usage: true }),
      interview_preparation:   _unl({ priority: 'high', fair_usage: true }),
      linkedin_analysis:       _unl({ priority: 'high', fair_usage: true }),
      career_coach:            _unl({ priority: 'high', fair_usage: true }),
      skill_gap_analysis:      _unl({ priority: 'high', fair_usage: true }),
      job_search:              _unl({ priority: 'high' }),
      resume_builder:          _unl({ priority: 'high' }),
      job_tracker:             _unl({ priority: 'high' }),
      pdf_export:              _unl({ priority: 'high' }),
      analytics_dashboard:     _unl({ priority: 'high' }),
      future_ai_features:      _unl({ priority: 'high', fair_usage: true }),
    },
  },
  {
    code: 'basic_yearly', name: 'Basic Yearly', description: 'Basic tier billed annually.',
    price_paise: 180000, currency: 'INR', duration_days: 365, trial: false, renewable: true,
    display_order: 5, visible: true, active: true, priority: 2,
    fair_usage_monthly: 200,
    entitlements: {
      resume_analysis:         _on(20),
      ats_analysis:            _on(20),
      resume_rewrite:          _on(20, { fair_usage: true }),
      cover_letter_generation: _on(20, { fair_usage: true }),
      interview_preparation:   _on(20, { fair_usage: true }),
      linkedin_analysis:       _on(20, { fair_usage: true }),
      career_coach:            _off(),
      skill_gap_analysis:      _on(20, { fair_usage: true }),
      job_search:              _on(200),
      resume_builder:          _unl(),
      job_tracker:             _unl(),
      pdf_export:              _on(50),
      analytics_dashboard:     _unl(),
      future_ai_features:      _off(),
    },
  },
  {
    code: 'premium_yearly', name: 'Premium Yearly', description: 'Premium tier billed annually — best value.',
    price_paise: 250000, currency: 'INR', duration_days: 365, trial: false, renewable: true,
    display_order: 6, visible: true, active: true, priority: 3,
    fair_usage_monthly: 500,
    entitlements: {
      resume_analysis:         _unl({ priority: 'high' }),
      ats_analysis:            _unl({ priority: 'high' }),
      resume_rewrite:          _unl({ priority: 'high', fair_usage: true }),
      cover_letter_generation: _unl({ priority: 'high', fair_usage: true }),
      interview_preparation:   _unl({ priority: 'high', fair_usage: true }),
      linkedin_analysis:       _unl({ priority: 'high', fair_usage: true }),
      career_coach:            _unl({ priority: 'high', fair_usage: true }),
      skill_gap_analysis:      _unl({ priority: 'high', fair_usage: true }),
      job_search:              _unl({ priority: 'high' }),
      resume_builder:          _unl({ priority: 'high' }),
      job_tracker:             _unl({ priority: 'high' }),
      pdf_export:              _unl({ priority: 'high' }),
      analytics_dashboard:     _unl({ priority: 'high' }),
      future_ai_features:      _unl({ priority: 'high', fair_usage: true }),
    },
  },
]

// Legacy plan codes that used to be seeded by pricing.service. Deprecated in v3.1.1a
// but preserved with active=false so ongoing subscriptions keep resolving.
export const DEPRECATED_PLAN_CODES = ['intro_7d', 'monthly', 'quarterly', 'annual', 'enterprise']

// -------------------- Idempotent seed --------------------
export async function seedPlans({ force = false } = {}) {
  const now = new Date().toISOString()
  let inserted = 0, updated = 0, skipped = 0, deprecated = 0
  for (const p of SEED_PLANS) {
    const existing = await repos.pricing.findByCode(p.code)
    if (!existing) {
      await repos.pricing.upsert({ ...p, seeded: true, seeded_at: now })
      inserted++
    } else if (force) {
      await repos.pricing.upsert({ ...existing, ...p, seeded: true, seeded_at: now })
      updated++
    } else {
      // Preserve admin edits — only backfill missing top-level fields and missing entitlements.
      const patch = {}
      for (const k of Object.keys(p)) if (existing[k] === undefined) patch[k] = p[k]
      // Backfill any entitlement rows the admin hasn't customised yet.
      if (existing.entitlements && p.entitlements) {
        const mergedEnt = { ...p.entitlements, ...existing.entitlements }
        for (const [code, val] of Object.entries(p.entitlements)) if (!existing.entitlements[code]) mergedEnt[code] = val
        patch.entitlements = mergedEnt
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
  return { inserted, updated, skipped, deprecated, total: SEED_PLANS.length }
}

// -------------------- Lookups --------------------
export async function getActivePlans() {
  const all = await repos.pricing.listAll()
  return all.filter(p => p.active !== false && p.visible !== false).sort((a, b) => (a.display_order || a.order || 0) - (b.display_order || b.order || 0))
}

export async function getPlanByCode(code) {
  const fromDb = await repos.pricing.findByCode(code)
  if (fromDb) return fromDb
  return SEED_PLANS.find(p => p.code === code) || null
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
