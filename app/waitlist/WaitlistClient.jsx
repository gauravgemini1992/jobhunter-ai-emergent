'use client'
// v3.9.0 — Waitlist page. Posts to /api/waitlist (existing).
import { useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { GoldMandalaLogo, GradientButton } from '@/components/ds'
import { Crown, Loader2, CheckCircle2, Sparkles, ArrowRight } from 'lucide-react'

export function WaitlistClient() {
  const [email, setEmail] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [err, setErr] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    if (!email) return
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/beta/waitlist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, reason }) })
      if (r.ok) setDone(true)
      else setErr('Please double-check the email and try again.')
    } catch { setErr('Network hiccup — please try once more.') }
    setBusy(false)
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050308] text-foreground">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 20% 10%, rgba(245,201,123,0.14) 0%, transparent 60%), radial-gradient(35% 45% at 85% 90%, rgba(168,139,250,0.12) 0%, transparent 60%)' }} />
      </div>
      <div className="relative z-10">
        <MarketingHeader />
        <section className="container mx-auto px-6 pt-16 pb-24 max-w-2xl">
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
            <div className="flex justify-center mb-6"><GoldMandalaLogo size={56} animated={false} /></div>
            <div className="text-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-primary/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em] text-primary">
                <Crown className="h-3 w-3" /> Founding Member Waitlist
              </div>
              <h1 className="mt-8 font-display text-5xl leading-[1.02] md:text-7xl">
                <span className="text-gold-gradient">Join the</span><br />
                <span className="italic text-purple-gradient">founding cohort.</span>
              </h1>
              <p className="mt-6 mx-auto max-w-md text-[14px] leading-relaxed text-muted-foreground">
                We’re opening seats slowly to keep quality high. Founding Members get unlimited access, early features, and permanent recognition. No card required, ever, during Beta.
              </p>
            </div>

            {done ? (
              <div className="mt-12 glass rounded-3xl p-8 text-center">
                <div className="grid mx-auto h-14 w-14 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><CheckCircle2 className="h-6 w-6 text-primary" /></div>
                <div className="mt-6 font-display text-2xl">You’re on the list.</div>
                <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">We’ll email you the moment a seat opens. In the meantime — try the <Link href="/demo" className="underline underline-offset-4 text-primary">live demo</Link>.</p>
                <div className="mt-6"><Link href="/demo"><GradientButton variant="gold" icon={Sparkles}>Explore the demo</GradientButton></Link></div>
              </div>
            ) : (
              <form onSubmit={submit} className="mt-12 glass rounded-3xl p-6 md:p-8 space-y-4">
                <div>
                  <label className="block text-[11px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Email</label>
                  <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@work.com"
                    className="w-full h-12 rounded-2xl bg-white/[0.03] border border-white/[0.08] px-4 text-[14px] placeholder:text-muted-foreground/70 focus:outline-none focus:border-primary/50 focus:bg-white/[0.05]" />
                </div>
                <div>
                  <label className="block text-[11px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Why the Career OS (optional)</label>
                  <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What’s missing from your current tools…"
                    className="w-full rounded-2xl bg-white/[0.03] border border-white/[0.08] p-3 text-[13px] placeholder:text-muted-foreground/70 focus:outline-none focus:border-primary/50 focus:bg-white/[0.05] resize-none" />
                </div>
                {err && <div className="text-[12px] text-red-400">{err}</div>}
                <div className="flex items-center justify-between pt-2">
                  <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">We’ll only email about your seat.</span>
                  <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-primary to-secondary text-black text-[12px] uppercase tracking-[0.22em] font-semibold px-4 py-2 disabled:opacity-50">
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Crown className="h-3.5 w-3.5" />}
                    Request seat
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </section>
        <MarketingFooter />
      </div>
    </div>
  )
}
