'use client'
import { useEffect, useState } from 'react'
import { TrendingUp, Loader2, RefreshCw, Users, FileText, Send, Handshake, Star, Sparkles, Building2, LineChart, Brain, DollarSign } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

export default function BusinessIntelligencePage() {
  const [data, setData] = useState(null)
  const [days, setDays] = useState(30)
  const [loading, setLoading] = useState(true)

  const load = async (d = days) => { setLoading(true); try { const r = await fetch(`/api/admin/business?days=${d}`, { cache: 'no-store' }); if (r.ok) setData(await r.json()) } finally { setLoading(false) } }
  useEffect(() => { load(days) }, [days])

  if (loading && !data) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading business metrics…</div>
  if (!data) return null

  const currency = (paise) => paise ? `₹${(paise / 100).toLocaleString('en-IN')}` : '₹0'

  return (
    <div className="space-y-6">
      <AdminSectionHeader title="Business Intelligence" subtitle="Everything an investor / operator asks for. All metrics computed live from Mongo." icon={TrendingUp}
        right={<div className="flex gap-2 items-center">
          <div className="flex rounded-xl bg-secondary/60 border border-border/60 p-0.5">{[7,30,60,90].map(d => <button key={d} onClick={() => setDays(d)} className={`px-3 py-1 text-xs rounded-lg transition ${days === d ? 'bg-purple-500 text-white' : 'hover:bg-white/5'}`}>{d}d</button>)}</div>
          <Button size="sm" variant="outline" onClick={() => load(days)} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>
        </div>}
      />

      {/* Active users */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={Users} label="DAU (signed-in)" value={data.users?.dau || 0} tone="purple" />
        <AdminKpiCard icon={Users} label="WAU (7d)" value={data.users?.wau || 0} tone="sky" />
        <AdminKpiCard icon={Users} label="MAU (30d)" value={data.users?.mau || 0} tone="emerald" />
        <AdminKpiCard icon={TrendingUp} label="Retention W/M" value={`${data.users?.retention_wow || 0}%`} tone={data.users?.retention_wow >= 40 ? 'emerald' : 'amber'} />
      </div>

      {/* Conversion funnel */}
      <GlassCard className="p-5">
        <div className="text-sm font-semibold mb-3">Conversion funnel</div>
        <div className="space-y-2">{[
          { label: 'MAU (visitors signed in)', v: data.conversion_funnel?.visits_to_signup },
          { label: 'Resume uploads',           v: data.conversion_funnel?.signup_to_upload },
          { label: 'Applications tracked',    v: data.conversion_funnel?.upload_to_application },
          { label: 'Interview sessions',       v: data.conversion_funnel?.application_to_interview },
          { label: 'Offers logged',             v: data.conversion_funnel?.interview_to_offer },
        ].map((s, i, arr) => {
          const pct = arr[0].v ? Math.round((s.v / arr[0].v) * 100) : 0
          return (
            <div key={i} className="flex items-center gap-3">
              <div className="w-52 text-xs">{s.label}</div>
              <div className="flex-1 h-6 rounded-lg bg-secondary/50 overflow-hidden relative"><div className="h-full bg-gradient-to-r from-purple-500/40 to-purple-500/80" style={{ width: `${Math.max(3, pct)}%` }} /><div className="absolute inset-0 grid place-items-center text-[11px] font-semibold">{s.v} · {pct}%</div></div>
            </div>
          )
        })}</div>
      </GlassCard>

      {/* Core metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={FileText} label="Resume uploads" value={data.resumes?.total || 0} sub={`${data.resumes?.recent || 0} in ${days}d`} tone="purple" />
        <AdminKpiCard icon={FileText} label="ATS reports" value={data.ats?.total || 0} sub={`avg ${data.ats?.average_score || 0}%`} tone="sky" />
        <AdminKpiCard icon={Sparkles} label="Company matches" value={data.match?.average_score || 0} sub="avg score" tone="emerald" />
        <AdminKpiCard icon={Send} label="Applications" value={data.applications?.total || 0} sub={`${data.applications?.recent || 0} in ${days}d`} tone="amber" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={Handshake} label="Interviews" value={data.interviews?.total || 0} tone="pink" />
        <AdminKpiCard icon={Star} label="Offers" value={data.offers?.total || 0} tone="emerald" />
        <AdminKpiCard icon={Users} label="Active subs" value={data.subscriptions?.active || 0} tone="purple" />
        <AdminKpiCard icon={DollarSign} label="MRR (est.)" value={currency(data.subscriptions?.monthly_recurring_paise || 0)} sub="renewing plans only; passes are one payment" tone="emerald" />
      </div>

      {/* Popular content */}
      <div className="grid md:grid-cols-2 gap-3">
        {[
          { title: 'Most viewed companies', rows: data.top_companies, icon: Building2 },
          { title: 'Most viewed roles', rows: data.top_roles, icon: FileText },
          { title: 'Top resume guides', rows: data.top_resume_guides, icon: FileText },
          { title: 'Top SEO pages', rows: data.top_seo_pages, icon: LineChart },
          { title: 'Most used AI features', rows: data.ai_features, icon: Brain, valueKey: 'count', labelKey: 'operation' },
        ].map((section, i) => {
          const Icon = section.icon
          return (
            <GlassCard key={i} className="p-4">
              <div className="flex items-center gap-2 mb-2"><Icon className="w-4 h-4 text-purple-400" /><div className="text-sm font-semibold">{section.title}</div></div>
              {(section.rows || []).length === 0 ? <div className="text-xs text-muted-foreground">No data yet</div> : (
                <ul className="space-y-1 text-xs">{section.rows.slice(0, 8).map((r, j) => (
                  <li key={j} className="flex items-center justify-between">
                    <span className="truncate font-mono text-purple-300">{r[section.labelKey || 'path']}</span>
                    <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 shrink-0 ml-2">{r[section.valueKey || 'count']}</Badge>
                  </li>
                ))}</ul>
              )}
            </GlassCard>
          )
        })}
      </div>

      {/* Provider health */}
      <GlassCard className="p-5">
        <div className="text-sm font-semibold mb-3">AI Provider health</div>
        {(data.provider_health || []).length === 0 ? <div className="text-xs text-muted-foreground">No provider data yet</div> : (
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30"><th className="py-2 pr-2">Provider</th><th className="pr-2 text-right">Calls</th><th className="pr-2 text-right">Errors</th><th className="pr-2 text-right">Error rate</th><th className="pr-2 text-right">Avg latency</th></tr></thead>
            <tbody>{data.provider_health.map((p, i) => (
              <tr key={i} className="border-b border-border/20">
                <td className="py-2 pr-2"><Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{p._id}</Badge></td>
                <td className="pr-2 text-right font-semibold">{p.total?.toLocaleString?.()}</td>
                <td className={`pr-2 text-right ${p.errors ? 'text-red-400' : 'text-emerald-400'}`}>{p.errors || 0}</td>
                <td className="pr-2 text-right">{p.total ? Math.round((p.errors / p.total) * 100) : 0}%</td>
                <td className="pr-2 text-right">{Math.round(p.avgLatency || 0)}ms</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </GlassCard>

      <div className="text-[10px] text-muted-foreground text-center">Generated {data.generated_at}</div>
    </div>
  )
}
