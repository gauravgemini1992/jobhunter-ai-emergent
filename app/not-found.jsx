'use client'
// v3.4.0 — Cinematic 404 page.
import Link from 'next/link'
import { GoldMandalaLogo, GradientButton } from '@/components/ds'
import { Home, Compass } from 'lucide-react'

export default function NotFound() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050308] flex items-center justify-center px-6">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 50% 40%, rgba(245,201,123,0.18) 0%, transparent 60%), radial-gradient(35% 45% at 20% 80%, rgba(168,139,250,0.14) 0%, transparent 60%)' }} />
        <svg className="absolute inset-0 h-full w-full opacity-40" viewBox="0 0 1600 900" aria-hidden>
          {Array.from({ length: 30 }).map((_, i) => {
            const x = (Math.sin(i * 3.7) * 0.5 + 0.5) * 1600
            const y = (Math.cos(i * 2.3) * 0.5 + 0.5) * 900
            return (
              <circle key={i} cx={x} cy={y} r={0.6 + (i % 4) * 0.3} fill="#F5C97B" opacity={0.4}>
                <animate attributeName="opacity" values="0.05;0.6;0.05" dur={`${5 + (i % 5)}s`} repeatCount="indefinite" />
              </circle>
            )
          })}
        </svg>
      </div>
      <div className="relative z-10 max-w-xl text-center">
        <div className="flex justify-center"><GoldMandalaLogo size={64} animated={false} /></div>
        <div className="mt-8 text-[10px] uppercase tracking-[0.34em] text-primary/70">404 · Off the map</div>
        <h1 className="mt-6 font-display text-6xl md:text-8xl leading-[0.98]">
          <span className="text-gold-gradient">Lost</span>{' '}
          <span className="italic text-purple-gradient">in space.</span>
        </h1>
        <p className="mt-6 text-[14px] leading-relaxed text-muted-foreground">
          The page you’re looking for drifted beyond our orbit. Let’s guide you back.
        </p>
        <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
          <Link href="/"><GradientButton variant="gold" icon={Home}>Return home</GradientButton></Link>
          <Link href="/dashboard"><GradientButton variant="purple" icon={Compass}>Open the OS</GradientButton></Link>
        </div>
        <div className="mt-14 flex items-center justify-center gap-3 text-[10px] uppercase tracking-[0.32em] text-muted-foreground/60">
          <span className="h-px w-8 bg-muted-foreground/30" />
          <span>Not Cooked Jobs · Career OS</span>
          <span className="h-px w-8 bg-muted-foreground/30" />
        </div>
      </div>
    </div>
  )
}
