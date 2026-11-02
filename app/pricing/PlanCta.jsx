'use client'
// The call-to-action button of one plan card on /pricing.
//
// Signed out: a link to sign up (and come back here). Signed in: the Razorpay checkout button from components/billing.
// The server page decides `paymentsEnabled` (it checks that a Razorpay key is configured); when it is false every paid plan
// shows a disabled "Payments opening soon" button instead of a checkout button, so the page never offers a payment it
// cannot take. The Free plan never needs a payment.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import RazorpayCheckoutButton from '@/components/billing/razorpay-checkout-button'

const BASE = 'inline-flex w-full items-center justify-center rounded-full border px-4 py-2.5 text-center text-[11px] font-semibold uppercase tracking-[0.18em] transition'
const PRIMARY = `${BASE} border-primary/40 bg-primary/15 text-primary hover:bg-primary/25`
const QUIET = `${BASE} border-white/15 bg-white/[0.04] text-foreground hover:border-primary/40`
const DISABLED = `${BASE} cursor-not-allowed border-white/10 bg-white/[0.03] text-muted-foreground opacity-80`

export function PlanCta({ planCode, name, free = false, paymentsEnabled = false, label }) {
  const router = useRouter()

  if (free) {
    return (
      <>
        <SignedOut><Link href="/sign-up" className={QUIET}>Start free</Link></SignedOut>
        <SignedIn><Link href="/dashboard" className={QUIET}>Open your dashboard</Link></SignedIn>
      </>
    )
  }

  if (!paymentsEnabled) {
    return (
      <button type="button" disabled aria-disabled="true" aria-label={`${name}: payments opening soon`} className={DISABLED}>
        Payments opening soon
      </button>
    )
  }

  return (
    <>
      <SignedOut>
        <Link href="/sign-up?redirect_url=%2Fpricing" className={PRIMARY}>Sign up to choose</Link>
      </SignedOut>
      <SignedIn>
        {/* The checkout button draws its own wrapper, which is only as wide as its text. Stretch that wrapper so the button
            fills the card like the other buttons do. */}
        <div className="w-full [&>div]:flex [&>div]:w-full">
          <RazorpayCheckoutButton
            planCode={planCode}
            className={`${PRIMARY} h-auto`}
            onSuccess={() => router.push('/settings?tab=billing')}
          >
            {label || `Choose ${name}`}
          </RazorpayCheckoutButton>
        </div>
      </SignedIn>
    </>
  )
}
