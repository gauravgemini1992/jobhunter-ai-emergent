'use client'
// v3.7.0 — Shared cinematic shell for marketing/trust pages.
import Link from 'next/link'
import { GoldMandalaLogo } from '@/components/ds'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { Sparkles, ArrowLeft } from 'lucide-react'

export function MarketingPageShell({ eyebrow, title, emphasis, tone = 'gold', updated, subtitle, children, backHref, backLabel }) {
  // overflow-x-clip (not overflow-hidden) on the page box: a hidden overflow makes it a scroll container, and the sticky header would stop sticking.
  return (
    <div className="relative min-h-screen overflow-x-clip bg-[#050308] text-foreground">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0"
             style={{ background: 'radial-gradient(45% 55% at 20% 10%, rgba(245,201,123,0.10) 0%, transparent 60%), radial-gradient(35% 45% at 85% 90%, rgba(168,139,250,0.10) 0%, transparent 60%)' }} />
      </div>
      <div className="relative z-10">
        <MarketingHeader />
        <article className="container mx-auto px-6 pt-16 pb-16 max-w-3xl">
          {backHref && (
            <Link href={backHref} className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition mb-6">
              <ArrowLeft className="h-3 w-3" /> {backLabel || 'Back'}
            </Link>
          )}
          {eyebrow && (
            <div className={`inline-flex items-center gap-2 rounded-full border ${tone === 'purple' ? 'border-secondary/35 bg-secondary/10 text-secondary' : tone === 'cyan' ? 'border-cyan-300/35 bg-cyan-300/10 text-cyan-300' : 'border-primary/35 bg-primary/10 text-primary'} px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.32em]`}>
              <Sparkles className="h-3 w-3" /> {eyebrow}
            </div>
          )}
          <h1 className="mt-8 font-display text-4xl leading-[1.02] md:text-6xl">
            <span className={tone === 'purple' ? 'text-purple-gradient' : tone === 'cyan' ? 'text-cyan-300' : 'text-gold-gradient'}>{title}</span>{' '}
            {emphasis && <span className="italic text-foreground/95">{emphasis}</span>}
          </h1>
          {subtitle && <p className="mt-6 text-[15px] leading-relaxed text-muted-foreground">{subtitle}</p>}
          {updated && <div className="mt-4 text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Last updated · {updated}</div>}
          <div className="mt-10 space-y-4 text-[14px] leading-relaxed text-foreground/85 [&_h2]:font-display [&_h2]:text-2xl [&_h2]:leading-tight [&_h2]:text-foreground/95 [&_h2]:mt-10 [&_h2]:mb-3 [&_h3]:font-display [&_h3]:text-xl [&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-foreground/95 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1.5 [&_li]:leading-relaxed [&_strong]:text-primary [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 hover:[&_a]:opacity-80">
            {children}
          </div>
        </article>
        <MarketingFooter />
      </div>
    </div>
  )
}
