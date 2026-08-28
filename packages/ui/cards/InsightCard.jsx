'use client'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/packages/utils/cn'

export function InsightCard({ items = [], title = 'AI Insights', viewAllHref }) {
  return (
    <GlassCard className="p-5">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-purple-500" />
          <h3 className="font-semibold text-sm">{title}</h3>
        </div>
        {viewAllHref && <a href={viewAllHref} className="text-xs text-purple-400 hover:underline">View all</a>}
      </div>
      <div className="flex flex-col gap-2">
        {items.map((it, i) => {
          const Icon = it.icon
          return (
            <button key={i} className={cn('group flex items-center gap-3 p-3 rounded-2xl bg-background/40 hover:bg-background/70 transition-colors text-left', it.tone)}>
              <div className={cn('w-9 h-9 rounded-xl grid place-items-center shrink-0', it.iconBg || 'bg-purple-500/15 text-purple-400')}>
                {Icon && <Icon className="w-4 h-4" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium truncate">{it.title}</div>
                <div className="text-xs text-muted-foreground truncate">{it.desc}</div>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
            </button>
          )
        })}
      </div>
    </GlassCard>
  )
}
