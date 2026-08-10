'use client'
import { useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { Sparkles, Loader2, MessageSquare, Brain, Users, Lightbulb, ArrowRight, ArrowLeft, CheckCircle2, PlayCircle, RotateCcw, Award, Target, History } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { AIFeedbackWidget } from '@/packages/ui/feedback/AIFeedbackWidget'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'

const TYPES = [
  { key: 'behavioral', label: 'Behavioral',  icon: Users,        desc: 'STAR-format questions about past experience', color: 'text-purple-400' },
  { key: 'technical',  label: 'Technical',   icon: Brain,        desc: 'Role-specific hands-on problems',              color: 'text-sky-400' },
  { key: 'hr',         label: 'HR',          icon: MessageSquare,desc: 'Culture, motivation, compensation',            color: 'text-emerald-400' },
  { key: 'scenario',   label: 'Scenario',    icon: Lightbulb,    desc: 'Hypothetical situation-based problems',        color: 'text-amber-400' },
]

export default function InterviewPage() {
  const [phase, setPhase] = useState('setup') // setup | active | completed
  const [type, setType] = useState('behavioral')
  const [targetRole, setTargetRole] = useState('')
  const [targetCompany, setTargetCompany] = useState('')
  const [difficulty, setDifficulty] = useState('medium')
  const [starting, setStarting] = useState(false)
  const [session, setSession] = useState(null)
  const [currentIdx, setCurrentIdx] = useState(0)
  const [answers, setAnswers] = useState({}) // { qid: { answer, evaluation } }
  const [evaluating, setEvaluating] = useState(false)
  const [completing, setCompleting] = useState(false)
  const [finalReport, setFinalReport] = useState(null)

  const start = async () => {
    setStarting(true)
    try {
      const r = await fetch('/api/interview/start', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, targetRole, targetCompany, difficulty, questionCount: 5 })
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setSession(d)
      setCurrentIdx(0)
      setAnswers({})
      setPhase('active')
      toast.success(`Interview session started · ${d.questions?.length || 0} questions`)
    } catch (e) { toast.error(e.message) } finally { setStarting(false) }
  }

  const evaluate = async (draft) => {
    const q = session.questions[currentIdx]
    if (!draft?.trim()) { toast.error('Please write an answer first'); return }
    setEvaluating(true)
    try {
      const r = await fetch(`/api/interview/${session.id}/evaluate`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questionId: q.id, answer: draft })
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setAnswers(a => ({ ...a, [q.id]: { answer: draft, evaluation: d } }))
      toast.success(`Scored ${d.overall_score}% · ${d.verdict}`)
    } catch (e) { toast.error(e.message) } finally { setEvaluating(false) }
  }

  const complete = async () => {
    setCompleting(true)
    try {
      const r = await fetch(`/api/interview/${session.id}/complete`, { method: 'POST' })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setFinalReport(d)
      setPhase('completed')
    } catch (e) { toast.error(e.message) } finally { setCompleting(false) }
  }

  const restart = () => { setPhase('setup'); setSession(null); setAnswers({}); setFinalReport(null); setCurrentIdx(0) }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl gradient-purple grid place-items-center soft-glow"><MessageSquare className="w-5 h-5 text-white" /></div>
            Interview Intelligence
          </h1>
          <p className="text-muted-foreground mt-1">Personalized mock interviews powered by your Career Graph — never generic.</p>
        </div>
        <Link href="/interview/history">
          <Button variant="outline" className="rounded-2xl h-10 gap-2 border-border/60"><History className="w-4 h-4" /> Session History</Button>
        </Link>
      </div>

      <AnimatePresence mode="wait">
        {phase === 'setup' && (
          <motion.div key="setup" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
            <GlassCard strong className="p-6">
              <div className="mb-5">
                <h2 className="font-semibold mb-2">Start a mock interview</h2>
                <p className="text-xs text-muted-foreground">We'll tailor every question to your resume, target role and target company.</p>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
                {TYPES.map(t => {
                  const Icon = t.icon
                  const active = type === t.key
                  return (
                    <button key={t.key} onClick={() => setType(t.key)}
                      className={cn('text-left p-4 rounded-2xl border transition-all',
                        active ? 'border-purple-500/60 bg-purple-500/10' : 'border-border/40 hover:border-border hover:bg-background/40')}>
                      <div className="flex items-center gap-2 mb-1"><Icon className={cn('w-4 h-4', t.color)} /><span className="text-sm font-semibold">{t.label}</span>{active && <CheckCircle2 className="w-3.5 h-3.5 text-purple-400 ml-auto" />}</div>
                      <div className="text-[11px] text-muted-foreground leading-tight">{t.desc}</div>
                    </button>
                  )
                })}
              </div>

              <div className="grid md:grid-cols-3 gap-3 mb-5">
                <Input placeholder="Target role (optional)" value={targetRole} onChange={e => setTargetRole(e.target.value)} className="h-11 rounded-2xl bg-secondary/60 border-border/60" />
                <Input placeholder="Target company (optional)" value={targetCompany} onChange={e => setTargetCompany(e.target.value)} className="h-11 rounded-2xl bg-secondary/60 border-border/60" />
                <Select value={difficulty} onValueChange={setDifficulty}>
                  <SelectTrigger className="h-11 rounded-2xl bg-secondary/60 border-border/60"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="easy">Easy</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="hard">Hard</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <Button onClick={start} disabled={starting} className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-6 gap-2 purple-glow">
                {starting ? <><Loader2 className="w-4 h-4 animate-spin" /> Preparing questions…</> : <><PlayCircle className="w-4 h-4" /> Start Interview</>}
              </Button>
            </GlassCard>
          </motion.div>
        )}

        {phase === 'active' && session && (
          <motion.div key="active" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <ActiveSession
              session={session}
              currentIdx={currentIdx}
              setCurrentIdx={setCurrentIdx}
              answers={answers}
              evaluate={evaluate}
              evaluating={evaluating}
              complete={complete}
              completing={completing}
            />
          </motion.div>
        )}

        {phase === 'completed' && finalReport && (
          <motion.div key="done" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <FinalReport report={finalReport} restart={restart} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function ActiveSession({ session, currentIdx, setCurrentIdx, answers, evaluate, evaluating, complete, completing }) {
  const q = session.questions[currentIdx]
  const [draft, setDraft] = useState('')
  const evalu = answers[q?.id]?.evaluation
  const total = session.questions.length
  const answered = Object.keys(answers).length

  if (!q) return null
  return (
    <div className="space-y-4">
      <GlassCard className="p-4 flex items-center gap-3">
        <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">Q {currentIdx + 1} of {total}</Badge>
        <div className="flex-1 h-1.5 rounded-full bg-white/5 overflow-hidden"><div className="h-full gradient-purple" style={{ width: `${((currentIdx + 1) / total) * 100}%` }} /></div>
        <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30">{answered} answered</Badge>
      </GlassCard>

      <GlassCard strong className="p-6">
        <div className="flex items-start gap-3 mb-4">
          <div className="w-10 h-10 rounded-2xl gradient-purple grid place-items-center soft-glow shrink-0"><MessageSquare className="w-4 h-4 text-white" /></div>
          <div className="flex-1">
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">{q.difficulty} · {q.answer_framework}</div>
            <div className="text-lg font-semibold leading-snug">{q.question}</div>
            <div className="text-xs text-muted-foreground mt-2">Why asked: {q.why_asked}</div>
          </div>
        </div>

        {q.hints?.length ? (
          <div className="mb-4 p-3 rounded-2xl bg-amber-500/10 border border-amber-500/25">
            <div className="text-[10px] uppercase tracking-wider text-amber-400 mb-1">Hints</div>
            <ul className="text-xs list-disc pl-4 space-y-0.5 text-muted-foreground">{q.hints.map((h, i) => <li key={i}>{h}</li>)}</ul>
          </div>
        ) : null}

        <Textarea
          placeholder="Type your answer here… Aim for STAR: Situation, Task, Action, Result."
          value={draft}
          onChange={e => setDraft(e.target.value)}
          className="min-h-[160px] bg-secondary/60 border-border/60 rounded-2xl mb-3"
          disabled={!!evalu}
        />

        {!evalu ? (
          <Button onClick={() => evaluate(draft)} disabled={evaluating || !draft.trim()} className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-10 gap-2 purple-glow">
            {evaluating ? <><Loader2 className="w-4 h-4 animate-spin" /> Evaluating…</> : <><Sparkles className="w-4 h-4" /> Get AI Feedback</>}
          </Button>
        ) : (
          <EvalCard evaluation={evalu} />
        )}
      </GlassCard>

      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" onClick={() => { setDraft(''); setCurrentIdx(Math.max(0, currentIdx - 1)) }} disabled={currentIdx === 0} className="rounded-2xl gap-2"><ArrowLeft className="w-4 h-4" /> Prev</Button>
        {currentIdx < total - 1 ? (
          <Button onClick={() => { setDraft(''); setCurrentIdx(currentIdx + 1) }} className="bg-purple-500/20 hover:bg-purple-500/30 text-purple-300 rounded-2xl gap-2">Next <ArrowRight className="w-4 h-4" /></Button>
        ) : (
          <Button onClick={complete} disabled={completing || answered === 0} className="bg-emerald-500 hover:bg-emerald-600 rounded-2xl gap-2 h-10">
            {completing ? <><Loader2 className="w-4 h-4 animate-spin" /> Scoring…</> : <><Award className="w-4 h-4" /> Complete & See Readiness</>}
          </Button>
        )}
      </div>
    </div>
  )
}

function EvalCard({ evaluation: e }) {
  return (
    <div className="mt-3 p-4 rounded-2xl bg-background/40 border border-border/40 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <ProgressRing value={e.overall_score} label="Score" size={72} />
          <div>
            <Badge className={cn('mb-1', e.verdict === 'excellent' ? 'bg-emerald-500 text-white' : e.verdict === 'strong' ? 'bg-emerald-500/20 text-emerald-300' : e.verdict === 'needs_improvement' ? 'bg-amber-500/20 text-amber-300' : 'bg-red-500/20 text-red-300')}>{e.verdict}</Badge>
            <div className="text-xs text-muted-foreground max-w-md">{e.follow_up_question ? `Follow-up: ${e.follow_up_question}` : ''}</div>
          </div>
        </div>
      </div>
      {e.star_breakdown && (
        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">STAR breakdown</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {Object.entries(e.star_breakdown).map(([k, v]) => (
              <div key={k} className="p-2 rounded-xl bg-white/5">
                <div className="text-[10px] uppercase text-muted-foreground">{k}</div>
                <div className="text-sm font-semibold">{v.score}%</div>
                <div className="text-[10px] text-muted-foreground leading-tight">{v.comment}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      {e.strengths?.length ? (
        <div>
          <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1">Strengths</div>
          <ul className="text-xs list-disc pl-4 space-y-0.5">{e.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      ) : null}
      {e.improvements?.length ? (
        <div>
          <div className="text-[10px] uppercase tracking-wider text-amber-400 mb-1">Improvements</div>
          <ul className="text-xs list-disc pl-4 space-y-0.5">{e.improvements.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      ) : null}
      {e.improved_answer_outline && (
        <div className="p-2 rounded-xl bg-purple-500/10 border border-purple-500/25">
          <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-1">Upgraded answer outline</div>
          <div className="text-xs whitespace-pre-wrap">{e.improved_answer_outline}</div>
        </div>
      )}
      <div className="flex justify-end pt-2 border-t border-border/30">
        <AIFeedbackWidget feature="interview_evaluation" compact />
      </div>
    </div>
  )
}

function FinalReport({ report, restart }) {
  return (
    <GlassCard strong className="p-6">
      <div className="grid md:grid-cols-[auto_1fr] gap-6 items-center mb-6">
        <ProgressRing value={report.readiness_score} label="Readiness" size={160} />
        <div>
          <Badge className="bg-purple-500 text-white border-0 mb-2 uppercase text-[10px]">{report.readiness_tier}</Badge>
          <h2 className="text-xl font-semibold mb-1">Interview Readiness Score</h2>
          <p className="text-sm text-muted-foreground">{report.verdict}</p>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-3 mb-4">
        <GlassCard className="p-4">
          <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-2">Top Strengths</div>
          <ul className="text-sm list-disc pl-5 space-y-1">{(report.top_strengths || []).map((s, i) => <li key={i}>{s}</li>)}</ul>
        </GlassCard>
        <GlassCard className="p-4">
          <div className="text-[10px] uppercase tracking-wider text-amber-400 mb-2">Top Gaps</div>
          <ul className="text-sm list-disc pl-5 space-y-1">{(report.top_gaps || []).map((s, i) => <li key={i}>{s}</li>)}</ul>
        </GlassCard>
      </div>

      <div className="mb-4">
        <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-2">Coaching Plan</div>
        <div className="space-y-2">
          {(report.coaching_plan || []).map((c, i) => (
            <div key={i} className="p-3 rounded-2xl bg-background/40 border border-border/40">
              <div className="flex items-center gap-2 mb-1"><Target className="w-3.5 h-3.5 text-purple-400" /><div className="text-sm font-semibold">{c.area}</div></div>
              <div className="text-xs text-muted-foreground mb-1">{c.why}</div>
              <div className="text-xs">→ {c.action}</div>
              {c.resource_hint && <div className="text-[10px] text-purple-400 mt-1">Resource: {c.resource_hint}</div>}
            </div>
          ))}
        </div>
      </div>

      {report.next_session_recommendation && (
        <GlassCard className="p-4 mb-4">
          <div className="text-[10px] uppercase tracking-wider text-sky-400 mb-1">Recommended next session</div>
          <div className="text-sm">
            <span className="font-semibold capitalize">{report.next_session_recommendation.type}</span> · <span className="text-muted-foreground">{report.next_session_recommendation.difficulty}</span>
          </div>
          <div className="text-xs text-muted-foreground mt-1">Focus: {(report.next_session_recommendation.focus_areas || []).join(', ')}</div>
        </GlassCard>
      )}

      {report.confidence_booster && (
        <div className="text-sm italic text-purple-300 border-l-2 border-purple-500 pl-3 mb-4">"{report.confidence_booster}"</div>
      )}

      <Button onClick={restart} className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 h-11 px-6"><RotateCcw className="w-4 h-4" /> Start another session</Button>

      <div className="flex justify-end mt-3 pt-3 border-t border-border/30">
        <AIFeedbackWidget feature="interview_readiness" refId={report.session_id} />
      </div>
    </GlassCard>
  )
}
