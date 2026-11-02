'use client'
// The one button that takes a payment: the pricing page, Settings -> Billing and the "limit reached" notice all use it.
//
//   <RazorpayCheckoutButton planCode="basic_monthly" onSuccess={(razorpayResponse, result) => ...}>Choose Basic</RazorpayCheckoutButton>
//   <RazorpayCheckoutButton planCode="voice_pack_1">Buy extra video interview, ₹99</RazorpayCheckoutButton>
//
// What happens on a click:
//   1. Ask OUR server for an order or a subscription (/api/payments/checkout). The browser sends a plan code and nothing else that
//      matters: the price, the person and the plan are decided on the server.
//   2. Open Razorpay Checkout with what the server returned.
//   3. When Razorpay says "paid", send the proof (payment id + signature) to /api/payments/verify. The server checks the signature,
//      asks Razorpay what really happened and switches the plan on (or adds the interview). The webhook does the same job, so a
//      closed tab or a slow network still ends well. This component only reports; it never grants anything itself.
//
// Payments that are not set up yet (the server answers 503 PAYMENTS_NOT_CONFIGURED) show a plain "payments open soon" note, not an error.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2 } from 'lucide-react'

const BRAND = 'Not Cooked Jobs'
const OPEN_SOON = 'Payments open soon. Write to billing@notcookedjobs.com and we will set you up.'
const STILL_CONFIRMING = 'We have your payment and are still confirming it. This can take a minute. Your plan will show in Settings, then Billing.'
const VERIFY_TRIES = 6
const VERIFY_WAIT_MS = 2000

function loadCheckoutScript() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject(new Error('client only'))
    if (window.Razorpay) return resolve()
    const s = document.createElement('script')
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('We could not load the payment window. Check your connection and try again.'))
    document.body.appendChild(s)
  })
}

// Errors from our own API keep their code and HTTP status, so the button can tell "payments not set up" from a real failure.
async function apiJson(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || `Something went wrong (${res.status}). Nothing was charged.`), { code: data.code || null, status: res.status, data })
  return data
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Exactly the fields the server needs: an order payment carries the order id, a subscription payment carries the subscription id.
function proofFor(checkout, response) {
  const base = { razorpay_payment_id: response?.razorpay_payment_id, razorpay_signature: response?.razorpay_signature }
  return checkout.kind === 'subscription'
    ? { ...base, razorpay_subscription_id: response?.razorpay_subscription_id }
    : { ...base, razorpay_order_id: response?.razorpay_order_id }
}

// "pending" means the payment is real but Razorpay has not finished with it yet: ask again a few times, then leave it to the webhook.
async function confirmPayment(proof) {
  let result = null
  for (let i = 0; i < VERIFY_TRIES; i++) {
    result = await apiJson('/api/payments/verify', proof)
    if (result?.status !== 'pending') return result
    if (i < VERIFY_TRIES - 1) await wait(VERIFY_WAIT_MS)
  }
  return result
}

export default function RazorpayCheckoutButton({ planCode, children = 'Upgrade', className = '', variant = 'default', size = 'default', onSuccess, onFailure, prefill = {}, disabled = false }) {
  const [phase, setPhase] = useState('idle') // idle | opening | paying | confirming
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const busy = phase !== 'idle'

  function fail(e) {
    setError(e?.message || 'The payment did not go through. Nothing was charged.')
    setPhase('idle')
    onFailure?.(e)
  }

  async function handleClick() {
    setPhase('opening'); setError(null); setNotice(null)
    try {
      // 1. Our server makes the order or subscription at the catalog price.
      const checkout = await apiJson('/api/payments/checkout', { planCode })
      if (!checkout.key_id) { setNotice(OPEN_SOON); setPhase('idle'); onFailure?.(Object.assign(new Error(OPEN_SOON), { code: 'PAYMENTS_NOT_CONFIGURED' })); return }
      await loadCheckoutScript()

      // 2. Razorpay Checkout.
      const base = {
        key: checkout.key_id,
        name: BRAND,
        description: checkout.plan?.name || planCode,
        currency: checkout.plan?.currency || 'INR',
        theme: { color: '#0f172a' },
        prefill,
        modal: { ondismiss: () => setPhase((p) => (p === 'paying' ? 'idle' : p)) },
        handler: async (response) => {
          // 3. Proof of payment to our server.
          setPhase('confirming')
          try {
            const result = await confirmPayment(proofFor(checkout, response))
            if (result?.status === 'rejected') { fail(Object.assign(new Error(result.message || 'We could not match this payment to your order. If you were charged, write to billing@notcookedjobs.com.'), { code: 'PAYMENT_REJECTED' })); return }
            if (result?.status === 'pending') setNotice(STILL_CONFIRMING)
            setPhase('idle')
            onSuccess?.(response, result)
          } catch (e) { fail(e) }
        },
      }
      const options = checkout.kind === 'subscription'
        ? { ...base, subscription_id: checkout.subscription_id }
        : { ...base, order_id: checkout.order_id, amount: checkout.amount }

      const rzp = new window.Razorpay(options)
      rzp.on('payment.failed', (resp) => fail(Object.assign(new Error(resp?.error?.description || 'The payment did not go through. Nothing was charged.'), { code: 'PAYMENT_FAILED' })))
      setPhase('paying')
      rzp.open()
    } catch (e) {
      if (e?.code === 'PAYMENTS_NOT_CONFIGURED') { setNotice(e.message || OPEN_SOON); setPhase('idle'); onFailure?.(e); return }
      fail(e)
    }
  }

  const label = phase === 'confirming' ? 'Confirming…' : 'Opening…'
  return (
    <div className="inline-flex flex-col gap-1" data-testid="checkout-button">
      <Button type="button" disabled={busy || disabled} onClick={handleClick} className={className} variant={variant} size={size} data-plan={planCode}>
        {busy ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> {label}</>) : children}
      </Button>
      {notice ? <p role="status" data-testid="checkout-notice" className="text-xs text-muted-foreground max-w-xs">{notice}</p> : null}
      {error ? <p role="alert" data-testid="checkout-error" className="text-xs text-destructive max-w-xs">{error}</p> : null}
    </div>
  )
}
