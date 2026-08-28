'use client'
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Sparkles, Loader2, Target, Shield, MessageSquare, Compass, TrendingUp, GraduationCap, Users, Award, Info } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { AIFeedbackWidget } from '@/packages/ui/feedback/AIFeedbackWidget'
import { renderText } from '@/packages/utils/renderText'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'

const META = {
  resume_quality:      { icon: Target,        label: 'Resume Quality',      color: 'text-purple-400' },
  ats_readiness:       { icon: Shield,        label: 'ATS Readiness',       color: 'text-sky-400' },
  interview_readiness: { icon: MessageSquare, label: 'Interview Readiness', color: 'text-emerald-400' },
  market_fit:          { icon: Compass,       label: 'Market Fit',          color: 'text-amber-400' },
  skill_readiness:     { icon: GraduationCap, label: 'Skill Readiness',     color: 'text-pink-400' },
  career_growth:       { icon: TrendingUp,    label: 'Career Growth',       color: 'text-indigo-400' },
  leadership:          { icon: Award,         label: 'Leadership',          color: 'text-yellow-400' },
  recruiter_appeal:    { icon: Users,         label: 'Recruiter Appeal',    color: 'text-rose-400' },
}

function SubScoreTile({ k, data }) {
  const meta = META[k]; if (!meta || !data) return null
  const Icon = meta.icon
  const conf = data.confidence ?? 0
  return (
    <TooltipProvider><Tooltip><TooltipTrigger asChild>
      <div className="glass rounded-2xl p-3 cursor-help">
        <div className="flex items-center gap-2 mb-1"><Icon className={cn('w-3.5 h-3.5', meta.color)} /><span className="text-[11px] text-muted-foreground">{meta.label}</span></div>
        <div className="text-xl font-semibold">{data.value}%</div>
        <div className="h-1 rounded-full bg-white/5 overflow-hidden mt-1.5"><div className="h-full gradient-purple" style={{ width: `${data.value}%` }} /></div>
      </div>
    </TooltipTrigger><TooltipContent className="max-w-xs text-xs">
      <div className="font-semibold mb-1">{meta.label} — {data.value}%</div>
      <div className="mb-2">{renderText(data.reasoning)}</div>
      {data.top_factors?.length ? <><div className="font-semibold text-[10px] uppercase text-muted-foreground mb-1">Top factors</div><ul className="list-disc pl-4 space-y-0.5">{data.top_factors.map((f, i) => <li key={i}>{renderText(f)}</li>)}</ul></> : null}
      <div className="text-[10px] text-muted-foreground mt-2">Confidence: {Math.round(conf * 100)}%</div>
    </TooltipContent></Tooltip></TooltipProvider>
  )
}

export function CareerIntelligenceCard() {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState(null)
  const [targetRole, setTargetRole] = useState('')
  const [jd, setJd] = useState('')

  const run = async () => {
    setRunning(true)
    try {
      const r = await fetch('/api/intelligence/career-score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetRole, jobDescription: jd }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setResult(d); toast.success('Career Intelligence updated')
    } catch (e) { toast.error(e.message) } finally { setRunning(false) }
  }

  return (
    <GlassCard strong className="p-6 led-ring">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-2xl gradient-purple grid place-items-center soft-glow"><Sparkles className="w-4 h-4 text-white" /></div>
          <div>
            <h3 className="font-semibold">Career Intelligence Score</h3>
            <p className="text-[11px] text-muted-foreground">We analysed your full career graph — not just your resume</p>
          </div>
        </div>
        <Badge className="bg-purple-500/12 text-purple-300 border-purple-500/30 gap-1"><Sparkles className="w-3 h-3" /> Flagship</Badge>
      </div>

      <div className="grid md:grid-cols-[1fr_auto] gap-3 mb-4">
        <div className="grid md:grid-cols-2 gap-3">
          <Input value={targetRole} onChange={e => setTargetRole(e.target.value)} placeholder="Target role (optional)" className="h-10 bg-secondary/60 border-border/60 rounded-2xl" />
          <Textarea value={jd} onChange={e => setJd(e.target.value)} placeholder="Job description (optional)" className="bg-secondary/60 border-border/60 rounded-2xl min-h-[40px]" rows={1} />
        </div>
        <Button onClick={run} disabled={running} className="h-10 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-5 purple-glow">
          {running ? <><Loader2 className="w-4 h-4 animate-spin" /> Analysing…</> : <><Sparkles className="w-4 h-4" /> Compute</>}
        </Button>
      </div>

      {result && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <div className="grid md:grid-cols-[auto_1fr] gap-6 items-center p-5 rounded-3xl bg-gradient-to-br from-purple-500/15 to-transparent border border-purple-500/25">
            <ProgressRing value={result.overall_score ?? 0} label="Overall" size={140} />
            <div>
              <Badge className="bg-purple-500 text-white border-0 mb-2">{renderText(result.tag_line)}</Badge>
              <div className="text-lg font-medium mb-1">{renderText(result.one_line_verdict)}</div>
              <div className="text-xs text-muted-foreground flex items-center gap-1"><Info className="w-3 h-3" /> {renderText(result._meta?.disclaimer)}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {Object.entries(result.sub_scores || {}).map(([k, v]) => <SubScoreTile key={k} k={k} data={v} />)}
          </div>

          <div className="glass rounded-2xl p-4">
            <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-1 flex items-center gap-1"><Sparkles className="w-3 h-3" /> Biggest Lever</div>
            <div className="text-sm">{renderText(result.biggest_lever)}</div>
          </div>

          <div className="text-[11px] text-muted-foreground italic">Based on {result._meta?.graph_summary?.resumes || 0} resume(s), {result._meta?.graph_summary?.applications || 0} application(s), {result._meta?.graph_summary?.saved || 0} saved job(s) · {result._meta?.provider}/{result._meta?.model}</div>

          <div className="flex justify-end pt-2 border-t border-border/30">
            <AIFeedbackWidget feature="career_intelligence_score" refId={result?._meta?.generated_at} />
          </div>
        </motion.div>
      )}
    </GlassCard>
  )
}
