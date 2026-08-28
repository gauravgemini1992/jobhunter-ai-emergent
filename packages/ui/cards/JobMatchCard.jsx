'use client'
import { GlassCard } from './GlassCard'
import { Badge } from '@/components/ui/badge'
import { MapPin } from 'lucide-react'
import { cn } from '@/packages/utils/cn'

export function JobMatchCard({ job, highlighted = false }) {
  return (
    <GlassCard className={cn('p-5 relative min-w-[240px]', highlighted && 'border-purple-500/50 ring-1 ring-purple-500/40')}>
      {highlighted && <Badge className="absolute -top-2 left-4 bg-purple-500 text-white border-0">Best Match</Badge>}
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-xl bg-white grid place-items-center shrink-0 text-lg">{job.logo || '🏢'}</div>
        <div className="min-w-0">
          <div className="font-semibold text-sm truncate">{job.company}</div>
        </div>
      </div>
      <div className="font-medium text-sm mb-1 leading-snug">{job.title}</div>
      <div className="flex items-center gap-1 text-[11px] text-muted-foreground mb-3">
        <MapPin className="w-3 h-3" /> {job.location} · {job.type}
      </div>
      <div className="flex flex-wrap gap-1.5 mb-3">
        {(job.tags || []).map(t => <Badge key={t} variant="outline" className="text-[10px] border-border/60 rounded-md">{t}</Badge>)}
      </div>
      <div className={cn('text-sm font-semibold', job.match >= 90 ? 'text-emerald-400' : job.match >= 75 ? 'text-purple-400' : 'text-amber-400')}>
        {job.match}% Match
      </div>
    </GlassCard>
  )
}
