'use client'
// v3.3.0 — Career Command Center · cinematic dashboard.
// Consumes /api/hero-brief (existing endpoint). No new backend.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import {
  Loader2, Sparkles, Target, TrendingUp, Flame, Trophy, Briefcase, Building2, Shield,
  FileText, GraduationCap, MessageSquare, Compass, LineChart, Quote, Send, ArrowRight,
  Zap, MapPin, Star,
} from 'lucide-react'
import { Room, RoomHeader, Panel, ScoreRing, Narrator } from '@/packages/ui/os/Room'
import { AIFeedback } from '@/packages/ui/feedback/AIFeedback'
import { CopilotNudges } from '@/packages/ui/copilot/CopilotNudges'

function timeGreeting() {
  if (typeof window === 'undefined') return 'Good day'
  const h = new Date().getHours()
  if (h >= 5 && h < 12) return 'Good morning'
  if (h >= 12 && h < 17) return 'Good afternoon'
  return 'Good evening'
}

function narratorGreeting(brief, firstName) {
  const g = timeGreeting()
  const name = firstName ? `, ${firstName}` : ''
  if (!brief?.greeting) return `${g}${name}. Let’s move the needle today.`
  // Strip any leading greeting AND an optional following ", <Name>" so we don't duplicate the user's name.
  return String(brief.greeting).replace(
    /^(good\s+(morning|afternoon|evening|night)|hi|hello|hey)(?:[\s,—-]+[A-Za-z][A-Za-z\-']*)?([\s,—-]*)/i,
    `${g}${name}$3`
  )
}

function ReadinessCell({ label, value, color }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3">
      <ScoreRing value={value || 0} size={54} thickness={5} color={color} />
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{label}</div>
        <div className="mt-0.5 text-[12px] text-foreground/85">{value >= 80 ? 'Excellent' : value >= 60 ? 'On track' : value >= 40 ? 'Improving' : 'Needs focus'}</div>
      </div>
    </div>
  )
}

function ExecutiveBrief({ brief, momentum, readiness }) {
  const health = momentum?.career_health ?? 0
  const trend = momentum?.momentum_trend || 'steady'
  const streak = momentum?.streak_days || 0
  const weekly = momentum?.weekly_progress || { applications: 0, goal: 5, goal_pct: 0 }
  const nextAction = (brief?.recommended_next_action && (brief.recommended_next_action.text || brief.recommended_next_action)) || (brief?.ats_tip?.text || brief?.ats_tip) || 'Log one application before noon — momentum beats mood.'
  const opportunities = (brief?.top_jobs || []).slice(0, 3)
  const followups = brief?.follow_ups_due || brief?.follow_ups || []
  const interviews = brief?.upcoming_interviews || brief?.interview_reminders || []
  const items = [
    { l: 'Today\u2019s mission',      v: typeof nextAction === 'string' ? nextAction : String(nextAction), icon: Target,        tone: 'primary' },
    { l: 'Opportunities',           v: opportunities.length ? `${opportunities.length} new match${opportunities.length > 1 ? 'es' : ''}` : 'Explore new roles', icon: Briefcase, tone: 'primary', href: '/jobs' },
    { l: 'Follow-ups due',          v: followups.length ? `${followups.length} due` : 'All caught up', icon: Send, tone: 'cyan', href: '/applications' },
    { l: 'Interview reminders',     v: interviews.length ? `${interviews.length} coming up` : 'No panels today', icon: MessageSquare, tone: 'purple', href: '/interview' },
  ]

  return (
    <motion.section
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.15 }}
      className="glass rounded-3xl p-6 mb-8 relative overflow-hidden"
    >
      <div className="absolute -top-24 -right-24 h-56 w-56 rounded-full opacity-70" style={{ background: 'radial-gradient(closest-side, rgba(245,201,123,0.22), transparent 70%)' }} />
      <div className="absolute -bottom-24 -left-16 h-56 w-56 rounded-full opacity-40" style={{ background: 'radial-gradient(closest-side, rgba(168,139,250,0.20), transparent 70%)' }} />
      <div className="relative flex items-center justify-between gap-4 mb-4">
        <div className="flex items-center gap-2">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-70 animate-ping" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
          </span>
          <span className="text-[10px] uppercase tracking-[0.32em] text-primary/85">The Daily Brief</span>
        </div>
        <div className="hidden md:flex items-center gap-2 text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
          <span className="inline-flex items-center gap-1"><Flame className="h-3 w-3 text-primary" /> {streak}-day streak</span>
          <span>·</span>
          <span className="inline-flex items-center gap-1"><TrendingUp className="h-3 w-3 text-secondary" /> {trend}</span>
        </div>
      </div>
      <div className="relative grid gap-5 lg:grid-cols-[auto_1fr] items-center">
        <div className="flex items-center gap-4">
          <ScoreRing value={health} size={90} thickness={9} color="#F5C97B" />
          <div>
            <div className="text-[10px] uppercase tracking-[0.28em] text-primary/70">Career Health</div>
            <div className="font-display text-2xl leading-tight">{health >= 80 ? 'You\u2019re in top form.' : health >= 60 ? 'Strong momentum.' : health >= 40 ? 'Building steadily.' : 'Let\u2019s focus.'}</div>
            <div className="text-[12px] text-muted-foreground mt-1">Weekly goal · {weekly.applications}/{weekly.goal} applications · {weekly.goal_pct || 0}%</div>
          </div>
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          {items.map((it, i) => {
            const tint = it.tone === 'cyan' ? 'text-cyan-300' : it.tone === 'purple' ? 'text-secondary' : 'text-primary'
            const Wrap = it.href ? Link : 'div'
            const wrapProps = it.href ? { href: it.href } : {}
            return (
              <Wrap key={i} {...wrapProps} className={`rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-3 flex items-start gap-3 ${it.href ? 'hover:border-primary/40 transition' : ''}`}>
                <div className={`grid h-8 w-8 place-items-center rounded-xl border border-white/[0.08] bg-white/[0.02] mt-0.5 flex-shrink-0`}><it.icon className={`h-3.5 w-3.5 ${tint}`} /></div>
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{it.l}</div>
                  <div className="mt-0.5 text-[13px] text-foreground/90 truncate">{it.v}</div>
                </div>
              </Wrap>
            )
          })}
        </div>
      </div>
    </motion.section>
  )
}

function BriefCard({ icon: Icon, title, why, tone = 'gold', children, href, cta }) {
  const accent = tone === 'purple' ? 'text-secondary' : tone === 'cyan' ? 'text-cyan-300' : tone === 'emerald' ? 'text-emerald-300' : 'text-primary'
  const ring   = tone === 'purple' ? 'border-secondary/25 bg-secondary/10' : tone === 'cyan' ? 'border-cyan-300/25 bg-cyan-400/10' : tone === 'emerald' ? 'border-emerald-300/25 bg-emerald-400/10' : 'border-primary/25 bg-primary/10'
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
      transition={{ duration: 0.5 }}
      className="glass rounded-3xl p-5 flex flex-col"
    >
      <div className="flex items-start gap-3">
        <div className={`grid h-10 w-10 place-items-center rounded-2xl border ${ring}`}>
          <Icon className={`w-4 h-4 ${accent}`} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-display text-[15px] leading-tight text-foreground/95">{title}</div>
          {why && <div className="mt-1 text-[11px] text-muted-foreground/85">{why}</div>}
        </div>
      </div>
      <div className="mt-3.5 text-[13px] leading-relaxed text-foreground/85 flex-1">{children}</div>
      {href && (
        <Link href={href} className={`mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] ${accent} hover:opacity-80`}>
          {cta || 'Open'} <ArrowRight className="w-3 h-3" />
        </Link>
      )}
    </motion.div>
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

  if (loading) {
    return (
      <Room tone="dashboard">
        <div className="glass rounded-3xl p-8 flex items-center gap-3 text-muted-foreground">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="font-sans-brand text-sm">Composing your career brief…</span>
        </div>
      </Room>
    )
  }
  if (!data) return null

  const b = data.brief || {}
  const m = data.momentum || {}
  const r = data.readiness || {}
  const ach = data.achievements || {}

  return (
    <Room tone="dashboard">
      <RoomHeader
        chapterN="01"
        chapterTitle="Command Center"
        title={narratorGreeting(b, firstName).split('.')[0] + '.'}
        emphasis="Let’s move the needle."
        narrator={`Career Health at ${m.career_health || 0}% · ${m.streak_days || 0}-day streak · ${m.weekly_progress?.applications || 0}/${m.weekly_progress?.goal || 5} weekly applications`}
        tone="gold"
      />

      {/* Executive Daily Brief — the AI proactively presents today's mission */}
      <ExecutiveBrief brief={b} momentum={m} readiness={r} />

      {/* Proactive Copilot nudges — based on existing signals only, no memory */}
      <CopilotNudges />

      {/* Career Health orbital hero */}
      <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr] mb-8">
        <motion.div
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2, duration: 0.7 }}
          className="glass rounded-3xl p-6 relative overflow-hidden"
        >
          <div className="absolute -top-20 -right-20 w-64 h-64 rounded-full opacity-70"
               style={{ background: 'radial-gradient(closest-side, rgba(245,201,123,0.25), transparent 70%)' }} />
          <div className="relative">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">Career Health</div>
                <div className="mt-2 font-display text-6xl leading-none text-gold-gradient tabular-nums">{m.career_health || 0}<span className="text-3xl text-primary/60">%</span></div>
                <div className="mt-2 text-[12px] text-muted-foreground">Composite · resume + interview + recruiter + offer + career readiness</div>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2 md:grid-cols-3">
              <div className="inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-3 py-1.5 text-[11px]">
                <Flame className="w-3 h-3 text-primary" /> {m.streak_days || 0}-day streak
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full glass border-secondary/25 px-3 py-1.5 text-[11px]">
                <TrendingUp className="w-3 h-3 text-secondary" /> Momentum {m.momentum_trend || 'steady'}
              </div>
              <div className="inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-3 py-1.5 text-[11px]">
                <Trophy className="w-3 h-3 text-primary" /> {ach.unlocked_count || 0}/{ach.total || 0} milestones
              </div>
            </div>
          </div>
        </motion.div>

        <div className="grid grid-cols-1 gap-2.5">
          <ReadinessCell label="Resume ready"    value={r.resume_ready}    color="#F5C97B" />
          <ReadinessCell label="Interview ready" value={r.interview_ready} color="#A88BFA" />
          <ReadinessCell label="Recruiter ready" value={r.recruiter_ready} color="#4CC9F0" />
          <ReadinessCell label="Offer ready"     value={r.offer_ready}     color="#7CD9A5" />
          <ReadinessCell label="Career ready"    value={r.career_ready}    color="#F87171" />
        </div>
      </div>

      {/* Weekly application progress rail */}
      <Panel title="Weekly progress" subtitle="Consistency compounds. Small daily reps beat rare heroic pushes." className="mb-8"
        right={<Link href="/applications" className="text-[11px] uppercase tracking-[0.22em] text-primary hover:opacity-80 inline-flex items-center gap-1">Log application <ArrowRight className="w-3 h-3" /></Link>}>
        <div className="flex items-end justify-between gap-6 flex-wrap">
          <div>
            <div className="font-display text-5xl text-gold-gradient tabular-nums">
              {m.weekly_progress?.applications || 0}
              <span className="text-lg text-muted-foreground"> / {m.weekly_progress?.goal || 5}</span>
            </div>
            <div className="mt-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground">applications this week</div>
          </div>
          <div className="flex-1 min-w-[200px]">
            <div className="relative h-2 rounded-full bg-white/[0.05] overflow-hidden">
              <motion.div
                initial={{ width: 0 }} animate={{ width: `${m.weekly_progress?.goal_pct || 0}%` }}
                transition={{ duration: 1.2, ease: 'easeOut' }}
                className="absolute inset-y-0 left-0 rounded-full"
                style={{ background: 'linear-gradient(90deg, #A88BFA, #F5C97B)' }}
              />
            </div>
            <div className="mt-1.5 flex justify-between text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
              <span>{m.weekly_progress?.goal_pct || 0}% of goal</span>
              <span>Momentum {m.momentum_trend || 'steady'}</span>
            </div>
          </div>
        </div>
      </Panel>

      {/* Today's brief — 15-panel grid, personalized */}
      <div className="mb-4 flex items-center justify-between">
        <div>
          <div className="text-[10px] uppercase tracking-[0.32em] text-primary/70">02 · Today’s Brief</div>
          <h2 className="mt-2 font-display text-2xl md:text-3xl text-foreground/95">The <span className="italic text-gold-gradient">signal</span> above the noise.</h2>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {b.top_jobs && (
          <BriefCard icon={Briefcase} title="Today’s best matches" why="AI ranked against your resume + career profile" href="/jobs" cta="See all">
            <ul className="space-y-1.5">
              {(b.top_jobs || []).slice(0, 3).map((j, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1 w-1 rounded-full bg-primary flex-shrink-0" />
                  <span>{typeof j === 'string' ? j : (j.title || j.reason)}</span>
                </li>
              ))}
            </ul>
          </BriefCard>
        )}
        {b.companies_hiring && (
          <BriefCard icon={Building2} title="Companies hiring today" why="Filtered by your target industries + skills" tone="cyan" href="/companies" cta="Explore">
            <ul className="space-y-1.5">
              {(b.companies_hiring || []).slice(0, 4).map((c, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1 w-1 rounded-full bg-cyan-300 flex-shrink-0" />
                  <span>{typeof c === 'string' ? c : (c.name || c.reason)}</span>
                </li>
              ))}
            </ul>
          </BriefCard>
        )}
        {b.ats_tip && (
          <BriefCard icon={Shield} title="ATS improvement" why="This single change bumps your score the most" tone="emerald" href="/ats" cta="Fix now">
            {typeof b.ats_tip === 'string' ? b.ats_tip : (b.ats_tip.text || b.ats_tip.suggestion)}
          </BriefCard>
        )}
        {b.resume_tip && (
          <BriefCard icon={FileText} title="Resume improvement" why="Highest-impact edit for your target role" href="/resume" cta="Open resume">
            {typeof b.resume_tip === 'string' ? b.resume_tip : (b.resume_tip.text || b.resume_tip.suggestion)}
          </BriefCard>
        )}
        {b.interview_tip && (
          <BriefCard icon={MessageSquare} title="Interview prep" why="Common at the level you’re targeting" tone="purple" href="/interview" cta="Rehearse">
            {typeof b.interview_tip === 'string' ? b.interview_tip : (b.interview_tip.text || b.interview_tip.tip)}
          </BriefCard>
        )}
        {b.learning_recommendation && (
          <BriefCard icon={GraduationCap} title="Learning path" why="Fastest route to your next skill gap" tone="purple" href="/coach" cta="Ask coach">
            {typeof b.learning_recommendation === 'string' ? b.learning_recommendation : (b.learning_recommendation.text || b.learning_recommendation.suggestion)}
          </BriefCard>
        )}
        {b.career_insight && (
          <BriefCard icon={Sparkles} title="AI career insight" why="Personalized to your resume + activity">
            {typeof b.career_insight === 'string' ? b.career_insight : (b.career_insight.text || JSON.stringify(b.career_insight))}
          </BriefCard>
        )}
        {b.market_trend && (
          <BriefCard icon={LineChart} title="Market trend" why="What’s changing in your industry" tone="cyan">
            {typeof b.market_trend === 'string' ? b.market_trend : b.market_trend.text}
          </BriefCard>
        )}
        {b.salary_insight && (
          <BriefCard icon={LineChart} title="Salary insight" why="Based on target role + geography" tone="emerald">
            {typeof b.salary_insight === 'string' ? b.salary_insight : b.salary_insight.text}
          </BriefCard>
        )}
        {b.new_skills && (
          <BriefCard icon={Target} title="New skills to learn" why="Missing from your resume, high frequency in JDs" tone="purple">
            <div className="flex flex-wrap gap-1.5">
              {(b.new_skills || []).slice(0, 8).map((s, i) => (
                <span key={i} className="text-[10px] px-2 py-0.5 rounded-full border border-secondary/25 bg-secondary/10 text-secondary">{typeof s === 'string' ? s : s.name}</span>
              ))}
            </div>
          </BriefCard>
        )}
        {b.motivation && (
          <BriefCard icon={Quote} title="Motivation" why="Job hunts need heart, not just strategy" tone="purple">
            <blockquote className="italic font-display text-[15px] leading-relaxed text-foreground/90">“{typeof b.motivation === 'string' ? b.motivation : b.motivation.text}”</blockquote>
          </BriefCard>
        )}
      </div>

      {/* Ask the AI — conversational suggestions */}
      {b.ask_ai_prompts && (
        <Panel className="mt-8" title="Ask your Career Copilot" subtitle="Any of these will open the coach with context.">
          <div className="flex flex-wrap gap-2">
            {(b.ask_ai_prompts || []).slice(0, 6).map((q, i) => (
              <Link key={i}
                href={`/coach?q=${encodeURIComponent(typeof q === 'string' ? q : (q.text || ''))}`}
                className="group inline-flex items-center gap-2 text-[12px] px-3.5 py-2 rounded-full border border-white/[0.08] bg-white/[0.03] hover:border-primary/40 hover:bg-primary/10 transition"
              >
                <Sparkles className="w-3 h-3 text-primary group-hover:scale-110 transition" />
                {typeof q === 'string' ? q : q.text}
              </Link>
            ))}
          </div>
        </Panel>
      )}

      <div className="mt-6 flex justify-end">
        <AIFeedback feature="daily_brief" responseId={data.generated_at} />
      </div>
    </Room>
  )
}
