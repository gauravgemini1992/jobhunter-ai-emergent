// PaymentProvider factory — the ONLY place that instantiates concrete providers.
// Business/route code imports { getPaymentProvider } from here and NEVER from
// individual provider modules. Swapping providers is a one-env-var change.
import { MockPaymentProvider } from './provider.interface.js'
import { RazorpayPaymentProvider } from './providers/razorpay/razorpay.provider.js'

let _current = null
let _currentName = null

export function currentProviderName() {
  return (process.env.PAYMENT_PROVIDER || 'mock').toLowerCase()
}

export function getPaymentProvider() {
  const name = currentProviderName()
  if (_current && _currentName === name) return _current
  if (name === 'razorpay') _current = new RazorpayPaymentProvider()
  else _current = new MockPaymentProvider()
  _currentName = name
  return _current
}

export function resetPaymentProviderCache() { _current = null; _currentName = null }
