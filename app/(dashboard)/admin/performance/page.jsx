'use client'
import { useEffect, useState } from 'react'
import { Gauge, Loader2, RefreshCw, TrendingUp } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

function fmt(v) { return typeof v === 'number' ? Math.round(v * 100) / 100 : v }

export default function AdminPerformancePage() {
  const [data, setData] = useState(null); const [loading, setLoading] = useState(true)
  const load = async () => { setLoading(true); try { const r = await fetch('/api/admin/performance?days=7', { cache: 'no-store' }); if (r.ok) setData(await r.json()) } finally { setLoading(false) } }
  useEffect(() => { load() }, [])
  if (loading && !data) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading web vitals…</div>
  if (!data) return null

  const targets = { LCP: 2500, FCP: 1800, CLS: 0.1, INP: 200, TTFB: 800 }
  return (
    <div className="space-y-6">
      <AdminSectionHeader title="Performance" subtitle="Real User Monitoring — Web Vitals reported by client beacons." icon={Gauge}
        right={<Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>}
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={TrendingUp} label={`Samples · ${data.days}d`} value={data.total} tone="purple" />
        {(data.byMetric || []).map(m => (
          <AdminKpiCard key={m._id} icon={Gauge} label={m._id} value={fmt(m.avg)} sub={`n=${m.count} · target ${targets[m._id] || '—'}`} tone={targets[m._id] && m.avg <= targets[m._id] ? 'emerald' : 'amber'} />
        ))}
      </div>
      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-3">Per-route metrics (top 40)</div>
        {(data.byRoute || []).length === 0 ? <AdminEmptyState icon={Gauge} title="No web-vitals data yet" hint="Once real users browse the app, LCP/CLS/INP/TTFB metrics will populate here." />
         : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30"><th className="py-2 pr-2">Metric</th><th className="pr-2">Path</th><th className="pr-2 text-right">Avg</th><th className="pr-2 text-right">P75</th><th className="pr-2 text-right">Samples</th></tr></thead>
              <tbody>{data.byRoute.map((r, i) => (
                <tr key={i} className="border-b border-border/20 hover:bg-white/5">
                  <td className="py-2 pr-2"><Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{r._id.name}</Badge></td>
                  <td className="pr-2 font-mono text-purple-300 max-w-[280px] truncate">{r._id.path}</td>
                  <td className="pr-2 text-right">{fmt(r.avg)}</td>
                  <td className="pr-2 text-right">{Array.isArray(r.p75) ? fmt(r.p75[0]) : fmt(r.p75)}</td>
                  <td className="pr-2 text-right">{r.count}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
         )}
      </GlassCard>
    </div>
  )
}
