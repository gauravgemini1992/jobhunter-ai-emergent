// Abstract PaymentProvider — business logic depends on THIS, never on Razorpay/Stripe/etc.
// Any concrete provider (Razorpay, Stripe, Cashfree, PayPal) must implement the full contract.
export class PaymentProvider {
  get name() { throw new Error('provider.name not implemented') }

  // ---- ORDER (one-time) ----
  async createOrder({ userId, planCode, amountPaise, currency, metadata }) { throw new Error('createOrder not implemented') }

  // ---- SUBSCRIPTION (recurring) ----
  async createSubscription({ userId, planCode, metadata, quantity, addons }) { throw new Error('createSubscription not implemented') }

  // ---- LIFECYCLE ----
  async cancelSubscription({ providerSubscriptionId, cancel_at_cycle_end }) { throw new Error('cancelSubscription not implemented') }
  async refund({ providerPaymentId, amountPaise, reason }) { throw new Error('refund not implemented') }

  // ---- VERIFY ----
  async verifyPayment({ orderId, paymentId, signature }) { throw new Error('verifyPayment not implemented') }
  async verifyWebhook({ headers, rawBody }) { throw new Error('verifyWebhook not implemented') }

  // ---- LOOKUPS ----
  async getPayment(providerPaymentId) { throw new Error('getPayment not implemented') }
  async getSubscription(providerSubscriptionId) { throw new Error('getSubscription not implemented') }
  async syncSubscriptionStatus(providerSubscriptionId) { throw new Error('syncSubscriptionStatus not implemented') }
}

// Mock provider — keeps dev working when no PAYMENT_PROVIDER is set.
export class MockPaymentProvider extends PaymentProvider {
  get name() { return 'mock' }
  async createOrder({ userId, planCode, amountPaise, currency = 'INR' }) {
    return { id: `mock_order_${Date.now()}`, amount: amountPaise, currency, status: 'created', kind: 'order', note: 'mock provider — no real payment' }
  }
  async createSubscription({ userId, planCode }) {
    return { id: `mock_sub_${Date.now()}`, status: 'created', plan_id: planCode, kind: 'subscription' }
  }
  async cancelSubscription() { return { ok: true, mock: true, status: 'cancelled' } }
  async refund() { return { ok: true, mock: true, status: 'processed' } }
  async verifyPayment() { return { valid: false, reason: 'mock_provider' } }
  async verifyWebhook() { return { valid: false, event: null, id: null, reason: 'mock_provider' } }
  async getPayment() { return { id: null, mock: true } }
  async getSubscription() { return { id: null, mock: true } }
  async syncSubscriptionStatus() { return { ok: true, mock: true } }
}

// New code MUST import { getPaymentProvider } from '@/services/payments/provider.factory'.
// This file exports only the abstract contract + mock \u2014 no circular imports.
