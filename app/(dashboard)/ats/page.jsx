'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Badge } from '@/components/ui/badge'
import { Target, AlertTriangle, CheckCircle2, Download, Sparkles, FileText } from 'lucide-react'
import Link from 'next/link'

export default function AtsPage() {
  const [loading, setLoading] = useState(true)
  const [resume, setResume] = useState(null)

  useEffect(() => { (async () => {
    const r = await fetch('/api/resume/list'); const d = await r.json()
    if (r.ok) setResume(d.items?.[0] || null)
    setLoading(false)
  })() }, [])

  if (loading) return <LoadingSkeleton count={4} height="h-32" />
  if (!resume) return <EmptyState icon={Target} title="No resume analyzed yet" description="Upload a resume first to see your ATS score, keyword coverage, and formatting breakdown." action={<Link href="/resume"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><Sparkles className="w-4 h-4" /> Analyze Resume</Button></Link>} />

  const a = resume.analysis || {}; const sb = a.score_breakdown || {}
  const cats = [
    { k: 'keyword_match', label: 'Keyword Match' },
    { k: 'formatting', label: 'Formatting' },
    { k: 'impact_quantification', label: 'Impact' },
    { k: 'skills_relevance', label: 'Skills Relevance' },
    { k: 'experience_relevance', label: 'Experience Relevance' },
  ]

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">ATS Intelligence</div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Beat any ATS <span className="gradient-text">confidently</span></h1>
          <p className="text-muted-foreground mt-1">Deep scan of your latest resume against ATS standards — keyword match, formatting, section quality.</p>
        </div>
        <Button onClick={() => window.print()} variant="outline" className="rounded-2xl gap-2"><Download className="w-4 h-4" /> Export Report</Button>
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <GlassCard strong className="p-6 flex items-center gap-6">
          <ProgressRing value={a.ats_score ?? 0} label="ATS Score" size={160} />
          <div>
            <div className="text-sm font-semibold mb-1">{resume.file_name}</div>
            <div className="text-xs text-muted-foreground mb-2">{resume.job_title || 'General'}</div>
            <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30">Latest analysis</Badge>
          </div>
        </GlassCard>
        <GlassCard className="p-6 flex items-center justify-center"><ProgressRing value={a.resume_health_score ?? 0} label="Health" size={130} stroke={9} /></GlassCard>
        <GlassCard className="p-6 flex items-center justify-center"><ProgressRing value={a.job_match_score ?? 0} label="Job Match" size={130} stroke={9} /></GlassCard>
      </div>

      <GlassCard className="p-6">
        <h3 className="font-semibold mb-4">Score Breakdown</h3>
        <div className="space-y-4">
          {cats.map(c => (
            <div key={c.k}>
              <div className="flex items-center justify-between text-sm mb-1.5">
                <span>{c.label}</span>
                <span className="font-medium">{sb[c.k] ?? 0}/100</span>
              </div>
              <Progress value={sb[c.k] ?? 0} className="h-2" />
            </div>
          ))}
        </div>
      </GlassCard>

      <div className="grid lg:grid-cols-2 gap-5">
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><CheckCircle2 className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold">Matched Keywords</h3></div>
          <div className="flex flex-wrap gap-2">{(a.matched_keywords || []).map((k, i) => <Badge key={i} className="bg-emerald-500/12 text-emerald-300 border-emerald-500/30 rounded-lg">{k}</Badge>)}</div>
        </GlassCard>
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 mb-4"><AlertTriangle className="w-4 h-4 text-red-400" /><h3 className="font-semibold">Missing Keywords — add these</h3></div>
          <div className="flex flex-wrap gap-2">{(a.missing_keywords || []).map((k, i) => <Badge key={i} className="bg-red-500/10 text-red-300 border-red-500/30 rounded-lg">{k}</Badge>)}</div>
        </GlassCard>
      </div>

      <GlassCard strong className="p-6">
        <h3 className="font-semibold mb-4">Optimization Suggestions</h3>
        <div className="space-y-3">
          {(a.ai_suggestions || []).map((s, i) => (
            <div key={i} className="p-4 rounded-2xl bg-white/[0.03] border border-white/5">
              <div className="flex items-center gap-2 mb-1.5"><Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{s.priority}</Badge><h4 className="font-medium text-sm">{s.title}</h4></div>
              <p className="text-sm text-muted-foreground">{s.detail}</p>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  )
}
