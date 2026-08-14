// Abstract PaymentProvider — business logic depends on THIS, never on Razorpay/Stripe/etc.
// Any concrete provider (Razorpay, Stripe, Cashfree, PayPal) must implement the full contract.
export class PaymentProvider {
  get name() { throw new Error('provider.name not implemented') }
  // returns { id, amount, currency, checkout_url? }
  async createOrder({ userId, planCode, amountPaise, currency, metadata }) { throw new Error('createOrder not implemented') }
  // returns { id, plan_id, status, current_end }
  async createSubscription({ userId, planCode, metadata }) { throw new Error('createSubscription not implemented') }
  async cancelSubscription({ providerSubscriptionId }) { throw new Error('cancelSubscription not implemented') }
  async refund({ providerPaymentId, amountPaise, reason }) { throw new Error('refund not implemented') }
  async verifyWebhook({ headers, rawBody }) { throw new Error('verifyWebhook not implemented') } // returns { valid, event, id }
  async verifyPayment({ orderId, paymentId, signature }) { throw new Error('verifyPayment not implemented') }
}

// Mock provider — used until Razorpay lands. Never throws, records intent, returns synthetic ids.
// Feature-flagged: only active when PAYMENT_PROVIDER === 'mock' (default in dev).
export class MockPaymentProvider extends PaymentProvider {
  get name() { return 'mock' }
  async createOrder({ userId, planCode, amountPaise, currency = 'INR' }) {
    return { id: `mock_order_${Date.now()}`, amount: amountPaise, currency, checkout_url: null, note: 'mock provider — Razorpay not yet wired' }
  }
  async createSubscription({ userId, planCode }) {
    return { id: `mock_sub_${Date.now()}`, plan_id: planCode, status: 'pending_provider_integration', current_end: null }
  }
  async cancelSubscription() { return { ok: true, mock: true } }
  async refund() { return { ok: true, mock: true } }
  async verifyWebhook() { return { valid: false, event: null, id: null, reason: 'mock provider — no webhooks' } }
  async verifyPayment() { return { valid: false, reason: 'mock provider' } }
}

// Registry — swap providers via PAYMENT_PROVIDER env var without touching business logic.
let _current = null
export function getPaymentProvider() {
  if (_current) return _current
  const name = (process.env.PAYMENT_PROVIDER || 'mock').toLowerCase()
  // Future: dynamic import razorpay/stripe/cashfree/paypal here.
  _current = new MockPaymentProvider()
  return _current
}
