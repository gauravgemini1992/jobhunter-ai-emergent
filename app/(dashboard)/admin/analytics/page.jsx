'use client'
import { useEffect, useState } from 'react'
import { BarChart3, Loader2, RefreshCw, Users, Eye, Globe, Smartphone } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSparkline, AdminSectionHeader, AdminEmptyState } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { timeAgo } from '@/packages/utils/format'

const DAYS_OPTIONS = [1, 7, 14, 30]

export default function AdminAnalyticsPage() {
  const [data, setData] = useState(null)
  const [days, setDays] = useState(7)
  const [loading, setLoading] = useState(true)

  const load = async (d = days) => {
    setLoading(true)
    try {
      const r = await fetch(`/api/admin/analytics/visits?days=${d}`, { cache: 'no-store' })
      if (r.ok) setData(await r.json())
    } finally { setLoading(false) }
  }
  useEffect(() => { load(days) }, [days])

  const spark = (data?.byDay || []).map(d => d.count)

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Visitor Analytics"
        subtitle="Live visitor tracking captured server-side. Auto-anonymized. No cookies required."
        icon={BarChart3}
        right={
          <div className="flex gap-2 items-center">
            <div className="flex rounded-xl bg-secondary/60 border border-border/60 p-0.5">
              {DAYS_OPTIONS.map(d => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={`px-3 py-1 text-xs rounded-lg transition ${days === d ? 'bg-purple-500 text-white' : 'hover:bg-white/5'}`}
                >{d}d</button>
              ))}
            </div>
            <Button size="sm" variant="outline" onClick={() => load(days)} className="rounded-xl gap-2">
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </Button>
          </div>
        }
      />

      {loading && !data ? (
        <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading visitor data…
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <AdminKpiCard icon={Eye} label={`Total pageviews · ${days}d`} value={data?.total || 0} tone="purple" />
            <AdminKpiCard icon={Users} label="Unique visitors" value={data?.uniques || 0} tone="emerald" />
            <AdminKpiCard icon={Globe} label="Referral sources" value={data?.byReferrer?.length || 0} tone="sky" />
            <AdminKpiCard icon={Smartphone} label="Device types" value={data?.byDevice?.length || 0} tone="amber" />
          </div>

          <GlassCard className="p-5">
            <div className="text-sm font-semibold mb-2">Pageviews · last {days} days</div>
            {spark.length > 0 ? (
              <>
                <AdminSparkline data={spark} color="#a855f7" height={100} />
                <div className="flex justify-between text-[10px] text-muted-foreground mt-1">
                  <span>{data.byDay[0]?.day}</span>
                  <span>{data.byDay[data.byDay.length - 1]?.day}</span>
                </div>
              </>
            ) : (
              <AdminEmptyState icon={BarChart3} title="No pageviews yet" hint="Once real visitors browse the app, this chart will populate automatically." />
            )}
          </GlassCard>

          <div className="grid md:grid-cols-2 gap-3">
            <GlassCard className="p-5">
              <div className="text-sm font-semibold mb-3">Top pages</div>
              {data?.topPaths?.length > 0 ? (
                <ul className="space-y-2 text-xs">
                  {data.topPaths.map((p, i) => (
                    <li key={i} className="flex items-center justify-between">
                      <span className="truncate font-mono text-purple-300">{p.path}</span>
                      <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{p.count}</Badge>
                    </li>
                  ))}
                </ul>
              ) : <div className="text-xs text-muted-foreground">No data yet.</div>}
            </GlassCard>

            <GlassCard className="p-5">
              <div className="text-sm font-semibold mb-3">Referrers</div>
              {data?.byReferrer?.length > 0 ? (
                <ul className="space-y-2 text-xs">
                  {data.byReferrer.map((p, i) => (
                    <li key={i} className="flex items-center justify-between">
                      <span className="truncate">{p.referrer || 'direct'}</span>
                      <Badge className="bg-sky-500/15 text-sky-300 border-sky-500/30">{p.count}</Badge>
                    </li>
                  ))}
                </ul>
              ) : <div className="text-xs text-muted-foreground">No referrers yet.</div>}
            </GlassCard>

            <GlassCard className="p-5">
              <div className="text-sm font-semibold mb-3">Devices</div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(data?.byDevice || []).map((d, i) => (
                  <div key={i} className="flex justify-between p-2 rounded-xl bg-secondary/40">
                    <span className="capitalize">{d.device}</span>
                    <span className="font-semibold">{d.count}</span>
                  </div>
                ))}
              </div>
            </GlassCard>

            <GlassCard className="p-5">
              <div className="text-sm font-semibold mb-3">Browsers</div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(data?.byBrowser || []).map((d, i) => (
                  <div key={i} className="flex justify-between p-2 rounded-xl bg-secondary/40">
                    <span>{d.browser}</span>
                    <span className="font-semibold">{d.count}</span>
                  </div>
                ))}
              </div>
            </GlassCard>
          </div>

          <GlassCard className="p-4">
            <div className="text-sm font-semibold mb-3">Recent visits</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30">
                    <th className="py-2 pr-2">When</th>
                    <th className="pr-2">Path</th>
                    <th className="pr-2">Referrer</th>
                    <th className="pr-2">Device</th>
                    <th className="pr-2">Browser</th>
                    <th className="pr-2">Anon ID</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.recent || []).map((v, i) => (
                    <tr key={i} className="border-b border-border/20">
                      <td className="py-2 pr-2 whitespace-nowrap text-muted-foreground">{timeAgo(v.createdAt)}</td>
                      <td className="pr-2 max-w-[200px] truncate font-mono text-purple-300">{v.path}</td>
                      <td className="pr-2 max-w-[160px] truncate">{v.referrer_domain || 'direct'}</td>
                      <td className="pr-2 capitalize">{v.device}</td>
                      <td className="pr-2">{v.browser}</td>
                      <td className="pr-2 text-muted-foreground text-[10px] font-mono">{v.anonId?.slice(0, 8) || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(!data?.recent || data.recent.length === 0) && (
                <AdminEmptyState icon={BarChart3} title="No visits captured yet" hint="Every page load will be recorded here. If you're seeing zero, the tracker may still be initializing." />
              )}
            </div>
          </GlassCard>

          <div className="text-[10px] text-muted-foreground text-center">
            Data is anonymized. IPs are hashed. Bot traffic excluded.
          </div>
        </>
      )}
    </div>
  )
}
