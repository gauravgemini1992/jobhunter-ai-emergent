'use client'
import { useEffect, useState } from 'react'
import { Command, Loader2, RefreshCw, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

const STATUS_META = {
  PASS:    { color: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', icon: CheckCircle2 },
  WARNING: { color: 'bg-amber-500/15 text-amber-300 border-amber-500/30', icon: AlertTriangle },
  FAIL:    { color: 'bg-red-500/15 text-red-300 border-red-500/30', icon: XCircle },
}
const SEVERITY_COLOR = { critical: 'text-red-300', high: 'text-amber-300', medium: 'text-sky-300', low: 'text-muted-foreground' }

export default function LaunchAuditPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = async () => { setLoading(true); try { const r = await fetch('/api/admin/launch-audit', { cache: 'no-store' }); if (r.ok) setData(await r.json()) } finally { setLoading(false) } }
  useEffect(() => { load() }, [])

  if (loading && !data) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Running audit…</div>
  if (!data) return null

  return (
    <div className="space-y-6">
      <AdminSectionHeader title="Launch Audit" subtitle="Automated PASS/WARNING/FAIL readiness across every module. Do not launch until all Critical items pass." icon={Command}
        right={<Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Re-run</Button>}
      />

      <GlassCard className={`p-6 ${data.launch_ready ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-red-500/40 bg-red-500/5'}`}>
        <div className="flex items-center gap-3">
          {data.launch_ready ? <CheckCircle2 className="w-8 h-8 text-emerald-400" /> : <XCircle className="w-8 h-8 text-red-400" />}
          <div>
            <div className="text-lg font-semibold">{data.launch_ready ? 'Launch ready' : `${data.criticalFail} critical issue${data.criticalFail === 1 ? '' : 's'} block launch`}</div>
            <div className="text-sm text-muted-foreground">{data.passCount} PASS · {data.warningCount} WARNING · {data.failCount} FAIL</div>
          </div>
        </div>
      </GlassCard>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={CheckCircle2} label="Passing" value={data.passCount} tone="emerald" />
        <AdminKpiCard icon={AlertTriangle} label="Warnings" value={data.warningCount} tone="amber" />
        <AdminKpiCard icon={XCircle} label="Failing" value={data.failCount} tone={data.failCount > 0 ? 'red' : 'muted'} />
        <AdminKpiCard icon={Command} label="Critical fails" value={data.criticalFail} tone={data.criticalFail > 0 ? 'red' : 'emerald'} />
      </div>

      <GlassCard className="p-4">
        <div className="space-y-2">{data.modules.map((m, i) => {
          const meta = STATUS_META[m.status] || STATUS_META.PASS; const Icon = meta.icon
          return (
            <div key={i} className="flex items-start gap-3 p-3 rounded-xl border border-border/30 hover:bg-white/5">
              <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${m.status === 'PASS' ? 'text-emerald-400' : m.status === 'WARNING' ? 'text-amber-400' : 'text-red-400'}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="font-medium text-sm">{m.module}</div>
                  <Badge className={meta.color}>{m.status}</Badge>
                  <span className={`text-[10px] uppercase tracking-wider ${SEVERITY_COLOR[m.severity]}`}>{m.severity}</span>
                </div>
                {m.issue && <div className="text-xs text-muted-foreground mt-1"><span className="text-red-300">Issue:</span> {m.issue}</div>}
                {m.impact && <div className="text-xs text-muted-foreground"><span className="text-amber-300">Impact:</span> {m.impact}</div>}
                {m.fix && <div className="text-xs text-muted-foreground"><span className="text-emerald-300">Fix:</span> {m.fix}</div>}
              </div>
            </div>
          )
        })}</div>
      </GlassCard>

      <GlassCard className="p-5">
        <div className="text-sm font-semibold mb-3">Activity Snapshot (last 24h)</div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
          {Object.entries(data.activity_snapshot || {}).map(([k, v]) => (
            <div key={k} className="p-2 rounded-xl bg-secondary/30"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{k.replace(/_/g, ' ')}</div><div className="font-semibold">{v}</div></div>
          ))}
        </div>
      </GlassCard>
      <div className="text-[10px] text-muted-foreground text-center">Generated {data.generated_at}</div>
    </div>
  )
}
