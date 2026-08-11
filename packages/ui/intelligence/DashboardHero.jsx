'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Loader2, Sparkles, Target, TrendingUp, Flame, Trophy, Briefcase, Building2, Shield, FileText, GraduationCap, MessageSquare, Compass, LineChart, Quote, Send } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { AIFeedback } from '@/packages/ui/feedback/AIFeedback'

function timeGreeting() {\n  if (typeof window === 'undefined') return 'Hello'\n  const h = new Date().getHours()\n  if (h < 5) return 'Still up'\n  if (h < 12) return 'Good morning'\n  if (h < 17) return 'Good afternoon'\n  if (h < 21) return 'Good evening'\n  return 'Good night'\n}\n\nfunction localizedGreeting(brief, firstName) {\n  // Re-write the AI\u2019s greeting so the time-of-day matches the user\u2019s browser locale, not the server\u2019s UTC clock.\n  const g = timeGreeting()\n  const name = firstName ? `, ${firstName}` : ''\n  if (!brief?.greeting) return `${g}${name} \u2014 let\u2019s move the needle today.`\n  // Replace any leading \"Good <period>\" phrase with the client-computed one.\n  return String(brief.greeting).replace(/^(good\\s+(morning|afternoon|evening|night)|hi|hello|hey)([\\s,\\u2014-]*)/i, `${g}$3`)\n}\n\nfunction Score({ v, label, color = 'text-purple-300' }) {
  return <div className="p-3 rounded-xl bg-background/40 min-w-0"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div><div className={`text-2xl font-semibold ${color}`}>{v}%</div></div>
}

function Section({ icon: Icon, title, why, children, className = '', accent = 'text-purple-400' }) {
  return (
    <GlassCard className={`p-5 ${className}`}>
      <div className="flex items-start gap-3 mb-3">
        <div className="w-10 h-10 rounded-xl bg-purple-500/15 grid place-items-center shrink-0"><Icon className={`w-5 h-5 ${accent}`} /></div>
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{title}</div>
          {why && <div className="text-[11px] text-muted-foreground mt-0.5">Why: {why}</div>}
        </div>
      </div>
      <div className="text-sm space-y-2">{children}</div>
    </GlassCard>
  )
}

export function DashboardHero({ firstName }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`/api/hero-brief${firstName ? `?firstName=${encodeURIComponent(firstName)}` : ''}`, { cache: 'no-store' })
        if (r.ok) setData(await r.json())
      } finally { setLoading(false) }
    })()
  }, [firstName])

  if (loading) return <GlassCard className="p-8 flex items-center gap-3 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Preparing your career brief…</GlassCard>
  if (!data) return null
  const b = data.brief || {}
  const m = data.momentum || {}
  const r = data.readiness || {}
  const ach = data.achievements || {}

  return (
    <div className="space-y-4">
      {/* Career Health hero card */}
      <GlassCard className="p-6 relative overflow-hidden bg-gradient-to-br from-purple-500/15 to-purple-500/5 border-purple-500/30">
        <div className="absolute -top-10 -right-10 w-56 h-56 rounded-full bg-purple-500/10 blur-3xl" />
        <div className="relative">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-xs uppercase tracking-wider text-purple-300 mb-1">Today’s Career Brief</div>
              <h1 className="text-2xl md:text-3xl font-semibold">{localizedGreeting(b, firstName)}</h1>
            </div>
            <div className="text-right">
              <div className="text-5xl font-semibold text-emerald-300">{m.career_health || 0}%</div>
              <div className="text-[10px] text-muted-foreground uppercase tracking-wider">Career Health</div>
            </div>
          </div>

          {/* Recruiter Readiness bars */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
            <Score v={r.resume_ready}      label="Resume ready"    color="text-purple-300" />
            <Score v={r.interview_ready}  label="Interview ready" color="text-sky-300" />
            <Score v={r.recruiter_ready}  label="Recruiter ready" color="text-amber-300" />
            <Score v={r.offer_ready}      label="Offer ready"     color="text-emerald-300" />
            <Score v={r.career_ready}     label="Career ready"    color="text-pink-300" />
          </div>

          {/* Momentum row */}
          <div className="flex items-center gap-4 mt-5 flex-wrap">
            <Badge className="bg-orange-500/15 text-orange-300 border-orange-500/30 gap-1.5"><Flame className="w-3 h-3" /> {m.streak_days || 0}-day streak</Badge>
            <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">Weekly goal {m.weekly_progress?.applications || 0}/{m.weekly_progress?.goal || 5} · {m.weekly_progress?.goal_pct || 0}%</Badge>
            <Badge className={`border ${m.momentum_trend === 'up' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : m.momentum_trend === 'down' ? 'bg-red-500/15 text-red-300 border-red-500/30' : 'bg-secondary text-muted-foreground border-border/40'} gap-1.5`}><TrendingUp className="w-3 h-3" /> Momentum {m.momentum_trend || 'steady'}</Badge>
            <Badge className="bg-blue-500/15 text-blue-300 border-blue-500/30"><Trophy className="w-3 h-3 mr-1 inline" /> {ach.unlocked_count || 0}/{ach.total || 0} milestones</Badge>
          </div>
        </div>
      </GlassCard>

      {/* 15-section brief grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {b.top_jobs && (
          <Section icon={Briefcase} title="Today’s best job matches" why="AI ranked these against your resume + career profile">
            <ul className="space-y-1.5">{(b.top_jobs || []).slice(0, 3).map((j, i) => <li key={i} className="text-sm">• {typeof j === 'string' ? j : j.title || j.reason}</li>)}</ul>
            <Link href="/jobs" className="text-xs text-purple-400 hover:underline mt-2 inline-block">View all matches →</Link>
          </Section>
        )}
        {b.companies_hiring && (
          <Section icon={Building2} title="Companies hiring today" why="Filtered by your industries + skills" accent="text-sky-400">
            <ul className="space-y-1.5">{(b.companies_hiring || []).slice(0, 4).map((c, i) => <li key={i} className="text-sm">• {typeof c === 'string' ? c : c.name || c.reason}</li>)}</ul>
          </Section>
        )}
        {b.ats_tip && (
          <Section icon={Shield} title="ATS improvement" why="This single change bumps your score most" accent="text-emerald-400">
            <div>{typeof b.ats_tip === 'string' ? b.ats_tip : b.ats_tip.text || b.ats_tip.suggestion}</div>
            <Link href="/ats" className="text-xs text-purple-400 hover:underline mt-2 inline-block">Open ATS →</Link>
          </Section>
        )}
        {b.resume_tip && (
          <Section icon={FileText} title="Resume improvement" why="Highest-impact edit for your target role" accent="text-purple-400">
            <div>{typeof b.resume_tip === 'string' ? b.resume_tip : b.resume_tip.text || b.resume_tip.suggestion}</div>
          </Section>
        )}
        {b.interview_tip && (
          <Section icon={MessageSquare} title="Interview preparation tip" why="Common question at the level you’re targeting" accent="text-pink-400">
            <div>{typeof b.interview_tip === 'string' ? b.interview_tip : b.interview_tip.text || b.interview_tip.tip}</div>
            <Link href="/interview" className="text-xs text-purple-400 hover:underline mt-2 inline-block">Practice now →</Link>
          </Section>
        )}
        {b.learning_recommendation && (
          <Section icon={GraduationCap} title="Learning recommendation" why="Fastest path to your next skill gap" accent="text-amber-400">
            <div>{typeof b.learning_recommendation === 'string' ? b.learning_recommendation : b.learning_recommendation.text || b.learning_recommendation.suggestion}</div>
          </Section>
        )}
        {b.career_insight && (
          <Section icon={Sparkles} title="AI career insight" why="Personalized to your resume + activity" accent="text-purple-400">
            <div>{typeof b.career_insight === 'string' ? b.career_insight : b.career_insight.text || JSON.stringify(b.career_insight)}</div>
          </Section>
        )}
        {b.market_trend && (
          <Section icon={LineChart} title="Market trend" why="What’s changing in your industry" accent="text-sky-400">
            <div>{typeof b.market_trend === 'string' ? b.market_trend : b.market_trend.text}</div>
          </Section>
        )}
        {b.salary_insight && (
          <Section icon={LineChart} title="Salary insight" why="Based on your target role + geography" accent="text-emerald-400">
            <div>{typeof b.salary_insight === 'string' ? b.salary_insight : b.salary_insight.text}</div>
          </Section>
        )}
        {b.new_skills && (
          <Section icon={Target} title="New skills to learn" why="Missing from your resume, high frequency in JDs" accent="text-amber-400">
            <div className="flex flex-wrap gap-1.5">{(b.new_skills || []).slice(0, 8).map((s, i) => <span key={i} className="text-[11px] px-2 py-0.5 rounded-md bg-red-500/10 border border-red-500/25 text-red-300">{typeof s === 'string' ? s : s.name}</span>)}</div>
          </Section>
        )}
        <Section icon={Send} title="Application progress" why="Weekly goal keeps you consistent" accent="text-sky-400">
          <div className="flex items-center gap-2"><span className="text-3xl font-semibold">{m.weekly_progress?.applications || 0}</span><span className="text-xs text-muted-foreground">of {m.weekly_progress?.goal || 5} this week</span></div>
          <div className="h-2 rounded-full bg-secondary/60 overflow-hidden mt-2"><div className="h-full bg-gradient-to-r from-purple-500 to-emerald-500" style={{ width: `${m.weekly_progress?.goal_pct || 0}%` }} /></div>
          <Link href="/applications" className="text-xs text-purple-400 hover:underline mt-2 inline-block">Log new application →</Link>
        </Section>
        {b.motivation && (
          <Section icon={Quote} title="Motivation" why="Because job hunts need heart, not just strategy" accent="text-pink-400">
            <blockquote className="italic text-sm leading-relaxed">“{typeof b.motivation === 'string' ? b.motivation : b.motivation.text}”</blockquote>
          </Section>
        )}
      </div>

      {b.ask_ai_prompts && (
        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-3"><Sparkles className="w-4 h-4 text-purple-400" /><div className="font-semibold">Ask JobHunter AI</div></div>
          <div className="flex flex-wrap gap-2">{(b.ask_ai_prompts || []).slice(0, 6).map((q, i) => (
            <Link key={i} href={`/coach?q=${encodeURIComponent(typeof q === 'string' ? q : q.text || '')}`} className="text-xs px-3 py-1.5 rounded-xl bg-secondary/60 border border-border/40 hover:border-purple-500/60 hover:bg-purple-500/10 transition">
              {typeof q === 'string' ? q : q.text}
            </Link>
          ))}</div>
        </GlassCard>
      )}

      <div className="flex justify-end"><AIFeedback feature="daily_brief" responseId={data.generated_at} /></div>
    </div>
  )
}
