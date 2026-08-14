'use client'
// v3.3.0 — Global BETA chip. Wave 2 will drive its state via env; for now
// it renders a graceful "BETA · Free" tag that stays out of the way.
import { Sparkles } from 'lucide-react'

export function BetaChip({ compact = false }) {
  if (compact) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.24em] text-primary">
        <span className="h-1 w-1 rounded-full bg-primary" /> beta
      </span>
    )
  }
  return (
    <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.28em] text-primary">
      <Sparkles className="h-3 w-3" />
      <span>Beta · Free</span>
    </div>
  )
}
