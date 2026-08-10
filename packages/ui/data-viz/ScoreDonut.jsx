'use client'
import { motion } from 'framer-motion'

export function ScoreDonut({ score = 0, breakdown = [] }) {
  const size = 200, stroke = 22
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const off = c - (score / 100) * c
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id="donut-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="50%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#ec4899" />
          </linearGradient>
        </defs>
        <circle cx={size/2} cy={size/2} r={r} stroke="currentColor" className="text-border/40" strokeWidth={stroke} fill="none" />
        <motion.circle cx={size/2} cy={size/2} r={r} stroke="url(#donut-grad)" strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: off }} transition={{ duration: 1.4, ease: 'easeOut' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-4xl font-semibold tracking-tight">{Math.round(score)}%</div>
          <div className="text-xs text-muted-foreground mt-1">Overall Score</div>
        </div>
      </div>
    </div>
  )
}
