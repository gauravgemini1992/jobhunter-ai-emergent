'use client'
import { cn } from '@/lib/utils'
// Pure-CSS aurora backdrop — midnight canvas + drifting gold/purple lights.
export function AuroraBg({ className = '', grid = true, noise = true, children }) {
  return (
    <div className={cn('relative aurora-bg', grid && 'grid-overlay', noise && 'noise-overlay', className)}>
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(120%_80%_at_50%_-10%,#131A34_0%,#0A0E1F_60%,#050813_100%)]" />
      {children}
    </div>
  )
}
