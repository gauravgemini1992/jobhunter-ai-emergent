// Lazy Razorpay SDK client. Throws only when credentials are actually missing
// at CALL TIME — so importing this module never crashes the boot.
import Razorpay from 'razorpay'

let _client = null
let _mode = null

export function razorpayConfigured() {
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
}

export function razorpayMode() {
  const id = process.env.RAZORPAY_KEY_ID || ''
  if (id.startsWith('rzp_live_')) return 'live'
  if (id.startsWith('rzp_test_')) return 'test'
  return process.env.RAZORPAY_MODE || 'test'
}

export function getRazorpayClient() {
  if (!razorpayConfigured()) {
    const err = new Error('Razorpay credentials not configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET)')
    err.code = 'RZP_NOT_CONFIGURED'
    throw err
  }
  const currentMode = razorpayMode()
  if (!_client || _mode !== currentMode) {
    _client = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
    _mode = currentMode
  }
  return _client
}

export function verifyEnv() {
  const errors = []
  const warnings = []
  if (!process.env.RAZORPAY_KEY_ID) errors.push('RAZORPAY_KEY_ID missing')
  if (!process.env.RAZORPAY_KEY_SECRET) errors.push('RAZORPAY_KEY_SECRET missing')
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) errors.push('RAZORPAY_WEBHOOK_SECRET missing (webhooks will be rejected)')
  const id = process.env.RAZORPAY_KEY_ID || ''
  if (id && !id.startsWith('rzp_test_') && !id.startsWith('rzp_live_')) warnings.push('RAZORPAY_KEY_ID does not look like a Razorpay key (expected rzp_test_* or rzp_live_*)')
  if (id.startsWith('rzp_live_') && (process.env.RAZORPAY_MODE || 'test') !== 'live') warnings.push('RAZORPAY_KEY_ID is live but RAZORPAY_MODE != live')
  if (!process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID) warnings.push('NEXT_PUBLIC_RAZORPAY_KEY_ID missing (frontend will not be able to open checkout)')
  else if (process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID !== process.env.RAZORPAY_KEY_ID) warnings.push('NEXT_PUBLIC_RAZORPAY_KEY_ID differs from RAZORPAY_KEY_ID')
  return { ok: errors.length === 0, configured: razorpayConfigured(), mode: razorpayMode(), errors, warnings }
}
