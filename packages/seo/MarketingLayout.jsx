'use client'
// v3.7.0 — Cinematic marketing chrome shared across all public pages.
import Link from 'next/link'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import { GoldMandalaLogo } from '@/components/ds'
import { Crown, ArrowRight, Sparkles } from 'lucide-react'
import { SiteFooter } from '@/packages/seo/SiteFooter'

const NAV = [
  { href: '/demo',              label: 'Live Demo' },
  { href: '/pricing',           label: 'Pricing' },
  { href: '/trust',             label: 'Trust' },
  { href: '/about',             label: 'About' },
  { href: '/updates',           label: 'Updates' },
]

export function MarketingHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#060916]/70 backdrop-blur-2xl">
      <div className="container mx-auto flex items-center justify-between px-6 py-3">
        <Link href="/" className="flex min-w-0 items-center gap-3">
          <GoldMandalaLogo size={32} animated={false} />
          <div>
            <div className="font-medium text-[13px] tracking-tight leading-tight">Not <span className="font-display italic">Cooked</span> Jobs</div>
            <div className="text-[9px] text-muted-foreground uppercase tracking-[0.24em] mt-0.5">Career Operating System</div>
          </div>
        </Link>
        <nav className="hidden lg:flex items-center gap-8 text-[12px] uppercase tracking-[0.22em] text-muted-foreground">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="hover:text-foreground transition">{n.label}</Link>
          ))}
        </nav>
        {/* shrink-0 and whitespace-nowrap: on a phone it is the name block that gives way (its tagline wraps), never the button text. */}
        <div className="flex shrink-0 items-center gap-2">
          <SignedOut>
            <Link href="/sign-in" className="hidden sm:inline-flex text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition px-3 py-2">Sign in</Link>
            <Link href="/sign-up" className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-primary/35 bg-gradient-to-r from-primary/15 via-primary/8 to-secondary/12 px-4 py-2 text-primary hover:from-primary/25 hover:to-secondary/20 transition">
              <Crown className="h-3.5 w-3.5" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.22em]">Get started</span>
            </Link>
          </SignedOut>
          <SignedIn>
            <Link href="/dashboard" className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-primary/35 bg-gradient-to-r from-primary/15 via-primary/8 to-secondary/12 px-4 py-2 text-primary hover:from-primary/25 hover:to-secondary/20 transition">
              <Sparkles className="h-3.5 w-3.5" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.22em]">Open OS</span>
              <ArrowRight className="h-3 w-3" />
            </Link>
          </SignedIn>
        </div>
      </div>
    </header>
  )
}

// The footer lives in SiteFooter.jsx so the home page, which has no site chrome, can use the very same one.
export function MarketingFooter(props) {
  return <SiteFooter {...props} />
}
