// A plan bought with ONE payment, started when the payment is captured: the Trial Pass (Rs 20, 7 days) and, when the paid plans are sold
// as passes (the default billing mode, see plan.catalog.js), Basic and Premium for 30 days or a year. Nothing renews and nothing is
// charged later.
//
// Same rules as the voice pack: the user, the plan and the amount come from OUR order row; the payment must be captured for exactly
// that amount. The pass is written once, under a deterministic _id (subot_<orderId>) with $setOnInsert, so verify, the webhook and a
// retry hours later can all call this and the pass is neither duplicated nor stretched.
//
// When the period starts:
//   * a first pass of a plan, and every Trial Pass: now;
//   * the same plan bought again while it still runs: when the running one ends, so no day the person paid for is lost. The passes sit
//     one after the other and the plan shows until the furthest end (the entitlement engine counts every unexpired pass as held).
// A Trial Pass followed by a paid plan starts the paid plan at once; buying a different paid plan while one runs is refused at checkout
// (checkout.service.js). If two payments of the same person for the same plan were ever confirmed in the same instant, both would
// start at the same time and the person would lose one period; that is not worth a lock, and billing@ would restore it.
import { repos } from '@/repositories'
import { getPlanByCode } from '@/services/entitlements/plan.registry'
import { nextPeriodStart } from '@/services/subscriptions/pass-chain'
import { findOrderRow, checkPaymentAgainstOrder, recordPaymentRow, markOrderPaid, short } from './payment-records.js'
import { log } from '@/lib/logger'

const DAY = 86400e3

// The `kind` the browser is told: a Trial Pass is its own thing in the pages (it has its own wording), any other pass is "pass".
export const passKind = (plan) => (plan && !plan.trial ? 'pass' : 'trial_pass')

async function logLifecycle(subId, userId, event, to_status, meta) {
  const now = new Date().toISOString()
  try { await (await repos.subscriptionLog.col()).insertOne({ id: `sublog_${Date.now()}_${event}_${Math.random().toString(36).slice(2, 6)}`, subscription_id: subId, userId, event, from_status: null, to_status, meta, created_at: now }) } catch {}
  try { await (await repos.auditLog.col()).insertOne({ id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, event: `subscription.${event}`, userId, subscription_id: subId, from_status: null, to_status, created_at: now }) } catch {}
}

export async function activatePassForPayment({ payment, via = 'webhook', row } = {}) {
  const orderRow = row || await findOrderRow(payment?.order_id)
  const bad = checkPaymentAgainstOrder(payment, orderRow)
  if (bad) {
    if (bad !== 'NOT_CAPTURED') log.warn('[billing] pass payment not activated', { reason: bad, payment: short(payment?.id), via })
    return { ok: false, activated: false, reason: bad }
  }
  const plan = await getPlanByCode(orderRow.plan_code)
  // The order says what was bought; whatever the billing mode is now, a paid order for a plan with a period is honoured.
  if (!plan || !(plan.duration_days > 0) || !(orderRow.amount_paise > 0)) return { ok: false, activated: false, reason: 'NOT_A_PASS' }

  await recordPaymentRow({ payment, userId: orderRow.userId, planCode: plan.code, orderId: orderRow.provider_order_id, status: 'captured' })

  const col = await repos.subscription.col()
  // A pass written for this payment before (by the earlier code, or by the other of verify / webhook): nothing to do.
  const existing = await col.findOne({ provider_payment_id: payment.id, kind: 'one_time' }, { projection: { id: 1, current_end: 1 } })
  if (existing) return { ok: true, activated: false, replay: true, ends_at: existing.current_end }

  const nowMs = Date.now()
  const startMs = plan.trial ? nowMs : await nextPeriodStart(orderRow.userId, plan.code, nowMs)
  const now = new Date(nowMs).toISOString()
  const id = `subot_${orderRow.provider_order_id}`
  const doc = {
    id, userId: orderRow.userId, provider: 'razorpay', plan_code: plan.code,
    provider_payment_id: payment.id, provider_order_id: orderRow.provider_order_id, provider_subscription_id: null,
    status: 'active', kind: 'one_time',
    current_start: new Date(startMs).toISOString(), current_end: new Date(startMs + plan.duration_days * DAY).toISOString(),
    amount_paise: orderRow.amount_paise, activated_via: via,
    created_at: now, createdAt: now, updated_at: now, first_seen_at: now,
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
  await logLifecycle(id, orderRow.userId, 'one_time.activated', 'active', { providerPaymentId: payment.id, planCode: plan.code, durationDays: plan.duration_days, via, startsAt: doc.current_start })
  log.info(plan.trial ? '[billing] trial pass started' : '[billing] pass started', { payment: short(payment.id), plan: plan.code, via, extends_earlier_pass: startMs > nowMs })
  return { ok: true, activated: true, ends_at: doc.current_end, userId: orderRow.userId }
}
