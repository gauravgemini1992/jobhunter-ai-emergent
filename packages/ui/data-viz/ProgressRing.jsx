'use client'
import { motion } from 'framer-motion'
import { cn } from '@/packages/utils/cn'

export function ProgressRing({ value = 0, size = 140, stroke = 12, label, sublabel, gradient = true, className }) {
  const radius = (size - stroke) / 2
  const circ = 2 * Math.PI * radius
  const offset = circ - (Math.max(0, Math.min(100, value)) / 100) * circ
  const gid = `pring-${size}-${Math.round(value)}`
  return (
    <div className={cn('relative grid place-items-center', className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#c084fc" />
            <stop offset="50%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#7c3aed" />
          </linearGradient>
        </defs>
        <circle cx={size/2} cy={size/2} r={radius} stroke="currentColor" className="text-border/40" strokeWidth={stroke} fill="none" />
        <motion.circle
          cx={size/2} cy={size/2} r={radius}
          stroke={gradient ? `url(#${gid})` : '#a855f7'}
          strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={circ}
          initial={{ strokeDashoffset: circ }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 1.1, ease: 'easeOut' }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-3xl font-semibold tracking-tight">{Math.round(value)}<span className="text-lg opacity-70">%</span></div>
          {label && <div className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">{label}</div>}
          {sublabel && <div className="text-[10px] text-muted-foreground mt-0.5">{sublabel}</div>}
        </div>
      </div>
    </div>
  )
}
