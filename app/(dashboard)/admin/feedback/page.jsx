'use client'
import { useEffect, useState } from 'react'
import { ThumbsUp, ThumbsDown, Loader2, RefreshCw, Download } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/packages/utils/cn'

export default function FeedbackPage() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/feedback'); const d = await r.json(); setRows(d.items || []) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const totals = rows.reduce((acc, r) => { acc.up += r.up || 0; acc.down += r.down || 0; return acc }, { up: 0, down: 0 })
  const total = totals.up + totals.down
  const ratio = total ? Math.round((totals.up / total) * 100) : 0

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="User Feedback"
        subtitle="Thumbs-up / down ratings on AI outputs across all features. Last 30 days."
        icon={ThumbsUp}
        right={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => exportCsv('feedback.csv', rows)} className="rounded-xl gap-2"><Download className="w-3.5 h-3.5" /> Export</Button><Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button></div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={ThumbsUp}   label="Approval"     value={total ? `${ratio}%` : '—'} sub={`${totals.up + totals.down} total ratings`} tone={ratio >= 70 ? 'emerald' : ratio >= 50 ? 'amber' : 'red'} />
        <AdminKpiCard icon={ThumbsUp}   label="Thumbs up"    value={totals.up}    tone="emerald" />
        <AdminKpiCard icon={ThumbsDown} label="Thumbs down"  value={totals.down}  tone="red" />
        <AdminKpiCard icon={ThumbsUp}   label="Features rated" value={rows.length} tone="purple" />
      </div>

      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-3">Feature breakdown</div>
        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          : rows.length === 0 ? <AdminEmptyState icon={ThumbsUp} title="No feedback yet" hint="When users rate an AI output, it appears here grouped by feature." />
          : (
          <div className="space-y-2">
            {rows.map((r, i) => {
              const t = (r.up || 0) + (r.down || 0)
              const pct = t ? Math.round(((r.up || 0) / t) * 100) : 0
              return (
                <div key={i} className="p-3 rounded-2xl bg-background/40 border border-border/30">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-sm font-semibold">{r.feature}</div>
                    <div className="flex items-center gap-2 text-xs">
                      <Badge className={cn(pct >= 70 ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : pct >= 50 ? 'bg-amber-500/15 text-amber-300 border-amber-500/25' : 'bg-red-500/15 text-red-300 border-red-500/25')}>{pct}%</Badge>
                      <span className="text-muted-foreground">{t} total</span>
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/5 overflow-hidden flex">
                    <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                    <div className="h-full bg-red-500/70" style={{ width: `${100 - pct}%` }} />
                  </div>
                  <div className="flex justify-between text-[10px] text-muted-foreground mt-1"><span className="flex items-center gap-1"><ThumbsUp className="w-3 h-3" /> {r.up || 0}</span><span className="flex items-center gap-1"><ThumbsDown className="w-3 h-3" /> {r.down || 0}</span></div>
                </div>
              )
            })}
          </div>
        )}
      </GlassCard>
    </div>
  )
}
