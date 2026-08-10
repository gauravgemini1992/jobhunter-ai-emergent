'use client'
import { cn } from '@/packages/utils/cn'
import { GlassCard } from './GlassCard'
import { motion } from 'framer-motion'

const toneMap = {
  purple: { badge: 'bg-purple-500/15 text-purple-400 border-purple-500/25', ring: 'text-purple-500', spark: '#a855f7' },
  blue:   { badge: 'bg-sky-500/15 text-sky-400 border-sky-500/25',       ring: 'text-sky-500',    spark: '#38bdf8' },
  green:  { badge: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25', ring: 'text-emerald-500', spark: '#34d399' },
  amber:  { badge: 'bg-amber-500/15 text-amber-400 border-amber-500/25',  ring: 'text-amber-500',  spark: '#fbbf24' },
}

function SparkLine({ data, color = '#a855f7' }) {
  if (!data?.length) return null
  const w = 92, h = 34, pad = 2
  const min = Math.min(...data), max = Math.max(...data), rng = max - min || 1
  const pts = data.map((v, i) => {
    const x = pad + (i / (data.length - 1)) * (w - pad * 2)
    const y = h - pad - ((v - min) / rng) * (h - pad * 2)
    return `${x},${y}`
  })
  const path = `M ${pts.join(' L ')}`
  const area = `${path} L ${w - pad},${h} L ${pad},${h} Z`
  const gradId = `spark-${color.replace('#','')}`
  return (
    <svg width={w} height={h} className="overflow-visible">
      <defs>
        <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.4" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradId})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function StatCard({ icon: Icon, label, value, sub, tone = 'purple', sparkline, className }) {
  const t = toneMap[tone] || toneMap.purple
  return (
    <GlassCard className={cn('p-5 relative overflow-hidden group', className)}>
      <div className="flex items-start justify-between mb-4">
        <div className={cn('w-10 h-10 rounded-2xl grid place-items-center bg-white/5', t.ring)}>
          {Icon && <Icon className="w-5 h-5" />}
        </div>
        <div className="opacity-70 group-hover:opacity-100 transition-opacity"><SparkLine data={sparkline} color={t.spark} /></div>
      </div>
      <div className="text-xs text-muted-foreground mb-1">{label}</div>
      <div className="flex items-baseline gap-2">
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-3xl font-semibold tracking-tight">{value}</motion.div>
        {sub && <span className={cn('text-xs font-medium', t.ring)}>{sub}</span>}
      </div>
    </GlassCard>
  )
}
