// The "extra voice interview" (Rs 99, one credit): buy it, and get the credit exactly once when the payment is captured.
//
//   createVoicePackOrder(userId)           a one-time Razorpay ORDER. The amount is the catalog's, never the browser's.
//   grantVoicePackForPayment({ payment })  called by the browser verify step AND by the webhook (and by their retries).
//                                          Whichever arrives first credits; the others find the ledger already has the
//                                          payment id and add nothing.
//
// The credit goes to the user on OUR order row, and only when the payment is captured for exactly the amount and currency of
// that order. The notes on the Razorpay payment are ignored (a browser can edit them).
import { VOICE_PACK } from '@/services/entitlements/plan.catalog'
import { voiceCredits } from '@/services/entitlements/voice-credits.service'
import { findOrderRow, checkPaymentAgainstOrder, recordPaymentRow, markOrderPaid, short } from './payment-records.js'
import { log } from '@/lib/logger'

export async function createVoicePackOrder(userId, { provider } = {}) {
  if (!userId) throw Object.assign(new Error('A signed-in user is required.'), { code: 'UNAUTHORIZED' })
  if (!provider) throw Object.assign(new Error('A payment provider is required.'), { code: 'NO_PROVIDER' })
  const order = await provider.createOrder({
    userId, planCode: VOICE_PACK.code, amountPaise: VOICE_PACK.price_paise, currency: VOICE_PACK.currency || 'INR',
    metadata: { kind: 'voice_pack' },
  })
  return { ...order, order_id: order.id }
}

// `payment` is a Razorpay payment entity (from a webhook, or fetched from Razorpay by the verify step).
export async function grantVoicePackForPayment({ payment, via = 'webhook', row } = {}) {
  const orderRow = row || await findOrderRow(payment?.order_id)
  const bad = checkPaymentAgainstOrder(payment, orderRow)
  if (bad) {
    // NOT_CAPTURED is normal (the webhook for the captured payment follows). The rest is worth a line in the log.
    if (bad !== 'NOT_CAPTURED') log.warn('[billing] voice pack payment not credited', { reason: bad, payment: short(payment?.id), via })
    return { ok: false, credited: false, reason: bad }
  }
  if (orderRow.plan_code !== VOICE_PACK.code) return { ok: false, credited: false, reason: 'NOT_A_VOICE_PACK' }

  await recordPaymentRow({ payment, userId: orderRow.userId, planCode: orderRow.plan_code, orderId: orderRow.provider_order_id, status: 'captured' })
  const g = await voiceCredits.grantForPayment(orderRow.userId, {
    paymentId: payment.id, orderId: payment.order_id, amountPaise: payment.amount, credits: VOICE_PACK.credits, source: via,
  })
  if (!g.ok) {
    log.error('[billing] voice credit could not be granted for a captured payment', { reason: g.reason, payment: short(payment.id), via })
    return { ok: false, credited: false, reason: g.reason || 'GRANT_FAILED' }
  }
  await markOrderPaid(orderRow, payment.id)
  if (g.applied) log.info('[billing] voice pack paid, credit granted', { payment: short(payment.id), via })
  return { ok: true, credited: !!g.applied, replay: !!g.replay, balance: g.balance, userId: orderRow.userId }
}
