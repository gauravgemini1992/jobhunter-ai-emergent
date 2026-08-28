'use client'
import { useEffect, useState } from 'react'
import { HeartPulse, RefreshCw, Loader2, CheckCircle2, XCircle, AlertCircle } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/packages/utils/cn'

const STATUS_STYLE = {
  ok:            { icon: CheckCircle2, cls: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/25', label: 'Healthy' },
  unconfigured:  { icon: AlertCircle,  cls: 'text-amber-400',   bg: 'bg-amber-500/10 border-amber-500/25',   label: 'Not configured' },
  down:          { icon: XCircle,      cls: 'text-red-400',     bg: 'bg-red-500/10 border-red-500/25',       label: 'Down' },
}

export default function SystemHealthPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [ts, setTs] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/system/health', { cache: 'no-store' }); if (r.ok) { const d = await r.json(); setData(d); setTs(d.generated_at) } }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => { const t = setInterval(load, 30000); return () => clearInterval(t) }, [])

  const components = data?.components || []
  const okCount = components.filter(c => c.status === 'ok').length
  const downCount = components.filter(c => c.status === 'down').length
  const overall = downCount ? 'down' : (components.some(c => c.status === 'unconfigured') ? 'unconfigured' : 'ok')
  const overallStyle = STATUS_STYLE[overall]
  const OverallIcon = overallStyle.icon

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="System Health"
        subtitle="Live status of every dependency. Auto-refreshes every 30s."
        icon={HeartPulse}
        right={<Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2">{loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Refresh</Button>}
      />

      <GlassCard strong className={cn('p-6', overallStyle.bg, 'border-2')}>
        <div className="flex items-center gap-4">
          <div className={cn('w-14 h-14 rounded-3xl grid place-items-center', overallStyle.bg)}><OverallIcon className={cn('w-7 h-7', overallStyle.cls)} /></div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Overall status</div>
            <div className={cn('text-2xl font-semibold', overallStyle.cls)}>{overallStyle.label}</div>
            <div className="text-xs text-muted-foreground">{okCount} of {components.length} components healthy · checked {ts ? new Date(ts).toLocaleTimeString() : '—'}</div>
          </div>
        </div>
      </GlassCard>

      <div className="grid md:grid-cols-2 gap-3">
        {components.map((c, i) => {
          const s = STATUS_STYLE[c.status] || STATUS_STYLE.unconfigured
          const Icon = s.icon
          return (
            <GlassCard key={i} className={cn('p-4', s.bg, 'border')}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <Icon className={cn('w-5 h-5 mt-0.5', s.cls)} />
                  <div>
                    <div className="font-semibold text-sm">{c.component}</div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">{c.detail}</div>
                  </div>
                </div>
                <div className="text-right">
                  <Badge className={cn('capitalize', s.bg, s.cls, 'border')}>{c.status}</Badge>
                  {c.latency_ms != null && <div className="text-[10px] text-muted-foreground mt-1">{c.latency_ms}ms</div>}
                </div>
              </div>
            </GlassCard>
          )
        })}
      </div>
    </div>
  )
}
