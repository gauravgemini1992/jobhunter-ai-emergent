'use client'
import { cn } from '@/lib/utils'
// Small pill for scores/badges. Variants: gold, purple, mint, danger, neutral.
export function ScorePill({ value, label, variant = 'gold', size = 'md', className = '', icon: Icon }) {
  const sizes = { sm: 'text-xs h-6 px-2.5', md: 'text-xs h-7 px-3', lg: 'text-sm h-9 px-4' }
  const variants = {
    gold:    'bg-primary/12 text-primary border-primary/25',
    purple:  'bg-secondary/12 text-secondary border-secondary/25',
    mint:    'bg-emerald-400/10 text-emerald-300 border-emerald-400/25',
    danger:  'bg-rose-500/12 text-rose-300 border-rose-500/30',
    neutral: 'bg-white/8 text-foreground/85 border-white/12',
  }
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border font-medium tracking-tight', sizes[size], variants[variant], className)}>
      {Icon && <Icon className="h-3.5 w-3.5" />}
      {value != null && <span className="font-semibold">{value}</span>}
      {label && <span className="opacity-90">{label}</span>}
    </span>
  )
}
