'use client'
import { cn } from '@/packages/utils/cn'

export function SkillGapBar({ skill, gap = 'medium', progress = 60, className }) {
  const gapColors = {
    high:   { bar: 'from-red-500 to-red-400', label: 'text-red-400',  text: 'High Gap' },
    medium: { bar: 'from-amber-500 to-amber-400', label: 'text-amber-400', text: 'Medium Gap' },
    low:    { bar: 'from-emerald-500 to-emerald-400', label: 'text-emerald-400', text: 'Low Gap' },
  }
  const g = gapColors[gap] || gapColors.medium
  return (
    <div className={cn('flex items-center gap-4', className)}>
      <div className="w-24 text-sm shrink-0">{skill}</div>
      <div className="flex-1 h-2 rounded-full bg-secondary/70 overflow-hidden">
        <div className={cn('h-full rounded-full bg-gradient-to-r', g.bar)} style={{ width: `${progress}%` }} />
      </div>
      <div className={cn('text-xs font-medium w-24 text-right', g.label)}>{g.text}</div>
    </div>
  )
}
