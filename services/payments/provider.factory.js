// PaymentProvider factory — the ONLY place that instantiates concrete providers.
// Business/route code imports { getPaymentProvider } from here and NEVER from
// individual provider modules. Swapping providers is a one-env-var change.
import { MockPaymentProvider } from './provider.interface.js'
import { RazorpayPaymentProvider } from './providers/razorpay/razorpay.provider.js'
import { razorpayConfigured } from './providers/razorpay/client.js'

let _current = null
let _currentName = null

// PAYMENT_PROVIDER says it outright. When it is not set, Razorpay is used as soon as its keys are present (so putting the
// keys on the server is all it takes to go live), and the do-nothing mock provider otherwise.
export function currentProviderName() {
  const explicit = String(process.env.PAYMENT_PROVIDER || '').trim().toLowerCase()
  if (explicit) return explicit
  return razorpayConfigured() ? 'razorpay' : 'mock'
}

// Can this server take a payment right now? (Razorpay chosen, and its keys present.) The checkout routes answer a clean 503
// "payments open soon" when it cannot, instead of handing out the do-nothing mock provider's fake ids.
export function paymentsEnabled() {
  return currentProviderName() === 'razorpay' && razorpayConfigured()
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
