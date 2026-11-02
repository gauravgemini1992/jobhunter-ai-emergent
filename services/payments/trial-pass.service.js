// The Trial Pass (Rs 20, seven days of paid-plan access): started when its payment is captured.
//
// Same rules as the voice pack: the user, the plan and the amount come from OUR order row; the payment must be captured for
// exactly that amount. The pass is written once, under a deterministic _id (subot_<orderId>) with $setOnInsert, so verify, the
// webhook and a retry hours later can all call this and the pass is neither duplicated nor stretched.
import { repos } from '@/repositories'
import { getPlanByCode } from '@/services/entitlements/plan.registry'
import { findOrderRow, checkPaymentAgainstOrder, recordPaymentRow, markOrderPaid, short } from './payment-records.js'
import { log } from '@/lib/logger'

async function logLifecycle(subId, userId, event, to_status, meta) {
  const now = new Date().toISOString()
  try { await (await repos.subscriptionLog.col()).insertOne({ id: `sublog_${Date.now()}_${event}_${Math.random().toString(36).slice(2, 6)}`, subscription_id: subId, userId, event, from_status: null, to_status, meta, created_at: now }) } catch {}
  try { await (await repos.auditLog.col()).insertOne({ id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, event: `subscription.${event}`, userId, subscription_id: subId, from_status: null, to_status, created_at: now }) } catch {}
}

export async function activateTrialPassForPayment({ payment, via = 'webhook', row } = {}) {
  const orderRow = row || await findOrderRow(payment?.order_id)
  const bad = checkPaymentAgainstOrder(payment, orderRow)
  if (bad) {
    if (bad !== 'NOT_CAPTURED') log.warn('[billing] trial pass payment not activated', { reason: bad, payment: short(payment?.id), via })
    return { ok: false, activated: false, reason: bad }
  }
  const plan = await getPlanByCode(orderRow.plan_code)
  if (!plan || !plan.trial || !plan.duration_days) return { ok: false, activated: false, reason: 'NOT_A_TRIAL_PASS' }

  await recordPaymentRow({ payment, userId: orderRow.userId, planCode: plan.code, orderId: orderRow.provider_order_id, status: 'captured' })

  const col = await repos.subscription.col()
  // A pass written for this payment before (by the earlier code, or by the other of verify / webhook): nothing to do.
  const existing = await col.findOne({ provider_payment_id: payment.id, kind: 'one_time' }, { projection: { id: 1, current_end: 1 } })
  if (existing) return { ok: true, activated: false, replay: true, ends_at: existing.current_end }

  const now = new Date()
  const ends = new Date(now.getTime() + plan.duration_days * 86400e3)
  const id = `subot_${orderRow.provider_order_id}`
  const doc = {
    id, userId: orderRow.userId, provider: 'razorpay', plan_code: plan.code,
    provider_payment_id: payment.id, provider_order_id: orderRow.provider_order_id, provider_subscription_id: null,
    status: 'active', kind: 'one_time', current_start: now.toISOString(), current_end: ends.toISOString(),
    amount_paise: orderRow.amount_paise, activated_via: via,
    created_at: now.toISOString(), createdAt: now.toISOString(), updated_at: now.toISOString(), first_seen_at: now.toISOString(),
  }
  let activated = false
  try {
    const r = await col.updateOne({ _id: id }, { $setOnInsert: doc }, { upsert: true })
    activated = r.upsertedCount === 1
  } catch (e) {
    if (e?.code !== 11000) throw e // a parallel delivery got there first
  }
  if (!activated) {
    const again = await col.findOne({ _id: id }, { projection: { current_end: 1 } })
    return { ok: true, activated: false, replay: true, ends_at: again?.current_end }
  }
  await markOrderPaid(orderRow, payment.id)
  await logLifecycle(id, orderRow.userId, 'one_time.activated', 'active', { providerPaymentId: payment.id, planCode: plan.code, durationDays: plan.duration_days, via })
  log.info('[billing] trial pass started', { payment: short(payment.id), via })
  return { ok: true, activated: true, ends_at: doc.current_end, userId: orderRow.userId }
}
