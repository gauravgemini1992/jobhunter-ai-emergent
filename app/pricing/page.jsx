'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Check, Crown, ArrowRight, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { SignedIn, SignedOut } from '@clerk/nextjs'

function formatPrice(paise, currency = 'INR') {
  if (paise === 0) return 'Custom'
  const symbols = { INR: '₹', USD: '$', EUR: '€', GBP: '£' }
  return `${symbols[currency] || currency} ${(paise / 100).toLocaleString('en-IN')}`
}

export default function PricingPage() {
  const [plans, setPlans] = useState([])
  const [loading, setLoading] = useState(true)
  const [checkingOut, setCheckingOut] = useState(null)

  useEffect(() => { (async () => { const r = await fetch('/api/pricing/plans'); const d = await r.json(); setPlans(d.items || []); setLoading(false) })() }, [])

  const checkout = async (code) => {
    setCheckingOut(code)
    try {
      const r = await fetch('/api/subscription/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planCode: code }) })
      const d = await r.json()
      if (r.status === 401) { window.location.href = '/sign-up'; return }
      if (!r.ok) throw new Error(d.error || 'Checkout failed')
      toast.success('Draft subscription created. Razorpay integration pending API keys.', { description: d.note })
    } catch (e) { toast.error(e.message) } finally { setCheckingOut(null) }
  }

  return (
    <div className="min-h-screen grid-bg">
      <header className="px-6 md:px-10 py-5 flex items-center justify-between max-w-7xl mx-auto">
        <Link href="/" className="flex items-center gap-3">
          <div className="w-10 h-10 hexagon gradient-purple grid place-items-center purple-glow"><span className="text-white font-bold text-[10px]">NCJ</span></div>
          <div><div className="font-semibold text-sm tracking-tight">Not Cooked Jobs</div><div className="text-[10px] text-muted-foreground uppercase tracking-wider">Pricing</div></div>
        </Link>
        <div className="flex items-center gap-3">
          <SignedOut><Link href="/sign-in"><Button variant="ghost" className="rounded-2xl">Sign in</Button></Link></SignedOut>
          <SignedIn><Link href="/dashboard"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2">Dashboard <ArrowRight className="w-4 h-4" /></Button></Link></SignedIn>
        </div>
      </header>

      <section className="px-6 md:px-10 pt-10 pb-6 max-w-5xl mx-auto text-center">
        <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 mb-4 gap-1.5"><Sparkles className="w-3 h-3" /> Simple, transparent pricing</Badge>
        <h1 className="text-4xl md:text-5xl font-semibold tracking-tight">Start for <span className="gradient-text">₹20</span>, grow your career for a lifetime</h1>
        <p className="text-muted-foreground mt-4 max-w-2xl mx-auto">7-day full-access trial. Cancel anytime. Prices in INR (₹). Configurable by admin — no code changes needed.</p>
      </section>

      {loading ? <div className="text-center py-20 text-muted-foreground">Loading plans…</div> :
        <section className="px-6 md:px-10 pb-16 max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          {plans.map(plan => {
            const featured = plan.code === 'monthly'
            return (
              <GlassCard key={plan.code} strong={featured} className={`p-6 flex flex-col ${featured ? 'ring-1 ring-purple-500/40 relative' : ''}`}>
                {featured && <Badge className="absolute -top-2 left-6 bg-purple-500 text-white border-0">Most Popular</Badge>}
                {plan.savings_percent && <Badge className="self-start mb-2 bg-emerald-500/15 text-emerald-300 border-emerald-500/30">Save {plan.savings_percent}%</Badge>}
                <div className="font-semibold">{plan.name}</div>
                <div className="text-xs text-muted-foreground mt-1 mb-4">{plan.description}</div>
                <div className="mb-4">
                  <span className="text-3xl font-semibold tracking-tight">{formatPrice(plan.amount_paise, plan.currency)}</span>
                  {plan.interval !== 'custom' && <span className="text-xs text-muted-foreground ml-1">/ {plan.interval_count > 1 ? `${plan.interval_count} ` : ''}{plan.interval}{plan.interval_count > 1 ? 's' : ''}</span>}
                </div>
                <ul className="space-y-2 mb-6 flex-1">
                  {(plan.features || []).map((f, i) => <li key={i} className="text-sm flex gap-2"><Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />{f}</li>)}
                </ul>
                {plan.contact_sales ? <Button variant="outline" className="w-full rounded-2xl border-border/60">Contact Sales</Button> :
                  <Button onClick={() => checkout(plan.code)} disabled={checkingOut === plan.code} className={`w-full rounded-2xl gap-2 ${featured ? 'bg-purple-500 hover:bg-purple-600 purple-glow' : 'bg-white/10 hover:bg-white/15'}`}>
                    {checkingOut === plan.code ? 'Processing…' : (<><Crown className="w-4 h-4" /> Get Started</>)}
                  </Button>
                }
              </GlassCard>
            )
          })}
        </section>
      }

      <footer className="border-t border-border/40 py-6 text-center text-xs text-muted-foreground">Payments powered by Razorpay (once API keys added). All prices configurable by admin.</footer>
    </div>
  )
}
