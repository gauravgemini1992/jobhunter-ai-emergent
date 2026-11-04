// Central Entitlement Engine — every premium check MUST route through here.
// Zero business code should touch subscription plans directly.
//
// Interviews are special: they cost real money per use, so they have their own monthly allowances (text_interviews,
// voice_interviews) that never draw from the shared AI pool, they are taken atomically (reserveUsage), and a voice or video
// interview can also be paid for with an extra-voice-interview credit: the plan's allowance goes first, then a credit.
import { getPlanByCode, planFeatureLimit, planIsPremium, planOnCurrentCatalog, UNLIMITED } from './plan.registry.js'
import { isKnownFeature, AI_FAIR_USAGE_CODE, featureResetPeriod, featureCategory, FEATURE_BY_CODE } from './feature.registry.js'
import { usageService } from '@/services/usage/usage.service'
import { repos } from '@/repositories'
import { ERR, INTERVIEW_QUOTA_MESSAGES, notIncludedMessage, freeWindowQuotaMessage } from './errors.js'
import { eventBus } from '@/services/events/event.bus'
import { voiceCredits } from './voice-credits.service.js'
import { incrementWithin, decrementSlot, nextResetIso } from './atomic-usage.js'
import { VOICE_PACK, formatInr } from './plan.catalog.js'
import { freeWindowRule, freeWindowState, planInWindow, windowSummary, accountOpenedAt, KEEPS_AFTER_WINDOW } from './free-window.js'

// `voice_interviews` is the one counter for BOTH video and voice-only interviews (the name is kept so stored plans, counters and credits stay valid).
export const VOICE_FEATURE = 'voice_interviews'
export const TEXT_INTERVIEW_FEATURE = 'text_interviews'
// Features taken one-at-a-time with a hard, atomic limit instead of the check-then-count used for AI actions.
const HARD_CAPPED = new Set([VOICE_FEATURE, TEXT_INTERVIEW_FEATURE])

function subscriptionEndMs(sub) {
  const end = sub?.current_end || sub?.ends_at || null
  if (!end) return Infinity
  const t = Date.parse(end)
  return Number.isFinite(t) ? t : Infinity
}

// "Cancel renewal" asks Razorpay to stop at the end of the paid cycle. Whatever the status says by then, the person has paid
// until current_end, so they keep the plan until that moment (and only if we really know when it is).
function paidUntilCycleEnd(sub, now) {
  if (!sub || sub.status !== 'cancelled' || sub.cancel_at_cycle_end !== true) return false
  const end = subscriptionEndMs(sub)
  return Number.isFinite(end) && end > now
}

// The plan in force. A person can hold two live rows at once (a Trial Pass, then a paid plan bought before the pass ended), and
// "newest row wins" would keep them on the pass while they pay for Basic. So the better plan wins, and the later end breaks a tie.
async function _getActiveSubscription(userId) {
  if (!userId) return null
  const rows = await repos.subscription.findByUser(userId, { limit: 25, sort: { updated_at: -1, created_at: -1 } })
  if (!rows?.length) return null
  const now = Date.now()
  const live = rows.filter((s) => (['active', 'trial'].includes(s.status) || paidUntilCycleEnd(s, now)) && subscriptionEndMs(s) > now)
  if (live.length <= 1) return live[0] || null
  const ranked = await Promise.all(live.map(async (s) => ({ s, rank: (await getPlanByCode(s.plan_code))?.priority ?? 0, end: subscriptionEndMs(s) })))
  ranked.sort((a, b) => (b.rank - a.rank) || (a.end === b.end ? 0 : b.end > a.end ? 1 : -1))
  return ranked[0].s
}

async function _getEffectivePlan(userId) {
  const sub = await _getActiveSubscription(userId)
  const code = sub?.plan_code || 'free'
  let plan = await getPlanByCode(code) || await getPlanByCode('free')
  // Free is two days of the tools from sign-up, then the tools lock (free-window.js). It applies only when the stored Free plan carries
  // the rule, i.e. once the catalog upgrade has switched it on; until then Free behaves exactly as it did.
  if (plan?.code === 'free' && freeWindowRule(plan)) plan = planInWindow(plan, freeWindowState(plan, await accountOpenedAt(userId)))
  return { plan, subscription: sub }
}

// The counters of a person on Free during (or after) their window live in a bucket of their own; everybody else counts per calendar month.
const resetFor = (plan, featureCode) => plan?.window?.bucket || featureResetPeriod(featureCode)
const poolReset = (plan) => plan?.window?.bucket || 'monthly'
// While a Free account's two days are running, "used up" is not "this month's allowance": nothing starts again, so the message says so.
const windowQuotaMessage = (plan, label) => (plan?.window?.open ? freeWindowQuotaMessage(label, plan.window.days) : null)

function buildDecision({ ok, code, message, status, extra = {}, plan, correlationId }) {
  return { ok, code, message, status, plan: plan?.code || null, correlation_id: correlationId, upgrade_url: '/pricing', ...extra }
}

function newCorrelationId() { return 'ent_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4) }
function newChargeId() { return 'chg_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36) }

const voicePackInfo = () => ({ code: VOICE_PACK.code, price_paise: VOICE_PACK.price_paise, price_label: formatInr(VOICE_PACK.price_paise), credits: VOICE_PACK.credits })

async function creditBalance(userId) { return (await voiceCredits.getBalance(userId)).balance }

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
    if (limit === UNLIMITED || limit > 0) return true
    // A voice interview credit is access to voice even on a plan that does not include it.
    return featureCode === VOICE_FEATURE ? (await creditBalance(userId)) > 0 : false
  },

  async getFeatureLimits(userId) {
    const { plan } = await _getEffectivePlan(userId)
    const out = {}
    if (!plan) return out
    const codes = plan.entitlements ? Object.keys(plan.entitlements) : Object.keys(plan.features || {})
    for (const c of codes) out[c] = planFeatureLimit(plan, c)
    return out
  },

  // `ctx.plan` lets remainingUsage() resolve the plan once instead of once per feature.
  async getRemainingQuota(userId, featureCode, ctx) {
    const plan = ctx?.plan || (await _getEffectivePlan(userId)).plan
    const limit = planFeatureLimit(plan, featureCode)
    const reset = resetFor(plan, featureCode)
    const resets_at = nextResetIso(reset)
    let base
    if (limit === UNLIMITED) base = { remaining: UNLIMITED, limit: UNLIMITED, used: 0, unlimited: true, reset, resets_at }
    else if (limit === 0) base = { remaining: 0, limit: 0, used: 0, unlimited: false, reset, resets_at, disabled: true }
    else {
      const used = await usageService.getCount(userId, featureCode, reset)
      base = { remaining: Math.max(0, limit - used), limit, used, unlimited: false, reset, resets_at }
    }
    if (featureCode !== VOICE_FEATURE) return base
    const credits = ctx?.credits ?? await creditBalance(userId)
    const planPart = base.unlimited ? Infinity : base.remaining
    return {
      ...base, credits,
      total_available: base.unlimited ? UNLIMITED : planPart + credits,
      source: planPart > 0 ? 'plan' : credits > 0 ? 'credit' : null,
    }
  },

  async remainingUsage(userId) {
    const { plan } = await _getEffectivePlan(userId)
    if (!plan) return {}
    const codes = plan.entitlements ? Object.keys(plan.entitlements) : Object.keys(plan.features || {})
    const credits = codes.includes(VOICE_FEATURE) ? await creditBalance(userId) : 0
    const out = {}
    for (const c of codes) out[c] = await this.getRemainingQuota(userId, c, { plan, credits })
    // Also expose fair-usage counter for transparency.
    if (plan.fair_usage_monthly) {
      const used = await usageService.getCount(userId, AI_FAIR_USAGE_CODE, poolReset(plan))
      out[AI_FAIR_USAGE_CODE] = { used, limit: plan.fair_usage_monthly, remaining: Math.max(0, plan.fair_usage_monthly - used), unlimited: false, reset: plan.window ? 'window' : 'monthly', resets_at: nextResetIso(poolReset(plan)) }
    }
    return out
  },

  // Guard used by feature-gate middleware BEFORE the work runs.
  //
  // Two options, both used only by the plan guards of services/gating/feature-gate.js (planGuard):
  //   onlyCurrentCatalog  decide only for a plan that carries the numbers of the current catalog; for any other plan the answer is
  //                       an inert "ok" (code NOT_ENFORCED, enforced:false). The tools that had no plan check before catalog version 4
  //                       use it, so shipping their checks changes nothing for anybody until the plan update is applied (and planGuard
  //                       itself answers inert until the master switch NCJ_PLAN_GATES is on, so not even then until the owner says so).
  //   access              "is this tool part of the plan, and are the free days still open?", NOT "is there allowance left?". A person
  //                       who has just used the last allowance of something may still finish and read what they started (scroll the
  //                       jobs they searched for, save a version), so a used-up quota or pool does not refuse an access check.
  async canUseFeature(userId, featureCode, { onlyCurrentCatalog = false, access = false } = {}) {
    const correlation_id = newCorrelationId()
    if (!userId) return buildDecision({ ok: false, ...ERR.UNAUTHORIZED, correlationId: correlation_id })
    if (!isKnownFeature(featureCode)) return buildDecision({ ok: false, ...ERR.UNKNOWN_FEATURE, correlationId: correlation_id })

    const { plan, subscription } = await _getEffectivePlan(userId)
    if (!plan) return buildDecision({ ok: false, ...ERR.PLAN_REQUIRED, correlationId: correlation_id })
    if (onlyCurrentCatalog && !planOnCurrentCatalog(plan)) {
      return buildDecision({ ok: true, code: 'NOT_ENFORCED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { enforced: false } })
    }

    if (subscription && subscriptionEndMs(subscription) < Date.now()) {
      return buildDecision({ ok: false, ...ERR.SUBSCRIPTION_EXPIRED, plan, correlationId: correlation_id })
    }

    const isVoice = featureCode === VOICE_FEATURE
    const credits = isVoice ? await creditBalance(userId) : 0
    const reset = resetFor(plan, featureCode)
    const resets_at = nextResetIso(reset)
    const limit = planFeatureLimit(plan, featureCode)

    // Free, after its window: every tool is locked. An extra video interview the person paid for still works.
    if (plan.window?.locked && !KEEPS_AFTER_WINDOW.includes(featureCode)) {
      if (isVoice && credits > 0) return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { source: 'credit', credits, remaining: 0, limit: 0, used: 0, resets_at } })
      const extra = { feature: featureCode, free_window: windowSummary(plan.window), remaining: 0, limit: 0, used: 0 }
      if (isVoice) Object.assign(extra, { credits: 0, can_buy_voice_pack: true, voice_pack: voicePackInfo() })
      return buildDecision({ ok: false, ...ERR.FREE_WINDOW_ENDED, plan, correlationId: correlation_id, extra })
    }

    if (limit === 0) {
      if (isVoice) {
        if (credits > 0) return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { source: 'credit', credits, remaining: 0, limit: 0, used: 0, resets_at } })
        return buildDecision({ ok: false, ...ERR.VOICE_NOT_INCLUDED, plan, correlationId: correlation_id, extra: { feature: featureCode, credits: 0, remaining: 0, limit: 0, used: 0, resets_at, can_buy_voice_pack: true, voice_pack: voicePackInfo() } })
      }
      if (featureCode === TEXT_INTERVIEW_FEATURE) {
        return buildDecision({ ok: false, ...ERR.TEXT_NOT_INCLUDED, plan, correlationId: correlation_id, extra: { feature: featureCode, remaining: 0, limit: 0, used: 0, resets_at } })
      }
      // Any other tool the plan does not include: a 402 that says which plan it starts with (not a bare "disabled").
      return buildDecision({ ok: false, ...ERR.PLAN_REQUIRED, message: notIncludedMessage(FEATURE_BY_CODE[featureCode]?.label, featureCode), plan, correlationId: correlation_id, extra: { feature: featureCode } })
    }

    // Fair-usage for AI-category features (both unlimited and quota'd). Interviews are not AI actions and never touch the pool.
    const isAi = featureCategory(featureCode) === 'ai'
    if (isAi && plan.fair_usage_monthly && !access) {
      const used = await usageService.getCount(userId, AI_FAIR_USAGE_CODE, poolReset(plan))
      if (used >= plan.fair_usage_monthly) return buildDecision({ ok: false, ...ERR.FAIR_USAGE_EXCEEDED, message: windowQuotaMessage(plan, 'AI actions') || ERR.FAIR_USAGE_EXCEEDED.message, plan, correlationId: correlation_id, extra: { fair_usage: { used, limit: plan.fair_usage_monthly }, resets_at: nextResetIso(poolReset(plan)) } })
    }

    if (limit === UNLIMITED) {
      return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { unlimited: true } })
    }

    const used = await usageService.getCount(userId, featureCode, reset)
    if (used >= limit) {
      if (isVoice && credits > 0) {
        return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { source: 'credit', credits, remaining: 0, limit, used, resets_at } })
      }
      // An access check: the tool is in the plan and its days are open; having used the allowance up is not a reason to refuse it.
      if (access) return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra: { access_only: true, remaining: 0, limit, used, resets_at } })
      const extra = { feature: featureCode, remaining: 0, limit, used, resets_at }
      if (isVoice) Object.assign(extra, { credits: 0, can_buy_voice_pack: true, voice_pack: voicePackInfo() })
      const message = windowQuotaMessage(plan, FEATURE_BY_CODE[featureCode]?.label) || INTERVIEW_QUOTA_MESSAGES[featureCode] || ERR.QUOTA_EXCEEDED.message
      return buildDecision({ ok: false, ...ERR.QUOTA_EXCEEDED, message, plan, correlationId: correlation_id, extra })
    }

    const extra = { remaining: limit - used, limit, used, resets_at }
    if (isVoice) Object.assign(extra, { source: 'plan', credits })
    return buildDecision({ ok: true, code: 'ALLOWED', status: 200, message: 'ok', plan, correlationId: correlation_id, extra })
  },

  // Take one use of an interview feature NOW, atomically (before the expensive work starts): the plan's allowance first, then
  // (voice only) a credit. Returns the charge — { ok:true, source, chargeId, ... } — or { ok:false, decision } with the 402.
  // Hand the charge to releaseUsage() if the work then fails.
  async reserveUsage(userId, featureCode, { chargeId, meta = {} } = {}) {
    const correlation_id = newCorrelationId()
    if (!userId) return { ok: false, decision: buildDecision({ ok: false, ...ERR.UNAUTHORIZED, correlationId: correlation_id }) }
    if (!isKnownFeature(featureCode)) return { ok: false, decision: buildDecision({ ok: false, ...ERR.UNKNOWN_FEATURE, correlationId: correlation_id }) }
    const id = chargeId || newChargeId()
    const { plan } = await _getEffectivePlan(userId)
    const limit = planFeatureLimit(plan, featureCode)
    const reset = resetFor(plan, featureCode)

    if (limit === UNLIMITED) {
      const count = await usageService.increment(userId, featureCode, { reset, meta: { ...meta, charge_id: id } })
      return { ok: true, feature: featureCode, source: 'plan', chargeId: id, count, bucket: null }
    }
    if (limit > 0) {
      const r = await incrementWithin(userId, featureCode, limit, { reset, meta: { ...meta, charge_id: id } })
      if (r.ok) return { ok: true, feature: featureCode, source: 'plan', chargeId: id, count: r.count, bucket: r.bucket }
    }
    if (featureCode === VOICE_FEATURE) {
      const creditKey = `use:${id}`
      const u = await voiceCredits.use(userId, { key: creditKey, reservationId: id, sessionId: meta.sessionId })
      if (u.ok) return { ok: true, feature: featureCode, source: 'credit', chargeId: id, creditKey, balance: u.balance, bucket: null }
    }
    // Nothing left. Say exactly why, in the same shape canUseFeature() uses.
    let decision = await this.canUseFeature(userId, featureCode)
    if (decision.ok) {
      // Someone else's release freed a slot between our attempt and this read; treat it as used up for this request.
      decision = buildDecision({ ok: false, ...ERR.QUOTA_EXCEEDED, plan, correlationId: correlation_id, extra: { feature: featureCode, remaining: 0, limit, resets_at: nextResetIso(reset) } })
    }
    return { ok: false, decision }
  },

  // Undo reserveUsage(): the interview did not happen. Plan allowance goes back to its counter, a credit back to its owner.
  async releaseUsage(userId, featureCode, charge, { reason = 'released' } = {}) {
    if (!charge?.ok) return { ok: false, reason: 'NOTHING_TO_RELEASE' }
    if (charge.source === 'credit') {
      const r = await voiceCredits.restoreUse(userId, { useKey: charge.creditKey, reason })
      return { ok: !!r.ok, source: 'credit', applied: !!r.applied, balance: r.balance }
    }
    if (charge.source === 'plan' && charge.bucket) {
      // Once per charge: giving the same charge back again (a retry, or two requests together) takes nothing more off the counter.
      const r = await decrementSlot(userId, featureCode, charge.bucket, { chargeId: charge.chargeId || null, meta: { charge_id: charge.chargeId, reason } })
      return { ok: r.ok, source: 'plan', applied: !!r.applied, replay: !!r.replay, count: r.count }
    }
    return { ok: false, reason: 'NOT_RELEASABLE' }
  },

  // Called AFTER the work succeeds to record consumption.
  async consumeUsage(userId, featureCode, meta = {}) {
    if (!isKnownFeature(featureCode)) return { ok: false, reason: 'UNKNOWN_FEATURE' }
    if (HARD_CAPPED.has(featureCode)) {
      const r = await this.reserveUsage(userId, featureCode, { chargeId: meta.chargeId, meta })
      if (!r.ok) return { ok: false, reason: r.decision?.code || 'QUOTA_EXCEEDED', decision: r.decision }
      eventBus.emit('quota.consumed', { userId, feature: featureCode, count: r.count, meta: { ...meta, source: r.source } }).catch(() => {})
      return { ok: true, count: r.count, source: r.source, chargeId: r.chargeId, bucket: r.bucket, creditKey: r.creditKey }
    }
    const { plan } = await _getEffectivePlan(userId)
    const reset = resetFor(plan, featureCode)
    const count = await usageService.increment(userId, featureCode, { reset, meta })
    // Bump AI fair-usage for every AI-category call except the fair-usage sentinel itself.
    if (featureCategory(featureCode) === 'ai' && featureCode !== AI_FAIR_USAGE_CODE) {
      await usageService.increment(userId, AI_FAIR_USAGE_CODE, { reset: poolReset(plan), meta: { via: featureCode, ...meta } })
    }
    // Fire-and-forget audit record
    eventBus.emit('quota.consumed', { userId, feature: featureCode, count, meta }).catch(() => {})
    return { ok: true, count }
  },

  // Full snapshot used by /api/entitlements/me and admin dashboards.
  async snapshot(userId) {
    const { plan, subscription } = await _getEffectivePlan(userId)
    const usage = await this.remainingUsage(userId)
    const balance = await voiceCredits.getBalance(userId)
    const endsAt = subscription ? (subscription.current_end || subscription.ends_at || null) : null
    const cancelAtCycleEnd = !!subscription && (subscription.cancel_at_cycle_end === true || subscription.status === 'cancelled')
    return {
      user_id: userId,
      plan: plan ? { code: plan.code, name: plan.name, price_paise: plan.price_paise, currency: plan.currency, duration_days: plan.duration_days, priority: plan.priority, fair_usage_monthly: plan.fair_usage_monthly, renewable: !!plan.renewable, trial: !!plan.trial } : null,
      subscription: subscription ? {
        id: subscription.id, status: subscription.status, plan_code: subscription.plan_code, starts_at: subscription.starts_at, ends_at: endsAt,
        provider: subscription.provider || 'mock',
        cancel_at_cycle_end: subscription.cancel_at_cycle_end === true,
        // The date the next payment is taken: only for a renewing plan that is not being cancelled. A pass (one payment for a period,
        // `kind: 'one_time'`) never renews, whatever its plan could do in the other billing mode.
        renews_at: plan?.renewable && !cancelAtCycleEnd && subscription.kind !== 'one_time' ? endsAt : null,
      } : null,
      is_premium: planIsPremium(plan),
      // Free only, and only once the plan update has switched the 2-day window on: when the tools stop (or stopped) working.
      free_window: windowSummary(plan?.window),
      voice_credits: { balance: balance.balance, open_flags: (balance.flags || []).filter((f) => !f.resolved).length },
      features: usage,
    }
  },
}

export { ERR }
