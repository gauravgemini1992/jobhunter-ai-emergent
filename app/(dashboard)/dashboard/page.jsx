'use client'
import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useUser } from '@clerk/nextjs'
import { motion } from 'framer-motion'
import { Heart, FileText, Briefcase, Sparkles, ChevronRight, Upload, Target, Shield, MessageSquare, TrendingUp, Info, Loader2, FileEdit, Files, Bookmark, FileBarChart2 } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { StatCard } from '@/packages/ui/cards/StatCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
// Perf: lazy-load the heavy AI cards so the initial dashboard paint is fast.
// These components import framer-motion, tooltip primitives, etc., and only
// run once we know the user has a resume — perfect for dynamic import.
const CareerIntelligenceCard = dynamic(() => import('@/packages/ui/intelligence/CareerIntelligenceCard').then(m => m.CareerIntelligenceCard), {
  ssr: false,
  loading: () => <GlassCard className="p-6 h-48 flex items-center gap-2 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin text-purple-400" /> Loading Career Intelligence…</GlassCard>,
})
const CopilotProactive = dynamic(() => import('@/packages/ui/intelligence/CopilotProactive').then(m => m.CopilotProactive), {
  ssr: false,
  loading: () => <GlassCard className="p-5 h-24 flex items-center gap-2 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin text-purple-400" /> Copilot warming up…</GlassCard>,
})
const TodaysCareerBrief = dynamic(() => import('@/packages/ui/intelligence/TodaysCareerBrief').then(m => m.TodaysCareerBrief), {
  ssr: false,
  loading: () => <GlassCard strong className="p-6 h-32 flex items-center gap-2 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin text-purple-400" /> Compiling today's brief…</GlassCard>,
})
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { greeting, timeAgo, titleCaseName } from '@/packages/utils/format'
import { renderText, toStringArray } from '@/packages/utils/renderText'

const ACTIVITY_ICONS = {
  resume_uploaded: FileEdit,
  ats_report_generated: FileBarChart2,
  application_created: Files,
  job_saved: Bookmark,
  default: Sparkles,
}
const ACTIVITY_TONE = {
  resume_uploaded: 'text-purple-400 bg-purple-500/15',
  ats_report_generated: 'text-emerald-400 bg-emerald-500/15',
  application_created: 'text-blue-400 bg-blue-500/15',
  job_saved: 'text-amber-400 bg-amber-500/15',
  default: 'text-purple-400 bg-purple-500/15',
}

function EmptyState() {
  return (
    <GlassCard strong className="p-10 text-center max-w-2xl mx-auto">
      <div className="w-16 h-16 rounded-3xl gradient-purple grid place-items-center soft-glow mx-auto mb-4">
        <Upload className="w-7 h-7 text-white" />
      </div>
      <h2 className="text-2xl font-semibold mb-2">Welcome to your Career Operating System</h2>
      <p className="text-muted-foreground mb-6 max-w-md mx-auto">
        Upload your resume and JobHunter AI will instantly analyse your entire career graph — ATS, job matches, interview readiness, skill gaps and next actions. Everything auto-updates the moment you upload.
      </p>
      <Link href="/resume">
        <Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-6 gap-2 purple-glow">
          <Upload className="w-4 h-4" /> Upload Resume to Start
        </Button>
      </Link>
      <div className="mt-8 grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] text-muted-foreground">
        <div className="p-2 rounded-xl bg-white/5">Resume Parsing</div>
        <div className="p-2 rounded-xl bg-white/5">ATS Intelligence</div>
        <div className="p-2 rounded-xl bg-white/5">Job Matching</div>
        <div className="p-2 rounded-xl bg-white/5">AI Copilot</div>
      </div>
    </GlassCard>
  )
}

export default function DashboardPage() {
  const { user } = useUser()
  const rawFirstName = user?.firstName || user?.fullName?.split(' ')[0] || 'there'
  const firstName = titleCaseName(rawFirstName)
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/dashboard/summary', { cache: 'no-store' })
        if (r.ok) setSummary(await r.json())
      } finally { setLoading(false) }
    })()
  }, [])

  if (loading) {
    return <div className="flex items-center justify-center py-24 text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading your Career Command Center…</div>
  }

  const s = summary || {}
  const hasResume = !!s.has_resume

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-2">
            {greeting()}, {firstName}! <span className="text-3xl">👋</span>
          </h1>
          <p className="text-muted-foreground mt-1">Your Career Command Center — proactive, personalized, always in sync.</p>
        </div>
        {hasResume && (
          <div className="flex items-center gap-2 flex-wrap">
            <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 gap-1">
              <Sparkles className="w-3 h-3" /> Career OS v2.1
            </Badge>
            {s.subscription?.tier && (
              <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30">
                {s.subscription.tier}
              </Badge>
            )}
          </div>
        )}
      </div>

      {!hasResume ? (
        <EmptyState />
      ) : (
        <>
          {/* AI Career Mission Control — Today's Brief */}
          <TodaysCareerBrief firstName={firstName} />

          {/* AI Copilot — the proactive brain */}
          <CopilotProactive />

          {/* Career Intelligence Score — flagship */}
          <CareerIntelligenceCard />

          {/* Live stats derived from the Career Graph */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              icon={Heart}
              label="Career Health"
              value={`${s.career_health_score ?? 0}%`}
              sub={
                (s.career_health_score ?? 0) >= 80 ? 'Excellent' :
                (s.career_health_score ?? 0) >= 60 ? 'Growing' : 'Needs Work'
              }
              tone="purple"
            />
            <StatCard
              icon={Shield}
              label="ATS Score"
              value={`${s.ats_score ?? 0}%`}
              sub={
                (s.ats_score ?? 0) >= 80 ? 'Strong' :
                (s.ats_score ?? 0) >= 60 ? 'Fair' : 'Improve'
              }
              tone="blue"
            />
            <StatCard
              icon={MessageSquare}
              label="Interview Ready"
              value={`${s.interview_readiness ?? 0}%`}
              sub={(s.interview_readiness ?? 0) >= 70 ? 'Ready' : 'Prep more'}
              tone="green"
            />
            <StatCard
              icon={Briefcase}
              label="Applications"
              value={s.applications_total ?? 0}
              sub={`${s.saved_jobs ?? 0} saved`}
              tone="amber"
            />
          </div>

          {/* Application Funnel + Recent Activity */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <GlassCard className="p-5 lg:col-span-2">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="font-semibold text-sm">Application Funnel</h3>
                  <p className="text-[11px] text-muted-foreground">Live from your Career Graph</p>
                </div>
                <Link href="/applications" className="text-xs text-purple-400 hover:underline">Manage →</Link>
              </div>
              <FunnelBars funnel={s.applications_by_status || {}} total={s.applications_total || 0} />
            </GlassCard>

            <GlassCard className="p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-sm">Recent Activity</h3>
              </div>
              <div className="flex flex-col gap-2 max-h-[280px] overflow-auto">
                {(s.activity || []).length === 0 && (
                  <div className="text-xs text-muted-foreground py-6 text-center">No activity yet</div>
                )}
                {(s.activity || []).map((a, i) => {
                  const Icon = ACTIVITY_ICONS[a.type] || ACTIVITY_ICONS.default
                  const tone = ACTIVITY_TONE[a.type] || ACTIVITY_TONE.default
                  return (
                    <div key={a.id || i} className="flex items-start gap-3 p-2.5 rounded-2xl hover:bg-background/50 transition-colors">
                      <div className={`w-9 h-9 rounded-xl grid place-items-center shrink-0 ${tone}`}><Icon className="w-4 h-4" /></div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium truncate">{renderText(a.title) || renderText(a.type)}</div>
                        <div className="text-xs text-muted-foreground truncate">{renderText(a.detail)}</div>
                      </div>
                      <div className="text-[11px] text-muted-foreground shrink-0">{timeAgo(a.createdAt || a.created_at)}</div>
                    </div>
                  )
                })}
              </div>
            </GlassCard>
          </div>

          {/* Recommended next moves */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <GlassCard className="p-5">
              <div className="flex items-center gap-2 mb-3"><Target className="w-4 h-4 text-purple-400" /><h3 className="font-semibold text-sm">Recommended Roles</h3></div>
              {(s.recommended_roles || []).length === 0 ? (
                <div className="text-xs text-muted-foreground">Upload a resume to see role suggestions.</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {toStringArray(s.recommended_roles).slice(0, 8).map((r, i) => (
                    <Link key={i} href={`/jobs?q=${encodeURIComponent(r)}`}>
                      <Badge className="bg-purple-500/10 text-purple-300 border-purple-500/25 hover:bg-purple-500/20 cursor-pointer">{r}</Badge>
                    </Link>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard className="p-5">
              <div className="flex items-center gap-2 mb-3"><TrendingUp className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold text-sm">Skills to Add</h3></div>
              {(s.missing_skills || []).length === 0 ? (
                <div className="text-xs text-muted-foreground">Great — no critical skill gaps detected.</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {toStringArray(s.missing_skills).slice(0, 8).map((r, i) => (
                    <Badge key={i} className="bg-emerald-500/10 text-emerald-300 border-emerald-500/25">{r}</Badge>
                  ))}
                </div>
              )}
            </GlassCard>

            <GlassCard className="p-5">
              <div className="flex items-center gap-2 mb-3"><FileText className="w-4 h-4 text-sky-400" /><h3 className="font-semibold text-sm">Quick Actions</h3></div>
              <div className="flex flex-col gap-2 text-sm">
                <Link href="/ats" className="flex items-center justify-between p-2 rounded-xl hover:bg-background/50">Run ATS Analysis <ChevronRight className="w-4 h-4 text-muted-foreground" /></Link>
                <Link href="/jobs" className="flex items-center justify-between p-2 rounded-xl hover:bg-background/50">Find Matching Jobs <ChevronRight className="w-4 h-4 text-muted-foreground" /></Link>
                <Link href="/coach" className="flex items-center justify-between p-2 rounded-xl hover:bg-background/50">Ask Career Coach <ChevronRight className="w-4 h-4 text-muted-foreground" /></Link>
                <Link href="/reports" className="flex items-center justify-between p-2 rounded-xl hover:bg-background/50">See Reports <ChevronRight className="w-4 h-4 text-muted-foreground" /></Link>
              </div>
            </GlassCard>
          </div>

          <div className="text-[11px] text-muted-foreground text-center flex items-center justify-center gap-1">
            <Info className="w-3 h-3" /> Every module you see reads from your unified Career Profile. Upload once — everything updates.
          </div>
        </>
      )}
    </div>
  )
}

function FunnelBars({ funnel, total }) {
  const stages = [
    { key: 'saved',        label: 'Saved',        color: 'bg-slate-500' },
    { key: 'applied',      label: 'Applied',      color: 'bg-blue-500' },
    { key: 'screening',    label: 'Screening',    color: 'bg-sky-500' },
    { key: 'interview',    label: 'Interview',    color: 'bg-purple-500' },
    { key: 'interview_r1', label: 'Round 1',      color: 'bg-purple-500' },
    { key: 'interview_r2', label: 'Round 2',      color: 'bg-fuchsia-500' },
    { key: 'manager',      label: 'Hiring Mgr',   color: 'bg-pink-500' },
    { key: 'hr',           label: 'HR',           color: 'bg-rose-500' },
    { key: 'offer',        label: 'Offer',        color: 'bg-emerald-500' },
    { key: 'rejected',     label: 'Rejected',     color: 'bg-red-500/70' },
  ]
  const active = stages.filter(s => (funnel[s.key] ?? 0) > 0)
  if (total === 0 || active.length === 0) {
    return (
      <div className="text-xs text-muted-foreground py-8 text-center">
        No applications tracked yet. <Link href="/applications" className="text-purple-400 hover:underline">Add your first →</Link>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      {active.map(s => {
        const count = funnel[s.key] || 0
        const pct = Math.round((count / total) * 100)
        return (
          <div key={s.key} className="flex items-center gap-3">
            <div className="w-24 text-xs text-muted-foreground shrink-0">{s.label}</div>
            <div className="flex-1 h-6 rounded-lg bg-white/5 overflow-hidden">
              <div className={`h-full ${s.color} flex items-center justify-end px-2 text-[10px] font-semibold text-white`} style={{ width: `${Math.max(pct, 8)}%` }}>{count}</div>
            </div>
            <div className="w-10 text-right text-xs text-muted-foreground shrink-0">{pct}%</div>
          </div>
        )
      })}
    </div>
  )
}
