// Sync internal plan registry → Razorpay Plans (the admin / operator view of what plan-ensure.js does at checkout time).
// Idempotent: a plan whose stored Razorpay id is current is left alone; a plan with no id, or an id made for another price,
// gets a new Razorpay plan. Historical ids are kept in previous_razorpay_plan_ids and never reused.
//
// A dry-run mode returns the diff without touching the provider.
import { repos } from '@/repositories'
import { getActivePlans } from '@/services/entitlements/plan.registry'
import { RazorpayPaymentProvider } from './razorpay.provider.js'
import { billingMode } from '@/services/entitlements/plan.catalog'
import { isRecurring, periodForPlan, wantedRazorpayPlan, razorpayPlanIsCurrent, ensureRazorpayPlan } from './plan-ensure.js'

// Re-exported for existing callers.
export { isRecurring, periodForPlan, ensureRazorpayPlan }

// Why a plan gets no Razorpay Plan: it never renews (Free, Trial Pass), or the paid plans are sold as passes right now (no Razorpay
// Plan or Subscription is used, so none is made; switch the billing mode to "subscriptions" to sync them).
const skipReason = (plan) => (isRecurring(plan, 'subscriptions') && billingMode() === 'passes' ? 'sold_as_pass' : 'not_recurring')

// Detect drift between our current plan pricing and what's on Razorpay.
export async function detectDrift({ provider = new RazorpayPaymentProvider() } = {}) {
  const plans = await getActivePlans()
  const report = []
  for (const plan of plans) {
    if (!isRecurring(plan)) { report.push({ code: plan.code, kind: 'one_time', action: 'skip', reason: skipReason(plan) }); continue }
    if (!plan.razorpay_plan_id) { report.push({ code: plan.code, kind: 'recurring', action: 'create', reason: 'no_razorpay_plan_id', period: periodForPlan(plan), amount_paise: plan.price_paise }); continue }
    try {
      const r = await provider.fetchPlan(plan.razorpay_plan_id)
      const remoteAmount = r?.item?.amount ?? null
      const drift = remoteAmount !== plan.price_paise
      report.push({ code: plan.code, kind: 'recurring', action: drift ? 'drift' : 'ok', razorpay_plan_id: plan.razorpay_plan_id, our_amount_paise: plan.price_paise, razorpay_amount_paise: remoteAmount, drift, period: periodForPlan(plan) })
    } catch (e) {
      report.push({ code: plan.code, kind: 'recurring', action: 'error', error: e.message, razorpay_plan_id: plan.razorpay_plan_id })
    }
  }
  return report
}

export async function syncPlans({ dryRun = false, actor = 'system', provider = new RazorpayPaymentProvider() } = {}) {
  const plans = await getActivePlans()
  const result = { dry_run: !!dryRun, created: [], skipped: [], failed: [], drifted: [], started_at: new Date().toISOString() }

  for (const plan of plans) {
    if (!isRecurring(plan)) { result.skipped.push({ code: plan.code, reason: skipReason(plan) }); continue }
    const want = wantedRazorpayPlan(plan)
    try {
      if (dryRun) {
        if (razorpayPlanIsCurrent(plan, want)) result.skipped.push({ code: plan.code, reason: 'already_synced', razorpay_plan_id: plan.razorpay_plan_id })
        else if (plan.razorpay_plan_id && plan.razorpay_plan_amount_paise == null) result.skipped.push({ code: plan.code, reason: 'would_check_existing_plan', razorpay_plan_id: plan.razorpay_plan_id })
        else result.created.push({ code: plan.code, dry_run: true, would_create: { period: want.period, interval: 1, amount_paise: want.amount, currency: want.currency, name: plan.name || plan.code } })
        continue
      }
      const r = await ensureRazorpayPlan(plan.code, { provider })
      if (r.created) result.created.push({ code: plan.code, razorpay_plan_id: r.razorpay_plan_id, period: want.period, amount_paise: want.amount, replaced: r.replaced || null })
      else result.skipped.push({ code: plan.code, reason: r.verified ? 'verified_existing_plan' : 'already_synced', razorpay_plan_id: r.razorpay_plan_id })
    } catch (e) {
      result.failed.push({ code: plan.code, reason: e.code || 'razorpay_sync_failed', error: e.message })
    }
  }

  result.finished_at = new Date().toISOString()

  // Audit — every sync (dry or real) is recorded.
  try {
    await (await repos.auditLog.col()).insertOne({
      id: `aud_${Date.now()}_sync_plans`, event: 'admin.razorpay.sync_plans',
      actor, dry_run: !!dryRun, result, created_at: new Date().toISOString(),
    })
  } catch {}

  return result
}
