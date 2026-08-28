'use client'
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Sparkles, Loader2, TrendingUp, Target, Trophy, Zap, BarChart3, Info } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'

const PRED_META = {
  resume_strength:       { icon: Target,     label: 'Resume Strength',       color: 'text-purple-400',   bg: 'from-purple-500/20' },
  ats_probability:       { icon: BarChart3,  label: 'ATS Probability',       color: 'text-sky-400',      bg: 'from-sky-500/20' },
  interview_probability: { icon: Zap,        label: 'Interview Probability', color: 'text-emerald-400',  bg: 'from-emerald-500/20' },
  offer_probability:     { icon: Trophy,     label: 'Offer Probability',     color: 'text-amber-400',    bg: 'from-amber-500/20' },
  skill_readiness:       { icon: TrendingUp, label: 'Skill Readiness',       color: 'text-pink-400',     bg: 'from-pink-500/20' },
}

function PredictionCard({ meta, data }) {
  const conf = data?.confidence ?? 0
  const confLabel = conf >= 0.7 ? 'High confidence' : conf >= 0.4 ? 'Medium confidence' : 'Low confidence'
  const confColor = conf >= 0.7 ? 'text-emerald-400' : conf >= 0.4 ? 'text-amber-400' : 'text-red-400'
  const Icon = meta.icon
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={cn('glass rounded-3xl p-5 relative overflow-hidden bg-gradient-to-br to-transparent', meta.bg)}>
      <div className="absolute -top-8 -right-8 w-32 h-32 rounded-full bg-white/5 blur-2xl" />
      <div className="relative">
        <div className="flex items-center justify-between mb-2">
          <div className={cn('w-9 h-9 rounded-xl grid place-items-center bg-white/5', meta.color)}><Icon className="w-4 h-4" /></div>
          <TooltipProvider><Tooltip><TooltipTrigger asChild><button><Info className="w-3.5 h-3.5 text-muted-foreground" /></button></TooltipTrigger><TooltipContent className="max-w-xs text-xs"><div className="font-semibold mb-1">Why this score</div><div>{data?.reasoning}</div>{data?.top_factors?.length ? <><div className="font-semibold mt-2 mb-1">Top factors</div><ul className="list-disc pl-4 space-y-0.5">{data.top_factors.map((f, i) => <li key={i}>{f}</li>)}</ul></> : null}</TooltipContent></Tooltip></TooltipProvider>
        </div>
        <div className="text-xs text-muted-foreground">{meta.label}</div>
        <div className="text-3xl font-semibold tracking-tight mt-1 flex items-baseline gap-2"><span>{data?.value ?? 0}%</span></div>
        <div className={cn('text-[10px] uppercase tracking-wider mt-1', confColor)}>{confLabel} · {Math.round((conf) * 100)}%</div>
      </div>
    </motion.div>
  )
}

export function SuccessProbabilityCard({ resumeId }) {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState(null)
  const [targetRole, setTargetRole] = useState('')
  const [jd, setJd] = useState('')

  const run = async () => {
    if (!resumeId) return
    setRunning(true); setResult(null)
    try {
      const r = await fetch('/api/intelligence/success-probability', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId, targetRole, jobDescription: jd }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setResult(d); toast.success('Success Probability computed')
    } catch (e) { toast.error(e.message) } finally { setRunning(false) }
  }

  const preds = result?.predictions || {}
  const marketColor = { high: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30', low: 'bg-red-500/15 text-red-300 border-red-500/30' }[result?.market_competitiveness || 'medium']

  return (
    <GlassCard strong className="p-6">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl gradient-purple grid place-items-center soft-glow"><Sparkles className="w-4 h-4 text-white" /></div>
          <div>
            <h3 className="font-semibold">Career Success Probability</h3>
            <p className="text-[11px] text-muted-foreground">Flagship: 5 probabilistic predictions with confidence + reasoning</p>
          </div>
        </div>
        <Badge className="bg-purple-500/12 text-purple-300 border-purple-500/30 gap-1"><Sparkles className="w-3 h-3" /> New</Badge>
      </div>

      <div className="grid md:grid-cols-[1fr_auto] gap-3 mb-4">
        <div className="grid md:grid-cols-2 gap-3">
          <Input value={targetRole} onChange={e => setTargetRole(e.target.value)} placeholder="Target role (e.g. Senior PM)" className="h-10 bg-secondary/60 border-border/60 rounded-2xl" />
          <Textarea value={jd} onChange={e => setJd(e.target.value)} placeholder="Job description (optional)" className="bg-secondary/60 border-border/60 rounded-2xl min-h-[40px]" rows={1} />
        </div>
        <Button onClick={run} disabled={running || !resumeId} className="h-10 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-5 purple-glow">
          {running ? <><Loader2 className="w-4 h-4 animate-spin" /> Computing…</> : <><Sparkles className="w-4 h-4" /> Compute</>}
        </Button>
      </div>

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {Object.entries(PRED_META).map(([k, meta]) => <PredictionCard key={k} meta={meta} data={preds[k]} />)}
          </div>
          <div className="grid md:grid-cols-3 gap-3">
            <div className="glass rounded-2xl p-4">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Market Competitiveness</div>
              <Badge className={cn('capitalize', marketColor)}>{result.market_competitiveness}</Badge>
              <p className="text-xs text-muted-foreground mt-2">{result.market_reasoning}</p>
            </div>
            <div className="glass rounded-2xl p-4 md:col-span-2">
              <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-1 flex items-center gap-1"><Zap className="w-3 h-3" /> Biggest Lever</div>
              <div className="text-sm">{result.biggest_lever}</div>
            </div>
          </div>
          <div className="text-[11px] text-muted-foreground italic bg-white/[0.03] border border-white/5 rounded-2xl p-3">
            ⚠️ {result.disclaimer} · Model: {result._meta?.provider}/{result._meta?.model}
          </div>
        </div>
      )}
    </GlassCard>
  )
}
