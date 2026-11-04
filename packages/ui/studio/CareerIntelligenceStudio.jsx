'use client'
// v4.0.0 — AI Career Intelligence Studio (frontend, orchestration-only).
//
// Rendered directly *inside* the existing ATS page after the deep analysis
// completes. It never leaves the ATS route — the ATS analysis naturally
// flows into the Studio experience. Every scene calls a backend Studio
// endpoint that only orchestrates existing v3.x services.
//
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'
import {
  Sparkles, Loader2, ArrowRight, CheckCircle2, MessageSquare, Compass, FileText,
  Trophy, Wrench, Layers, LineChart, Users, Linkedin, Mail, GraduationCap,
  ShieldCheck, History, Package, Play, ChevronRight, X, RotateCcw, Download, Lock, Target
} from 'lucide-react'
import { TransformationSummary, AnimatedNumber } from '@/packages/ui/studio/TransformationSummary'
import { GlobalRefreshBanner, ConfidenceLedgerPanel, CompletionFeedback } from '@/packages/ui/studio/StudioPolish'
import { SceneLocked, exportFailureMessage } from '@/packages/ui/studio/SceneLocked'
import { planRefusalMessage } from '@/lib/billing/limit-error'

// Scenes whose data becomes stale when an improvement is accepted upstream.
// Accepting a bullet (achievement) or a learning item should refresh health,
// recruiter and deliverables.
const DEPENDENT_SCENES = ['health', 'recruiter', 'deliverables']

// v4.1 Post-Beta Fix — Strict sequential scene progression.
// User must complete Scene N before Scene N+1 unlocks. This replaces the
// looser "requires scan + interview" gating so onboarding always follows a
// single, unambiguous path.
const SCENE_REQUIRES = (() => {
  const ORDER = [
    'scan', 'interview', 'skills', 'achievements', 'experience',
    'sections', 'timeline', 'jd', 'recruiter', 'health',
    'linkedin', 'cover', 'learning', 'confidence', 'versions', 'deliverables',
  ]
  const map = {}
  for (let i = 0; i < ORDER.length; i++) {
    // Each scene requires ALL previous scenes to be complete.
    map[ORDER[i]] = ORDER.slice(0, i)
  }
  return map
})()

const STEP_META = [
  { key: 'scan',         n: 1,  icon: Sparkles,   title: 'Career Intelligence Scan',    hint: 'A complete recruiter-grade read of your career graph.' },
  { key: 'interview',    n: 2,  icon: MessageSquare, title: 'AI Career Interview',      hint: 'Adaptive questions tuned to your role.' },
  { key: 'skills',       n: 3,  icon: Wrench,     title: 'Missing Skills Intel',        hint: 'What you actually have — never invented.' },
  { key: 'achievements', n: 4,  icon: Trophy,     title: 'Achievement Discovery',       hint: 'Turn wins into recruiter-quality bullets.' },
  { key: 'experience',   n: 5,  icon: Layers,     title: 'Experience Deep Dive',        hint: 'Company by company, the story behind the roles.' },
  { key: 'sections',     n: 6,  icon: FileText,   title: 'Missing Sections',            hint: 'Add sections that are hurting your score.' },
  { key: 'timeline',     n: 7,  icon: History,    title: 'Career Timeline',             hint: 'Every date, promotion, role verified.' },
  { key: 'jd',           n: 8,  icon: Compass,    title: 'Job-Specific Optimization',   hint: 'Optional: tailor to a specific JD.' },
  { key: 'recruiter',    n: 9,  icon: Users,      title: 'Recruiter Intelligence',      hint: 'How a hiring manager will read this resume.' },
  { key: 'health',       n: 10, icon: LineChart,  title: 'Live Career Health',          hint: 'Scores update as you accept improvements.' },
  { key: 'linkedin',     n: 11, icon: Linkedin,   title: 'LinkedIn Optimization',       hint: 'Ready-to-paste headline + About.' },
  { key: 'cover',        n: 12, icon: Mail,       title: 'Cover Letter Studio',         hint: 'Multiple voices, generated together.' },
  { key: 'learning',     n: 13, icon: GraduationCap, title: 'Learning Intelligence',    hint: 'A plan for the real gaps only.' },
  { key: 'confidence',   n: 14, icon: ShieldCheck, title: 'Confidence Engine',          hint: 'Every claim labelled and traceable.' },
  { key: 'versions',     n: 15, icon: RotateCcw,  title: 'Resume Version Studio',       hint: 'Preview, diff, accept, restore.' },
  { key: 'deliverables', n: 16, icon: Package,    title: 'Final Deliverables',          hint: 'One click. Everything exported.' },
]

function StepPill({ meta, state, isCurrent, isLocked, onClick }) {
  const Icon = meta.icon
  const done = state?.status === 'complete'
  const stale = state?.status === 'stale'
  return (
    <button
      onClick={onClick}
      disabled={isLocked}
      aria-disabled={isLocked || undefined}
      className={`w-full text-left flex items-center gap-3 px-3 py-2 rounded-xl border transition ${
        isLocked
          ? 'border-white/[0.05] bg-white/[0.01] opacity-60 cursor-not-allowed'
          : isCurrent
          ? 'border-primary/50 bg-primary/10'
          : done
          ? 'border-emerald-500/25 bg-emerald-500/5 hover:bg-emerald-500/10'
          : stale
          ? 'border-amber-500/25 bg-amber-500/5 hover:bg-amber-500/10'
          : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.05]'
      }`}
    >
      <span className={`w-8 h-8 grid place-items-center rounded-lg ${
        isLocked ? 'bg-white/[0.04] text-muted-foreground/60'
                 : done ? 'bg-emerald-500/20 text-emerald-300'
                        : stale ? 'bg-amber-500/20 text-amber-300'
                                : isCurrent ? 'bg-gradient-to-br from-primary/25 to-secondary/25 text-primary'
                                            : 'bg-white/[0.04] text-muted-foreground'
      }`}>
        {isLocked ? <Lock className="w-4 h-4" /> : done ? <CheckCircle2 className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[10px] uppercase tracking-[0.22em] text-muted-foreground">
          Scene {String(meta.n).padStart(2, '0')}{stale ? ' · refresh' : isLocked ? ' · locked' : ''}
        </span>
        <span className="block text-sm font-medium text-foreground truncate">{meta.title}</span>
      </span>
    </button>
  )
}

/* ---------------- Scene renderers ---------------- */
function SceneScan({ data }) {
  const scores = data?.ats?.scores || {}
  const overall = data?.ats?.overall || 0
  const ci = data?.career_intelligence || {}
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-4">
        <GlassCard className="p-5 flex flex-col items-center">
          <ProgressRing value={overall} size={160} label="Overall" sublabel="Career Health" />
          {ci.tag_line ? <div className="mt-3 text-xs uppercase tracking-[0.25em] text-primary/80 text-center">{ci.tag_line}</div> : null}
        </GlassCard>
        <GlassCard className="p-5">
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-3">One-line verdict</div>
          <div className="text-sm text-foreground">{ci.one_line_verdict || data?.ats?.recruiter_summary || 'Analysis complete.'}</div>
          <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3">
            {Object.entries(ci.sub_scores || {}).slice(0, 8).map(([k, v]) => (
              <div key={k} className="rounded-lg border border-white/10 bg-white/[0.02] p-2">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{k.replace(/_/g, ' ')}</div>
                <div className="text-lg font-semibold text-foreground">{(v?.value ?? v) || 0}</div>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
      <GlassCard className="p-5">
        <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-3">14-score breakdown</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1">
          {Object.entries(scores).filter(([k]) => k !== 'overall').map(([k, v]) => (
            <div key={k} className="grid grid-cols-[140px_1fr_40px] items-center gap-3 py-1">
              <span className="text-xs text-muted-foreground truncate capitalize">{k.replace(/_/g, ' ')}</span>
              <div className="h-2 rounded bg-white/5 overflow-hidden">
                <div className={`h-full ${v >= 75 ? 'bg-emerald-500' : v >= 55 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${Math.max(3, v)}%` }} />
              </div>
              <span className="text-xs font-medium tabular-nums text-foreground">{v}</span>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  )
}

function SceneInterview({ session, data, onSubmit, running }) {
  const [answers, setAnswers] = useState({})
  const [role, setRole] = useState(data?.role || session?.interview?.role || '')
  const questions = data?.questions || []
  const turn = data?.turn || (session?.interview?.turns?.length || 0) + 1

  const submit = async (done) => {
    const turnRecord = { role, questions, answers, turn }
    await onSubmit({ role, turns: [...(session?.interview?.turns || []), turnRecord], answers, done })
  }

  return (
    <div className="space-y-4">
      {!questions.length ? (
        <GlassCard className="p-5 space-y-3">
          <div className="text-sm text-muted-foreground">Tell me the role we’re interviewing for and I’ll ask three sharp, adaptive questions to expose achievements the ATS scan couldn’t see.</div>
          <div className="flex flex-col md:flex-row gap-2">
            <Input placeholder="e.g. Senior Product Manager, SaaS" value={role} onChange={(e) => setRole(e.target.value)} className="flex-1" />
            <Button disabled={running || !role.trim()} onClick={() => onSubmit({ role, turns: session?.interview?.turns || [] })} className="rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-1.5">
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Start Interview
            </Button>
          </div>
        </GlassCard>
      ) : (
        <>
          <GlassCard className="p-5">
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-1">Turn {turn}</div>
            <div className="text-sm text-muted-foreground mb-4">Role: <span className="text-foreground">{role || data?.role}</span></div>
            <div className="space-y-4">
              {questions.map((q, i) => (
                <div key={q.id || i} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Badge variant="outline" className="text-[10px] uppercase">{q.kind}</Badge>
                    <span className="text-[11px] text-muted-foreground">{q.why_asking}</span>
                  </div>
                  <div className="text-sm text-foreground mb-2">{q.q}</div>
                  <Textarea rows={3} placeholder="Your answer…" value={answers[q.id || i] || ''} onChange={(e) => setAnswers({ ...answers, [q.id || i]: e.target.value })} />
                </div>
              ))}
            </div>
          </GlassCard>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" className="rounded-full" onClick={() => submit(true)}>End Interview</Button>
            <Button disabled={running} onClick={() => submit(false)} className="rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-1.5">
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />} Next Turn
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

function SceneList({ title, items, emptyLabel = 'Nothing yet.', renderItem }) {
  if (!items?.length) return <GlassCard className="p-5 text-sm text-muted-foreground">{emptyLabel}</GlassCard>
  return (
    <GlassCard className="p-5">
      <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-3">{title}</div>
      <div className="space-y-2">
        {items.map((it, i) => renderItem(it, i))}
      </div>
    </GlassCard>
  )
}

function SceneSkills({ data, onDecision }) {
  const missing = data?.missing || []
  return (
    <SceneList
      title={`Missing Skills (${missing.length})`}
      items={missing}
      renderItem={(s, i) => (
        <div key={i} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
          <span className="text-sm text-foreground">{typeof s === 'string' ? s : (s.skill || s.name)}</span>
          <div className="flex gap-1.5">
            {['have', 'learning', 'no'].map((v) => (
              <button key={v} onClick={() => onDecision(s, v)} className="text-[11px] uppercase tracking-wider px-2.5 py-1 rounded-full border border-white/15 hover:border-primary/40 text-muted-foreground hover:text-foreground">
                {v === 'have' ? 'I have this' : v === 'learning' ? 'Learning' : 'No'}
              </button>
            ))}
          </div>
        </div>
      )}
    />
  )
}

function SceneAchievements({ data, onAccept }) {
  const bullets = data?.bullets || []
  return (
    <SceneList
      title={`Recruiter-quality bullets (${bullets.length})`}
      emptyLabel="Answer the Interview questions in Scene 02 — I’ll craft these bullets from your answers."
      items={bullets}
      renderItem={(b, i) => {
        const impact = Number(b.expected_ats_gain) || (b.confidence === 'verified' ? 4 : b.confidence === 'derived' ? 3 : 2)
        const conf = b.confidence || 'suggested'
        const confTone = conf === 'verified' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                       : conf === 'derived'  ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                       : conf === 'estimated'? 'bg-purple-500/20 text-purple-300 border-purple-500/30'
                       :                       'bg-white/10 text-muted-foreground border-white/15'
        const why = b.why_better || b.rationale || (b.category
          ? `Sharpens the "${b.category}" signal recruiters look for — quantifies impact and removes filler language.`
          : 'Tightens the language, adds outcome-oriented framing, and uses recruiter-recognised action verbs.')
        const impactCopy = b.recruiter_impact || (b.category === 'revenue'
          ? 'Puts a business number front-and-centre — hiring managers scan for revenue first.'
          : b.category === 'leadership'
          ? 'Signals scope and ownership — surfaces you as an operator, not a contributor.'
          : 'Improves scannability during 6-second recruiter reviews.')
        return (
          <div key={i} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <Badge variant="outline" className="text-[10px] uppercase">{b.category || 'improvement'}</Badge>
              <Badge className={`text-[10px] uppercase tracking-wider border ${confTone}`}>{conf}</Badge>
              <span className="text-[11px] text-emerald-300 ml-auto tabular-nums">+{impact}% ATS</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1">
              {b.before ? (
                <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                  <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-1">Original</div>
                  <div className="text-[13px] text-muted-foreground line-through decoration-white/25">{b.before}</div>
                </div>
              ) : null}
              <div className="rounded-lg border border-primary/30 bg-primary/[0.06] p-3">
                <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80 mb-1">Suggested</div>
                <div className="text-[13px] text-foreground">{b.after}</div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-1">Why this is better</div>
                <div className="text-[12px] text-foreground/90 leading-relaxed">{why}</div>
              </div>
              <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-1">Recruiter impact</div>
                <div className="text-[12px] text-foreground/90 leading-relaxed">{impactCopy}</div>
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => navigator.clipboard?.writeText(b.after || '')} className="rounded-full h-8 text-muted-foreground">Copy</Button>
              <Button size="sm" onClick={() => onAccept({ ...b, gain: impact, expected_ats_gain: impact })} className="rounded-full h-8 gap-1 bg-gradient-to-r from-primary to-secondary text-black">
                <CheckCircle2 className="w-3.5 h-3.5" /> Accept
              </Button>
            </div>
          </div>
        )
      }}
    />
  )
}

function SceneRecruiter({ data }) {
  if (!data) return null
  return (
    <div className="space-y-3">
      <GlassCard className="p-5">
        <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Recruiter perspective</div>
        <p className="text-sm text-foreground">{data.summary || '—'}</p>
      </GlassCard>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <GlassCard className="p-5">
          <div className="text-[10px] uppercase tracking-[0.22em] text-emerald-400 mb-2">Strengths</div>
          <ul className="space-y-1 text-sm text-foreground">{(data.strengths || []).map((s, i) => <li key={i}>• {s}</li>)}</ul>
        </GlassCard>
        <GlassCard className="p-5">
          <div className="text-[10px] uppercase tracking-[0.22em] text-rose-400 mb-2">Concerns</div>
          <ul className="space-y-1 text-sm text-foreground">{(data.concerns || []).map((s, i) => <li key={i}>• {s}</li>)}</ul>
        </GlassCard>
      </div>
    </div>
  )
}

function SceneHealth({ data }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-4">
      <GlassCard className="p-5 flex flex-col items-center">
        <ProgressRing value={data?.overall || 0} size={160} label="Health" sublabel={`+${data?.gain || 0} projected`} />
      </GlassCard>
      <GlassCard className="p-5">
        <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">All scores</div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6">
          {Object.entries(data?.scores || {}).map(([k, v]) => (
            <div key={k} className="grid grid-cols-[140px_1fr_40px] items-center gap-3 py-1">
              <span className="text-xs text-muted-foreground truncate capitalize">{k.replace(/_/g, ' ')}</span>
              <div className="h-2 rounded bg-white/5 overflow-hidden"><div className={`h-full ${v >= 75 ? 'bg-emerald-500' : v >= 55 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${Math.max(3, v)}%` }} /></div>
              <span className="text-xs tabular-nums text-foreground">{v}</span>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  )
}

function SceneLinkedIn({ data }) {
  if (!data) return null
  return (
    <div className="space-y-3">
      <GlassCard className="p-5">
        <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Headline</div>
        <div className="text-sm text-foreground">{data.headline || '—'}</div>
      </GlassCard>
      <GlassCard className="p-5">
        <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">About</div>
        <div className="text-sm text-foreground whitespace-pre-wrap">{data.about || '—'}</div>
      </GlassCard>
      {(data.skills || []).length ? (
        <GlassCard className="p-5">
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Skills</div>
          <div className="flex flex-wrap gap-1.5">{data.skills.map((s, i) => <Badge key={i} variant="outline">{s}</Badge>)}</div>
        </GlassCard>
      ) : null}
    </div>
  )
}

function SceneCover({ data }) {
  const letters = data?.letters || []
  if (!letters.length) return <GlassCard className="p-5 text-sm text-muted-foreground">Provide a JD and company below to generate multiple cover-letter voices.</GlassCard>
  return (
    <div className="space-y-3">
      {letters.map((l, i) => (
        <GlassCard key={i} className="p-5">
          <div className="flex items-center justify-between mb-2"><Badge variant="outline">{l.tone}</Badge></div>
          <div className="text-sm text-foreground whitespace-pre-wrap">{l.body || l.content || l.error || '—'}</div>
        </GlassCard>
      ))}
    </div>
  )
}

function SceneLearning({ data }) {
  const items = data?.items || []
  return (
    <SceneList
      title={`Learning plan (${items.length})`}
      items={items}
      emptyLabel="No skill gaps require a plan — nice."
      renderItem={(it, i) => (
        <div key={i} className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
          <div className="flex items-center gap-2 mb-1">
            <Badge variant="outline" className="text-[10px] uppercase">{it.kind}</Badge>
            <span className="text-[11px] text-muted-foreground">{it.skill}</span>
            {it.time_estimate ? <span className="text-[11px] text-muted-foreground">· {it.time_estimate}</span> : null}
          </div>
          <div className="text-sm text-foreground">{it.title}</div>
          <div className="text-[12px] text-muted-foreground mt-1">{it.rationale}</div>
        </div>
      )}
    />
  )
}

function SceneDeliverables({ data }) {
  const items = data?.items || []
  if (!items.length) return <GlassCard className="p-5 text-sm text-muted-foreground">Run the earlier scenes to unlock the export bundle.</GlassCard>
  return (
    <SceneList
      title={`Export bundle (${items.length})`}
      items={items}
      renderItem={(it, i) => {
        const trigger = async () => {
          if (!it.href) return toast.message(`${it.title} is available inline (no download).`)
          if (it.method === 'POST') {
            const r = await fetch(it.href, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(it.body || {}) })
            if (!r.ok) return toast.error(await exportFailureMessage(r, it.title))
            const blob = await r.blob(); const url = URL.createObjectURL(blob)
            const a = document.createElement('a'); a.href = url; a.download = it.title.replace(/[^a-z0-9]+/gi, '_') + '.' + (it.format || 'bin'); a.click(); URL.revokeObjectURL(url)
          } else {
            const r = await fetch(it.href); if (!r.ok) return toast.error(await exportFailureMessage(r, it.title))
            const blob = await r.blob(); const url = URL.createObjectURL(blob)
            const a = document.createElement('a'); a.href = url; a.download = it.title.replace(/[^a-z0-9]+/gi, '_') + '.' + (it.format || 'bin'); a.click(); URL.revokeObjectURL(url)
          }
        }
        return (
          <div key={i} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2.5">
            <div><div className="text-sm text-foreground">{it.title}</div><div className="text-[11px] text-muted-foreground uppercase tracking-wider">{it.format}</div></div>
            <Button size="sm" onClick={trigger} className="rounded-full h-8 gap-1 bg-gradient-to-r from-primary to-secondary text-black"><Download className="w-3.5 h-3.5" /> Download</Button>
          </div>
        )
      }}
    />
  )
}

// Phase 11 — closes the Studio ↔ Master Resume gap. Previously this scene
// only produced a JD-scored ATS report and told the user (in copy alone)
// that a "tailored variant" would follow — nothing ever created one. This
// reuses three already-existing, already-tested pieces rather than building
// a fourth resume-editing surface: the /ats page's Preview/Accept/Edit/Reject
// flow (linked to, not duplicated), the Gap Intelligence tier summary (same
// data shape as the /ats tab), and the new finalize-variant endpoint that
// turns an already-approved version into a real, independent resume.
function SceneJdVariant({ resumeId, sessionId, data }) {
  const [versions, setVersions] = useState(null)
  const [loadingVersions, setLoadingVersions] = useState(false)
  const [finalizing, setFinalizing] = useState(null) // version id currently being finalized
  const [finalized, setFinalized] = useState(null) // { variant, rescore } once created

  const jdReportId = data?.jd_report_id

  const loadVersions = async () => {
    if (!resumeId) return
    setLoadingVersions(true)
    try {
      const r = await fetch(`/api/resume/versions?resumeId=${resumeId}`)
      const d = await r.json()
      const items = (d.items || []).filter(v => v.ats_report_id === jdReportId && ['accepted', 'edited'].includes(v.status))
      setVersions(items)
    } catch { setVersions([]) }
    finally { setLoadingVersions(false) }
  }

  useEffect(() => { if (jdReportId) loadVersions() }, [jdReportId]) // eslint-disable-line react-hooks/exhaustive-deps

  const finalize = async (versionId) => {
    setFinalizing(versionId)
    try {
      const r = await fetch(`/api/studio/session/${sessionId}/finalize-variant`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versionId }) })
      const out = await r.json()
      if (!r.ok) throw new Error(out.error || 'Could not create job-specific resume')
      toast.success('Job-specific resume created and re-scored')
      setFinalized(out)
    } catch (e) { toast.error(e.message) }
    finally { setFinalizing(null) }
  }

  const gaps = data?.gaps
  const summary = gaps?.summary

  return (
    <div className="space-y-3">
      <GlassCard className="p-5">
        <div className="text-sm text-foreground mb-1">JD-specific score: {data?.score}%</div>
        <div className="text-[12px] text-muted-foreground mb-3">A dedicated ATS report was generated for this JD.</div>
        {summary ? (
          <div className="flex flex-wrap gap-1.5 text-[10px] mb-3">
            <Badge variant="outline">Already present: {summary.already_present || 0}</Badge>
            <Badge variant="outline">Weak: {summary.present_but_weak || 0}</Badge>
            <Badge variant="outline">Transferable: {summary.transferable || 0}</Badge>
            <Badge variant="outline">Missing: {summary.genuinely_missing || 0}</Badge>
          </div>
        ) : gaps?.error ? (
          <div className="text-[11px] text-muted-foreground mb-3">Gap analysis unavailable this run ({gaps.error}).</div>
        ) : null}
        <Link href={`/ats?report=${jdReportId}`}>
          <Button size="sm" variant="outline" className="rounded-lg gap-1.5"><Wrench className="w-3.5 h-3.5" /> Review &amp; apply fixes on /ats</Button>
        </Link>
      </GlassCard>

      <GlassCard className="p-5">
        <div className="text-sm font-medium text-foreground mb-1">Turn approved fixes into a job-specific resume</div>
        <div className="text-[12px] text-muted-foreground mb-3">
          Accept or edit fixes on /ats first — every accepted or edited version for this JD shows up here, ready to become a real, independent resume (your master resume is never changed).
        </div>
        {loadingVersions ? (
          <div className="flex items-center gap-2 text-muted-foreground text-sm"><Loader2 className="w-4 h-4 animate-spin" /> Checking for approved fixes…</div>
        ) : versions?.length ? (
          <div className="space-y-2">
            {versions.map(v => (
              <div key={v.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
                <div className="text-[12px] text-foreground min-w-0">
                  <span className="capitalize">{v.status}</span>
                  {v.section_changes ? <span className="text-muted-foreground"> · {Object.keys(v.section_changes).join(', ')}</span> : null}
                </div>
                <Button size="sm" onClick={() => finalize(v.id)} disabled={finalizing === v.id} className="rounded-lg gap-1.5 bg-gradient-to-r from-primary to-secondary text-black shrink-0">
                  {finalizing === v.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Package className="w-3.5 h-3.5" />} Create job-specific resume
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-[12px] text-muted-foreground/70">No approved fixes yet for this JD — accept or edit one on /ats, then come back here.</div>
        )}
      </GlassCard>

      {finalized ? (
        <GlassCard className="p-5 border-emerald-500/30">
          <div className="flex items-center gap-2 text-emerald-400 text-sm mb-1"><CheckCircle2 className="w-4 h-4" /> Job-specific resume created</div>
          <div className="text-[12px] text-muted-foreground mb-3">
            Saved as a new, independent resume linked back to your master — nothing about your master resume changed.
            {typeof finalized.rescore?.overall_ats_score === 'number' ? ` Re-scored at ${finalized.rescore.overall_ats_score}% against this JD.` : ''}
          </div>
          <Link href={`/ats?report=${finalized.rescore?.id || ''}`}>
            <Button size="sm" variant="outline" className="rounded-lg gap-1.5">View job-specific resume on /ats <ChevronRight className="w-3.5 h-3.5" /></Button>
          </Link>
        </GlassCard>
      ) : null}
    </div>
  )
}

function ScenePlaceholder({ title, description }) {
  return <GlassCard className="p-5"><div className="text-sm text-foreground">{title}</div>{description ? <div className="text-[12px] text-muted-foreground mt-1">{description}</div> : null}</GlassCard>
}

/* ---------------- Root component ---------------- */
export function CareerIntelligenceStudio({ resume, atsReport, onGain }) {
  const [session, setSession] = useState(null)
  const [current, setCurrent] = useState('scan')
  const [running, setRunning] = useState(false)
  const [jd, setJd] = useState('')
  const [company, setCompany] = useState('')
  const [feedbackDismissed, setFeedbackDismissed] = useState(false)
  // Preflight (target role + JD) — enforced before any scene can run.
  const [targetRole, setTargetRole] = useState(resume?.job_title || '')
  const [preflightJd, setPreflightJd] = useState('')
  const [preflightOpen, setPreflightOpen] = useState(false)
  const startedRef = useRef(false)

  useEffect(() => {
    if (!resume?.id || startedRef.current) return
    startedRef.current = true
    ;(async () => {
      const r = await fetch('/api/studio/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id }) })
      const d = await r.json()
      if (r.ok) {
        setSession(d.session)
        setCurrent(d.session?.currentStep || 'scan')
        // Auto-seed from any previously-saved preflight.
        if (d.session?.targetRole) setTargetRole(d.session.targetRole)
        if (d.session?.jobDescription) setPreflightJd(d.session.jobDescription)
        // If we don't have a target role yet, force the preflight modal open.
        const hasRole = !!(d.session?.targetRole || resume?.job_title)
        const hasJd   = !!(d.session?.jobDescription || resume?.job_description)
        if (!hasRole || !hasJd) setPreflightOpen(true)
      }
    })()
  }, [resume?.id])

  const preflightComplete = !!(
    (targetRole?.trim() || session?.targetRole || resume?.job_title) &&
    (preflightJd?.trim() || session?.jobDescription || resume?.job_description)
  )

  const step = useMemo(() => STEP_META.find(s => s.key === current) || STEP_META[0], [current])
  const stepState = session?.steps?.[current]

  // Compute the set of unlocked scenes based on completion state.
  const unlocked = useMemo(() => {
    const done = new Set(Object.entries(session?.steps || {}).filter(([, v]) => v?.status === 'complete').map(([k]) => k))
    const out = {}
    for (const s of STEP_META) {
      out[s.key] = (SCENE_REQUIRES[s.key] || []).every((r) => done.has(r))
    }
    return out
  }, [session])

  const runStep = async (payload = {}, key = null) => {
    if (!session?.id) return
    if (!preflightComplete) { setPreflightOpen(true); toast.message('Add your target role and job description to start.'); return }
    const runKey = key || current
    if (!unlocked[runKey]) {
      // Strict sequential gating — always point to the immediate previous scene the user still needs to complete.
      const req = SCENE_REQUIRES[runKey] || []
      const missing = req.filter((r) => session?.steps?.[r]?.status !== 'complete')
      const first = STEP_META.find(s => s.key === missing[0])
      toast.error(`Complete the previous scene to unlock this stage — "${first?.title || missing[0]}" is next.`)
      return
    }
    setRunning(true)
    try {
      const augmented = { role: targetRole || session?.targetRole || resume?.job_title, jobDescription: preflightJd || session?.jobDescription, ...payload }
      const r = await fetch(`/api/studio/session/${session.id}/step/${runKey}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(augmented) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Step failed')
      setSession(d)
      if (!key) setCurrent(d.currentStep || current)
      const label = STEP_META.find(s => s.key === runKey)?.title || 'Scene'
      // A scene whose tool is not part of the plan is stored as a locked card (so the walk goes on); say so instead of "ready".
      const stored = d?.steps?.[runKey]?.data
      if (stored?.locked) toast.message(stored.message || `${label} is not part of your plan.`)
      else toast.success(`${label} · ready`)
    } catch (e) { toast.error(e.message) } finally { setRunning(false) }
  }

  const jumpTo = (key) => {
    if (!preflightComplete) { setPreflightOpen(true); return }
    if (!unlocked[key]) {
      const req = SCENE_REQUIRES[key] || []
      const missing = req.filter((r) => session?.steps?.[r]?.status !== 'complete')
      const first = STEP_META.find(s => s.key === missing[0])
      toast.error(`Complete the previous scene to unlock this stage — "${first?.title || missing[0]}" is next.`)
      return
    }
    setCurrent(key)
  }

  const staleKeys = useMemo(() => Object.entries(session?.steps || {}).filter(([, v]) => v?.status === 'stale').map(([k]) => k), [session])

  const refreshEverything = async () => {
    if (!staleKeys.length || !session?.id) return
    setRunning(true)
    try {
      let latest = session
      let refreshed = 0
      let refusal = null
      for (const k of staleKeys) {
        const r = await fetch(`/api/studio/session/${session.id}/step/${k}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        const d = await r.json().catch(() => null)
        if (r.ok && d) { latest = d; refreshed += 1 } else { refusal = planRefusalMessage(d, r.status) || refusal; if (refusal) break }
      }
      setSession(latest)
      if (refusal) toast.error(refusal)
      else toast.success(`Refreshed ${refreshed} module${refreshed === 1 ? '' : 's'} · scores updated`)
    } catch (e) { toast.error(e.message) } finally { setRunning(false) }
  }

  const acceptImprovement = async (imp) => {
    if (!session?.id) return
    const r = await fetch(`/api/studio/session/${session.id}/accept`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(imp) })
    if (r.ok) {
      const d = await r.json()
      // Mark dependent scenes stale so their next Run reflects the new state.
      const stalePatch = { ...d, steps: { ...(d.steps || {}) } }
      for (const k of DEPENDENT_SCENES) {
        if (stalePatch.steps[k]?.status === 'complete') {
          stalePatch.steps[k] = { ...stalePatch.steps[k], status: 'stale' }
        }
      }
      setSession(stalePatch)
      onGain?.(Number(imp?.gain) || 3)
      // Log to Confidence Ledger (backend endpoint already exists).
      const conf = imp?.confidence || imp?.bullet?.confidence || (imp?.kind === 'learning_added' ? 'suggested' : 'derived')
      const claim = imp?.claim || imp?.bullet?.after || imp?.skill?.skill || imp?.kind
      fetch(`/api/studio/session/${session.id}/confidence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: conf, claim, gain: Number(imp?.gain) || 3, source: current }) }).catch(() => {})
      toast.success(`+${Number(imp?.gain) || 3} projected — Career Health updating…`)
    }
  }

  const downloadFromBundle = async (it) => {
    if (!it?.href) { toast.message(`${it.title} is available inline.`); return }
    try {
      const opts = it.method === 'POST' ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(it.body || {}) } : {}
      const r = await fetch(it.href, opts)
      if (!r.ok) { toast.error(await exportFailureMessage(r, it.title)); return }
      const blob = await r.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = it.title.replace(/[^a-z0-9]+/gi, '_') + '.' + (it.format || 'bin')
      a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error(`${it.title} failed`) }
  }

  if (!session) return <GlassCard className="p-6 flex items-center gap-3"><Loader2 className="w-4 h-4 animate-spin text-primary" /><span className="text-sm text-muted-foreground">Opening your Career Intelligence Studio…</span></GlassCard>

  return (
    <div className="mt-8">
      <div className="mb-4">
        <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">Flagship · v4.0.0</div>
        <h2 className="text-xl sm:text-2xl md:text-3xl font-serif text-foreground mt-1">AI Career Intelligence Studio</h2>
        <p className="text-sm text-muted-foreground mt-1 max-w-2xl">Your ATS score is the beginning. From here, a senior recruiter, hiring manager, career coach, resume writer and interview coach work together — all through one guided workflow.</p>
      </div>

      {/* Preflight banner — shown when target role / JD is missing. */}
      {!preflightComplete && (
        <GlassCard className="p-5 mb-4 border-primary/30">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-lg grid place-items-center bg-gradient-to-br from-primary/25 to-secondary/25 text-primary shrink-0">
              <Target className="w-5 h-5" />
            </span>
            <div className="flex-1 min-w-0">
              <div className="text-sm text-foreground">Set your target role and paste the job description to unlock the Studio.</div>
              <div className="text-[12px] text-muted-foreground mt-1">Every scene — including the AI Career Interview — is tailored to these two inputs.</div>
            </div>
            <Button size="sm" onClick={() => setPreflightOpen(true)} className="rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-1.5">
              <Play className="w-3.5 h-3.5" /> Set target
            </Button>
          </div>
        </GlassCard>
      )}

      {/* Preflight modal */}
      <AnimatePresence>
        {preflightOpen && (
          <>
            <motion.div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => preflightComplete && setPreflightOpen(false)} />
            <motion.div
              role="dialog" aria-label="Set target role and job description"
              initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }}
              className="fixed inset-x-4 top-16 md:top-24 md:left-1/2 md:-translate-x-1/2 md:w-[560px] z-50 rounded-2xl border border-white/10 bg-[#0a0d1a]/95 backdrop-blur-2xl p-6 shadow-[0_0_60px_rgba(168,139,250,0.25)]"
            >
              <div className="flex items-center gap-3 mb-4">
                <span className="w-10 h-10 rounded-lg grid place-items-center bg-gradient-to-br from-primary/25 to-secondary/25 text-primary">
                  <Target className="w-5 h-5" />
                </span>
                <div>
                  <div className="text-lg font-semibold text-foreground">Target the Studio</div>
                  <div className="text-[12px] text-muted-foreground">Both fields are required.</div>
                </div>
                {preflightComplete && (
                  <button aria-label="Close" onClick={() => setPreflightOpen(false)} className="ml-auto w-8 h-8 grid place-items-center rounded-full border border-white/10 hover:bg-white/[0.04]"><X className="w-3.5 h-3.5" /></button>
                )}
              </div>
              <div className="space-y-3">
                <div>
                  <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Target role</label>
                  <Input value={targetRole} onChange={(e) => setTargetRole(e.target.value)} placeholder="e.g. Senior Software Engineer, SaaS" className="mt-1" />
                </div>
                <div>
                  <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Job description</label>
                  <Textarea rows={6} value={preflightJd} onChange={(e) => setPreflightJd(e.target.value)} placeholder="Paste the full job description here. We use this to tailor every scene." className="mt-1" />
                </div>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2">
                {preflightComplete && (
                  <Button variant="outline" onClick={() => setPreflightOpen(false)} className="rounded-full">Keep as-is</Button>
                )}
                <Button
                  disabled={!targetRole.trim() || !preflightJd.trim()}
                  onClick={async () => {
                    // Persist to session so downstream scenes always receive both.
                    if (session?.id) {
                      try {
                        await fetch(`/api/studio/session/${session.id}/confidence`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: 'verified', claim: `Target: ${targetRole}`, source: 'preflight' }) })
                      } catch {}
                    }
                    setSession((s) => ({ ...s, targetRole, jobDescription: preflightJd }))
                    setPreflightOpen(false)
                    toast.success('Target locked in. Run Scene 01 to begin.')
                  }}
                  className="rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" /> Lock in target
                </Button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <GlobalRefreshBanner staleKeys={staleKeys} onRefreshAll={refreshEverything} running={running} />

      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-5">
        {/* Scene rail */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-2">
          {STEP_META.map((m) => (
            <StepPill
              key={m.key}
              meta={m}
              state={session.steps?.[m.key]}
              isCurrent={current === m.key}
              isLocked={!preflightComplete || !unlocked[m.key]}
              onClick={() => jumpTo(m.key)}
            />
          ))}
        </div>

        {/* Current scene */}
        <div className="space-y-4">
          <AnimatePresence mode="wait">
            <motion.div key={current} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.35 }}>
              <GlassCard className="p-5 flex flex-col md:flex-row md:items-start gap-4 mb-3">
                <div className="w-11 h-11 rounded-lg grid place-items-center bg-gradient-to-br from-primary/25 to-secondary/25 text-primary shrink-0">
                  <step.icon className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground">Scene {String(step.n).padStart(2, '0')} · {stepState?.status === 'complete' ? 'complete' : 'pending'}</div>
                  <div className="text-lg font-semibold text-foreground">{step.title}</div>
                  <div className="text-[12px] text-muted-foreground mt-1">{step.hint}</div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
                  {current === 'cover' ? (
                    <Input placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} className="w-full sm:w-40" />
                  ) : null}
                  {(current === 'jd' || current === 'cover') ? (
                    <Textarea rows={2} placeholder="Paste JD (optional)" value={jd} onChange={(e) => setJd(e.target.value)} className="w-full sm:w-72" />
                  ) : null}
                  <Button
                    disabled={running}
                    onClick={() => {
                      if (current === 'interview') return // interview scene has its own inputs
                      const payload = current === 'jd' ? { jobDescription: jd } : current === 'cover' ? { jobDescription: jd, company, tones: ['professional', 'executive', 'startup', 'corporate', 'technical', 'hiring_manager'] } : current === 'skills' ? {} : {}
                      runStep(payload)
                    }}
                    className="rounded-full gap-1.5 bg-gradient-to-r from-primary to-secondary text-black w-full sm:w-auto"
                  >
                    {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Run scene
                  </Button>
                </div>
              </GlassCard>

              {/* Scene content */}
              {stepState?.data?.locked ? <SceneLocked data={stepState.data} /> : (<>
              {current === 'scan' && (stepState?.data
                ? <SceneScan data={stepState.data} />
                : <ScenePlaceholder title="Tap Run scene to reveal your Career Intelligence." description="I’ll read your resume, ATS report, applications, saved jobs and coach history in one pass." />)}

              {current === 'interview' && (
                <SceneInterview session={session} data={stepState?.data} running={running}
                  onSubmit={async (payload) => { await runStep(payload) }}
                />
              )}

              {current === 'skills' && (stepState?.data
                ? <SceneSkills data={stepState.data} onDecision={(skill, decision) => {
                    if (decision === 'have') return toast.success(`Marked “${skill.skill || skill}” as owned`)
                    if (decision === 'learning') { acceptImprovement({ kind: 'learning_added', skill, gain: 1 }); return }
                    return
                  }} />
                : <ScenePlaceholder title="Discover the skills the market wants." description="Tap Run scene to load your missing, emerging and transferable skills — nothing is invented." />)}

              {current === 'achievements' && (stepState?.data
                ? <SceneAchievements data={stepState.data} onAccept={(b) => acceptImprovement({ kind: 'bullet', bullet: b, gain: 3 })} />
                : <ScenePlaceholder title="Turn your wins into recruiter-quality bullets." description="Answer a few Interview questions first — I’ll craft the bullets when you run this scene." />)}

              {current === 'experience' && <ScenePlaceholder title="Every company, every story." description="Interview answers populate this deep dive automatically. Return here after Scene 02." />}

              {current === 'sections' && (stepState?.data
                ? <SceneList title={`Missing sections (${stepState.data.missing_sections?.length || 0})`} items={stepState.data.missing_sections} renderItem={(s, i) => <div key={i} className="text-sm text-foreground capitalize">• {s.replace(/_/g, ' ')}</div>} />
                : <ScenePlaceholder title="Sections that hurt your ATS score." description="Tap Run scene to detect what’s missing." />)}

              {current === 'timeline' && (stepState?.data
                ? <SceneList title={`Timeline (${stepState.data.roles?.length || 0} roles)`} items={stepState.data.roles} renderItem={(r, i) => (
                    <div key={i} className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
                      <div className="text-sm text-foreground">{r.role} · <span className="text-muted-foreground">{r.company}</span></div>
                      <div className="text-[11px] text-muted-foreground">{r.start} → {r.end}</div>
                    </div>
                  )} />
                : <ScenePlaceholder title="Verify your career timeline." description="Confirm every role, date and promotion before recruiters see them." />)}

              {current === 'jd' && (stepState?.data?.jd_report_id
                ? <SceneJdVariant resumeId={session?.resumeId} sessionId={session?.id} data={stepState.data} />
                : <ScenePlaceholder title="Optional: optimise for a specific role." description="Paste the job description above and tap Run scene for a tailored variant." />)}

              {current === 'recruiter' && (stepState?.data ? <SceneRecruiter data={stepState.data} /> : <ScenePlaceholder title="See yourself the way a recruiter will." description="Strengths, concerns and hiring confidence — in one tap." />)}
              {current === 'health' && (stepState?.data ? <SceneHealth data={stepState.data} /> : <ScenePlaceholder title="Project your live Career Health." description="Every accepted improvement updates this scene." />)}
              {current === 'linkedin' && (stepState?.data ? <SceneLinkedIn data={stepState.data} /> : <ScenePlaceholder title="Ready-to-paste LinkedIn." description="Headline, About, skills and keywords generated together." />)}
              {current === 'cover' && (stepState?.data ? <SceneCover data={stepState.data} /> : <ScenePlaceholder title="Six voices, one workflow." description="Paste JD + company above and tap Run scene." />)}
              {current === 'learning' && (stepState?.data ? <SceneLearning data={stepState.data} /> : <ScenePlaceholder title="A plan for the real gaps only." description="No filler courses — only what closes the gap." />)}
              {current === 'confidence' && <ConfidenceLedgerPanel session={session} />}
              {current === 'versions' && (stepState?.data
                ? <SceneList title={`Resume versions (${stepState.data.versions?.length || 0})`} items={stepState.data.versions} renderItem={(v, i) => (
                    <div key={i} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2">
                      <div className="text-sm text-foreground">{v.name || v.title || v.id}</div>
                      <div className="text-[11px] text-muted-foreground">{v.status || v.state || '—'}</div>
                    </div>
                  )} />
                : <ScenePlaceholder title="Preview, diff, accept, restore." description="All your named resume variants, ready to open." />)}
              {current === 'deliverables' && (
                <>
                  <TransformationSummary
                    session={session}
                    atsBase={atsReport?.overall_ats_score || 0}
                    onDownload={downloadFromBundle}
                  />
                  {!feedbackDismissed && stepState?.status === 'complete' ? (
                    <div className="mt-4">
                      <CompletionFeedback sessionId={session.id} onDismiss={() => setFeedbackDismissed(true)} />
                    </div>
                  ) : null}
                </>
              )}
              </>)}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  )
}
