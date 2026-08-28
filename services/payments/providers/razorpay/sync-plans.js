// Sync internal plan registry → Razorpay Plans.
// Idempotent: skips plans that already carry a valid razorpay_plan_id, and
// only creates on Razorpay's side when necessary.
//
// A dry-run mode returns the diff without touching the provider.
import { repos } from '@/repositories'
import { getActivePlans } from '@/services/entitlements/plan.registry'
import { RazorpayPaymentProvider } from './razorpay.provider.js'

// Which of our plans are RECURRING and need a Razorpay Plan record?
// Trial Pass is one-time — no Razorpay Plan required.
export function isRecurring(plan) {
  if (!plan?.duration_days) return false
  if (plan.trial) return false
  if (plan.code === 'free') return false
  if (plan.renewable === false) return false
  return true
}

export function periodForPlan(plan) {
  // Razorpay periods: daily, weekly, monthly, yearly.
  if (plan.duration_days >= 300) return 'yearly'
  if (plan.duration_days >= 25)  return 'monthly'
  if (plan.duration_days >= 6)   return 'weekly'
  return 'daily'
}

// Detect drift between our current plan pricing and what's on Razorpay.
export async function detectDrift() {
  const plans = await getActivePlans()
  const rzpProvider = new RazorpayPaymentProvider()
  const report = []
  for (const plan of plans) {
    if (!isRecurring(plan)) { report.push({ code: plan.code, kind: 'one_time', action: 'skip', reason: 'not_recurring' }); continue }
    if (!plan.razorpay_plan_id) { report.push({ code: plan.code, kind: 'recurring', action: 'create', reason: 'no_razorpay_plan_id', period: periodForPlan(plan), amount_paise: plan.price_paise }); continue }
    try {
      const remote = await rzpProvider.plans ? null : null // avoid ts issues — use client directly below
      const client = (await import('./client.js')).getRazorpayClient()
      const r = await client.plans.fetch(plan.razorpay_plan_id)
      const remoteAmount = r?.item?.amount ?? null
      const drift = remoteAmount !== plan.price_paise
      report.push({ code: plan.code, kind: 'recurring', action: drift ? 'drift' : 'ok', razorpay_plan_id: plan.razorpay_plan_id, our_amount_paise: plan.price_paise, razorpay_amount_paise: remoteAmount, drift, period: periodForPlan(plan) })
    } catch (e) {
      report.push({ code: plan.code, kind: 'recurring', action: 'error', error: e.message, razorpay_plan_id: plan.razorpay_plan_id })
    }
  }
  return report
}

export async function syncPlans({ dryRun = false, actor = 'system' } = {}) {
  const plans = await getActivePlans()
  const provider = new RazorpayPaymentProvider()
  const result = { dry_run: !!dryRun, created: [], skipped: [], failed: [], drifted: [], started_at: new Date().toISOString() }

  for (const plan of plans) {
    if (!isRecurring(plan)) { result.skipped.push({ code: plan.code, reason: 'not_recurring' }); continue }
    if (plan.razorpay_plan_id) {
      // Verify it still exists on Razorpay; warn on price drift.
      try {
        const client = (await import('./client.js')).getRazorpayClient()
        const remote = await client.plans.fetch(plan.razorpay_plan_id)
        const remoteAmount = remote?.item?.amount ?? null
        if (remoteAmount !== plan.price_paise) {
          result.drifted.push({ code: plan.code, razorpay_plan_id: plan.razorpay_plan_id, our_amount_paise: plan.price_paise, razorpay_amount_paise: remoteAmount, message: 'PRICE DRIFT — create a NEW plan; never overwrite historical Razorpay plan ID' })
        } else {
          result.skipped.push({ code: plan.code, reason: 'already_synced', razorpay_plan_id: plan.razorpay_plan_id })
        }
      } catch (e) {
        result.failed.push({ code: plan.code, reason: 'razorpay_fetch_failed', error: e.message, razorpay_plan_id: plan.razorpay_plan_id })
      }
      continue
    }
    // Missing razorpay_plan_id — create.
    try {
      const period = periodForPlan(plan)
      if (dryRun) {
        result.created.push({ code: plan.code, dry_run: true, would_create: { period, interval: 1, amount_paise: plan.price_paise, currency: plan.currency || 'INR', name: plan.name || plan.code } })
      } else {
        const remote = await provider.createPlan({ planCode: plan.code, period, interval: 1, amountPaise: plan.price_paise, currency: plan.currency || 'INR', name: plan.name })
        // Persist the razorpay_plan_id onto the pricing_plans row. NEVER overwrite an existing one.
        await repos.pricing.upsert({ ...plan, razorpay_plan_id: remote.id, razorpay_plan_synced_at: new Date().toISOString(), razorpay_plan_mode: (process.env.RAZORPAY_MODE || 'test') })
        result.created.push({ code: plan.code, razorpay_plan_id: remote.id, period, amount_paise: plan.price_paise })
      }
    } catch (e) {
      result.failed.push({ code: plan.code, reason: 'razorpay_create_failed', error: e.message })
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
