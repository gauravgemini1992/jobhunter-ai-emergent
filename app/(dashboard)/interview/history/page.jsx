'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { MessageSquare, ChevronLeft, Loader2, Award, Calendar, Target, TrendingUp, Sparkles, ChevronRight, Info, ClipboardList, AlertCircle, ArrowRight } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { timeAgo } from '@/packages/utils/format'
import { cn } from '@/packages/utils/cn'

const TIER_STYLE = {
  excellent: 'bg-emerald-500 text-white',
  strong:    'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  good:      'bg-purple-500/20 text-purple-300 border-purple-500/30',
  needs_practice: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  weak:      'bg-red-500/20 text-red-300 border-red-500/30',
}
const TYPE_STYLE = {
  behavioral: 'text-purple-400',
  technical:  'text-sky-400',
  hr:         'text-emerald-400',
  scenario:   'text-amber-400',
}

// P0-8 — Interview Readiness + Improvement Plan panel. Both endpoints
// (POST /api/interview/readiness, POST /api/interview/improvement-plan)
// and their backing services/interview/intelligence.service.js methods
// already existed and were fully deterministic (ATS + Career Gap + rolling
// rubric averages, weighted per services/interview/config.js) — this page
// was the one genuine gap: nothing anywhere in the app ever called them.
// Reuses the SAME priority/tier vocabulary the engine returns, so no new
// styling vocabulary is invented here.
const PRIORITY_STYLE = {
  critical: 'bg-red-500/20 text-red-300 border-red-500/30',
  high:     'bg-amber-500/20 text-amber-300 border-amber-500/30',
  medium:   'bg-sky-500/20 text-sky-300 border-sky-500/30',
  low:      'bg-white/10 text-muted-foreground border-border/30',
}
const DIMENSION_LABEL = {
  technical: 'Technical', behavioral: 'Behavioral', leadership: 'Leadership',
  communication: 'Communication', domain: 'Domain',
}
// Maps each improvement-plan item's evidence source to the existing page
// that already owns that surface — never a new page, per P0-8 scope
// ("do NOT redesign unrelated pages"). 'rubric'/'readiness' items are about
// practicing more, which happens on this same Interview surface.
const LINK_FOR_SOURCE = {
  ats:        { href: '/ats', label: 'Open ATS analysis' },
  career_gap: { href: '/ats', label: 'Open Gap Intelligence' },
  rubric:     { href: '/interview', label: 'Practice now' },
  readiness:  { href: '/interview', label: 'Practice now' },
}

export default function InterviewHistoryPage() {
  const [loading, setLoading] = useState(true)
  const [sessions, setSessions] = useState([])
  const [selected, setSelected] = useState(null)

  // P0-8 — Readiness + Improvement Plan panel state. Fetched independently
  // of the sessions list above (own loading/error state) so a failure here
  // never breaks the existing history list, and the list never waits on it.
  const [riLoading, setRiLoading] = useState(true)
  const [resume, setResume] = useState(null)
  const [readiness, setReadiness] = useState(null)
  const [plan, setPlan] = useState(null)
  const [riError, setRiError] = useState(null)

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/interview/sessions')
        const d = await r.json()
        if (r.ok) setSessions(d.items || [])
      } finally { setLoading(false) }
    })()
  }, [])

  useEffect(() => {
    (async () => {
      try {
        // Same "latest resume / latest ATS report" convention already used by
        // app/(dashboard)/ats/page.jsx (fetch the list, take items[0]) — no
        // new resume-selector UI, no change to how "current resume" works
        // anywhere else in the app.
        const [rr, ar] = await Promise.all([fetch('/api/resume/list'), fetch('/api/ats/list')])
        const rd = await rr.json().catch(() => ({}))
        const latestResume = rr.ok ? (rd.items?.[0] || null) : null
        setResume(latestResume)
        if (!latestResume) return
        const ad = await ar.json().catch(() => ({}))
        const latestAts = ar.ok ? (ad.items?.[0] || null) : null

        const body = JSON.stringify({ resumeId: latestResume.id, atsReportId: latestAts?.id || null })
        const [readyRes, planRes] = await Promise.all([
          fetch('/api/interview/readiness', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }),
          fetch('/api/interview/improvement-plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }),
        ])
        const readyData = await readyRes.json().catch(() => ({}))
        if (readyRes.ok) setReadiness(readyData)
        else setRiError(readyData?.error || 'Could not load your readiness score.')
        const planData = await planRes.json().catch(() => ({}))
        if (planRes.ok) setPlan(planData)
      } catch {
        setRiError('Could not load your readiness score right now.')
      } finally {
        setRiLoading(false)
      }
    })()
  }, [])

  const openSession = async (id) => {
    setSelected({ loading: true })
    try {
      const r = await fetch(`/api/interview/${id}`)
      const d = await r.json()
      if (r.ok) setSelected(d); else setSelected(null)
    } catch { setSelected(null) }
  }

  const trend = sessions.filter(s => s.readiness_score != null).map(s => s.readiness_score).reverse()
  const avg = trend.length ? Math.round(trend.reduce((a, b) => a + b, 0) / trend.length) : null

  if (loading) return <div className="flex items-center justify-center py-24 text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading your interview history…</div>

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link href="/interview" className="text-xs text-purple-400 hover:underline flex items-center gap-1"><ChevronLeft className="w-3 h-3" /> Back to Interview</Link>
          </div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl gradient-purple grid place-items-center soft-glow"><MessageSquare className="w-5 h-5 text-white" /></div>
            Interview History
          </h1>
          <p className="text-muted-foreground mt-1">Revisit past mock sessions, per-question feedback and your readiness trend.</p>
        </div>
        <Link href="/interview"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-10 px-5 gap-2 purple-glow"><Sparkles className="w-4 h-4" /> Start new session</Button></Link>
      </div>

      {/* Readiness trend */}
      {trend.length > 0 && (
        <div className="grid md:grid-cols-3 gap-4">
          <GlassCard strong className="p-5 md:col-span-2">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2"><TrendingUp className="w-4 h-4 text-purple-400" /><h3 className="font-semibold text-sm">Interview Readiness Trend</h3></div>
              <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">avg {avg}%</Badge>
            </div>
            <Sparkline data={trend} />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-2"><span>Oldest</span><span>Latest</span></div>
          </GlassCard>
          <GlassCard className="p-5">
            <div className="flex items-center gap-2 mb-3"><Award className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold text-sm">Snapshot</h3></div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div><div className="text-2xl font-semibold">{sessions.length}</div><div className="text-[10px] text-muted-foreground uppercase">Sessions</div></div>
              <div><div className="text-2xl font-semibold">{sessions.filter(s => s.status === 'complete').length}</div><div className="text-[10px] text-muted-foreground uppercase">Completed</div></div>
              <div><div className="text-2xl font-semibold text-emerald-400">{Math.max(...trend, 0)}%</div><div className="text-[10px] text-muted-foreground uppercase">Best</div></div>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Readiness & Improvement Plan — P0-8 */}
      {riLoading ? (
        <GlassCard className="p-5 flex items-center gap-2 text-muted-foreground text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Loading your readiness score…</GlassCard>
      ) : (
        <ReadinessPanel resume={resume} readiness={readiness} plan={plan} error={riError} />
      )}

      {sessions.length === 0 ? (
        <GlassCard className="p-10 text-center">
          <div className="w-14 h-14 rounded-3xl bg-purple-500/15 grid place-items-center mx-auto mb-3"><MessageSquare className="w-6 h-6 text-purple-400" /></div>
          <h3 className="font-semibold mb-1">No sessions yet</h3>
          <p className="text-sm text-muted-foreground mb-4">Run your first mock interview to start building a readiness track record.</p>
          <Link href="/interview"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><Sparkles className="w-4 h-4" /> Start now</Button></Link>
        </GlassCard>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {sessions.map(s => (
            <GlassCard key={s.id} className="p-4 hover:bg-background/60 transition-colors cursor-pointer" onClick={() => openSession(s.id)}>
              <div className="flex items-start justify-between gap-3 mb-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <Badge className={cn('capitalize text-[10px]', 'bg-white/5 border-border/40', TYPE_STYLE[s.type])}>{s.type}</Badge>
                    {s.difficulty && <Badge variant="outline" className="text-[10px]">{s.difficulty}</Badge>}
                    {s.report?.readiness_tier && <Badge className={cn('text-[10px]', TIER_STYLE[s.report.readiness_tier])}>{s.report.readiness_tier.replace('_', ' ')}</Badge>}
                  </div>
                  <div className="text-sm font-semibold truncate">{s.target_role}{s.target_company ? ` · ${s.target_company}` : ''}</div>
                  <div className="text-[11px] text-muted-foreground flex items-center gap-1"><Calendar className="w-3 h-3" /> {timeAgo(s.createdAt)}</div>
                </div>
                {s.readiness_score != null ? (
                  <ProgressRing value={s.readiness_score} label="Score" size={64} />
                ) : (
                  <Badge className="bg-amber-500/15 text-amber-300 border-amber-500/30">in progress</Badge>
                )}
              </div>
              <div className="text-[11px] text-muted-foreground flex items-center gap-1 mt-2">
                {s.answers?.length || 0} of {s.questions?.length || 0} answered <ChevronRight className="w-3 h-3 ml-auto" />
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      {selected && <SessionDetail selected={selected} onClose={() => setSelected(null)} />}
    </div>
  )
}

function Sparkline({ data }) {
  if (!data?.length) return null
  const w = 600, h = 60, pad = 8
  const min = Math.min(...data, 40), max = Math.max(...data, 100), rng = max - min || 1
  const pts = data.map((v, i) => {
    const x = pad + (i / Math.max(data.length - 1, 1)) * (w - pad * 2)
    const y = h - pad - ((v - min) / rng) * (h - pad * 2)
    return `${x},${y}`
  })
  const path = `M ${pts.join(' L ')}`
  const area = `${path} L ${w - pad},${h} L ${pad},${h} Z`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-16 overflow-visible">
      <defs>
        <linearGradient id="rd-grad" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#a855f7" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#a855f7" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#rd-grad)" />
      <path d={path} fill="none" stroke="#a855f7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {pts.map((p, i) => { const [x, y] = p.split(','); return <circle key={i} cx={x} cy={y} r="3" fill="#a855f7" /> })}
    </svg>
  )
}

// P0-8 — Interview Readiness + Improvement Plan panel. Renders the
// deterministic, resume/ATS-grounded readiness (POST /api/interview/readiness)
// alongside a prioritized improvement plan (POST /api/interview/improvement-plan)
// — distinct from the per-session readiness_score/tier already shown above
// (that one summarizes a single completed mock session; this one is an
// overall "how ready am I right now" view that never depends on having
// completed any session at all). Every state below is honest: no resume yet
// shows an upload prompt (never a fabricated score), a fetch failure shows a
// plain error (never a stale/default number), and the basis of the score
// (resume + ATS + N recent practice answers) is always stated, even when
// N is 0.
function ReadinessPanel({ resume, readiness, plan, error }) {
  if (!resume) {
    return (
      <GlassCard className="p-8 text-center">
        <div className="w-12 h-12 rounded-3xl bg-purple-500/15 grid place-items-center mx-auto mb-3"><ClipboardList className="w-5 h-5 text-purple-400" /></div>
        <h3 className="font-semibold mb-1">Upload a resume to see your readiness score</h3>
        <p className="text-sm text-muted-foreground mb-4 max-w-md mx-auto">Your interview readiness and improvement plan are computed from your resume, ATS analysis, and recent practice — not fabricated. Upload a resume to get started.</p>
        <Link href="/resume"><Button variant="outline" className="rounded-2xl gap-2">Go to Resume <ArrowRight className="w-3.5 h-3.5" /></Button></Link>
      </GlassCard>
    )
  }

  if (error || !readiness) {
    return (
      <GlassCard className="p-5">
        <div className="flex items-center gap-2 text-amber-300 text-sm"><AlertCircle className="w-4 h-4 shrink-0" /> {error || 'Could not load your readiness score right now.'}</div>
      </GlassCard>
    )
  }

  const recentUsed = readiness.context_summary?.recent_answers_used || 0
  const basis = recentUsed > 0
    ? `your resume, ATS analysis, and ${recentUsed} recent practice ${recentUsed === 1 ? 'answer' : 'answers'}`
    : 'your resume and ATS analysis — practice a mock interview to factor in real answers too'

  const items = plan?.items || []
  const shown = items.slice(0, 6)

  return (
    <GlassCard strong className="p-5 md:p-6">
      <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1"><ClipboardList className="w-4 h-4 text-purple-400" /><h3 className="font-semibold text-sm">Interview Readiness &amp; Improvement Plan</h3></div>
          <p className="text-[11px] text-muted-foreground max-w-xl">
            Deterministic score for {readiness.target_role || 'your target role'}, based on {basis}. This is your overall readiness, not the score from a single session.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <ProgressRing value={readiness.overall} label="Readiness" size={80} />
          {readiness.readiness_tier && <Badge className={cn('capitalize', TIER_STYLE[readiness.readiness_tier])}>{readiness.readiness_tier.replace('_', ' ')}</Badge>}
        </div>
      </div>

      {/* Dimension breakdown — always all 5 configured dimensions, each with its own evidence-based reason. */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-5">
        {Object.entries(readiness.dimensions || {}).map(([key, d]) => (
          <div key={key} className="p-3 rounded-2xl bg-background/40 border border-border/30">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">{DIMENSION_LABEL[key] || key}</div>
            <div className="text-lg font-semibold mb-1">{d.value}%</div>
            <div className="text-[10px] text-muted-foreground leading-snug" title={d.reason}>{d.reason}</div>
          </div>
        ))}
      </div>

      {/* Improvement plan — pre-sorted critical → high → medium → low by the engine. */}
      {plan && (
        <>
          <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
            <div className="text-[10px] uppercase tracking-wider text-purple-400">Improvement plan</div>
            <div className="flex items-center gap-1.5">
              {plan.summary?.critical > 0 && <Badge className={cn('text-[10px]', PRIORITY_STYLE.critical)}>{plan.summary.critical} critical</Badge>}
              {plan.summary?.high > 0 && <Badge className={cn('text-[10px]', PRIORITY_STYLE.high)}>{plan.summary.high} high</Badge>}
            </div>
          </div>
          <div className="space-y-2">
            {shown.map((item, i) => {
              const link = LINK_FOR_SOURCE[item.linked_to?.source]
              return (
                <div key={i} className="p-3 rounded-2xl bg-background/40 border border-border/30">
                  <div className="flex items-start justify-between gap-2 flex-wrap mb-1">
                    <div className="text-sm font-semibold">{item.area}</div>
                    <Badge className={cn('text-[10px] capitalize shrink-0', PRIORITY_STYLE[item.priority])}>{item.priority}</Badge>
                  </div>
                  <div className="text-[11px] text-muted-foreground mb-1.5">{item.why}</div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs">{item.action}</div>
                    {link && <Link href={link.href} className="text-[11px] text-purple-300 hover:underline whitespace-nowrap flex items-center gap-1 shrink-0">{link.label} <ArrowRight className="w-3 h-3" /></Link>}
                  </div>
                </div>
              )
            })}
          </div>
          {items.length > shown.length && (
            <div className="text-[10px] text-muted-foreground mt-2">Showing the {shown.length} highest-priority items of {items.length} total.</div>
          )}
          {plan.linked_engines?.roadmap && (
            <div className="mt-3 text-right">
              <Link href="/roadmap" className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1">View your Career Roadmap <ArrowRight className="w-3 h-3" /></Link>
            </div>
          )}
        </>
      )}
    </GlassCard>
  )
}

function SessionDetail({ selected, onClose }) {
  if (selected?.loading) return (
    <GlassCard className="p-5 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading session…</GlassCard>
  )
  const s = selected
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <GlassCard strong className="p-5">
        <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <Badge className={cn('capitalize', 'bg-white/5 border-border/40', TYPE_STYLE[s.type])}>{s.type}</Badge>
              {s.difficulty && <Badge variant="outline">{s.difficulty}</Badge>}
              {s.report?.readiness_tier && <Badge className={cn(TIER_STYLE[s.report.readiness_tier])}>{s.report.readiness_tier.replace('_', ' ')}</Badge>}
            </div>
            <div className="text-lg font-semibold">{s.target_role}{s.target_company ? ` · ${s.target_company}` : ''}</div>
            <div className="text-[11px] text-muted-foreground">{timeAgo(s.createdAt)}</div>
          </div>
          <div className="flex items-center gap-3">
            {s.readiness_score != null && <ProgressRing value={s.readiness_score} label="Readiness" size={90} />}
            <Button variant="outline" size="sm" onClick={onClose} className="rounded-xl">Close</Button>
          </div>
        </div>

        {s.report?.verdict && (
          <div className="p-3 rounded-2xl bg-background/40 border border-border/30 mb-4">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Verdict</div>
            <div className="text-sm">{s.report.verdict}</div>
          </div>
        )}

        <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-2">Questions & Answers</div>
        <div className="space-y-3">
          {(s.questions || []).map((q, i) => {
            const ans = (s.answers || []).find(a => a.questionId === q.id)
            return (
              <div key={q.id} className="p-3 rounded-2xl bg-background/40 border border-border/30">
                <div className="text-[10px] uppercase text-muted-foreground mb-1">Q{i + 1} · {q.difficulty}</div>
                <div className="text-sm font-semibold mb-2">{q.question}</div>
                {ans ? (
                  <>
                    <div className="text-[10px] uppercase text-muted-foreground mb-1">Your answer</div>
                    <div className="text-xs whitespace-pre-wrap bg-white/5 rounded-xl p-2 mb-2">{ans.answer}</div>
                    {ans.evaluation && (
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge className={cn('text-[10px]', ans.evaluation.verdict === 'excellent' || ans.evaluation.verdict === 'strong' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25' : 'bg-amber-500/15 text-amber-300 border-amber-500/25')}>{ans.evaluation.verdict}</Badge>
                        <span className="text-xs">Score: <span className="font-semibold">{ans.evaluation.overall_score}%</span></span>
                        {ans.evaluation.follow_up_question && <span className="text-[11px] text-muted-foreground">Follow-up: {ans.evaluation.follow_up_question}</span>}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-[11px] text-muted-foreground italic">Not answered</div>
                )}
              </div>
            )
          })}
        </div>
      </GlassCard>
    </motion.div>
  )
}
