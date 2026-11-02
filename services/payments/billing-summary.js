// Everything Settings -> Billing shows, in one read: the plan, whether it renews or ends, the usage meters, the extra video interview
// balance and the person's own payment history. Read-only, and only ever about the signed-in person.
import { repos } from '@/repositories'
import { entitlementEngine, VOICE_FEATURE, TEXT_INTERVIEW_FEATURE } from '@/services/entitlements/entitlement.engine'
import { AI_FAIR_USAGE_CODE } from '@/services/entitlements/feature.registry'
import { getPlanByCode } from '@/services/entitlements/plan.registry'
import { VOICE_PACK, formatInr, billingMode, periodLabel, planPriceLabel } from '@/services/entitlements/plan.catalog'
import { paymentsEnabled } from './provider.factory.js'

export const BILLING_EMAIL = 'billing@notcookedjobs.com'
const HISTORY_LIMIT = 20
const CANCELLABLE = new Set(['active', 'authenticated', 'trial', 'paused', 'halted', 'pending'])

const STATUS_LABEL = { captured: 'Paid', refunded: 'Refunded', partially_refunded: 'Partly refunded', authorized: 'Processing', failed: 'Failed' }

function meter(key, label, q, extra = {}) {
  if (!q) return { key, label, included: false, ...extra }
  if (q.unlimited) return { key, label, included: true, unlimited: true, used: q.used || 0, limit: null, remaining: null, resets_at: q.resets_at || null, ...extra }
  if (q.disabled || q.limit === 0) return { key, label, included: false, unlimited: false, used: 0, limit: 0, remaining: 0, ...extra }
  return { key, label, included: true, unlimited: false, used: q.used || 0, limit: q.limit, remaining: q.remaining, resets_at: q.resets_at || null, ...extra }
}

// "₹499 for 30 days" when plans are sold as passes (what one payment buys); "₹499 a month" when they renew.
function priceLabel(plan, mode) {
  if (!plan || !(plan.price_paise > 0)) return 'Free'
  if (plan.trial || mode !== 'subscriptions') return planPriceLabel(plan)
  const p = formatInr(plan.price_paise)
  if (plan.duration_days >= 300) return `${p} a year`
  if (plan.duration_days >= 25) return `${p} a month`
  return p
}

export async function getBillingSummary(userId) {
  const mode = billingMode()
  const snap = await entitlementEngine.snapshot(userId)
  const f = snap.features || {}
  const sub = snap.subscription
  const plan = snap.plan

  // Is the plan renewing, ending, a pass, or just free?
  let status = 'free'
  let canCancel = false
  if (sub && plan) {
    const rows = await repos.subscription.col()
    const row = await rows.findOne({ id: sub.id }, { projection: { kind: 1, provider_subscription_id: 1, status: 1, cancel_at_cycle_end: 1 } })
    const recurring = !!row?.provider_subscription_id && row.kind !== 'one_time'
    if (plan.trial || row?.kind === 'one_time') status = 'pass'
    else if (sub.cancel_at_cycle_end || row?.cancel_at_cycle_end === true) status = 'cancelling'
    else status = 'active'
    canCancel = recurring && status === 'active' && CANCELLABLE.has(row?.status || sub.status)
  }

  const voice = f[VOICE_FEATURE]
  const usage = [
    meter('ai_actions', 'AI actions', f[AI_FAIR_USAGE_CODE]),
    meter('text_interviews', 'Typed interviews', f[TEXT_INTERVIEW_FEATURE]),
    meter('voice_interviews', 'Video interviews', voice, { credits: voice?.credits || 0 }),
    meter('job_search', 'Job searches', f.job_search),
    meter('pdf_export', 'PDF exports', f.pdf_export),
  ]

  return {
    payments_enabled: paymentsEnabled(),
    support_email: BILLING_EMAIL,
    billing_mode: mode, // "passes": a plan is one payment for its period and ends; "subscriptions": it renews until cancelled
    plan: plan ? { code: plan.code, name: plan.name, price_paise: plan.price_paise, price_label: priceLabel(plan, mode), renewable: !!plan.renewable, trial: !!plan.trial } : null,
    pass_period_label: plan && plan.price_paise > 0 ? periodLabel(plan) : null, // "30 days", "a year", "7 days": what one payment on this plan buys
    status,
    // Free only, once the plan update has switched the 2-day window on: { days, starts_at, ends_at, open, locked }.
    free_window: snap.free_window || null,
    subscription: sub ? { status: sub.status, ends_at: sub.ends_at || null, renews_at: sub.renews_at || null, cancel_at_cycle_end: !!sub.cancel_at_cycle_end, can_cancel: canCancel } : null,
    usage,
    voice_credits: { balance: snap.voice_credits?.balance || 0 },
    voice_pack: { code: VOICE_PACK.code, name: VOICE_PACK.name, price_paise: VOICE_PACK.price_paise, price_label: formatInr(VOICE_PACK.price_paise), credits: VOICE_PACK.credits },
    payments: await paymentHistory(userId),
  }
}

// How much has come back on a payment: the total of its refunds (a payment can be refunded in parts), or, on a row written before
// totals were kept, the one refund it knows. Shown only on a payment that is refunded or partly refunded.
function refundedLabel(r) {
  if (r.status !== 'refunded' && r.status !== 'partially_refunded') return null
  const back = Number.isInteger(r.refund_total) && r.refund_total > 0 ? r.refund_total : r.refund_amount
  return Number.isInteger(back) ? formatInr(back) : null
}

// The person's own payments, newest first. Orders that were started and never paid are not history.
async function paymentHistory(userId) {
  const col = await repos.payment.col()
  const rows = await col.find({ userId, provider_payment_id: { $type: 'string' }, status: { $in: Object.keys(STATUS_LABEL) } }).sort({ created_at: -1 }).limit(HISTORY_LIMIT * 2).toArray()
  const seen = new Set()
  const out = []
  for (const r of rows) {
    if (seen.has(r.provider_payment_id)) continue
    seen.add(r.provider_payment_id)
    const planName = r.plan_code === VOICE_PACK.code ? VOICE_PACK.name : (await getPlanByCode(r.plan_code))?.name || null
    out.push({
      payment_id: r.provider_payment_id,
      date: r.created_at || r.createdAt || null,
      plan_code: r.plan_code || null,
      plan_name: planName,
      amount_paise: r.amount_paise ?? null,
      amount_label: Number.isInteger(r.amount_paise) ? formatInr(r.amount_paise) : null,
      status: r.status,
      status_label: STATUS_LABEL[r.status] || r.status,
      refunded_label: refundedLabel(r),
    })
    if (out.length >= HISTORY_LIMIT) break
  }
  return out
}

