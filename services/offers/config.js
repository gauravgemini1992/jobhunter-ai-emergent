// v3.1.8 — Offer Intelligence & Negotiation Platform CONFIG.
// Adding a new status / dimension / weight / template is a config-only
// change. All numeric scoring is deterministic; LLM handles narrative only.
import { systemConfigService } from '@/services/config/system.config.service'

// ---- Offer states ----
export const OFFER_STATUSES = ['received', 'reviewing', 'negotiating', 'accepted', 'declined', 'withdrawn', 'expired']
export const OFFER_STATUS_LABELS = {
  received: 'Received', reviewing: 'Reviewing', negotiating: 'Negotiating',
  accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn', expired: 'Expired',
}

// ---- Enumerations ----
export const EMPLOYMENT_TYPES = ['full_time', 'contract', 'part_time', 'intern', 'consultant']
export const WORK_MODELS     = ['onsite', 'hybrid', 'remote']
export const COMP_COMPONENTS = ['base', 'bonus', 'variable', 'equity_annualized', 'joining_bonus', 'retention_bonus']

// ---- Comparison dimensions & default weights ----
export const COMPARISON_DIMENSIONS = [
  'compensation', 'career_growth', 'learning_opportunity', 'work_life_balance',
  'role_alignment', 'skill_growth', 'commute_location', 'remote_flexibility',
]

export const DEFAULT_COMPARISON_WEIGHTS = {
  compensation:          0.25,
  career_growth:         0.14,
  learning_opportunity:  0.12,
  work_life_balance:     0.10,
  role_alignment:        0.15,
  skill_growth:          0.10,
  commute_location:      0.06,
  remote_flexibility:    0.08,
}

// ---- Readiness dimensions & default weights (Offer Fit Score) ----
export const READINESS_DIMENSIONS = [
  'offer_fit', 'career_fit', 'financial_fit', 'growth_potential', 'skill_alignment', 'long_term_value',
]

export const DEFAULT_READINESS_WEIGHTS = {
  offer_fit:         0.18,
  career_fit:        0.18,
  financial_fit:     0.22,
  growth_potential:  0.14,
  skill_alignment:   0.14,
  long_term_value:   0.14,
}

// ---- Negotiation template categories ----
export const NEGOTIATION_TEMPLATES = [
  'base_salary_bump',
  'signing_bonus',
  'equity_refresh',
  'joining_bonus',
  'retention_bonus',
  'benefits_expansion',
  'work_model_flexibility',
  'title_upgrade',
  'joining_date_flexibility',
]

// ---- Financial fit thresholds (target vs. offer) ----
export const DEFAULT_FINANCIAL_THRESHOLDS = {
  target_hit_pct:   1.00,   // matching target = 100 fit
  stretch_pct:      1.10,   // 10% above target = full score
  min_acceptable:   0.85,   // below 85% target = flagged
  critical_lo:      0.70,   // <70% target => critical flag
}

// ---- Currency conversion (config-driven; defaults to 1 == identity) ----
export const DEFAULT_FX_RATES = { INR: 1, USD: 83, EUR: 90, GBP: 105, SGD: 62, AED: 22 }

// ---- Runtime accessor ----
async function _cfg(key, def) {
  const v = await systemConfigService.get(key, null)
  if (v == null) return def
  if (Array.isArray(def)) return Array.isArray(v) ? v : def
  if (typeof def === 'object') return typeof v === 'object' ? { ...def, ...v } : def
  return v
}

export const offerConfig = {
  async statuses() { return _cfg('offer_statuses', OFFER_STATUSES) },
  async comparisonDimensions() { return _cfg('offer_comparison_dimensions', COMPARISON_DIMENSIONS) },
  async comparisonWeights() { return _cfg('offer_comparison_weights', DEFAULT_COMPARISON_WEIGHTS) },
  async readinessWeights() { return _cfg('offer_readiness_weights', DEFAULT_READINESS_WEIGHTS) },
  async negotiationTemplates() { return _cfg('offer_negotiation_templates', NEGOTIATION_TEMPLATES) },
  async financialThresholds() { return _cfg('offer_financial_thresholds', DEFAULT_FINANCIAL_THRESHOLDS) },
  async fxRates() { return _cfg('offer_fx_rates', DEFAULT_FX_RATES) },
  async snapshot() {
    const [statuses, comparisonDimensions, comparisonWeights, readinessWeights, negotiationTemplates, financialThresholds, fxRates] = await Promise.all([
      this.statuses(), this.comparisonDimensions(), this.comparisonWeights(), this.readinessWeights(), this.negotiationTemplates(), this.financialThresholds(), this.fxRates(),
    ])
    return {
      version: 'v3.1.8',
      statuses, status_labels: OFFER_STATUS_LABELS,
      employment_types: EMPLOYMENT_TYPES, work_models: WORK_MODELS,
      comp_components: COMP_COMPONENTS,
      comparison_dimensions: comparisonDimensions, comparison_weights: comparisonWeights,
      readiness_dimensions: READINESS_DIMENSIONS, readiness_weights: readinessWeights,
      negotiation_templates: negotiationTemplates,
      financial_thresholds: financialThresholds,
      fx_rates: fxRates,
    }
  },
}

// Utility used by every scoring routine.
export const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(n)))
