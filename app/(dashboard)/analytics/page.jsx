'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { StatCard } from '@/packages/ui/cards/StatCard'
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart, Bar, PieChart, Pie, Cell, Legend } from 'recharts'
import { FileText, ListChecks, Bookmark, MessageSquare, TrendingUp, Award, AlertTriangle } from 'lucide-react'

const COLORS = ['#a855f7', '#38bdf8', '#34d399', '#fbbf24', '#f472b6']

// Step 7 (Application Tracking) — applicationAnalyticsService.summary()
// (services/applications/analytics.service.js) already computes real
// conversion rates, portfolio averages, and a best-performing resume
// version from stored application data; it was wired to a working,
// auth-gated route (GET /api/applications/analytics) but no page ever
// called it. This section is purely additive — the existing funnel pie
// above stays exactly as it was, untouched.
function PipelineAnalyticsSection() {
  const [pipeline, setPipeline] = useState(null)
  useEffect(() => { fetch('/api/applications/analytics').then(r => r.json()).then(setPipeline).catch(() => setPipeline(null)) }, [])
  if (!pipeline || !pipeline.total_applications) return null
  const pct = (n) => `${Math.round((n || 0) * 100)}%`
  return (
    <GlassCard className="p-6">
      <h3 className="font-semibold mb-1 flex items-center gap-2"><TrendingUp className="w-4 h-4 text-purple-400" />Application Pipeline</h3>
      <p className="text-xs text-muted-foreground mb-4">Conversion rates across your {pipeline.total_applications} tracked applications — deterministic, computed from your own history.</p>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Interview rate</div>
          <div className="font-display text-2xl mt-1">{pct(pipeline.rates?.interview_rate)}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">of applied → interviewed</div>
        </div>
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Offer rate</div>
          <div className="font-display text-2xl mt-1">{pct(pipeline.rates?.offer_rate)}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">of applied → offer</div>
        </div>
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Avg ATS score</div>
          <div className="font-display text-2xl mt-1">{pipeline.averages?.ats_score ?? '—'}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">across linked resumes</div>
        </div>
        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Interview readiness</div>
          <div className="font-display text-2xl mt-1">{pipeline.averages?.interview_readiness != null ? `${pipeline.averages.interview_readiness}%` : '—'}</div>
          <div className="text-[10px] text-muted-foreground mt-0.5">portfolio average</div>
        </div>
      </div>
      {pipeline.most_successful_resume_version && (
        <div className="mt-3 flex items-center gap-2 text-xs text-emerald-300">
          <Award className="w-3.5 h-3.5 shrink-0" />
          Your best-performing resume version has a {Math.round((pipeline.most_successful_resume_version.success / (pipeline.most_successful_resume_version.total || 1)) * 100)}% success rate across {pipeline.most_successful_resume_version.total} application{pipeline.most_successful_resume_version.total > 1 ? 's' : ''}.
        </div>
      )}
      {(pipeline.flags || []).length > 0 && (
        <div className="mt-3 space-y-1.5">
          {pipeline.flags.map((f, i) => (
            <div key={i} className="flex items-center gap-2 text-xs text-amber-300"><AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {f.code === 'low_avg_ats' && `Your average ATS score (${f.value}) is below your own healthy threshold (${f.threshold}).`}
              {f.code === 'low_avg_readiness' && `Your average interview readiness (${f.value}) is below your own healthy threshold (${f.threshold}).`}
              {f.code === 'low_interview_rate' && `Your interview rate (${pct(f.value)}) is below a healthy benchmark (${pct(f.threshold)}).`}
              {f.code === 'low_offer_rate' && `Your offer rate (${pct(f.value)}) is below a healthy benchmark (${pct(f.threshold)}).`}
            </div>
          ))}
        </div>
      )}
    </GlassCard>
  )
}

export default function AnalyticsPage() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => { (async () => { const r = await fetch('/api/analytics/summary'); setData(await r.json()); setLoading(false) })() }, [])

  if (loading || !data) return <LoadingSkeleton count={4} height="h-32" />
  const funnelData = Object.entries(data.funnel || {}).map(([k, v]) => ({ name: k, value: v }))
  const chartTheme = { grid: '#2a2a3a', tick: '#71717a' }

  return (
    <Room tone="analytics">
      <RoomHeader
        chapterN="11"
        chapterTitle="Analytics"
        title="Your career,"
        emphasis="in numbers."
        narrator={`${data?.totals?.resumes || 0} resumes \u00b7 ${data?.totals?.applications || 0} applications \u00b7 ${data?.totals?.coach_chats || 0} coach conversations`}
        tone="cyan"
      />
      <div className="space-y-6">

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard icon={FileText}      label="Resumes analyzed" value={data.totals.resumes} tone="purple" />
        <StatCard icon={ListChecks}    label="Applications"     value={data.totals.applications} tone="blue" />
        <StatCard icon={Bookmark}      label="Saved jobs"        value={data.totals.saved_jobs} tone="green" />
        <StatCard icon={MessageSquare} label="Coach chats"        value={data.totals.coach_chats} tone="amber" />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <GlassCard className="p-6">
          <h3 className="font-semibold mb-4">ATS Score Trend</h3>
          {data.ats_trend.length === 0 ? <div className="text-sm text-muted-foreground py-12 text-center">No history yet.</div> : (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={data.ats_trend}><XAxis dataKey="i" stroke={chartTheme.tick} /><YAxis stroke={chartTheme.tick} domain={[0, 100]} /><Tooltip contentStyle={{ background: '#151520', border: '1px solid #2a2a3a', borderRadius: 12 }} /><Line type="monotone" dataKey="score" stroke="#a855f7" strokeWidth={2.5} dot={{ fill: '#a855f7', r: 4 }} /></LineChart>
            </ResponsiveContainer>
          )}
        </GlassCard>
        <GlassCard className="p-6">
          <h3 className="font-semibold mb-4">Application Funnel</h3>
          {funnelData.every(f => f.value === 0) ? <div className="text-sm text-muted-foreground py-12 text-center">No applications yet.</div> : (
            <ResponsiveContainer width="100%" height={220}>
              <PieChart><Pie data={funnelData} dataKey="value" innerRadius={50} outerRadius={80} paddingAngle={4}>{funnelData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Legend wrapperStyle={{ fontSize: 12 }} /><Tooltip contentStyle={{ background: '#151520', border: '1px solid #2a2a3a', borderRadius: 12 }} /></PieChart>
            </ResponsiveContainer>
          )}
        </GlassCard>
      </div>

      <PipelineAnalyticsSection />

      <GlassCard className="p-6">
        <h3 className="font-semibold mb-4">Top Skill Gaps</h3>
        {data.top_skills_gap.length === 0 ? <div className="text-sm text-muted-foreground py-8 text-center">Upload a resume to see your skill gaps.</div> : (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.top_skills_gap}><XAxis dataKey="skill" stroke={chartTheme.tick} interval={0} angle={-20} textAnchor="end" height={70} /><YAxis stroke={chartTheme.tick} /><Tooltip contentStyle={{ background: '#151520', border: '1px solid #2a2a3a', borderRadius: 12 }} /><Bar dataKey="count" fill="#a855f7" radius={[8, 8, 0, 0]} /></BarChart>
          </ResponsiveContainer>
        )}
      </GlassCard>
      </div>
    </Room>
  )
}
