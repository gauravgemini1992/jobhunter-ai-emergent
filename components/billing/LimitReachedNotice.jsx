'use client'
// What a person sees when starting an interview was refused because an allowance is used up (or video is not part of their plan).
//
//   const res = await fetch('/api/interview/start', { method: 'POST', body })
//   const data = await res.json().catch(() => null)
//   const limit = parseLimitError(data, res.status)            // lib/billing/limit-error.js; null when it is not a limit error
//   if (limit) { setLimit(limit); return }
//   ...
//   {limit ? <LimitReachedNotice limit={limit} onPurchased={() => { setLimit(null); startInterview() }} onDismiss={() => setLimit(null)} /> : null}
//
// It names the limit in plain words, says when the allowance starts again, and (for video and voice) offers the extra video
// interview for the price the server sent, next to a link to the plans. Nothing here is charged by the notice itself: the button is
// the same checkout button the rest of the site uses.
//
// `onPurchased(result)` runs once the extra video interview is paid for and confirmed (result.status is "complete", or "pending"
// when Razorpay is still finishing; the credit then lands within a minute, and starting again before that can show this notice once more).
import Link from 'next/link'
import { Mic, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import RazorpayCheckoutButton from './razorpay-checkout-button'

export default function LimitReachedNotice({ limit, onPurchased, onDismiss, className = '' }) {
  if (!limit) return null
  const pack = limit.canBuyVoicePack ? limit.voicePack : null
  const Icon = limit.kind === 'text' ? MessageSquare : Mic
  return (
    <div
      role="alert"
      data-testid="limit-reached-notice"
      data-code={limit.code}
      className={`rounded-2xl border border-primary/25 bg-primary/10 p-5 ${className}`}
    >
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-foreground">{limit.headline}</h3>
          {limit.detail ? <p className="mt-1 text-sm text-muted-foreground">{limit.detail}</p> : null}
          {limit.code === 'QUOTA_EXCEEDED' && limit.limit > 0 && limit.used !== null ? (
            <p className="mt-2 text-xs uppercase tracking-[0.18em] text-muted-foreground" data-testid="limit-usage">
              {limit.used} of {limit.limit} used this month
            </p>
          ) : null}

          <div className="mt-4 flex flex-wrap items-start gap-3">
            {pack ? (
              <RazorpayCheckoutButton
                planCode={pack.code}
                className="rounded-2xl"
                onSuccess={(_response, result) => onPurchased?.(result)}
              >
                Buy extra video interview, {pack.priceLabel}
              </RazorpayCheckoutButton>
            ) : null}
            <Button asChild variant="outline" className="rounded-2xl">
              <Link href={limit.upgradeUrl || '/pricing'}>See plans</Link>
            </Button>
            {onDismiss ? (
              <Button type="button" variant="ghost" className="rounded-2xl" onClick={onDismiss}>Not now</Button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
