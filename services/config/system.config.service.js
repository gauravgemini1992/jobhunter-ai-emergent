// System Configuration Service — the ONE place for operational values.
// Backed by the `system_config` Mongo collection so the admin dashboard can
// edit any of these at runtime without a deploy.
import { getDb } from '@/repositories/mongo/mongo.client.js'

const COLLECTION = 'system_config'

// Well-known keys used across the codebase. Add here before referencing anywhere
// else so admin UI can render them consistently.
export const CONFIG_KEYS = {
  PLAN_PRICING_EDITABLE:      'plan_pricing_editable',
  QUOTA_LIMITS_EDITABLE:      'quota_limits_editable',
  AI_USAGE_MONTHLY_CAP:       'ai_usage_monthly_cap',
  REFERRAL_REWARD_PAISE:      'referral_reward_paise',
  COUPON_MAX_STACK:           'coupon_max_stack',
  MAINTENANCE_MODE:           'maintenance_mode',
  FEATURE_FLAGS:              'feature_flags',
  PLATFORM_MAX_UPLOAD_MB:     'platform_max_upload_mb',
  API_RATE_LIMIT_PER_MIN:     'api_rate_limit_per_min',
  PAYMENT_PROVIDER:           'payment_provider',
  TRIAL_DURATION_DAYS:        'trial_duration_days',
  ENTITLEMENTS_AUTO_SEED:     'entitlements_auto_seed',
  ADMIN_EDITABLE_FEATURES:    'admin_editable_features',
}

const DEFAULTS = {
  [CONFIG_KEYS.PLAN_PRICING_EDITABLE]:  true,
  [CONFIG_KEYS.QUOTA_LIMITS_EDITABLE]:  true,
  [CONFIG_KEYS.AI_USAGE_MONTHLY_CAP]:   500,
  [CONFIG_KEYS.REFERRAL_REWARD_PAISE]:  10000,
  [CONFIG_KEYS.COUPON_MAX_STACK]:       1,
  [CONFIG_KEYS.MAINTENANCE_MODE]:       false,
  [CONFIG_KEYS.FEATURE_FLAGS]:          {},
  [CONFIG_KEYS.PLATFORM_MAX_UPLOAD_MB]: 5,
  [CONFIG_KEYS.API_RATE_LIMIT_PER_MIN]: 120,
  [CONFIG_KEYS.PAYMENT_PROVIDER]:       'mock',
  [CONFIG_KEYS.TRIAL_DURATION_DAYS]:    7,
  [CONFIG_KEYS.ENTITLEMENTS_AUTO_SEED]: true,
  [CONFIG_KEYS.ADMIN_EDITABLE_FEATURES]:true,
}

async function col() { return (await getDb()).collection(COLLECTION) }

export const systemConfigService = {
  async get(key, fallback = undefined) {
    try {
      const row = await (await col()).findOne({ key })
      if (row && row.value !== undefined) return row.value
    } catch {}
    if (fallback !== undefined) return fallback
    if (DEFAULTS[key] !== undefined) return DEFAULTS[key]
    return null
  },
  async set(key, value, { by = 'system', note } = {}) {
    const now = new Date().toISOString()
    await (await col()).updateOne(
      { key },
      { $set: { key, value, updatedAt: now, updatedBy: by, note: note || null }, $setOnInsert: { createdAt: now } },
      { upsert: true }
    )
    return { key, value, updatedAt: now }
  },
  async list() {
    try {
      const rows = await (await col()).find({}).project({ _id: 0 }).toArray()
      // Merge with defaults so admins always see every knob.
      const map = Object.fromEntries(rows.map(r => [r.key, r]))
      return Object.keys(DEFAULTS).map(k => map[k] || { key: k, value: DEFAULTS[k], _default: true })
    } catch {
      return Object.keys(DEFAULTS).map(k => ({ key: k, value: DEFAULTS[k], _default: true }))
    }
  },
  async ensureDefaults() {
    let inserted = 0
    for (const [key, value] of Object.entries(DEFAULTS)) {
      try {
        const c = await col()
        const existing = await c.findOne({ key })
        if (!existing) { await c.insertOne({ key, value, createdAt: new Date().toISOString(), _default: true }); inserted++ }
      } catch {}
    }
    return { inserted }
  },
}
