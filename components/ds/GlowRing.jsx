'use client'
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'
// Animated score ring with gold→purple gradient stroke.
export function GlowRing({ value = 0, max = 100, size = 160, label = 'Score', hint = null, className = '', variant = 'gold' }) {
  const pct = Math.max(0, Math.min(1, value / max))
  const r = 68; const c = 2 * Math.PI * r
  const gradId = `ring-grad-${Math.random().toString(36).slice(2, 8)}`
  const stops = variant === 'gold'
    ? [['0%', '#FFE4A8'], ['55%', '#F5C97B'], ['100%', '#A88BFA']]
    : [['0%', '#E9DDFF'], ['55%', '#A88BFA'], ['100%', '#F5C97B']]
  return (
    <div className={cn('relative inline-flex items-center justify-center', className)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 160 160" width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            {stops.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}
          </linearGradient>
        </defs>
        <circle cx="80" cy="80" r={r} strokeWidth="10" fill="none" className="stroke-white/8" />
        <motion.circle cx="80" cy="80" r={r} strokeWidth="10" fill="none" strokeLinecap="round" stroke={`url(#${gradId})`}
          strokeDasharray={c} initial={{ strokeDashoffset: c }} whileInView={{ strokeDashoffset: c * (1 - pct) }}
          viewport={{ once: true }} transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
          style={{ filter: 'drop-shadow(0 0 8px rgba(245,201,123,0.45))' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="font-display text-4xl md:text-5xl text-gold-gradient leading-none">{Math.round(value)}</div>
        <div className="mt-1 text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{label}</div>
        {hint && <div className="mt-1 text-[10px] text-primary/80">{hint}</div>}
      </div>
    </div>
  )
}
