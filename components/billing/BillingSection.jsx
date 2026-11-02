'use client'
// Settings -> Billing: the person's plan, what they have used this month, their extra video interviews and their own payments.
// One read (GET /api/billing/summary, see services/payments/billing-summary.js) feeds the whole page; the only thing it changes is
// "Cancel renewal" (POST /api/payments/subscription/cancel), which always lets the plan run to the end of the period already paid for.
//
// Mounted by app/(dashboard)/settings/page.jsx under ?tab=billing.
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Loader2, Mic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/packages/utils/cn'
import { formatResetDate } from '@/lib/billing/limit-error'
import { formatInr } from '@/services/entitlements/plan.catalog'
import { BUSINESS } from '@/packages/seo/business'
import RazorpayCheckoutButton from './razorpay-checkout-button'

const CARD = 'rounded-2xl border border-border/40 bg-background/40 p-5'
const EYEBROW = 'text-xs uppercase tracking-[0.18em] text-muted-foreground'

function fmtDate(iso, style = 'long') {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: style === 'long' ? 'long' : 'short', year: 'numeric' })
}

// ------------------------------------------------------------------ plan

const STATUS_BADGE = {
  free: { label: 'Free', variant: 'secondary' },
  active: { label: 'Active', variant: 'default' },
  cancelling: { label: 'Renewal cancelled', variant: 'outline' },
  pass: { label: 'Trial Pass', variant: 'secondary' },
}

// A "pass" is one payment for a period. The Trial Pass keeps its own badge; a paid plan bought the same way is simply Active.
function badgeFor(summary) {
  if (summary.status === 'pass' && !summary.plan?.trial) return { label: 'Active', variant: 'default' }
  return STATUS_BADGE[summary.status] || STATUS_BADGE.free
}

function planSentence(summary) {
  const { status, plan, subscription } = summary
  const ends = fmtDate(subscription?.ends_at)
  const renews = fmtDate(subscription?.renews_at || subscription?.ends_at)
  if (status === 'active') return renews ? `Renews on ${renews}.` : 'Your plan is active.'
  if (status === 'cancelling') return ends ? `Renewal cancelled. Your ${plan?.name || 'plan'} plan stays until ${ends}. Nothing is taken after that.` : 'Renewal cancelled. Your plan stays until the end of the period you paid for.'
  if (status === 'pass' && plan?.trial) return ends ? `Your Trial Pass ends on ${ends}. It does not renew.` : 'Your Trial Pass does not renew.'
  if (status === 'pass') return ends ? `Your ${plan?.name || 'plan'} plan runs until ${ends}. It does not renew, so nothing is charged again.` : `Your ${plan?.name || 'plan'} plan does not renew.`
  const w = summary.free_window
  if (status === 'free' && w?.locked) return `Your ${w.days} free days are over, so the tools are locked. You can still sign in and see everything you saved. The Trial Pass or a plan opens them again.`
  if (status === 'free' && w?.open) return `Your ${w.days} free days run until ${fmtDate(w.ends_at)}. After that the tools lock; you can still sign in and see everything you saved. The Trial Pass or a plan keeps them open.`
  return 'You are on the Free plan. Plans with more interviews and AI actions are on the pricing page.'
}

function PlanCard({ summary, onChanged, onExtended }) {
  const { plan, status, subscription } = summary
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const badge = badgeFor(summary)
  const ends = fmtDate(subscription?.ends_at)
  // A paid plan bought as a pass can have more time added while it runs (the new period starts when this one ends).
  const canExtend = summary.billing_mode === 'passes' && status === 'pass' && !plan?.trial && plan?.price_paise > 0 && summary.payments_enabled && !!summary.pass_period_label

  async function cancelRenewal() {
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/payments/subscription/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || data.ok === false) throw new Error(data.error || 'We could not cancel the renewal just now. Nothing has changed.')
      setConfirming(false)
      toast.success(data.ends_at ? `Renewal cancelled. Your plan stays until ${fmtDate(data.ends_at)}.` : 'Renewal cancelled.')
      await onChanged()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={CARD} data-testid="billing-plan" data-status={status}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={EYEBROW}>Your plan</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h4 className="text-2xl font-semibold" data-testid="plan-name">{plan?.name || 'Free'}</h4>
            {plan?.price_label && plan.price_label !== plan.name ? <span className="text-sm text-muted-foreground" data-testid="plan-price">{plan.price_label}</span> : null}
          </div>
        </div>
        <Badge variant={badge.variant} className="rounded-full" data-testid="plan-status">{badge.label}</Badge>
      </div>

      <p className="mt-3 text-sm text-muted-foreground" data-testid="plan-sentence">{planSentence(summary)}</p>

      {confirming ? (
        <div role="group" aria-label="Confirm cancelling the renewal" className="mt-4 rounded-2xl border border-destructive/30 bg-destructive/5 p-4" data-testid="cancel-confirm">
          <p className="text-sm font-medium">Cancel the renewal of your {plan?.name} plan?</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {ends ? `You keep your plan until ${ends}. ` : 'You keep your plan until the end of the period you have paid for. '}
            We will not charge you again after that. You can choose a plan again whenever you like.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="destructive" className="rounded-2xl" disabled={busy} onClick={cancelRenewal} data-testid="cancel-confirm-yes">
              {busy ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> Cancelling…</>) : 'Yes, cancel renewal'}
            </Button>
            <Button type="button" variant="outline" className="rounded-2xl" disabled={busy} onClick={() => { setConfirming(false); setError(null) }} data-testid="cancel-confirm-no">Keep my plan</Button>
          </div>
          {error ? <p role="alert" className="mt-2 text-sm text-destructive" data-testid="cancel-error">{error}</p> : null}
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {subscription?.can_cancel ? (
            <Button type="button" variant="outline" className="rounded-2xl" onClick={() => setConfirming(true)} data-testid="cancel-renewal">Cancel renewal</Button>
          ) : null}
          {canExtend ? (
            <RazorpayCheckoutButton planCode={plan.code} className="rounded-2xl" onSuccess={(_response, result) => onExtended?.(result)}>
              Add another {summary.pass_period_label}, {formatInr(plan.price_paise)}
            </RazorpayCheckoutButton>
          ) : null}
          {status !== 'active' ? (
            <Button asChild variant="outline" className="rounded-2xl"><Link href="/pricing">See plans</Link></Button>
          ) : null}
        </div>
      )}
      {canExtend && !confirming ? (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="extend-note">The added time starts when your current time ends, so no day is lost. Nothing renews by itself.</p>
      ) : null}
    </div>
  )
}

// ------------------------------------------------------------------ usage

function Meter({ m }) {
  const limited = m.included && !m.unlimited && Number.isFinite(m.limit) && m.limit > 0
  const pct = limited ? Math.min(100, Math.round((m.used / m.limit) * 100)) : 0
  const tone = pct >= 100 ? 'bg-destructive' : pct >= 80 ? 'bg-amber-500' : 'bg-primary'
  const value = !m.included ? 'Not included' : m.unlimited ? 'Unlimited' : `${m.used} of ${m.limit} used`
  const extra = m.key === 'voice_interviews' && m.credits > 0 ? `${m.credits} extra ${m.credits === 1 ? 'interview' : 'interviews'} in your account` : null
  return (
    <li data-testid={`meter-${m.key}`} data-used={m.used} data-limit={m.limit ?? ''}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium">{m.label}</span>
        <span className="text-sm text-muted-foreground tabular-nums" data-testid={`meter-${m.key}-value`}>{value}</span>
      </div>
      {limited ? (
        <div
          role="progressbar"
          aria-label={`${m.label}: ${m.used} of ${m.limit} used`}
          aria-valuemin={0}
          aria-valuemax={m.limit}
          aria-valuenow={Math.min(m.used, m.limit)}
          className="mt-2 h-2 w-full overflow-hidden rounded-full bg-foreground/10"
        >
          <div className={cn('h-full rounded-full transition-all', tone)} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
      {limited || extra ? (
        <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
          {limited ? <span>{m.remaining} left</span> : <span />}
          {extra ? <span>{extra}</span> : null}
        </div>
      ) : null}
    </li>
  )
}

function UsageCard({ usage, windowed = false }) {
  const resets = usage.find((m) => m.included && m.resets_at)?.resets_at
  const when = formatResetDate(resets)
  return (
    <div className={CARD} data-testid="billing-usage">
      <div className={EYEBROW}>{windowed ? 'Used in your free days' : 'Used this month'}</div>
      <ul className="mt-3 space-y-4">
        {usage.map((m) => <Meter key={m.key} m={m} />)}
      </ul>
      {when ? <p className="mt-4 text-xs text-muted-foreground" data-testid="usage-resets">Allowances start again on {when} (UTC).</p> : null}
    </div>
  )
}

// ------------------------------------------------------------------ extra video interviews

function VoiceCreditsCard({ summary, onPurchased }) {
  const { voice_credits: credits, voice_pack: pack, payments_enabled: enabled, support_email: email } = summary
  const label = `Buy extra video interview, ${pack.price_label}`
  return (
    <div className={CARD} data-testid="billing-credits">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
          <Mic className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className={EYEBROW}>Extra video interviews</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums" data-testid="credit-balance">{credits.balance}</span>
            <span className="text-sm text-muted-foreground">in your account</span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            An extra video interview is one video interview (or a voice-only one, if you prefer) on top of whatever your plan includes. It is used after your
            plan&apos;s monthly ones, and it never expires. If you have not used it, write to {email} within {BUSINESS.policy.refundWindowWorkingDays} working days of paying and we will refund it.
          </p>
          <div className="mt-3">
            {enabled ? (
              <RazorpayCheckoutButton planCode={pack.code} className="rounded-2xl" onSuccess={(_response, result) => onPurchased(result)}>
                {label}
              </RazorpayCheckoutButton>
            ) : (
              <div>
                <Button type="button" disabled aria-disabled="true" className="rounded-2xl" data-testid="buy-disabled">Payments opening soon</Button>
                <p className="mt-1 text-xs text-muted-foreground">Write to {email} and we will set you up.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ payment history

const STATUS_TONE = { captured: 'text-foreground', refunded: 'text-muted-foreground', partially_refunded: 'text-muted-foreground', authorized: 'text-amber-500', failed: 'text-destructive' }

function statusText(p) {
  return p.refunded_label ? `${p.status_label} (${p.refunded_label})` : p.status_label
}

function HistoryCard({ payments }) {
  return (
    <div className={CARD} data-testid="billing-history">
      <div className={EYEBROW}>Payment history</div>
      {payments.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="history-empty">No payments yet. When you pay for a plan or an extra video interview, it shows up here.</p>
      ) : (
        <>
          <table className="mt-3 hidden w-full text-sm md:table" data-testid="history-table">
            <thead>
              <tr className="text-left text-xs uppercase tracking-[0.12em] text-muted-foreground">
                <th scope="col" className="pb-2 font-medium">Date</th>
                <th scope="col" className="pb-2 font-medium">For</th>
                <th scope="col" className="pb-2 text-right font-medium">Amount</th>
                <th scope="col" className="pb-2 pl-4 font-medium">Status</th>
                <th scope="col" className="pb-2 pl-4 font-medium">Payment id</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.payment_id} className="border-t border-border/30" data-testid="history-row">
                  <td className="py-2.5 pr-3 whitespace-nowrap">{fmtDate(p.date, 'short') || '-'}</td>
                  <td className="py-2.5 pr-3">{p.plan_name || 'Payment'}</td>
                  <td className="py-2.5 text-right tabular-nums">{p.amount_label || '-'}</td>
                  <td className={cn('py-2.5 pl-4', STATUS_TONE[p.status])}>{statusText(p)}</td>
                  <td className="py-2.5 pl-4 font-mono text-xs text-muted-foreground">{p.payment_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="mt-3 divide-y divide-border/30 md:hidden" data-testid="history-list">
            {payments.map((p) => (
              <li key={p.payment_id} className="py-3" data-testid="history-item">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium">{p.plan_name || 'Payment'}</span>
                  <span className="text-sm tabular-nums">{p.amount_label || '-'}</span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
                  <span>{fmtDate(p.date, 'short') || '-'}</span>
                  <span className={STATUS_TONE[p.status]}>{statusText(p)}</span>
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-muted-foreground">{p.payment_id}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ the section

export default function BillingSection() {
  const [summary, setSummary] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const alive = useRef(true)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/billing/summary', { cache: 'no-store' })
      const data = await res.json().catch(() => null)
      if (!alive.current) return
      if (!res.ok || !data || !Array.isArray(data.usage)) throw new Error(data?.error || 'We could not load your billing details.')
      setSummary(data); setError(null)
    } catch (e) {
      if (alive.current) setError(e.message || 'We could not load your billing details.')
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    alive.current = true
    load()
    return () => { alive.current = false }
  }, [load])

  // A paid extra video interview is added by the webhook if Razorpay was slow; look again a couple of times.
  const afterPurchase = useCallback(async (result) => {
    toast.success(result?.status === 'pending' ? 'Payment received. Your extra video interview will show here in a moment.' : 'Your extra video interview has been added.')
    await load()
    if (result?.status === 'pending') { setTimeout(load, 5000); setTimeout(load, 15000) }
  }, [load])

  // The same for time added to a plan.
  const afterExtend = useCallback(async (result) => {
    toast.success(result?.status === 'pending' ? 'Payment received. The added time will show here in a moment.' : 'Time added to your plan.')
    await load()
    if (result?.status === 'pending') { setTimeout(load, 5000); setTimeout(load, 15000) }
  }, [load])

  return (
    <section data-testid="billing-section" aria-labelledby="billing-title">
      <h3 id="billing-title" className="font-semibold mb-1">Billing</h3>
      <p className="text-sm text-muted-foreground mb-5">Your plan, what you have used this month, your extra video interviews and your payments.</p>

      {loading && !summary ? (
        <div className="space-y-4" role="status" aria-label="Loading your billing details" data-testid="billing-loading">
          {[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl border border-border/40 bg-background/40" />)}
        </div>
      ) : null}

      {error && !summary ? (
        <div role="alert" className={CARD} data-testid="billing-error">
          <p className="text-sm">{error}</p>
          <Button type="button" variant="outline" className="mt-3 rounded-2xl" onClick={() => { setLoading(true); setError(null); load() }}>Try again</Button>
        </div>
      ) : null}

      {summary ? (
        <div className="space-y-4">
          <PlanCard summary={summary} onChanged={load} onExtended={afterExtend} />
          <UsageCard usage={summary.usage} windowed={!!summary.free_window} />
          <VoiceCreditsCard summary={summary} onPurchased={afterPurchase} />
          <HistoryCard payments={summary.payments || []} />
          <p className="text-xs text-muted-foreground">
            Questions about a payment? Write to <a className="underline" href={`mailto:${summary.support_email}`}>{summary.support_email}</a>.
            Our <Link href="/refund" className="underline">cancellation and refund policy</Link> explains how refunds work.
          </p>
        </div>
      ) : null}
    </section>
  )
}
