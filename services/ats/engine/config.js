// v3.1.3 — Configuration-driven scoring model.
// Weights are stored in system_config so admins can rebalance the engine
// without a deploy. Bump ENGINE_VERSION when defaults change.
import { systemConfigService } from '@/services/config/system.config.service'

export const DEFAULT_WEIGHTS = {
  keyword_match:          0.15,
  skill_match:            0.14,
  responsibilities_match: 0.06, // new in Phase 5 -- was entirely absent as a dimension before
  experience_match:       0.13,
  seniority_alignment:    0.05, // new in Phase 5 -- promoted out of being a buried Experience sub-signal
  education_match:        0.05,
  formatting:             0.07,
  grammar:                0.06,
  readability:            0.04,
  action_verbs:           0.05,
  completeness:           0.05,
  achievements:           0.07,
  role_relevance:         0.05,
  industry_relevance:     0.04,
  recruiter_readiness:    0.04,
}

const CONFIG_KEY = 'ats_engine_weights'

// Cached so we don't hit Mongo on every analyze() call.
let _cache = null
let _cacheAt = 0
const TTL_MS = 30_000

export async function getWeights() {
  if (_cache && Date.now() - _cacheAt < TTL_MS) return _cache
  try {
    const stored = await systemConfigService.get(CONFIG_KEY)
    _cache = stored && typeof stored === 'object' ? { ...DEFAULT_WEIGHTS, ...stored } : { ...DEFAULT_WEIGHTS }
  } catch { _cache = { ...DEFAULT_WEIGHTS } }
  _cacheAt = Date.now()
  return _cache
}

export async function setWeights(patch, { by = 'admin' } = {}) {
  // Validate: every value is a non-negative finite number and every key is known.
  const errors = []
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in DEFAULT_WEIGHTS)) errors.push(`unknown weight key: ${k}`)
    else if (!Number.isFinite(v) || v < 0) errors.push(`invalid weight for ${k}: ${v}`)
  }
  if (errors.length) { const e = new Error(errors.join('; ')); e.code = 'INVALID_WEIGHTS'; throw e }
  const merged = { ...DEFAULT_WEIGHTS, ...patch }
  await systemConfigService.set(CONFIG_KEY, merged, { by, note: 'ats_engine_weights updated' })
  _cache = merged; _cacheAt = Date.now()
  return merged
}

export async function resetWeights({ by = 'admin' } = {}) {
  await systemConfigService.set(CONFIG_KEY, { ...DEFAULT_WEIGHTS }, { by, note: 'ats_engine_weights reset to defaults' })
  _cache = { ...DEFAULT_WEIGHTS }; _cacheAt = Date.now()
  return _cache
}

export function clearCache() { _cache = null; _cacheAt = 0 }
