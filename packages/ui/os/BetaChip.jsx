'use client'
// v3.4.0 — Early Member chip (renamed from "Founding Member · Beta" on 2 Nov 2026). Exclusive, not "free".
import { Sparkles, Crown } from 'lucide-react'
import Link from 'next/link'

export function BetaChip({ compact = false, className = '' }) {
  if (compact) {
    return (
      <span className={`inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.24em] text-primary ${className}`}>
        <Crown className="h-2.5 w-2.5" /> Early
      </span>
    )
  }
  return (
    <Link
      href="/pricing"
      className={`group inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-gradient-to-r from-primary/15 via-primary/8 to-secondary/12 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.28em] text-primary hover:from-primary/25 hover:to-secondary/20 transition ${className}`}
    >
      <Crown className="h-3 w-3" />
      <span>Early Member</span>
    </Link>
  )
}

// Thin persistent banner — mount at top of protected shells or public marketing.
export function BetaBanner() {
  return (
    <div className="relative z-40 border-b border-primary/20 bg-gradient-to-r from-primary/[0.08] via-transparent to-secondary/[0.08] backdrop-blur-md">
      <div className="container mx-auto px-6 flex items-center justify-center gap-3 py-1.5 text-[11px]">
        <Sparkles className="h-3 w-3 text-primary flex-shrink-0" />
        <span className="text-foreground/90">You’re an <span className="font-semibold text-primary">Early Member</span>. Thank you for being early · help shape the product.</span>
        <Link href="/pricing" className="hidden sm:inline-flex text-primary hover:opacity-80 uppercase tracking-[0.22em] text-[10px] font-medium">Learn more →</Link>
      </div>
    </div>
  )
}
