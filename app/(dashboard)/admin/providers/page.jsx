'use client'
import { useEffect, useState } from 'react'
import { Plug, RefreshCw, Loader2, CheckCircle2, XCircle } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export default function ProvidersPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/providers'); if (r.ok) setData(await r.json()) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const adz = data?.adzuna || {}
  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Job Providers"
        subtitle="Configuration + cache health of external job data sources."
        icon={Plug}
        right={<Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={Plug} label="Jobs cached" value={data?.totals?.total_jobs_cached ?? '—'} tone="purple" />
        <AdminKpiCard icon={Plug} label="Adzuna" value={adz.configured ? 'Connected' : 'Not set'} tone={adz.configured ? 'emerald' : 'red'} sub={`Country: ${adz.default_country}`} />
        <AdminKpiCard icon={Plug} label="Sources" value={data?.by_source?.length ?? 0} tone="sky" />
        <AdminKpiCard icon={Plug} label="Free provider" value="Arbeitnow" tone="amber" sub="No key required" />
      </div>

      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-3">Jobs by source</div>
        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          : (data?.by_source || []).length === 0 ? <div className="text-xs text-muted-foreground py-6 text-center">No jobs cached yet.</div>
          : (
          <div className="space-y-2">
            {data.by_source.map((s, i) => (
              <div key={i} className="flex items-center gap-3 p-2 rounded-xl bg-background/40 border border-border/30">
                <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{s.source || 'unknown'}</Badge>
                <div className="flex-1 h-1.5 rounded-full bg-white/5 overflow-hidden">
                  <div className="h-full gradient-purple" style={{ width: `${Math.min(100, (s.count / (data.totals?.total_jobs_cached || 1)) * 100)}%` }} />
                </div>
                <div className="text-sm font-semibold w-20 text-right">{s.count.toLocaleString()}</div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-3">Configuration checklist</div>
        <ProviderItem label="Adzuna API" ok={adz.configured} note={adz.configured ? `Country: ${adz.default_country?.toUpperCase()}` : 'Set ADZUNA_APP_ID and ADZUNA_APP_KEY in .env'} />
        <ProviderItem label="Arbeitnow (free)" ok={true} note="No credentials needed. Uses public feed." />
      </GlassCard>
    </div>
  )
}

function ProviderItem({ label, ok, note }) {
  return (
    <div className="flex items-start gap-3 p-3 rounded-xl bg-background/40 border border-border/30 mb-2 last:mb-0">
      {ok ? <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5" /> : <XCircle className="w-4 h-4 text-red-400 mt-0.5" />}
      <div className="flex-1">
        <div className="text-sm font-semibold">{label}</div>
        <div className="text-[11px] text-muted-foreground">{note}</div>
      </div>
    </div>
  )
}
