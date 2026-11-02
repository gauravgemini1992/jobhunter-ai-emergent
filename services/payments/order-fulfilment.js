// A captured one-time payment: find out what the ORDER was for and do that, once. Used by the webhook and by the browser verify step.
import { VOICE_PACK } from '@/services/entitlements/plan.catalog'
import { findOrderRow } from './payment-records.js'
import { grantVoicePackForPayment } from './voice-pack.service.js'
import { activateTrialPassForPayment } from './trial-pass.service.js'
import { log } from '@/lib/logger'

// Returns { handled, kind, ...result }. handled=false means the payment is not one of ours to act on (no order row, or an order
// for something this code does not fulfil); that is logged but is not an error.
export async function fulfilOrderPayment({ payment, via = 'webhook' } = {}) {
  const row = await findOrderRow(payment?.order_id)
  if (!row) {
    if (payment?.id) log.info('[billing] payment for an order we have no record of, ignored', { via })
    return { handled: false, reason: 'NO_ORDER_ROW' }
  }
  if (row.plan_code === VOICE_PACK.code) return { handled: true, kind: 'voice_pack', ...(await grantVoicePackForPayment({ payment, via, row })) }
  const trial = await activateTrialPassForPayment({ payment, via, row })
  if (trial.reason === 'NOT_A_TRIAL_PASS') { log.warn('[billing] captured payment for an order this code does not fulfil', { plan: row.plan_code, via }); return { handled: false, reason: 'UNSUPPORTED_ORDER' } }
  return { handled: true, kind: 'trial_pass', ...trial }
}
