// v3.6.0 — Trust Center detail layout (shared).
import Link from 'next/link'
import { GoldMandalaLogo } from '@/components/ds'
import { ArrowLeft, Shield } from 'lucide-react'

export function TrustPageShell({ eyebrow, title, emphasis, tone = 'gold', updated, children }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[#050308] text-foreground">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 20% 10%, rgba(245,201,123,0.10) 0%, transparent 60%), radial-gradient(35% 45% at 85% 90%, rgba(168,139,250,0.10) 0%, transparent 60%)' }} />
      </div>
      <div className="relative z-10">
        <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#060916]/60 backdrop-blur-2xl">
          <div className="container mx-auto flex items-center justify-between px-6 py-3">
            <Link href="/" className="flex items-center gap-3">
              <GoldMandalaLogo size={32} animated={false} />
              <div className="text-[13px] font-medium">Not <span className="font-display italic">Cooked</span> Jobs</div>
            </Link>
            <Link href="/trust" className="inline-flex items-center gap-1.5 text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
              <ArrowLeft className="h-3 w-3" /> Trust Center
            </Link>
          </div>
        </header>
        <article className="container mx-auto px-6 pt-16 pb-24 max-w-3xl">
          <div className={`inline-flex items-center gap-2 rounded-full border ${tone === 'purple' ? 'border-secondary/35 bg-secondary/10 text-secondary' : 'border-primary/35 bg-primary/10 text-primary'} px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em]`}>
            <Shield className="h-3 w-3" /> {eyebrow}
          </div>
          <h1 className="mt-8 font-display text-4xl leading-[1.02] md:text-6xl">
            <span className={tone === 'purple' ? 'text-purple-gradient' : 'text-gold-gradient'}>{title}</span>{' '}
            {emphasis && <span className="italic text-foreground/95">{emphasis}</span>}
          </h1>
          {updated && <div className="mt-4 text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Last updated · {updated}</div>}
          <div className="mt-10 space-y-4 text-[14px] leading-relaxed text-foreground/85 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:leading-tight [&_h2]:text-foreground/95 [&_h2]:mt-10 [&_h2]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_li]:leading-relaxed [&_strong]:text-primary [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:opacity-80">
            {children}
          </div>
        </article>
      </div>
    </div>
  )
}
