'use client'
import { useEffect, useState } from 'react'
import { Shield, Loader2, CheckCircle2, AlertTriangle, XCircle, Lock, Key, RefreshCw } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

const META = {
  PASS:    { color: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', icon: CheckCircle2 },
  WARNING: { color: 'bg-amber-500/15 text-amber-300 border-amber-500/30', icon: AlertTriangle },
  FAIL:    { color: 'bg-red-500/15 text-red-300 border-red-500/30', icon: XCircle },
}

export default function SecurityAuditPage() {
  const [data, setData] = useState(null); const [loading, setLoading] = useState(true)
  const load = async () => { setLoading(true); try { const r = await fetch('/api/admin/security-audit', { cache: 'no-store' }); if (r.ok) setData(await r.json()) } finally { setLoading(false) } }
  useEffect(() => { load() }, [])
  if (loading && !data) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Running security audit…</div>
  if (!data) return (
    <div className="flex flex-col items-center gap-3 text-muted-foreground py-16">
      <div>The security audit could not be loaded.</div>
      <Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Try again</Button>
    </div>
  )
  const summary = data.summary || { pass: 0, warning: 0, fail: 0 }
  const checks = Array.isArray(data.checks) ? data.checks : []
  const totalWithFail = summary.fail > 0
  return (
    <div className="space-y-6">
      <AdminSectionHeader title="Security Audit" subtitle="Who can open Admin, whether the resume encryption key is set, and what has been logged. It checks only these; it is not a full security scan." icon={Shield}
        right={<Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Re-run</Button>}
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={CheckCircle2} label="Passing" value={summary.pass} tone="emerald" />
        <AdminKpiCard icon={AlertTriangle} label="Warnings" value={summary.warning} tone="amber" />
        <AdminKpiCard icon={XCircle} label="Failing" value={summary.fail} tone={totalWithFail ? 'red' : 'emerald'} />
        <AdminKpiCard icon={Key} label="PII encryption" value={data.encryption?.enabled ? 'Active' : 'Inactive'} tone={data.encryption?.enabled ? 'emerald' : 'amber'} sub={data.encryption?.source ? `Key source: ${data.encryption.source}` : undefined} />
      </div>
      <GlassCard className="p-4">
        <div className="space-y-2">{checks.map((c, i) => {
          const m = META[c.status] || META.PASS; const Icon = m.icon
          return (
            <div key={i} className="flex items-start gap-3 p-3 rounded-xl border border-border/30 hover:bg-white/5">
              <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${c.status === 'PASS' ? 'text-emerald-400' : c.status === 'WARNING' ? 'text-amber-400' : 'text-red-400'}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap"><div className="font-medium text-sm">{c.name}</div><Badge className={m.color}>{c.status}</Badge></div>
                {c.detail && <div className="text-xs text-muted-foreground mt-1">{c.detail}</div>}
                {c.fix && c.status !== 'PASS' && <div className="text-xs text-purple-300 mt-1">Fix: {c.fix}</div>}
              </div>
            </div>
          )
        })}</div>
      </GlassCard>
      <div className="text-[10px] text-muted-foreground text-center">Generated {data.generated_at}</div>
    </div>
  )
}
