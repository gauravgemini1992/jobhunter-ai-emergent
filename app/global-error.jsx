'use client'
// v3.4.0 — Cinematic 500 error page (global).
import { useEffect } from 'react'
import Link from 'next/link'
import { GoldMandalaLogo, GradientButton } from '@/components/ds'
import { RotateCcw, Home, AlertOctagon } from 'lucide-react'

export default function GlobalError({ error, reset }) {
  useEffect(() => {
    if (typeof window !== 'undefined') {
      // Provider-agnostic: forward to /api/log/client-error (adapter will forward
      // to Sentry / Better Stack when configured in Wave 4).
      try {
        fetch('/api/log/client-error', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: error?.message, digest: error?.digest, source: 'global-error' }) })
      } catch (_) {}
    }
  }, [error])

  return (
    <html>
      <body className="m-0 bg-[#050308] text-foreground">
        <div className="relative min-h-screen overflow-hidden flex items-center justify-center px-6">
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute inset-0"
                 style={{ background: 'radial-gradient(50% 60% at 50% 40%, rgba(248,113,113,0.10) 0%, transparent 65%), radial-gradient(35% 45% at 20% 80%, rgba(245,201,123,0.12) 0%, transparent 60%)' }} />
          </div>
          <div className="relative z-10 max-w-xl text-center">
            <div className="grid mx-auto h-20 w-20 place-items-center rounded-3xl border border-primary/25 bg-primary/10">
              <AlertOctagon className="h-9 w-9 text-primary" />
            </div>
            <div className="mt-8 text-[10px] uppercase tracking-[0.34em] text-primary/70">500 · Storm in orbit</div>
            <h1 className="mt-5 font-display text-5xl md:text-7xl leading-[0.98]">
              <span className="text-gold-gradient">Something</span>{' '}
              <span className="italic text-purple-gradient">broke.</span>
            </h1>
            <p className="mt-6 text-[14px] leading-relaxed text-muted-foreground">
              We’ve logged this quietly. Please retry — the AI never forgets your work.
              {error?.digest && <span className="block mt-2 text-[10px] font-mono text-muted-foreground/60">ref · {error.digest}</span>}
            </p>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
              <button onClick={() => reset()}><GradientButton variant="gold" icon={RotateCcw}>Try again</GradientButton></button>
              <Link href="/"><GradientButton variant="purple" icon={Home}>Return home</GradientButton></Link>
            </div>
          </div>
        </div>
      </body>
    </html>
  )
}
