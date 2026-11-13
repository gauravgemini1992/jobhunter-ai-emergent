'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { Users, FileText, Shield, Briefcase, MessageSquare, Compass, ArrowRight, Bug, Brain, ThumbsUp, ThumbsDown, Sparkles, Activity, Loader2, RefreshCw } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSparkline, AdminSectionHeader } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'

export default function OverviewPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const load = async () => {
    setRefreshing(true)
    try {
      const r = await fetch('/api/admin/overview', { cache: 'no-store' })
      if (r.ok) setData(await r.json())
    } finally { setLoading(false); setRefreshing(false) }
  }
  useEffect(() => { load() }, [])
  // Auto-refresh every 60s
  useEffect(() => { const t = setInterval(load, 60000); return () => clearInterval(t) }, [])

  if (loading) return <div className="flex items-center gap-2 text-muted-foreground py-16 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading operations overview…</div>

  const t = data?.totals || {}
  const ai = data?.ai || {}
  const fb = data?.feedback || {}
  const errs = data?.errors || {}
  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Overview"
        subtitle="Live snapshot of the Career OS. Auto-refreshes every 60s."
        icon={Activity}
        right={<Button size="sm" variant="outline" onClick={load} disabled={refreshing} className="rounded-xl gap-2">{refreshing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Refresh</Button>}
      />

      {/* Primary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <AdminKpiCard icon={Users}       label="Users total"          value={t.users}                sub={`${data?.signups_daily_14d?.slice(-7).reduce((s,x)=>s+x,0) || 0} joined last 7d`} tone="purple" delay={0.00} />
        <AdminKpiCard icon={FileText}    label="Resumes parsed"       value={t.resumes}              sub="lifetime"        tone="sky"    delay={0.03} />
        <AdminKpiCard icon={Shield}      label="ATS reports"          value={t.ats_reports}          sub="lifetime"        tone="emerald" delay={0.06} />
        <AdminKpiCard icon={Briefcase}   label="Applications tracked" value={t.applications}         sub={`${t.saved_jobs || 0} jobs saved`} tone="amber"  delay={0.09} />
      </div>

      {/* Feature adoption */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <AdminKpiCard icon={MessageSquare} label="Interview sessions" value={t.interview_sessions} tone="purple" delay={0.12} />
        <AdminKpiCard icon={Compass}       label="Roadmaps generated" value={t.roadmaps}           tone="sky"    delay={0.15} />
        <AdminKpiCard icon={Sparkles}      label="Coach chats"        value={t.coach_conversations} tone="emerald" delay={0.18} />
        <AdminKpiCard icon={Users}         label="Active subs"        value={t.active_subscriptions} tone="amber"  delay={0.21} />
      </div>

      {/* AI Health, Feedback, Errors */}
      <div className="grid md:grid-cols-3 gap-3">
        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2"><Brain className="w-4 h-4 text-purple-400" /><div className="text-sm font-semibold">AI Health · 7d</div></div>
            <Link href="/admin/ai-usage" prefetch={false} className="text-[11px] text-purple-400 hover:underline flex items-center gap-1">Details <ArrowRight className="w-3 h-3" /></Link>
          </div>
          <div className="text-3xl font-semibold">{ai.calls_7d?.toLocaleString?.() ?? 0}</div>
          <div className="text-[11px] text-muted-foreground">Total AI calls</div>
          <div className="mt-3 flex items-center gap-2 text-xs">
            <Badge className={ai.error_rate_pct > 5 ? 'bg-red-500/15 text-red-300 border-red-500/25' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'}>{ai.error_rate_pct ?? 0}% errors</Badge>
            <span className="text-muted-foreground">{ai.errors_7d ?? 0} failures</span>
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2"><ThumbsUp className="w-4 h-4 text-emerald-400" /><div className="text-sm font-semibold">User Approval · 30d</div></div>
            <Link href="/admin/feedback" prefetch={false} className="text-[11px] text-purple-400 hover:underline flex items-center gap-1">Details <ArrowRight className="w-3 h-3" /></Link>
          </div>
          <div className="text-3xl font-semibold">{fb.approval_pct != null ? `${fb.approval_pct}%` : '—'}</div>
          <div className="text-[11px] text-muted-foreground">Positive ratio</div>
          <div className="mt-3 flex items-center gap-3 text-xs">
            <div className="flex items-center gap-1 text-emerald-400"><ThumbsUp className="w-3 h-3" /> {fb.up_30d ?? 0}</div>
            <div className="flex items-center gap-1 text-red-400"><ThumbsDown className="w-3 h-3" /> {fb.down_30d ?? 0}</div>
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2"><Bug className="w-4 h-4 text-red-400" /><div className="text-sm font-semibold">Errors · 24h</div></div>
            <Link href="/admin/errors" prefetch={false} className="text-[11px] text-purple-400 hover:underline flex items-center gap-1">Details <ArrowRight className="w-3 h-3" /></Link>
          </div>
          <div className="text-3xl font-semibold">{errs.total_24h ?? 0}</div>
          <div className="text-[11px] text-muted-foreground">{errs.distinct_24h ?? 0} distinct messages</div>
          {errs.top_message && (
            <div className="mt-3 text-[11px] text-muted-foreground truncate" title={errs.top_message}>
              Top: <span className="text-red-300">{errs.top_message.slice(0, 60)}</span> ×{errs.top_message_count}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Signups timeseries */}
      <GlassCard className="p-5">
        <div className="flex items-center justify-between mb-2">
          <div>
            <div className="text-sm font-semibold">Signups · last 14 days</div>
            <div className="text-[11px] text-muted-foreground">Total {data?.signups_daily_14d?.reduce((s, x) => s + x, 0) || 0} · avg {Math.round(((data?.signups_daily_14d?.reduce((s, x) => s + x, 0) || 0) / 14) * 10) / 10}/day</div>
          </div>
        </div>
        <AdminSparkline data={data?.signups_daily_14d || []} color="#a855f7" height={80} />
        <div className="flex justify-between text-[10px] text-muted-foreground mt-1"><span>14 days ago</span><span>Today</span></div>
      </GlassCard>

      <div className="text-[10px] text-muted-foreground text-center">Generated {data?.generated_at}</div>
    </div>
  )
}
