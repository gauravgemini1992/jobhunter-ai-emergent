'use client'
import { motion } from 'framer-motion'
import { useState } from 'react'
import { toast } from 'sonner'
import { Award, AlertTriangle, ChevronRight, Target, TrendingUp, Lightbulb, Sparkles, X, CheckCircle2, Briefcase, Wand2, Loader2 } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { SuccessProbabilityCard } from '@/packages/ui/intelligence/SuccessProbabilityCard'
import { CareerIntelligenceCard } from '@/packages/ui/intelligence/CareerIntelligenceCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'

const PRI = { high: 'bg-red-500/15 text-red-300 border-red-500/30', medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30', low: 'bg-blue-500/15 text-blue-300 border-blue-500/30' }

export function AnalysisResults({ resume, onReset }) {
  const a = resume?.analysis || {}
  const sb = a.score_breakdown || {}

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 mb-2">Analysis complete</Badge>
          <h2 className="text-2xl font-semibold tracking-tight">{a.candidate_name || 'Your Resume'} — {a.current_title || resume?.job_title || 'Analysis'}</h2>
          {a.summary && <p className="text-sm text-muted-foreground mt-1 max-w-2xl">{a.summary}</p>}
        </div>
        {onReset && <Button variant="outline" onClick={onReset} className="rounded-2xl border-border/60">Analyze another</Button>}
      </div>

      {/* Flagship: Career Intelligence Score (unified graph analysis) */}
      <CareerIntelligenceCard />

      <div className="grid lg:grid-cols-4 gap-4">
        <GlassCard strong className="lg:col-span-2 p-5 md:p-6 flex flex-col md:flex-row items-center gap-5 md:gap-6">
          <ProgressRing value={a.ats_score ?? 0} label="ATS Score" sublabel="out of 100" size={170} />
          <div className="flex-1 min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-2 flex items-center gap-1.5"><Sparkles className="w-3 h-3" /> AI Daily Brief</div>
            <p className="text-sm leading-relaxed">{a.daily_brief}</p>
          </div>
        </GlassCard>
        <GlassCard className="p-5 md:p-6 flex flex-col items-center justify-center gap-3 text-center">
          <ProgressRing value={a.job_match_score ?? 0} label="Job Match" size={120} stroke={9} />
          <div className="text-[11px] text-muted-foreground leading-snug max-w-[180px]">{(a.job_match_score ?? 0) >= 75 ? 'Strong fit for this role' : (a.job_match_score ?? 0) >= 55 ? 'Moderate fit — a few keywords away' : 'Needs tailoring for this role'}</div>
        </GlassCard>
        <GlassCard className="p-5 md:p-6 flex flex-col items-center justify-center gap-3 text-center">
          <ProgressRing value={a.resume_health_score ?? 0} label="Health" size={120} stroke={9} />
          <div className="text-[11px] text-muted-foreground leading-snug max-w-[180px]">{(a.resume_health_score ?? 0) >= 75 ? 'Clean, complete, recruiter-ready' : (a.resume_health_score ?? 0) >= 55 ? 'Solid — a few gaps worth closing' : 'Missing sections and signals'}</div>
        </GlassCard>
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { k: 'keyword_match', label: 'Keyword Match' },
          { k: 'formatting', label: 'Formatting' },
          { k: 'impact_quantification', label: 'Impact' },
          { k: 'skills_relevance', label: 'Skills Fit' },
          { k: 'experience_relevance', label: 'Experience' },
        ].map(item => (
          <GlassCard key={item.k} className="p-5">
            <div className="text-xs text-muted-foreground mb-2">{item.label}</div>
            <div className="text-2xl font-semibold mb-2">{sb[item.k] ?? 0}<span className="text-sm text-muted-foreground">/100</span></div>
            <Progress value={sb[item.k] ?? 0} className="h-1.5" />
          </GlassCard>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><Award className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold">Top Strengths</h3></div>
          <ul className="space-y-3">{(a.top_strengths || []).map((s, i) => <li key={i} className="flex items-start gap-2 text-sm"><CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" /><span>{s}</span></li>)}</ul>
        </GlassCard>
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><AlertTriangle className="w-4 h-4 text-amber-400" /><h3 className="font-semibold">Critical Issues</h3></div>
          <ul className="space-y-3">{(a.critical_issues || []).map((s, i) => <li key={i} className="flex items-start gap-2 text-sm"><ChevronRight className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" /><span>{s}</span></li>)}</ul>
        </GlassCard>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><Target className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold">Matched Keywords</h3></div>
          <div className="flex flex-wrap gap-2">{(a.matched_keywords || []).slice(0, 40).map((k, i) => <Badge key={i} className="bg-emerald-500/12 text-emerald-300 border-emerald-500/30 rounded-lg">{k}</Badge>)}</div>
        </GlassCard>
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><AlertTriangle className="w-4 h-4 text-red-400" /><h3 className="font-semibold">Missing Keywords</h3></div>
          <div className="flex flex-wrap gap-2">{(a.missing_keywords || []).slice(0, 40).map((k, i) => <Badge key={i} className="bg-red-500/10 text-red-300 border-red-500/30 rounded-lg">{k}</Badge>)}</div>
        </GlassCard>
      </div>

      {(a.missing_skills || []).length > 0 && (
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><TrendingUp className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">Skill Gap</h3></div>
          <div className="grid md:grid-cols-2 gap-3">
            {a.missing_skills.map((s, i) => (
              <div key={i} className="flex items-start gap-3 p-3 rounded-2xl bg-white/[0.03] border border-white/5">
                <Badge className={`shrink-0 ${PRI[s.importance] || PRI.medium}`}>{s.importance}</Badge>
                <div><div className="font-medium text-sm">{s.skill}</div><div className="text-xs text-muted-foreground mt-0.5">{s.why}</div></div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      <GlassCard strong className="p-6">
        <div className="flex items-center gap-2 mb-4"><Lightbulb className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">AI-Powered Suggestions</h3></div>
        <div className="space-y-3">
          {(a.ai_suggestions || []).map((s, i) => (
            <div key={i} className="p-4 rounded-2xl bg-white/[0.03] border border-white/5">
              <div className="flex items-center gap-3 mb-1.5">
                <Badge className={PRI[s.priority] || PRI.medium}>{s.priority}</Badge>
                <h4 className="font-medium">{s.title}</h4>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">{s.detail}</p>
            </div>
          ))}
        </div>
      </GlassCard>

      {(a.rewrite_examples || []).length > 0 && <RewriteExamples resumeId={resume.id} examples={a.rewrite_examples} />}

      {(a.recommended_roles || []).length > 0 && (
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><Briefcase className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">Recommended Roles</h3></div>
          <div className="grid md:grid-cols-3 gap-3">
            {a.recommended_roles.map((r, i) => (
              <div key={i} className="p-4 rounded-2xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center justify-between mb-2"><div className="font-medium text-sm">{r.title}</div><Badge className="bg-purple-500/20 text-purple-300 border-purple-500/30">{r.fit}%</Badge></div>
                <Progress value={r.fit} className="h-1.5 mb-2" />
                <div className="text-xs text-muted-foreground">{r.reason}</div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}
    </motion.div>
  )
}

function RewriteExamples({ resumeId, examples }) {
  const [items, setItems] = useState(examples.map(e => ({ ...e, aiImproved: null, loading: false })))

  const regenerate = async (idx) => {
    setItems(prev => prev.map((it, i) => i === idx ? { ...it, loading: true } : it))
    try {
      const res = await fetch(`/api/resume/${resumeId}/rewrite`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ original: items[idx].original }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Rewrite failed')
      setItems(prev => prev.map((it, i) => i === idx ? { ...it, aiImproved: data.improved, aiReason: data.why, loading: false } : it))
    } catch (e) {
      toast.error(e.message)
      setItems(prev => prev.map((it, i) => i === idx ? { ...it, loading: false } : it))
    }
  }

  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast.success('Copied') } catch { toast.error('Copy failed') } }

  return (
    <GlassCard className="p-6">
      <div className="flex items-center gap-2 mb-4"><Wand2 className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">AI Rewrite Examples</h3></div>
      <div className="space-y-4">
        {items.map((r, i) => (
          <div key={i} className="grid md:grid-cols-2 gap-3">
            <div className="p-4 rounded-2xl bg-red-500/5 border border-red-500/20">
              <div className="text-[10px] uppercase tracking-wider text-red-400 mb-1.5 flex items-center gap-1"><X className="w-3 h-3" /> Before {r.section && `— ${r.section}`}</div>
              <div className="text-sm text-muted-foreground">{r.original}</div>
            </div>
            <div className="p-4 rounded-2xl bg-emerald-500/5 border border-emerald-500/20 relative">
              <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1.5 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> After</div>
              <div className="text-sm">{r.aiImproved || r.improved}</div>
              {r.aiReason && <div className="text-[11px] text-muted-foreground mt-2 italic">Why: {r.aiReason}</div>}
              <div className="flex items-center gap-2 mt-3">
                <Button size="sm" variant="ghost" onClick={() => copy(r.aiImproved || r.improved)} className="h-7 text-xs">Copy</Button>
                <Button size="sm" variant="ghost" onClick={() => regenerate(i)} disabled={r.loading} className="h-7 text-xs gap-1">
                  {r.loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />} AI Regenerate
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </GlassCard>
  )
}
