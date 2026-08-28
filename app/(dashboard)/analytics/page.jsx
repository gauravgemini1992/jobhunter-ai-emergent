'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { StatCard } from '@/packages/ui/cards/StatCard'
import { LineChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, BarChart, Bar, PieChart, Pie, Cell, Legend } from 'recharts'
import { FileText, ListChecks, Bookmark, MessageSquare } from 'lucide-react'

const COLORS = ['#a855f7', '#38bdf8', '#34d399', '#fbbf24', '#f472b6']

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
