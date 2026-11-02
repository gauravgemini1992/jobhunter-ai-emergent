'use client'
// v3.7.0 — Cinematic marketing chrome shared across all public pages.
import Link from 'next/link'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import { GoldMandalaLogo } from '@/components/ds'
import { Crown, ArrowRight, Sparkles } from 'lucide-react'
import { openCookieSettings } from '@/packages/ui/consent/CookieConsent'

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
        <Link href="/" className="flex items-center gap-3">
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
        <div className="flex items-center gap-2">
          <SignedOut>
            <Link href="/sign-in" className="hidden sm:inline-flex text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition px-3 py-2">Sign in</Link>
            <Link href="/sign-up" className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-gradient-to-r from-primary/15 via-primary/8 to-secondary/12 px-4 py-2 text-primary hover:from-primary/25 hover:to-secondary/20 transition">
              <Crown className="h-3.5 w-3.5" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.22em]">Get started</span>
            </Link>
          </SignedOut>
          <SignedIn>
            <Link href="/dashboard" className="inline-flex items-center gap-2 rounded-full border border-primary/35 bg-gradient-to-r from-primary/15 via-primary/8 to-secondary/12 px-4 py-2 text-primary hover:from-primary/25 hover:to-secondary/20 transition">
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

export function MarketingFooter() {
  return (
    <footer className="relative mt-24 border-t border-white/[0.06] bg-[#050813]">
      <div className="container mx-auto px-6 py-14 grid grid-cols-2 md:grid-cols-5 gap-8">
        <div className="col-span-2">
          <div className="flex items-center gap-3 mb-4">
            <GoldMandalaLogo size={30} animated={false} />
            <div>
              <div className="text-[13px] font-medium">Not <span className="font-display italic">Cooked</span> Jobs</div>
              <div className="text-[9px] uppercase tracking-[0.24em] text-muted-foreground mt-0.5">Career Operating System</div>
            </div>
          </div>
          <p className="text-[13px] leading-relaxed text-muted-foreground max-w-sm">
            The AI Career OS. Resume · ATS · Career · Interview · Applications · Offers — unified into one intelligent room.
          </p>
          <div className="mt-5">
            <Link href="/pricing" className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.28em] text-primary">
              <Crown className="h-3 w-3" /> Plans and pricing
            </Link>
          </div>
        </div>

        {[
          { title: 'Product',  links: [['Live Demo','/demo'],['How It Works','/how-it-works'],['Pricing','/pricing'],['Product Story','/product-story'],['Roadmap','/product-roadmap'],['Design System','/design-system'],['Sign up','/sign-up']] },
          { title: 'Learn',    links: [['Search','/search'],['Blog','/blog'],['Guides','/guides'],['Knowledge Hub','/knowledge'],['AI Resources','/ai-resources'],['Career Tools','/tools'],['Use Cases','/for'],['Blueprints','/blueprints'],['Comparisons','/vs'],['Newsletter','/newsletter'],['Refer a friend','/refer']] },
          { title: 'Trust',    links: [['Trust Center','/trust'],['AI Transparency','/trust/ai-transparency'],['Responsible AI','/trust/responsible-ai'],['Security','/trust/security'],['Accessibility','/accessibility'],['Privacy','/privacy'],['Terms','/terms'],['Refund & Cancellation','/refund'],['Delivery','/shipping'],['Cookies','/cookies']] },
          { title: 'Company',  links: [['About','/about'],['Mission','/mission'],['Vision','/vision'],['Founder Story','/founder-story'],['Testimonials','/testimonials'],['Case Studies','/case-studies'],['Community','/community'],['Ambassadors','/ambassadors'],['Partners','/partners'],['Press','/press'],['Brand','/brand'],['Media Kit','/media-kit'],['Academy','/academy'],['Careers','/careers'],['Contact','/contact'],['Support','/support'],['FAQ','/faq'],['Status','/status']] },
        ].map((c) => (
          <div key={c.title}>
            <div className="text-[9px] uppercase tracking-[0.28em] text-primary/60 mb-3">{c.title}</div>
            <ul className="space-y-1.5">
              {c.links.map(([l,h]) => (
                <li key={h}><Link href={h} className="text-[12px] text-muted-foreground hover:text-foreground transition">{l}</Link></li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/[0.05] py-6 px-6 flex flex-col md:flex-row items-center justify-between gap-3 text-[10px] uppercase tracking-[0.28em] text-muted-foreground/70">
        <div>© {new Date().getFullYear()} Not Cooked Jobs · Career Operating System</div>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          <Link href="/privacy" className="hover:text-foreground transition">Privacy</Link>
          <Link href="/terms" className="hover:text-foreground transition">Terms</Link>
          <Link href="/refund" className="hover:text-foreground transition">Refunds</Link>
          <Link href="/shipping" className="hover:text-foreground transition">Delivery</Link>
          <Link href="/contact" className="hover:text-foreground transition">Contact</Link>
          <Link href="/cookies" className="hover:text-foreground transition">Cookies</Link>
          <button type="button" onClick={openCookieSettings} data-testid="cookie-settings-link" className="uppercase tracking-[0.28em] hover:text-foreground transition">Cookie settings</button>
          <Link href="/status" className="hover:text-foreground transition">Status</Link>
        </div>
      </div>
    </footer>
  )
}
