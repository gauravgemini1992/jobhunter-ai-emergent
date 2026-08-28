// v3.1.6 — Interview Intelligence Platform CONFIG.
// EVERY value is overridable at runtime via systemConfigService (`interview_*` keys).
// Adding a new question category or a new evaluation criterion here — with a
// sensible default weight — is the ONLY change needed to expand the platform.
// No hardcoded values leak into the engine, service, or route layer.
import { systemConfigService } from '@/services/config/system.config.service'

// ---- Question categories (extensible; add here + weights below) ----
export const QUESTION_CATEGORIES = [
  'technical', 'hr', 'behavioral', 'leadership',
  'domain', 'scenario', 'system_design', 'problem_solving',
  'communication', 'role_specific', 'follow_up',
]

// ---- Difficulty tiers (mapped to weight multipliers in readiness scoring) ----
export const DIFFICULTY_LEVELS = ['beginner', 'intermediate', 'advanced']
export const DIFFICULTY_MULTIPLIER = { beginner: 0.8, intermediate: 1.0, advanced: 1.2 }

// ---- Session states ----
export const SESSION_STATES = ['created', 'in_progress', 'paused', 'completed', 'abandoned']

// ---- Deterministic evaluation rubric criteria ----
// EACH rubric returns { value, evidence, matched, rationale } from rubrics.js.
// LLM never assigns scores — only writes narrative coaching on top.
export const RUBRIC_CRITERIA = [
  'star_method', 'communication', 'technical_accuracy', 'completeness',
  'confidence', 'structure', 'business_impact', 'leadership', 'problem_solving',
]

export const DEFAULT_RUBRIC_WEIGHTS = {
  star_method:        0.15,
  communication:      0.12,
  technical_accuracy: 0.14,
  completeness:       0.12,
  confidence:         0.08,
  structure:          0.10,
  business_impact:    0.10,
  leadership:         0.09,
  problem_solving:    0.10,
}

// ---- Readiness composite (Overall = weighted sub-scores) ----
export const READINESS_DIMENSIONS = ['technical', 'behavioral', 'leadership', 'communication', 'domain']

export const DEFAULT_READINESS_WEIGHTS = {
  technical:     0.28,
  behavioral:    0.22,
  leadership:    0.15,
  communication: 0.18,
  domain:        0.17,
}

// ---- Prep plan — critical/high/medium/low priority thresholds ----
export const PRIORITY_THRESHOLDS = { critical: 45, high: 60, medium: 75 } // <threshold => at least that priority

// ---- Priority prep hours by difficulty ----
export const DEFAULT_PREP_HOURS = { beginner: 4, intermediate: 8, advanced: 14 }

// ---- Runtime config accessor (Mongo-backed with defaults) ----
async function _cfg(key, def) {
  const v = await systemConfigService.get(key, null)
  return v && typeof v === 'object' ? { ...def, ...v } : (v ?? def)
}

export const interviewConfig = {
  async categories() { return _cfg('interview_categories', QUESTION_CATEGORIES) },
  async difficulties() { return _cfg('interview_difficulties', DIFFICULTY_LEVELS) },
  async rubricWeights() { return _cfg('interview_rubric_weights', DEFAULT_RUBRIC_WEIGHTS) },
  async readinessWeights() { return _cfg('interview_readiness_weights', DEFAULT_READINESS_WEIGHTS) },
  async priorityThresholds() { return _cfg('interview_priority_thresholds', PRIORITY_THRESHOLDS) },
  async prepHours() { return _cfg('interview_prep_hours', DEFAULT_PREP_HOURS) },
  async difficultyMultipliers() { return _cfg('interview_difficulty_multipliers', DIFFICULTY_MULTIPLIER) },
  async snapshot() {
    const [categories, difficulties, rubricWeights, readinessWeights, priorityThresholds, prepHours, difficultyMultipliers] = await Promise.all([
      this.categories(), this.difficulties(), this.rubricWeights(), this.readinessWeights(),
      this.priorityThresholds(), this.prepHours(), this.difficultyMultipliers(),
    ])
    return {
      version: 'v3.1.6',
      categories, difficulties, rubric_weights: rubricWeights, readiness_weights: readinessWeights,
      priority_thresholds: priorityThresholds, prep_hours: prepHours, difficulty_multipliers: difficultyMultipliers,
      rubric_criteria: RUBRIC_CRITERIA, readiness_dimensions: READINESS_DIMENSIONS, session_states: SESSION_STATES,
    }
  },
}
