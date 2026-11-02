// A captured one-time payment: find out what the ORDER was for and do that, once. Used by the webhook and by the browser verify step.
import { VOICE_PACK } from '@/services/entitlements/plan.catalog'
import { getPlanByCode } from '@/services/entitlements/plan.registry'
import { findOrderRow } from './payment-records.js'
import { grantVoicePackForPayment } from './voice-pack.service.js'
import { activatePassForPayment, passKind } from './pass.service.js'
import { log } from '@/lib/logger'

// Returns { handled, kind, ...result }. handled=false means the payment is not one of ours to act on (no order row, or an order
// for something this code does not fulfil); that is logged but is not an error.
// kind: 'voice_pack' (the extra voice interview), 'trial_pass' (the Trial Pass) or 'pass' (a paid plan bought for its period).
export async function fulfilOrderPayment({ payment, via = 'webhook' } = {}) {
  const row = await findOrderRow(payment?.order_id)
  if (!row) {
    if (payment?.id) log.info('[billing] payment for an order we have no record of, ignored', { via })
    return { handled: false, reason: 'NO_ORDER_ROW' }
  }
  if (row.plan_code === VOICE_PACK.code) return { handled: true, kind: 'voice_pack', ...(await grantVoicePackForPayment({ payment, via, row })) }
  const kind = passKind(await getPlanByCode(row.plan_code))
  const pass = await activatePassForPayment({ payment, via, row })
  if (pass.reason === 'NOT_A_PASS') { log.warn('[billing] captured payment for an order this code does not fulfil', { plan: row.plan_code, via }); return { handled: false, reason: 'UNSUPPORTED_ORDER' } }
  return { handled: true, kind, ...pass }
}
