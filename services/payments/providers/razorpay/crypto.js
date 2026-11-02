// HMAC utilities — constant-time signature verification for Razorpay.
// Two flavours:
//   verifyPaymentSignature(identifier, paymentId, sig)  — identifier = order_id or subscription_id
//   verifyWebhookSignature(rawBody, sig)                — X-Razorpay-Signature
import crypto from 'node:crypto'

function safeEqualHex(expected, received) {
  if (typeof received !== 'string' || !/^[a-f0-9]+$/i.test(received)) return false
  const a = Buffer.from(expected, 'hex')
  const b = Buffer.from(received, 'hex')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export function hmacHex(message, secret) {
  return crypto.createHmac('sha256', secret).update(message, typeof message === 'string' ? 'utf8' : undefined).digest('hex')
}

export function verifyPaymentSignature(identifier, paymentId, signature) {
  const secret = process.env.RAZORPAY_KEY_SECRET
  if (!secret) return false
  if (!identifier || !paymentId || !signature) return false
  const expected = hmacHex(`${identifier}|${paymentId}`, secret)
  return safeEqualHex(expected, signature)
}

// A subscription payment from Checkout is signed over "payment_id|subscription_id" (Razorpay's subscription docs). The
// "subscription_id|payment_id" order is accepted as well so that a real payment is never refused over the ordering.
export function verifySubscriptionSignature(subscriptionId, paymentId, signature) {
  const secret = process.env.RAZORPAY_KEY_SECRET
  if (!secret) return false
  if (!subscriptionId || !paymentId || !signature) return false
  return safeEqualHex(hmacHex(`${paymentId}|${subscriptionId}`, secret), signature)
    || safeEqualHex(hmacHex(`${subscriptionId}|${paymentId}`, secret), signature)
}

export function verifyWebhookSignature(rawBody, signature) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET
  if (!secret) return false
  if (!signature) return false
  // rawBody may be Buffer or string; both are OK for HMAC.
  const expected = hmacHex(rawBody, secret)
  return safeEqualHex(expected, signature)
}

// Redact secrets from any object before it hits logs.
export function scrubSecrets(obj) {
  if (!obj || typeof obj !== 'object') return obj
  const clone = Array.isArray(obj) ? [...obj] : { ...obj }
  const KEYS = /secret|password|token|api_key|authorization/i
  for (const k of Object.keys(clone)) {
    if (KEYS.test(k)) clone[k] = '***redacted***'
    else if (typeof clone[k] === 'object') clone[k] = scrubSecrets(clone[k])
  }
  return clone
}
