'use client'
// The buttons under an article: start free (signed out) or open the part of the product the article is about (signed in), one link to a
// public page that fits the article, and a line that says what the Free plan does and does not include. That line is freePlanPromise(),
// which reads the plan catalog, so "Start free" never suggests that a video interview is free and no price or number of days is typed here.
// A client component only because Clerk's SignedIn / SignedOut decide which of the first two to show; the page around it is a server
// component, and the words come from content/article-next-step.js (passed in as `step`).
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import { freePlanPromise } from '@/packages/seo/video-interview'

const GOLD_PILL = 'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] px-6 py-3 text-sm font-medium tracking-tight text-[#1A1200] shadow-[0_0_24px_rgba(245,201,123,0.35)] transition hover:shadow-[0_0_38px_rgba(245,201,123,0.55)]'
const GHOST_PILL = 'inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-6 py-3 text-sm font-medium tracking-tight text-foreground transition hover:border-primary/45 hover:bg-primary/10'

// The page shell colours and underlines every link inside the article ([&_a]:text-primary [&_a]:underline in MarketingPageShell), which would
// turn the dark label on the gold button gold and underline both buttons. Inline styles are the one thing that rule cannot override.
const GOLD_STYLE = { color: '#1A1200', textDecoration: 'none' }
const GHOST_STYLE = { color: 'inherit', textDecoration: 'none' }

export function ArticleCta({ step, className = '' }) {
  return (
    <div className={`not-prose flex flex-col gap-3 sm:flex-row sm:flex-wrap ${className}`} data-testid="article-cta">
      <SignedOut>
        <Link href="/sign-up" className={GOLD_PILL} style={GOLD_STYLE}>Start free <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </SignedOut>
      <SignedIn>
        <Link href={step.signedIn.href} className={GOLD_PILL} style={GOLD_STYLE}>{step.signedIn.label} <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </SignedIn>
      <Link href={step.secondary.href} className={GHOST_PILL} style={GHOST_STYLE}>{step.secondary.label}</Link>
      <p className="w-full text-[12.5px] leading-relaxed text-muted-foreground" data-testid="article-cta-note">{freePlanPromise()}</p>
    </div>
  )
}
