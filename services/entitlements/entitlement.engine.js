// Central Entitlement Engine — every premium check MUST route through here.
// Zero business code should touch subscription plans directly.
import { getPlanByCode, planFeatureLimit, planIsPremium, UNLIMITED } from './plan.registry.js'
import { FEATURE_BY_CODE, isKnownFeature, AI_FAIR_USAGE_CODE, featureResetPeriod, featureCategory } from './feature.registry.js'
import { usageService } from '@/services/usage/usage.service'
import { repos } from '@/repositories'
import { entitlementError, ERR } from './errors.js'
import { eventBus } from '@/services/events/event.bus'

function subscriptionEndMs(sub) {
  const end = sub?.current_end || sub?.ends_at || null
  if (!end) return Infinity
  const t = Date.parse(end)
  return Number.isFinite(t) ? t : Infinity
}

async function _getActiveSubscription(userId) {
  if (!userId) return null
  // Repo has activeForUser(); fall back to findByUser for older repo variants.
  try {
    if (typeof repos.subscription.activeForUser === 'function') {
      const s = await repos.subscription.activeForUser(userId)
      if (s && subscriptionEndMs(s) > Date.now()) return s
    }
  } catch {}
  const rows = await repos.subscription.findByUser(userId, { limit: 10 })
  if (!rows?.length) return null
  const now = Date.now()
  return rows.find(s => ['active', 'trial'].includes(s.status) && subscriptionEndMs(s) > now) || null
}

async function _getEffectivePlan(userId) {
  const sub = await _getActiveSubscription(userId)
  const code = sub?.plan_code || 'free'
  const plan = await getPlanByCode(code) || await getPlanByCode('free')
  return { plan, subscription: sub }
}

function buildDecision({ ok, code, message, status, extra = {}, plan, correlationId }) {
  return { ok, code, message, status, plan: plan?.code || null, correlation_id: correlationId, upgrade_url: '/pricing', ...extra }
}

function newCorrelationId() { return 'ent_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4) }

export const entitlementEngine = {
  async getSubscription(userId) { return _getActiveSubscription(userId) },

  async getEffectivePlan(userId) { return _getEffectivePlan(userId) },

  async isPremium(userId) {
    const { plan } = await _getEffectivePlan(userId)
    return planIsPremium(plan)
  },

  async hasFeature(userId, featureCode) {
    if (!isKnownFeature(featureCode)) return false
    const { plan } = await _getEffectivePlan(userId)
    const limit = planFeatureLimit(plan, featureCode)
    return limit === UNLIMITED || limit > 0
  },

  async getFeatureLimits(userId) {
    const { plan } = await _getEffectivePlan(userId)
    const out = {}
    if (!plan) return out
    const codes = plan.entitlements ? Object.keys(plan.entitlements) : Object.keys(plan.features || {})
    for (const c of codes) out[c] = planFeatureLimit(plan, c)
    return out
  },

  async getRemainingQuota(userId, featureCode) {
    const { plan } = await _getEffectivePlan(userId)
    const limit = planFeatureLimit(plan, featureCode)
    const reset = featureResetPeriod(featureCode)
    if (limit === UNLIMITED) return { remaining: UNLIMITED, limit: UNLIMITED, used: 0, unlimited: true, reset }
    if (limit === 0)         return { remaining: 0,          limit: 0,          used: 0, unlimited: false, reset, disabled: true }
    const used = await usageService.getCount(userId, featureCode, reset)
    return { remaining: Math.max(0, limit - used), limit, used, unlimited: false, reset }
  },

  async remainingUsage(userId) {
    const { plan } = await _getEffectivePlan(userId)
    if (!plan) return {}
    const codes = plan.entitlements ? Object.keys(plan.entitlements) : Object.keys(plan.features || {})
    const out = {}
    for (const c of codes) out[c] = await this.getRemainingQuota(userId, c)
    // Also expose fair-usage counter for transparency.
    if (plan.fair_usage_monthly) {
      const used = await usageService.getCount(userId, AI_FAIR_USAGE_CODE, 'monthly')
      out[AI_FAIR_USAGE_CODE] = { used, limit: plan.fair_usage_monthly, remaining: Math.max(0, plan.fair_usage_monthly - used), unlimited: false, reset: 'monthly' }
    }
    return out
  },

  // Guard used by feature-gate middleware BEFORE the work runs.
  async canUseFeature(userId, featureCode) {
    const correlation_id = newCorrelationId()
    if (!userId) return buildDecision({ ok: false, ...ERR.UNAUTHORIZED, correlationId: correlation_id })
    if (!isKnownFeature(featureCode)) return buildDecision({ ok: false, ...ERR.UNKNOWN_FEATURE, correlationId: correlation_id })

    const { plan, subscription } = await _getEffectivePlan(userId)
    if (!plan) return buildDecision({ ok: false, ...ERR.PLAN_REQUIRED, correlationId: correlation_id })

    if (subscription && subscriptionEndMs(subscription) < Date.now()) {
      return buildDecision({ ok: false, ...ERR.SUBSCRIPTION_EXPIRED, plan, correlationId: correlation_id })
    }

    const limit = planFeatureLimit(plan, featureCode)
    if (limit === 0) return buildDecision({ ok: false, ...ERR.FEATURE_DISABLED, plan, correlationId: correlation_id })

    // Fair-usage for AI-category features (both unlimited and quota'd).
    const isAi = featureCategory(featureCode) === 'ai'
    if (isAi && plan.fair_usage_monthly) {
      const used = await usageService.getCount(userId, AI_FAIR_USAGE_CODE, 'monthly')
      if (used >= plan.fair_usage_monthly) return buildDecision({ ok: false, ...ERR.FAIR_USAGE_EXCEEDED, plan, correlationId: correlation_id, extra: { fair_usage: { used, limit: plan.fair_usage_monthly } } })
    }

    if (limit === UNLIMITED) {
      return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { unlimited: true } })
    }

    const used = await usageService.getCount(userId, featureCode, featureResetPeriod(featureCode))
    if (used >= limit) return buildDecision({ ok: false, ...ERR.QUOTA_EXCEEDED, plan, correlationId: correlation_id, extra: { remaining: 0, limit, used } })

    return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { remaining: limit - used, limit, used } })
  },

  // Called AFTER the work succeeds to record consumption.
  async consumeUsage(userId, featureCode, meta = {}) {
    if (!isKnownFeature(featureCode)) return { ok: false, reason: 'UNKNOWN_FEATURE' }
    const reset = featureResetPeriod(featureCode)
    const count = await usageService.increment(userId, featureCode, { reset, meta })
    // Bump AI fair-usage for every AI-category call except the fair-usage sentinel itself.
    if (featureCategory(featureCode) === 'ai' && featureCode !== AI_FAIR_USAGE_CODE) {
      await usageService.increment(userId, AI_FAIR_USAGE_CODE, { reset: 'monthly', meta: { via: featureCode, ...meta } })
    }
    // Fire-and-forget audit record
    eventBus.emit('quota.consumed', { userId, feature: featureCode, count, meta }).catch(() => {})
    return { ok: true, count }
  },

  // Full snapshot used by /api/entitlements/me and admin dashboards.
  async snapshot(userId) {
    const { plan, subscription } = await _getEffectivePlan(userId)
    const usage = await this.remainingUsage(userId)
    return {
      user_id: userId,
      plan: plan ? { code: plan.code, name: plan.name, price_paise: plan.price_paise, currency: plan.currency, duration_days: plan.duration_days, priority: plan.priority, fair_usage_monthly: plan.fair_usage_monthly } : null,
      subscription: subscription ? { id: subscription.id, status: subscription.status, plan_code: subscription.plan_code, starts_at: subscription.starts_at, ends_at: subscription.current_end || subscription.ends_at, provider: subscription.provider || 'mock' } : null,
      is_premium: planIsPremium(plan),
      features: usage,
    }
  },
}

export { ERR }
