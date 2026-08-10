'use client'
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Compass, Loader2, Target, Award, GraduationCap, Building2, TrendingUp, AlertTriangle, Sparkles, MapPin, IndianRupee, RefreshCw, ChevronRight } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'

const DIFF_STYLE = { reach: 'bg-red-500/15 text-red-300 border-red-500/25', match: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25', safety: 'bg-blue-500/15 text-blue-300 border-blue-500/25' }

export default function RoadmapPage() {
  const [loading, setLoading] = useState(true)
  const [roadmap, setRoadmap] = useState(null)
  const [targetRole, setTargetRole] = useState('')
  const [targetSalary, setTargetSalary] = useState('')
  const [generating, setGenerating] = useState(false)

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch('/api/roadmap/latest')
        const d = await r.json()
        if (!d.empty) setRoadmap(d)
      } finally { setLoading(false) }
    })()
  }, [])

  const generate = async (regenerate = false) => {
    setGenerating(true)
    try {
      const r = await fetch('/api/roadmap/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetRole: targetRole || undefined, targetSalaryLpa: targetSalary || undefined, regenerate })
      })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setRoadmap(d)
      toast.success(d.cached ? 'Loaded cached roadmap (regenerate to refresh)' : 'Career Roadmap generated')
    } catch (e) { toast.error(e.message) } finally { setGenerating(false) }
  }

  if (loading) return <div className="flex items-center justify-center py-24 text-muted-foreground"><Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading your Career Roadmap…</div>

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl gradient-purple grid place-items-center soft-glow"><Compass className="w-5 h-5 text-white" /></div>
            Career Roadmap
          </h1>
          <p className="text-muted-foreground mt-1">Your AI-generated 90-day, 6-month, and 12-month plan — always in sync with your Career Profile.</p>
        </div>
      </div>

      {!roadmap ? (
        <GlassCard strong className="p-8">
          <div className="max-w-2xl">
            <h2 className="text-xl font-semibold mb-2">Generate your personalized roadmap</h2>
            <p className="text-sm text-muted-foreground mb-5">We'll design a stepwise plan from your resume, skills, and target role — with specific companies, certifications, and salary milestones.</p>
            <div className="grid md:grid-cols-2 gap-3 mb-4">
              <Input placeholder="Target role (optional — defaults to your resume)" value={targetRole} onChange={e => setTargetRole(e.target.value)} className="h-11 rounded-2xl bg-secondary/60 border-border/60" />
              <Input placeholder="Target salary in LPA (optional)" value={targetSalary} onChange={e => setTargetSalary(e.target.value)} className="h-11 rounded-2xl bg-secondary/60 border-border/60" />
            </div>
            <Button onClick={() => generate(false)} disabled={generating} className="bg-purple-500 hover:bg-purple-600 rounded-2xl h-11 px-6 gap-2 purple-glow">
              {generating ? <><Loader2 className="w-4 h-4 animate-spin" /> Designing your plan…</> : <><Sparkles className="w-4 h-4" /> Generate Roadmap</>}
            </Button>
          </div>
        </GlassCard>
      ) : (
        <RoadmapView roadmap={roadmap} onRegenerate={() => generate(true)} generating={generating} targetRole={targetRole} setTargetRole={setTargetRole} targetSalary={targetSalary} setTargetSalary={setTargetSalary} />
      )}
    </div>
  )
}

function RoadmapView({ roadmap, onRegenerate, generating, targetRole, setTargetRole, targetSalary, setTargetSalary }) {
  return (
    <>
      <GlassCard strong className="p-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex-1 min-w-[240px]">
            <Badge className="bg-purple-500 text-white border-0 mb-2">Roadmap · {roadmap.target?.role}</Badge>
            <p className="text-sm text-muted-foreground">{roadmap.summary}</p>
            <div className="flex items-center gap-3 mt-3 flex-wrap text-xs">
              {roadmap.target?.salary_range_lpa && <div className="flex items-center gap-1"><IndianRupee className="w-3.5 h-3.5 text-emerald-400" /> {roadmap.target.salary_range_lpa} LPA</div>}
              {roadmap.target?.geography && <div className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5 text-sky-400" /> {roadmap.target.geography}</div>}
              {roadmap.cached && <Badge variant="outline" className="text-[10px]">Cached · Regenerate for fresh</Badge>}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Input placeholder="Change target role" value={targetRole} onChange={e => setTargetRole(e.target.value)} className="h-9 rounded-xl bg-secondary/60 border-border/60 text-xs w-56" />
            <Input placeholder="Target salary LPA" value={targetSalary} onChange={e => setTargetSalary(e.target.value)} className="h-9 rounded-xl bg-secondary/60 border-border/60 text-xs w-56" />
            <Button onClick={onRegenerate} disabled={generating} size="sm" className="bg-purple-500/20 text-purple-300 hover:bg-purple-500/30 rounded-xl gap-2">
              {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Regenerate
            </Button>
          </div>
        </div>
      </GlassCard>

      <Tabs defaultValue="90d" className="w-full">
        <TabsList className="grid grid-cols-3 rounded-2xl bg-secondary/60 h-11">
          <TabsTrigger value="90d" className="rounded-xl">90-Day Sprint</TabsTrigger>
          <TabsTrigger value="6m" className="rounded-xl">6-Month Plan</TabsTrigger>
          <TabsTrigger value="12m" className="rounded-xl">12-Month Vision</TabsTrigger>
        </TabsList>

        <TabsContent value="90d" className="mt-4"><PhaseView phase={roadmap.phase_90_day} unitLabel="Week" unitKey="week" /></TabsContent>
        <TabsContent value="6m"  className="mt-4"><PhaseView phase={roadmap.phase_6_month} unitLabel="Month" unitKey="month" showSalary /></TabsContent>
        <TabsContent value="12m" className="mt-4"><PhaseView phase={roadmap.phase_12_month} unitLabel="Quarter" unitKey="quarter" showSalary showDesignation /></TabsContent>
      </Tabs>

      {roadmap.application_strategy && (
        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-3"><Target className="w-4 h-4 text-purple-400" /><h3 className="font-semibold text-sm">Application Strategy</h3></div>
          <div className="grid md:grid-cols-3 gap-3 text-sm">
            <div className="p-3 rounded-xl bg-background/40"><div className="text-[10px] uppercase text-muted-foreground">Weekly target</div><div className="text-lg font-semibold">{roadmap.application_strategy.weekly_target_applications} apps</div></div>
            <div className="p-3 rounded-xl bg-background/40"><div className="text-[10px] uppercase text-muted-foreground">Tier split</div><div className="text-sm">{roadmap.application_strategy.tier_split}</div></div>
            <div className="p-3 rounded-xl bg-background/40"><div className="text-[10px] uppercase text-muted-foreground">Channels</div><div className="text-xs">{(roadmap.application_strategy.recommended_channels || []).join(' · ')}</div></div>
          </div>
        </GlassCard>
      )}

      {(roadmap.risks_and_mitigations || []).length > 0 && (
        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-3"><AlertTriangle className="w-4 h-4 text-amber-400" /><h3 className="font-semibold text-sm">Risks & Mitigations</h3></div>
          <div className="space-y-2">
            {roadmap.risks_and_mitigations.map((r, i) => (
              <div key={i} className="p-3 rounded-2xl bg-background/40 border border-border/40">
                <div className="text-sm font-semibold">⚠ {r.risk}</div>
                <div className="text-xs text-muted-foreground mt-1">→ {r.mitigation}</div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {roadmap.personalized_note && (
        <div className="text-sm italic text-purple-300 border-l-2 border-purple-500 pl-3">"{roadmap.personalized_note}"</div>
      )}
    </>
  )
}

function PhaseView({ phase, unitLabel, unitKey, showSalary, showDesignation }) {
  if (!phase) return null
  return (
    <div className="space-y-4">
      <GlassCard strong className="p-5">
        <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-1">North Star</div>
        <div className="text-lg font-semibold">{phase.north_star}</div>
        {showSalary && phase.salary_progression && <div className="mt-2 text-xs text-emerald-400">Expected: {phase.salary_progression}</div>}
        {showDesignation && phase.expected_designation && <div className="mt-1 text-xs text-purple-300">Expected role: {phase.expected_designation}</div>}
      </GlassCard>

      <GlassCard className="p-5">
        <div className="flex items-center gap-2 mb-3"><Target className="w-4 h-4 text-purple-400" /><h3 className="font-semibold text-sm">Milestones</h3></div>
        <div className="space-y-3">
          {(phase.milestones || []).map((m, i) => (
            <div key={i} className="grid grid-cols-[auto_1fr] gap-4 relative">
              <div className="w-16 shrink-0"><Badge className="bg-purple-500/15 text-purple-300 border-purple-500/25">{unitLabel} {m[unitKey]}</Badge></div>
              <div className="pb-3 border-b border-border/30 last:border-0 last:pb-0">
                <div className="text-sm font-semibold">{m.title}</div>
                <div className="text-xs text-muted-foreground mb-2">{m.why}</div>
                <ul className="text-xs list-disc pl-4 space-y-0.5">{(m.action_items || []).map((a, j) => <li key={j}>{a}</li>)}</ul>
                {m.success_criteria && <div className="text-[11px] text-emerald-400 mt-2">✓ {m.success_criteria}</div>}
              </div>
            </div>
          ))}
        </div>
      </GlassCard>

      <div className="grid md:grid-cols-3 gap-4">
        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-3"><Building2 className="w-4 h-4 text-sky-400" /><h3 className="font-semibold text-sm">Target Companies</h3></div>
          <div className="space-y-2">
            {(phase.target_companies || []).map((c, i) => (
              <div key={i} className="p-2.5 rounded-xl bg-background/40 border border-border/30">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold truncate">{c.company}</div>
                  <Badge className={cn('text-[10px] shrink-0', DIFF_STYLE[c.difficulty] || DIFF_STYLE.match)}>{c.difficulty}</Badge>
                </div>
                <div className="text-[11px] text-muted-foreground">{c.role_variant}</div>
                <div className="text-[11px] mt-1 text-muted-foreground">{c.why_fit}</div>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-3"><TrendingUp className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold text-sm">Skills to Build</h3></div>
          <div className="space-y-2">
            {(phase.skills_to_build || []).map((s, i) => (
              <div key={i} className="p-2.5 rounded-xl bg-background/40 border border-border/30">
                <div className="text-sm font-semibold">{s.skill}</div>
                <div className="text-[11px] text-muted-foreground">{s.how}</div>
                <div className="flex items-center gap-2 mt-1">
                  {s.resource && <Badge variant="outline" className="text-[10px]">{s.resource}</Badge>}
                  {s.time_estimate && <span className="text-[10px] text-muted-foreground">{s.time_estimate}</span>}
                </div>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-3"><Award className="w-4 h-4 text-amber-400" /><h3 className="font-semibold text-sm">Certifications</h3></div>
          <div className="space-y-2">
            {(phase.certifications || []).map((c, i) => (
              <div key={i} className="p-2.5 rounded-xl bg-background/40 border border-border/30">
                <div className="text-sm font-semibold">{c.name}</div>
                <div className="text-[11px] text-muted-foreground">{c.provider}</div>
                <div className="text-[11px] mt-1">{c.why}</div>
                <div className="flex items-center gap-2 mt-1 text-[10px] text-muted-foreground">
                  {c.time_estimate && <span>{c.time_estimate}</span>}
                  {c.cost && <span>· {c.cost}</span>}
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>
  )
}
