'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
// Kicker + Headline + Subhead — the canonical section title.
export function SectionHeader({ kicker, title, subtitle, align = 'center', accent = 'gold', className = '' }) {
  const accentCls = accent === 'purple' ? 'text-purple-gradient' : 'text-gold-gradient'
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      className={cn('max-w-3xl', align === 'center' && 'mx-auto text-center', className)}>
      {kicker && <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/8 px-3 py-1 text-[11px] uppercase tracking-[0.22em] text-primary/90">{kicker}</div>}
      <h2 className={cn('font-display leading-[1.02] text-4xl md:text-5xl lg:text-6xl', accentCls)}>{title}</h2>
      {subtitle && <p className="mt-4 text-base md:text-lg text-muted-foreground max-w-2xl mx-auto">{subtitle}</p>}
    </motion.div>
  )
}
