'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
// Journey timeline (horizontal). items: [{ year, title, sub }]. Reference-quality glowing orbs.
export function JourneyTimeline({ items = [], activeIndex = null, className = '' }) {
  return (
    <div className={cn('relative w-full', className)}>
      <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
      <div className="relative grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((it, i) => {
          const active = activeIndex != null ? i <= activeIndex : true
          return (
            <motion.div key={i} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }} transition={{ delay: i * 0.12, duration: 0.55 }}
              className="flex flex-col items-center gap-3">
              <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{it.year}</div>
              <div className={cn('relative flex h-14 w-14 items-center justify-center rounded-full border transition-all',
                active ? 'border-primary/60 bg-gradient-to-br from-primary/25 to-secondary/25 glow-gold' : 'border-white/15 bg-white/5')}>
                <div className="font-medium text-sm text-foreground">{it.title}</div>
              </div>
              {it.sub && <div className="text-xs text-muted-foreground text-center max-w-[9rem]">{it.sub}</div>}
            </motion.div>
          )
        })}
      </div>
    </div>
  )
}
