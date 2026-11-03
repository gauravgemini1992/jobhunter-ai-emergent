'use client'
// The buttons on the video interview page: start free (signed out) or open the interview page (signed in), and a link to the plans, with a
// line that says what the Free plan does and does not include, so "Start free" never suggests that a video interview is free.
// A client component only because Clerk's SignedIn / SignedOut decide which of the first two to show; the page around it is a server component.
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { SignedIn, SignedOut } from '@clerk/nextjs'
import { startFreeNote } from '@/packages/seo/video-interview'

const GOLD_PILL = 'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-br from-[#FFE4A8] via-[#F5C97B] to-[#C9962F] px-6 py-3 text-sm font-medium tracking-tight text-[#1A1200] shadow-[0_0_24px_rgba(245,201,123,0.35)] transition hover:shadow-[0_0_38px_rgba(245,201,123,0.55)]'
const GHOST_PILL = 'inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-6 py-3 text-sm font-medium tracking-tight text-foreground transition hover:border-primary/45 hover:bg-primary/10'

export function VideoCta({ className = '' }) {
  return (
    <div className={`flex flex-col gap-3 sm:flex-row sm:flex-wrap ${className}`} data-testid="video-cta">
      <SignedOut>
        <Link href="/sign-up" className={GOLD_PILL}>Start free <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </SignedOut>
      <SignedIn>
        <Link href="/interview" className={GOLD_PILL}>Open the interview page <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </SignedIn>
      <Link href="/pricing#video-interview" className={GHOST_PILL}>See the plans</Link>
      <p className="w-full text-[12.5px] leading-relaxed text-muted-foreground" data-testid="video-cta-note">{startFreeNote()}</p>
    </div>
  )
}
