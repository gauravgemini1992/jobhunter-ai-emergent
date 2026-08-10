'use client'
import { useEffect, useState } from 'react'
import { Gauge, Loader2, RefreshCw, Download } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/packages/utils/cn'

function ms(n) { return n == null ? '—' : `${Math.round(n)}ms` }
function lcpTone(v) { if (v == null) return 'slate'; if (v <= 2500) return 'emerald'; if (v <= 4000) return 'amber'; return 'red' }
function clsTone(v) { if (v == null) return 'slate'; if (v <= 0.1) return 'emerald'; if (v <= 0.25) return 'amber'; return 'red' }

export default function PerformancePage() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [since, setSince] = useState(null)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/performance'); const d = await r.json(); setRows(d.routes || []); setSince(d.since) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const total = rows.reduce((s, r) => s + (r.samples || 0), 0)
  const avgLcp  = total ? rows.reduce((s, r) => s + (r.p50_lcp  || 0) * (r.samples || 0), 0) / total : null
  const avgTtfb = total ? rows.reduce((s, r) => s + (r.p50_ttfb || 0) * (r.samples || 0), 0) / total : null
  const avgLoad = total ? rows.reduce((s, r) => s + (r.p50_load || 0) * (r.samples || 0), 0) / total : null

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Performance"
        subtitle="Real-user Web Vitals per route — last 24 hours."
        icon={Gauge}
        right={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => exportCsv('perf.csv', rows)} className="rounded-xl gap-2"><Download className="w-3.5 h-3.5" /> Export</Button><Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button></div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={Gauge} label="Samples"       value={total} tone="purple" />
        <AdminKpiCard icon={Gauge} label="Avg LCP"       value={ms(avgLcp)}  tone={lcpTone(avgLcp)}  sub="Largest Contentful Paint" />
        <AdminKpiCard icon={Gauge} label="Avg TTFB"      value={ms(avgTtfb)} tone="sky"    sub="Time to First Byte" />
        <AdminKpiCard icon={Gauge} label="Avg Load"      value={ms(avgLoad)} tone="amber"  sub="Full load event" />
      </div>

      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-3">Per-route performance</div>
        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          : rows.length === 0 ? <AdminEmptyState icon={Gauge} title="No perf samples yet" hint="The client-side Web Vitals beacon posts to /api/log/perf. Data will appear here shortly." />
          : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30"><th className="py-2 pr-2">Route</th><th className="pr-2 text-right">Samples</th><th className="pr-2 text-right">LCP</th><th className="pr-2 text-right">TTFB</th><th className="pr-2 text-right">CLS</th><th className="pr-2 text-right">Load</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-b border-border/20">
                    <td className="py-2 pr-2 font-mono text-purple-300">{r.route}</td>
                    <td className="pr-2 text-right">{r.samples}</td>
                    <td className={cn('pr-2 text-right', `text-${lcpTone(r.p50_lcp)}-400`)}>{ms(r.p50_lcp)}</td>
                    <td className="pr-2 text-right">{ms(r.p50_ttfb)}</td>
                    <td className={cn('pr-2 text-right', `text-${clsTone(r.p50_cls)}-400`)}>{r.p50_cls != null ? r.p50_cls.toFixed(3) : '—'}</td>
                    <td className="pr-2 text-right">{ms(r.p50_load)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="text-[10px] text-muted-foreground mt-3">Green = good · amber = needs improvement · red = poor (Web Vitals thresholds)</div>
      </GlassCard>
    </div>
  )
}
