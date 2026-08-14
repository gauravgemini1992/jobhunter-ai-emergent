'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
import { GlassCard } from './GlassCard'
// Capability card — for landing feature blocks. Icon + eyebrow + title + description + optional CTA.
export function CapabilityCard({ icon: Icon, eyebrow, title, description, cta, accent = 'gold', className = '' }) {
  const accentBg = accent === 'purple' ? 'from-secondary/25 to-primary/15' : 'from-primary/25 to-secondary/15'
  return (
    <GlassCard className={cn('h-full flex flex-col gap-4', className)} glow="soft">
      <div className={cn('inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br border border-white/10', accentBg)}>
        {Icon && <Icon className="h-5 w-5 text-primary" />}
      </div>
      {eyebrow && <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">{eyebrow}</div>}
      <div className="font-display text-2xl md:text-3xl leading-tight">{title}</div>
      {description && <div className="text-sm text-muted-foreground leading-relaxed">{description}</div>}
      {cta && <div className="mt-auto pt-2 text-sm text-primary/90 hover:text-primary transition">{cta} →</div>}
    </GlassCard>
  )
}
