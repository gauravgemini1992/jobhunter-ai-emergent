'use client'
import { useEffect, useState } from 'react'
import { Command, Loader2, RefreshCw, CheckCircle2, AlertTriangle, XCircle, Zap } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

export default function BetaReadinessPage() {
  const [data, setData] = useState(null); const [loading, setLoading] = useState(true)
  const load = async () => { setLoading(true); try { const r = await fetch('/api/admin/beta-readiness', { cache: 'no-store' }); if (r.ok) setData(await r.json()) } finally { setLoading(false) } }
  useEffect(() => { load() }, [])
  if (loading && !data) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Computing beta readiness…</div>
  if (!data) return null

  return (
    <div className="space-y-6">
      <AdminSectionHeader title="Beta Readiness" subtitle="Composite score across 12 launch dimensions. Target 95+ before we open the doors." icon={Zap}
        right={<Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Re-run</Button>}
      />
      <GlassCard className={`p-8 text-center relative overflow-hidden ${data.launch_ready ? 'border-emerald-500/40' : 'border-amber-500/40'}`}>
        <div className="absolute -top-16 -right-16 w-64 h-64 rounded-full bg-purple-500/10 blur-3xl" />
        <div className="relative">
          <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2">Overall Beta Readiness</div>
          <div className={`text-8xl font-semibold ${data.overall >= data.target ? 'text-emerald-300' : 'text-amber-300'}`}>{data.overall}<span className="text-3xl text-muted-foreground">/100</span></div>
          <div className="text-sm mt-3">{data.launch_ready ? '✅ Launch ready — you can invite beta users.' : `⚠️ Below target of ${data.target}. Fix warnings before public beta.`}</div>
          <div className="text-xs text-muted-foreground mt-2">Launch audit: {data.launch_audit_summary.pass} PASS · {data.launch_audit_summary.warning} WARNING · {data.launch_audit_summary.fail} FAIL · {data.launch_audit_summary.criticalFail} critical</div>
        </div>
      </GlassCard>
      <div className="grid md:grid-cols-2 gap-3">{(data.dimensions || []).map((d, i) => {
        const good = d.score >= 90; const ok = d.score >= 70
        return (
          <GlassCard key={i} className="p-5">
            <div className="flex items-center justify-between mb-2"><div className="font-semibold">{d.dimension}</div><Badge className={good ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : ok ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-red-500/15 text-red-300 border-red-500/30'}>{d.score}</Badge></div>
            <div className="h-2 rounded-full bg-secondary/60 overflow-hidden"><div className={`h-full ${good ? 'bg-emerald-500' : ok ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${d.score}%` }} /></div>
            <div className="text-xs text-muted-foreground mt-2">{d.notes}</div>
          </GlassCard>
        )
      })}</div>
      <div className="text-[10px] text-muted-foreground text-center">Generated {data.generated_at}</div>
    </div>
  )
}
