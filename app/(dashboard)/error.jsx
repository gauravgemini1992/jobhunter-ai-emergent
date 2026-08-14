'use client'
// v3.4.0 — Cinematic error page for the (dashboard) segment.
import { useEffect } from 'react'
import Link from 'next/link'
import { GradientButton } from '@/components/ds'
import { RotateCcw, Home, AlertOctagon } from 'lucide-react'

export default function DashboardError({ error, reset }) {
  useEffect(() => {
    try {
      fetch('/api/log/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: error?.message, digest: error?.digest, source: 'dashboard-error' }) })
    } catch (_) {}
  }, [error])

  return (
    <div className="relative min-h-[70vh] flex items-center justify-center">
      <div className="glass rounded-3xl p-10 max-w-lg text-center">
        <div className="grid mx-auto h-14 w-14 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
          <AlertOctagon className="h-6 w-6 text-primary" />
        </div>
        <div className="mt-6 text-[10px] uppercase tracking-[0.32em] text-primary/70">Room offline</div>
        <h2 className="mt-3 font-display text-3xl leading-tight">
          <span className="text-gold-gradient">This room</span>{' '}
          <span className="italic text-purple-gradient">hit turbulence.</span>
        </h2>
        <p className="mt-4 text-[13px] text-muted-foreground">
          Nothing you did wrong. We’ve logged the incident — try again or head back to your Command Center.
          {error?.digest && <span className="block mt-2 text-[10px] font-mono text-muted-foreground/60">ref · {error.digest}</span>}
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <button onClick={() => reset()}><GradientButton variant="gold" icon={RotateCcw} size="sm">Try again</GradientButton></button>
          <Link href="/dashboard"><GradientButton variant="purple" icon={Home} size="sm">Command Center</GradientButton></Link>
        </div>
      </div>
    </div>
  )
}
