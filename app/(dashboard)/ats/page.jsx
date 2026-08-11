'use client'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Progress } from '@/components/ui/progress'
import { Badge } from '@/components/ui/badge'
import { Target, AlertTriangle, CheckCircle2, Download, Sparkles, Loader2, Lightbulb, FileText, TrendingUp, Eye } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'

export default function AtsPage() {
  const searchParams = useSearchParams()
  const requestedReportId = searchParams?.get('report') || null
  const [loadingResume, setLoadingResume] = useState(true)
  const [resume, setResume] = useState(null)
  const [jd, setJd] = useState('')
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState(null)

  useEffect(() => { (async () => {
    const r = await fetch('/api/resume/list'); const d = await r.json()
    setResume(d.items?.[0] || null); setLoadingResume(false)
    // Prefer the specific report requested via `?report=<id>` (from notifications),
    // else fall back to the latest saved ATS report.
    if (requestedReportId) {
      const rr = await fetch(`/api/ats/${requestedReportId}`)
      if (rr.ok) { setReport(await rr.json()); return }
      // requested report not found (deleted, older account, wrong user) —
      // show a friendly notice and fall through to the latest report.
      toast.message('That ATS report is no longer available. Showing your latest report instead.')
    }
    const ar = await fetch('/api/ats/list'); const ad = await ar.json()
    if (ar.ok && ad.items?.length) setReport(ad.items[0])
  })() }, [requestedReportId])

  const runAnalysis = async () => {
    if (!resume) return
    setRunning(true)
    try {
      const r = await fetch('/api/ats/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, jobDescription: jd }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Failed')
      setReport(d); toast.success('Deep ATS analysis complete')
    } catch (e) { toast.error(e.message) } finally { setRunning(false) }
  }

  const downloadPdf = () => { if (report) window.open(`/api/ats/${report.id}/pdf`, '_blank') }

  if (loadingResume) return <LoadingSkeleton count={4} height="h-32" />
  if (!resume) return <EmptyState icon={Target} title="No resume yet" description="Upload a resume in Resume Intelligence first — then run a deep ATS analysis here." action={<Link href="/resume"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><Sparkles className="w-4 h-4" /> Upload Resume</Button></Link>} />

  const s = report?.scores || {}
  const cats = [
    ['formatting', 'Formatting'], ['keyword_match', 'Keyword Match'], ['grammar', 'Grammar'], ['readability', 'Readability'],
    ['section_completeness', 'Section Completeness'], ['achievements', 'Achievements'], ['action_verbs', 'Action Verbs'],
    ['keyword_density', 'Keyword Density'], ['recruiter_readability', 'Recruiter Readability'], ['industry_match', 'Industry Match'],
    ['experience_relevance', 'Experience Relevance'],
  ]
  const priColor = { high: 'bg-red-500/15 text-red-300 border-red-500/30', medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30', low: 'bg-blue-500/15 text-blue-300 border-blue-500/30' }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">ATS Intelligence Engine</div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Beat any ATS <span className="gradient-text">confidently</span></h1>
          <p className="text-muted-foreground mt-1">Rule-based + AI reasoning + semantic understanding + recruiter perspective — all in one report.</p>
        </div>
        {report && <Button onClick={downloadPdf} className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><Download className="w-4 h-4" /> Download PDF</Button>}
      </div>

      <GlassCard strong className="p-6">
        <div className="grid md:grid-cols-[1fr_auto] gap-4 items-start">
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">Job Description (optional — for tailored scoring)</label>
            <Textarea value={jd} onChange={e => setJd(e.target.value)} placeholder="Paste the JD here for a deep tailored analysis…" className="bg-secondary/60 border-border/60 rounded-2xl min-h-[100px]" />
            <div className="text-xs text-muted-foreground mt-2">Analyzing: <span className="font-medium text-foreground">{resume.file_name}</span> · target: {resume.job_title || 'General'}</div>
          </div>
          <Button onClick={runAnalysis} disabled={running} className="h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 min-w-[200px] purple-glow">
            {running ? <><Loader2 className="w-4 h-4 animate-spin" /> Analyzing…</> : <><Sparkles className="w-4 h-4" /> Run Deep Analysis</>}
          </Button>
        </div>
      </GlassCard>

      {report && (
        <>
          <div className="grid lg:grid-cols-3 gap-4">
            <GlassCard strong className="p-6 flex items-center gap-6">
              <ProgressRing value={report.overall_ats_score ?? 0} label="Overall" size={170} />
              <div className="flex-1">
                <div className="text-[10px] uppercase tracking-wider text-purple-400 mb-2">Executive Summary</div>
                <p className="text-sm leading-relaxed">{report.executive_summary}</p>
              </div>
            </GlassCard>
            <GlassCard className="p-6 lg:col-span-2">
              <div className="flex items-center gap-2 mb-4"><Eye className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">Recruiter Perspective</h3></div>
              <p className="text-sm leading-relaxed text-muted-foreground">{report.recruiter_perspective}</p>
            </GlassCard>
          </div>

          <GlassCard className="p-6">
            <h3 className="font-semibold mb-4">Score Breakdown (11 metrics)</h3>
            <div className="grid md:grid-cols-2 gap-4">
              {cats.map(([k, label]) => (
                <div key={k}>
                  <div className="flex items-center justify-between text-sm mb-1.5"><span>{label}</span><span className="font-medium">{s[k] ?? 0}/100</span></div>
                  <Progress value={s[k] ?? 0} className="h-1.5" />
                </div>
              ))}
            </div>
          </GlassCard>

          <div className="grid lg:grid-cols-2 gap-5">
            <GlassCard className="p-6"><div className="flex items-center gap-2 mb-3"><CheckCircle2 className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold">Strengths</h3></div><ul className="space-y-2">{(report.strengths || []).map((s, i) => <li key={i} className="text-sm flex gap-2"><span className="text-emerald-400">•</span>{s}</li>)}</ul></GlassCard>
            <GlassCard className="p-6"><div className="flex items-center gap-2 mb-3"><AlertTriangle className="w-4 h-4 text-amber-400" /><h3 className="font-semibold">Weaknesses & Risks</h3></div><ul className="space-y-2">{[...(report.weaknesses || []), ...(report.career_risks || [])].map((s, i) => <li key={i} className="text-sm flex gap-2"><span className="text-amber-400">•</span>{s}</li>)}</ul></GlassCard>
          </div>

          <div className="grid lg:grid-cols-2 gap-5">
            <GlassCard className="p-6"><h3 className="font-semibold mb-3">Matched Keywords</h3><div className="flex flex-wrap gap-2">{(report.matched_keywords || []).map((k, i) => <Badge key={i} className="bg-emerald-500/12 text-emerald-300 border-emerald-500/30 rounded-lg">{k}</Badge>)}</div></GlassCard>
            <GlassCard className="p-6"><h3 className="font-semibold mb-3">Missing Keywords</h3><div className="flex flex-wrap gap-2">{(report.missing_keywords || []).map((k, i) => <Badge key={i} className="bg-red-500/10 text-red-300 border-red-500/30 rounded-lg">{k}</Badge>)}</div></GlassCard>
          </div>

          {['missing_skills', 'missing_technologies', 'missing_tools', 'missing_certifications'].map(key => {
            const items = report[key] || []
            if (!items.length) return null
            const title = { missing_skills: 'Missing Skills', missing_technologies: 'Missing Technologies', missing_tools: 'Missing Tools', missing_certifications: 'Missing Certifications' }[key]
            return (
              <GlassCard key={key} className="p-6">
                <div className="flex items-center gap-2 mb-3"><TrendingUp className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">{title}</h3></div>
                <div className="grid md:grid-cols-2 gap-3">
                  {items.map((s, i) => (
                    <div key={i} className="p-3 rounded-2xl bg-white/[0.03] border border-white/5">
                      <div className="flex items-center gap-2 mb-1"><Badge className={priColor[s.impact] || priColor.medium}>{s.impact}</Badge><span className="font-medium text-sm">{s.item}</span></div>
                      <div className="text-xs text-muted-foreground">{s.why_matters}</div>
                    </div>
                  ))}
                </div>
              </GlassCard>
            )
          })}

          <GlassCard strong className="p-6">
            <div className="flex items-center gap-2 mb-4"><Lightbulb className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">Immediate Improvements</h3></div>
            <div className="space-y-3">
              {(report.immediate_improvements || []).map((imp, i) => (
                <div key={i} className="p-4 rounded-2xl bg-white/[0.03] border border-white/5">
                  <div className="flex items-center gap-2 mb-2"><Badge className={priColor[imp.priority] || priColor.medium}>{imp.priority}</Badge><h4 className="font-medium text-sm">{imp.title}</h4>{imp.section && <span className="text-[10px] text-muted-foreground">· {imp.section}</span>}</div>
                  <div className="grid md:grid-cols-3 gap-3 text-xs">
                    <div><div className="text-purple-400 uppercase tracking-wider mb-1">Why matters</div><div className="text-muted-foreground">{imp.why_matters}</div></div>
                    <div><div className="text-purple-400 uppercase tracking-wider mb-1">Impact</div><div className="text-muted-foreground">{imp.impact}</div></div>
                    <div><div className="text-purple-400 uppercase tracking-wider mb-1">How to fix</div><div className="text-muted-foreground">{imp.how_to_improve}</div></div>
                  </div>
                  {imp.example_rewrite && <div className="mt-3 p-3 rounded-xl bg-emerald-500/8 border border-emerald-500/25"><div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1">Suggested rewrite</div><div className="text-sm">{imp.example_rewrite}</div></div>}
                </div>
              ))}
            </div>
          </GlassCard>

          {(report.long_term_improvements || []).length > 0 && (
            <GlassCard className="p-6">
              <h3 className="font-semibold mb-3">Long-term Improvements</h3>
              <div className="space-y-2">{report.long_term_improvements.map((imp, i) => (
                <div key={i} className="p-3 rounded-2xl bg-white/[0.03] border border-white/5"><div className="flex items-center gap-2 mb-1"><Badge className={priColor[imp.priority] || priColor.medium}>{imp.priority}</Badge><span className="font-medium text-sm">{imp.title}</span></div><div className="text-xs text-muted-foreground">{imp.why_matters} — <span className="opacity-70">{imp.how_to_improve}</span></div></div>
              ))}</div>
            </GlassCard>
          )}
        </>
      )}
    </div>
  )
}
