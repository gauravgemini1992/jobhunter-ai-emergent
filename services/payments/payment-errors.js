// The errors the payment services throw, and how they reach the browser: a stable code, a plain-language message, an HTTP
// status. Nothing from Razorpay's own error text or a stack trace is passed on.
import { ERR } from '@/services/entitlements/errors'
import { log } from '@/lib/logger'

const GENERIC = 'We could not start the payment just now. Nothing was charged. Please try again in a minute, or write to billing@notcookedjobs.com.'

const DEFAULTS = {
  PAYMENTS_NOT_CONFIGURED: { status: ERR.PAYMENTS_NOT_CONFIGURED.status, message: ERR.PAYMENTS_NOT_CONFIGURED.message },
  ALREADY_SUBSCRIBED:      { status: 409, message: ERR.ALREADY_SUBSCRIBED.message },
  TRIAL_POOL_USED:         { status: 409, message: 'You have already used your AI actions for this month, so a Trial Pass would add nothing yet. Nothing was charged.' },
  PAYMENT_IN_PROGRESS:     { status: 409, message: 'We are still confirming your last payment. If you completed it, your plan switches on within a few minutes, so please do not pay again. If it has not switched on after an hour, write to billing@notcookedjobs.com.' },
  UNKNOWN_PLAN:            { status: 400, message: 'That plan is not available.' },
  PLAN_REQUIRED:           { status: 400, message: 'Choose a plan first.' },
  FREE_PLAN_NO_CHECKOUT:   { status: 400, message: 'The Free plan needs no payment.' },
  CHECKOUT_BUSY:           { status: 503, message: 'We are setting up your checkout. Please try again in a few seconds.' },
  CHECKOUT_UNAVAILABLE:    { status: 503, message: 'Checkout is not available for a moment. Nothing was charged. Please try again shortly, or write to billing@notcookedjobs.com.' },
  CHECKOUT_FAILED:         { status: 500, message: GENERIC },
  MISSING_FIELDS:          { status: 400, message: 'That payment confirmation is incomplete.' },
  BAD_SIGNATURE:           { status: 400, message: 'We could not confirm that payment.' },
  NOT_FOUND:               { status: 404, message: 'We could not find that order.' },
  NO_SUBSCRIPTION:         { status: 404, message: 'You do not have a plan that renews.' },
  NOT_CANCELLABLE:         { status: 409, message: 'This plan cannot be cancelled.' },
  CANCEL_FAILED:           { status: 502, message: 'We could not cancel the renewal just now. Nothing has changed. Please try again, or write to billing@notcookedjobs.com.' },
}

export class PaymentError extends Error {
  constructor(code, { message, status, extra } = {}) {
    const d = DEFAULTS[code] || {}
    super(message || d.message || code)
    this.name = 'PaymentError'
    this.code = code
    this.status = status || d.status || 500
    this.extra = extra || {}
  }
}

// Whatever was thrown, as a PaymentError that is safe to show. Logs the cause (the provider's code and status only).
export function toPaymentError(e, fallback = 'CHECKOUT_FAILED') {
  if (e instanceof PaymentError) return e
  const c = e?.code
  if (c === 'RZP_NOT_CONFIGURED' || c === 'PAYMENTS_NOT_CONFIGURED') return new PaymentError('PAYMENTS_NOT_CONFIGURED')
  if (c === 'RZP_PLAN_BUSY') return new PaymentError('CHECKOUT_BUSY')
  if (c === 'UNKNOWN_PLAN' || c === 'PLAN_NOT_RECURRING') return new PaymentError('UNKNOWN_PLAN')
  if (['RZP_PLAN_UNVERIFIED', 'RZP_PLAN_CREATE_FAILED', 'ORDER_NOT_RECORDED', 'SUBSCRIPTION_NOT_RECORDED', 'INVALID_AMOUNT', 'INVALID_CURRENCY'].includes(c)) {
    log.error('[billing] checkout unavailable', { code: c, cause: String(e?.cause?.message || '').slice(0, 120) })
    return new PaymentError('CHECKOUT_UNAVAILABLE')
  }
  // A Razorpay SDK error carries the HTTP status of the call it made.
  const providerStatus = Number.isInteger(e?.statusCode) ? e.statusCode : null
  log.error('[billing] payment provider call failed', { code: c || null, provider_status: providerStatus, reason: String(e?.error?.description || e?.message || '').slice(0, 160) })
  return new PaymentError(fallback, providerStatus ? { status: 502 } : {})
}

// For a route: { status, body } with a correlation id on server-side failures.
export function httpError(e, { correlationId, fallback } = {}) {
  const pe = toPaymentError(e, fallback)
  return { status: pe.status, body: { error: pe.message, code: pe.code, ...pe.extra, ...(pe.status >= 500 && correlationId ? { correlation_id: correlationId } : {}) } }
}
