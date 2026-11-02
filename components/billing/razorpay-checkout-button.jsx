'use client'
// Razorpay Checkout Button — provider-agnostic entry point for the UI.
// Loads checkout.js on demand, opens the modal with the payload our backend
// returned from /api/payments/checkout. Webhook is the fulfillment source of
// truth — this component never grants access on its own.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2 } from 'lucide-react'

function loadCheckoutScript() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject(new Error('client only'))
    if (window.Razorpay) return resolve()
    const s = document.createElement('script')
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('failed to load Razorpay Checkout'))
    document.body.appendChild(s)
  })
}

async function apiJson(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`)
  return data
}

export default function RazorpayCheckoutButton({ planCode, children = 'Upgrade', className = '', variant = 'default', size = 'default', onSuccess, onFailure, prefill = {} }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function handleClick() {
    setBusy(true); setError(null)
    try {
      await loadCheckoutScript()
      // 1. Ask our backend for an order or subscription.
      const checkout = await apiJson('/api/payments/checkout', { planCode })
      if (!checkout.key_id) throw new Error('Payment gateway is not configured yet. Please try again later.')

      // 2. Build Razorpay options depending on kind.
      const base = {
        key: checkout.key_id,
        name: 'Not Cooked Jobs',
        description: checkout.plan?.name || planCode,
        currency: checkout.plan?.currency || 'INR',
        theme: { color: '#0f172a' },
        prefill,
        notes: { planCode },
        modal: { ondismiss: () => setBusy(false) },
        handler: async (response) => {
          try {
            await apiJson('/api/payments/verify', response)
            // Poll /api/entitlements/me once so the UI sees the fresh plan quickly.
            // (Webhook is the source of truth; this is only for UX responsiveness.)
            setTimeout(() => { onSuccess?.(response) }, 800)
          } catch (e) {
            onFailure?.(e); setError(e.message)
          } finally { setBusy(false) }
        },
      }
      const opts = checkout.kind === 'subscription'
        ? { ...base, subscription_id: checkout.subscription_id }
        : { ...base, order_id: checkout.order_id, amount: checkout.amount }

      const rzp = new window.Razorpay(opts)
      rzp.on('payment.failed', (resp) => { setError(resp?.error?.description || 'Payment failed'); onFailure?.(resp); setBusy(false) })
      rzp.open()
    } catch (e) {
      setError(e.message); setBusy(false); onFailure?.(e)
    }
  }

  return (
    <div className="inline-flex flex-col gap-1">
      <Button disabled={busy} onClick={handleClick} className={className} variant={variant} size={size}>
        {busy ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Opening…</>) : children}
      </Button>
      {error ? <p className="text-xs text-destructive max-w-xs">{error}</p> : null}
    </div>
  )
}
