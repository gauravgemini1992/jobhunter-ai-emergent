'use client'
// v3.1.4 — Resume Intelligence Workspace.
// Everything below consumes the existing backend payload shipped by v3.1.2 +
// v3.1.3. No calculations happen client-side; we only visualise and interact.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { ProgressRing } from '@/packages/ui/data-viz/ProgressRing'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Target, AlertTriangle, CheckCircle2, Download, Sparkles, Loader2, Lightbulb, FileText, TrendingUp, Eye, Zap, Flame, ChevronRight, Wand2, RotateCcw, XCircle, Info, ArrowUpRight, HelpCircle, Pencil, Layers, ShieldAlert, ShieldCheck } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { CareerIntelligenceStudio } from '@/packages/ui/studio/CareerIntelligenceStudio'
// ---------------- helpers ----------------
const scoreTone = (v) => v >= 80 ? 'text-emerald-400' : v >= 65 ? 'text-lime-400' : v >= 50 ? 'text-amber-400' : 'text-rose-400'
const priBg = { high: 'bg-red-500/15 text-red-300 border-red-500/30', critical: 'bg-red-500/25 text-red-200 border-red-500/40', medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30', low: 'bg-blue-500/15 text-blue-300 border-blue-500/30' }
const priIcon = { high: Flame, critical: Flame, medium: TrendingUp, low: Info }
const groupOrder = ['critical', 'high', 'medium', 'low']

// Phase 11 — Gap Intelligence tier metadata (services/resume/gap-intelligence.service.js's
// 6-tier evidence classification). Purely presentational; the tiers themselves are computed
// server-side and never re-derived here.
const GAP_TIERS = [
  { key: 'already_present', label: 'Already present', tone: 'text-emerald-400', badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', icon: ShieldCheck, blurb: 'Clearly on your resume — nothing to do.' },
  { key: 'present_but_weak', label: 'Present but weak', tone: 'text-lime-400', badge: 'bg-lime-500/15 text-lime-300 border-lime-500/30', icon: TrendingUp, blurb: 'Mentioned once — worth strengthening with a concrete example.' },
  { key: 'other_experience_evidence', label: 'Evidence elsewhere', tone: 'text-blue-300', badge: 'bg-blue-500/15 text-blue-300 border-blue-500/30', icon: Eye, blurb: 'Not named directly, but your resume shows related, real experience.' },
  { key: 'transferable', label: 'Transferable', tone: 'text-purple-300', badge: 'bg-purple-500/15 text-purple-300 border-purple-500/30', icon: Layers, blurb: 'Not named, but you have adjacent skills in the same category.' },
  { key: 'genuinely_missing', label: 'Genuinely missing', tone: 'text-amber-400', badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30', icon: AlertTriangle, blurb: 'No evidence on your resume — closing this honestly means gaining real experience.' },
  { key: 'would_fabricate', label: 'Do not claim this', tone: 'text-rose-400', badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30', icon: ShieldAlert, blurb: 'No honest way to phrase this without misrepresenting you. Nova will never suggest fabricating it.' },
]

function ScoreRing({ label, value, size = 96, sub }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <ProgressRing value={value || 0} size={size} strokeWidth={size < 90 ? 8 : 10} />
      <div className="text-xs text-muted-foreground text-center mt-1">{label}</div>
      {sub ? <div className="text-[10px] text-muted-foreground/70">{sub}</div> : null}
    </div>
  )
}

// Tiny SVG bar chart for the 14-score radar-style breakdown.
function ScoreBars({ scores }) {
  const rows = Object.entries(scores || {}).filter(([k]) => k !== 'overall')
  return (
    <div className="space-y-2">
      {rows.map(([code, v]) => (
        <div key={code} className="grid grid-cols-[140px_1fr_40px] items-center gap-3">
          <span className="text-xs text-muted-foreground truncate capitalize">{code.replace(/_/g, ' ')}</span>
          <div className="h-2 rounded bg-white/5 overflow-hidden">
            <div className={`h-full ${v >= 75 ? 'bg-emerald-500' : v >= 55 ? 'bg-amber-500' : 'bg-rose-500'}`} style={{ width: `${Math.max(3, v)}%` }} />
          </div>
          <span className={`text-xs font-medium tabular-nums ${scoreTone(v)}`}>{v}</span>
        </div>
      ))}
    </div>
  )
}

// ---------------- main page ----------------
export default function AtsWorkspacePage() {
  const searchParams = useSearchParams()
  const requestedReportId = searchParams?.get('report') || null
  const isOptimizeDeepLink = searchParams?.get('optimize') === '1'

  const [loadingResume, setLoadingResume] = useState(true)
  const [resume, setResume] = useState(null)
  const [jd, setJd] = useState('')
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState(null)

  // ROUND 6 — JOB → RESUME WORKFLOW: when the user arrives here via
  // "Optimize Resume for This Job" on the Jobs page, the JD (plus job
  // metadata) was handed off through sessionStorage rather than the URL, so
  // an arbitrarily long JD never has to be crammed into a query string. This
  // consumes it once, pre-fills the JD field, and auto-runs the same
  // /api/ats/analyze pipeline the manual "Run Deep ATS Analysis" button uses
  // — no separate/parallel analysis path.
  const [optimizeContext, setOptimizeContext] = useState(null)
  const autoRunTriggered = useRef(false)
  const [saveAppOpen, setSaveAppOpen] = useState(false)
  const [saveCompany, setSaveCompany] = useState('')
  const [saveRole, setSaveRole] = useState('')
  const [savingApp, setSavingApp] = useState(false)
  const [savedApplicationId, setSavedApplicationId] = useState(null)
  const [lastAnalysisError, setLastAnalysisError] = useState(null)

  useEffect(() => {
    if (!isOptimizeDeepLink) return
    try {
      const raw = sessionStorage.getItem('ncj:optimize-for-job')
      sessionStorage.removeItem('ncj:optimize-for-job')
      if (!raw) return
      const payload = JSON.parse(raw)
      setOptimizeContext(payload)
      if (payload.jobDescription) setJd(payload.jobDescription)
      setSaveCompany(payload.company || '')
      setSaveRole(payload.jobTitle || '')
    } catch { /* malformed/expired handoff — fall back to the normal manual flow */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Auto-run the analysis once the master resume has loaded, but only for the
  // deep-link handoff and only once — never re-trigger on a later manual
  // "Re-analyse" click, and never fire if the user already has a report open
  // (e.g. they navigated back).
  useEffect(() => {
    if (!optimizeContext || autoRunTriggered.current || loadingResume || !resume || report) return
    autoRunTriggered.current = true
    runAnalysis()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optimizeContext, loadingResume, resume, report])

  // Live-preview state — additive gains from accepted proposals (does NOT rerun the engine).
  const [gainAccrued, setGainAccrued] = useState(0)
  const [acceptedRecs, setAcceptedRecs] = useState({})

  // Modals
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewData, setPreviewData] = useState(null) // { rec, response, loading }
  const [appliedVersion, setAppliedVersion] = useState({}) // rec.title -> versionId

  // Phase 6: the "Edit" step of Preview/Accept/Edit/Reject — lets the user
  // modify the AI's proposed text before it's saved, instead of only being
  // able to accept it verbatim or reject it outright.
  const [editingPreview, setEditingPreview] = useState(false)
  const [editedText, setEditedText] = useState('')

  // Phase 11 — Gap Intelligence (Phase 6 debt, closed): the /resume/gap-intelligence
  // service has existed since Phase 6 but was never reachable from any page. It requires
  // a JD (unlike the resume-only ATS analysis above), so it gets its own JD field that
  // defaults to whatever JD the user already ran ATS analysis with.
  const [gapJd, setGapJd] = useState('')
  const [gapReport, setGapReport] = useState(null)
  const [gapLoading, setGapLoading] = useState(false)
  const [gapError, setGapError] = useState(null)

  useEffect(() => { (async () => {
    const r = await fetch('/api/resume/list'); const d = await r.json()
    setResume(d.items?.[0] || null); setLoadingResume(false)
    if (requestedReportId) {
      const rr = await fetch(`/api/ats/${requestedReportId}`)
      if (rr.ok) { setReport(await rr.json()); return }
      toast.message('That report is no longer available — showing your latest.')
    }
    // ROUND 6 FIX: found live while testing the optimize deep-link — this
    // used to always load the user's most recent ATS report here, which won
    // a race against the deep-link's auto-run (both fire on mount; this GET
    // has no LLM work and reliably resolves first). The old, unrelated
    // report would flash in under the "Optimizing for <job>" banner and, if
    // the auto-run then failed (observed: monthly quota exhausted, a 402),
    // silently stayed there — showing someone else's job's analysis as if
    // it were this one's, with no visible sign anything had failed. Skip
    // this entirely on the deep-link path; the auto-run's own report (or,
    // on failure, the ordinary "no report yet" empty state) is authoritative.
    if (isOptimizeDeepLink) return
    const ar = await fetch('/api/ats/list'); const ad = await ar.json()
    if (ar.ok && ad.items?.length) setReport(ad.items[0])
  })() }, [requestedReportId, isOptimizeDeepLink])

  // Prefill the Gap Intelligence JD field from whatever JD the ATS analysis used,
  // the first time one becomes available. Never overwrites a JD the user typed here.
  useEffect(() => { if (!gapJd && jd) setGapJd(jd) }, [jd]) // eslint-disable-line react-hooks/exhaustive-deps

  const runGapAnalysis = async () => {
    if (!resume || !gapJd.trim()) return
    setGapLoading(true); setGapError(null)
    try {
      const r = await fetch('/api/resume/gap-intelligence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, jobDescription: gapJd }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Gap analysis failed')
      setGapReport(d)
    } catch (e) {
      setGapError(e.message); toast.error(e.message)
    } finally { setGapLoading(false) }
  }

  const runAnalysis = async () => {
    if (!resume) return
    setRunning(true); setGainAccrued(0); setAcceptedRecs({}); setAppliedVersion({}); setLastAnalysisError(null)
    try {
      const r = await fetch('/api/ats/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, jobDescription: jd }) })
      const d = await r.json()
      // ROUND 6 FIX: found live while testing — a quota/plan-limit rejection
      // (HTTP 402) returns { message, code, plan, upgrade_url, ... }, not
      // { error }. This was reading only `d.error`, so every such rejection
      // surfaced as a bare, unhelpful "Failed" toast instead of telling the
      // user they'd hit their monthly limit (and where to upgrade).
      if (!r.ok) throw new Error(d.message || d.error || 'Failed')
      setReport(d); toast.success('Deep ATS analysis complete')
    } catch (e) { setLastAnalysisError(e.message); toast.error(e.message) } finally { setRunning(false) }
  }

  const downloadPdf  = async () => {
    if (!report) return
    try {
      const r = await fetch(`/api/ats/${report.id}/pdf`)
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const blob = await r.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = `ATS_Report_${report.id}.pdf`
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
    } catch (e) { toast.error('PDF export failed. Please try again.') }
  }
  const downloadDocx = async () => {
    if (!resume) return
    const r = await fetch('/api/resume/export/docx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resume_text: resume.resume_text }) })
    if (!r.ok) return toast.error('DOCX export failed')
    const blob = await r.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = 'resume.docx'; a.click(); URL.revokeObjectURL(url)
  }

  const openPreviewFor = async (rec) => {
    if (!resume || !report) return
    setPreviewOpen(true); setPreviewData({ rec, response: null, loading: true }); setEditingPreview(false); setEditedText('')
    try {
      const r = await fetch('/api/resume/rewrite/apply-recommendation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, recommendation: rec, atsReportId: report.id }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Rewrite failed')
      setPreviewData({ rec, response: d, loading: false })
    } catch (e) {
      toast.error(e.message); setPreviewOpen(false); setPreviewData(null)
    }
  }

  const acceptCurrentPreview = async () => {
    if (!previewData?.response?.version_id) return
    const versionId = previewData.response.version_id
    const r = await fetch(`/api/resume/versions/${versionId}/accept`, { method: 'POST' })
    if (!r.ok) return toast.error('Accept failed')
    const gain = previewData.response.ats_gain_estimate || previewData.rec.estimated_gain || 3
    setGainAccrued(g => g + gain)
    setAcceptedRecs(prev => ({ ...prev, [previewData.rec.title]: { versionId, gain, at: new Date().toISOString() } }))
    setAppliedVersion(prev => ({ ...prev, [previewData.rec.title]: versionId }))
    toast.success(`Fix accepted — projected +${gain} ATS points`)
    setPreviewOpen(false); setPreviewData(null); setEditingPreview(false); setEditedText('')
  }
  const rejectCurrentPreview = async () => {
    if (previewData?.response?.version_id) await fetch(`/api/resume/versions/${previewData.response.version_id}/reject`, { method: 'POST' }).catch(() => {})
    setPreviewOpen(false); setPreviewData(null); setEditingPreview(false); setEditedText('')
  }
  const startEditingPreview = () => {
    const current = previewData?.response?.improved || previewData?.response?.improved_section || previewData?.response?.improved_resume || ''
    setEditedText(current); setEditingPreview(true)
  }
  const saveEditedPreview = async () => {
    if (!previewData?.response?.version_id || !editedText.trim()) return
    const versionId = previewData.response.version_id
    const r = await fetch(`/api/resume/versions/${versionId}/edit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: editedText }) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) return toast.error(d.error || 'Save edit failed')
    const gain = previewData.response.ats_gain_estimate || previewData.rec.estimated_gain || 3
    setGainAccrued(g => g + gain)
    setAcceptedRecs(prev => ({ ...prev, [previewData.rec.title]: { versionId, gain, at: new Date().toISOString(), edited: true } }))
    setAppliedVersion(prev => ({ ...prev, [previewData.rec.title]: versionId }))
    toast.success('Your edited version was saved')
    setPreviewOpen(false); setPreviewData(null); setEditingPreview(false); setEditedText('')
  }

  if (loadingResume) return <LoadingSkeleton count={4} height="h-32" />
  if (!resume) return <EmptyState icon={Target} title="No resume yet" description="Upload a resume in Resume Intelligence first — then run a deep ATS analysis here." action={<Link href="/resume"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><Sparkles className="w-4 h-4" /> Upload Resume</Button></Link>} />

  const scores = report?.detailed_scores || {}
  const overall = Math.min(100, (report?.overall_ats_score || 0) + gainAccrued)
  const sections = report?.sections || {}
  const ki = report?.keyword_intelligence || {}
  const si = report?.skill_intelligence || {}
  const ri = report?.recruiter_insights || {}
  const meta = report?.metadata || {}
  const fixesRaw = report?.priority_fixes || report?.immediate_improvements || []
  const fixes = fixesRaw.map(f => ({ ...f, priority: f.priority || 'medium', estimated_gain: f.estimated_gain ?? 4 }))
  const grouped = groupOrder.map(g => ({ group: g, items: fixes.filter(f => (f.priority || 'medium') === g) }))

  return (
    <Room tone="ats">
      <RoomHeader
        chapterN="03"
        chapterTitle="ATS Intelligence"
        title="Your resume,"
        emphasis="under the ATS microscope."
        narrator={resume?.file_name ? `${resume.file_name} · ${report ? `engine ${report.engine_version || 'v3'} · score ${overall}` : 'awaiting deep analysis'}` : 'Everything the recruiter\u2019s scanner sees. Fix any gap in one click.'}
        tone="gold"
        actions={report ? (
          <div className="flex flex-wrap gap-2">
            {optimizeContext && (
              <Button size="sm" onClick={() => setSaveAppOpen(true)} disabled={!!savedApplicationId} className="rounded-full h-9 gap-1.5 bg-emerald-500 hover:bg-emerald-600 text-white">
                {savedApplicationId ? <CheckCircle2 className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                {savedApplicationId ? 'Saved to Applications' : 'Save to Applications'}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={downloadPdf} className="rounded-full h-9 gap-1.5 border-white/10 hover:border-primary/40"><Download className="w-3.5 h-3.5" /> PDF</Button>
            <Button size="sm" variant="outline" onClick={downloadDocx} className="rounded-full h-9 gap-1.5 border-white/10 hover:border-primary/40"><Download className="w-3.5 h-3.5" /> DOCX</Button>
            <Button size="sm" onClick={runAnalysis} disabled={running} className="rounded-full h-9 gap-1.5 bg-gradient-to-r from-primary to-secondary text-black">
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Re-analyse
            </Button>
          </div>
        ) : null}
      />
      <div data-nova-tour="ats-primary" className="space-y-6 pb-16">

      {/* ROUND 6 — JOB → RESUME WORKFLOW banner: only shown when we arrived via
          "Optimize Resume for This Job" from the Jobs page. */}
      {optimizeContext && (
        <GlassCard className={`p-4 flex items-center gap-3 ${lastAnalysisError && !running && !report ? 'border-rose-500/30 bg-rose-500/5' : 'border-purple-500/30 bg-purple-500/5'}`}>
          <Sparkles className="w-4 h-4 text-purple-400 shrink-0" />
          <div className="text-sm">
            Optimizing your master resume for <span className="font-semibold">{optimizeContext.jobTitle || 'this role'}</span>
            {optimizeContext.company ? <> at <span className="font-semibold">{optimizeContext.company}</span></> : null}
            {running ? ' — running the deep ATS analysis against this job’s description…'
              : report ? ' — analysis below. Nothing on your master resume changes until you accept a recommendation.'
              : lastAnalysisError ? <> — the analysis didn’t run: <span className="text-rose-300">{lastAnalysisError}</span>{lastAnalysisError.toLowerCase().includes('quota') ? <> · <Link href="/pricing" className="underline">view plans</Link></> : null}. Your JD is still in the box below — retry once resolved.</>
              : ''}
          </div>
          {savedApplicationId && (
            <Link href="/applications" className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 shrink-0 whitespace-nowrap">View on Applications board →</Link>
          )}
        </GlassCard>
      )}

      {/* --------- Analyze form (shown until we have a report) --------- */}
      {!report && (
        <GlassCard className="p-6">
          <div className="flex items-center gap-2 text-muted-foreground text-sm mb-2"><Lightbulb className="w-4 h-4" /> Paste the job description you're targeting for the most accurate analysis (optional).</div>
          <Textarea rows={6} placeholder="Paste target JD (or leave empty for resume-only analysis)" value={jd} onChange={e => setJd(e.target.value)} className="mb-3" />
          <Button onClick={runAnalysis} disabled={running} className="rounded-xl bg-purple-500 hover:bg-purple-600 gap-2">
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} Run Deep ATS Analysis
          </Button>
        </GlassCard>
      )}

      {/* ROUND 6 — "Save it against that job/application" step of the JOB →
          RESUME workflow. Creates a real application record (or reuses one
          if already saved this session) and links this resume + ATS report
          to it via the existing applicationsService.link() backend — the
          same linkage the Applications page now displays. */}
      <Dialog open={saveAppOpen} onOpenChange={setSaveAppOpen}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader><DialogTitle>Save this analysis to Applications</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <div>
              <label className="text-xs text-muted-foreground">Company</label>
              <input value={saveCompany} onChange={e => setSaveCompany(e.target.value)} className="w-full mt-1 h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm" />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Role</label>
              <input value={saveRole} onChange={e => setSaveRole(e.target.value)} className="w-full mt-1 h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm" />
            </div>
            <p className="text-xs text-muted-foreground">This will save an application with the current resume ({resume?.file_name || 'your resume'}) and ATS report (score {overall}) linked to it — shown on your Applications board as "Applied with: {resume?.file_name || 'this resume'}", JD Match and ATS score.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveAppOpen(false)}>Cancel</Button>
            <Button
              disabled={savingApp || !saveCompany.trim() || !saveRole.trim()}
              onClick={async () => {
                setSavingApp(true)
                try {
                  const createRes = await fetch('/api/applications', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      company: saveCompany.trim(), role: saveRole.trim(), status: 'wishlist',
                      url: optimizeContext?.url || null, source: optimizeContext?.source || 'jobs_search',
                      job_description: jd || null,
                    }),
                  })
                  const app = await createRes.json()
                  if (!createRes.ok || !app?.id) throw new Error(app?.error || 'Could not create application')
                  const linkRes = await fetch(`/api/applications/${app.id}/link`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ resumeId: resume.id, atsReportId: report?.id || null }),
                  })
                  if (!linkRes.ok) { const d = await linkRes.json().catch(() => ({})); throw new Error(d?.error || 'Saved the application, but linking the resume/ATS report failed') }
                  setSavedApplicationId(app.id)
                  toast.success('Saved — view it on your Applications board')
                  setSaveAppOpen(false)
                } catch (e) { toast.error(e.message) } finally { setSavingApp(false) }
              }}
              className="bg-purple-500 hover:bg-purple-600"
            >
              {savingApp ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Save & Link'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
          {/* -------- Left rail: primary scores -------- */}
          <div className="space-y-4">
            <GlassCard className="p-4 space-y-3">
              <div className="flex flex-col items-center py-2">
                <ProgressRing value={overall} size={140} label="ATS Score" sublabel={overall >= 82 ? 'Excellent' : overall >= 65 ? 'Good' : overall >= 45 ? 'Fair' : 'Needs work'} />
                {gainAccrued > 0 && <div className="text-[11px] text-emerald-400 mt-2">+{gainAccrued} projected</div>}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <ScoreRing label="Recruiter" value={scores.recruiter_readiness || 0} size={80} />
                <ScoreRing label="Skill" value={scores.skill_match || 0} size={80} />
                <ScoreRing label="Keyword" value={scores.keyword_match || 0} size={80} />
                <ScoreRing label="Experience" value={scores.experience_match || 0} size={80} />
              </div>
            </GlassCard>
            <GlassCard className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Hiring confidence</span><Badge variant="outline">{ri.hiring_confidence || '—'}</Badge></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Interview readiness</span><Badge variant="outline">{ri.interview_readiness || '—'}</Badge></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Analysis duration</span><span className="tabular-nums">{Math.round(meta.elapsed_ms || 0)}ms</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">LLM used</span><span>{meta.llm_used ? 'Yes' : 'No'}</span></div>
              <div className="flex items-center justify-between"><span className="text-muted-foreground">JD provided</span><span>{meta.jd_provided ? 'Yes' : 'No'}</span></div>
            </GlassCard>
          </div>

          {/* -------- Tabs -------- */}
          <Tabs defaultValue="overview" className="w-full">
            <TabsList className="mb-4 flex flex-wrap justify-start gap-1">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="fixes">Priority Fixes {fixes.length ? <Badge className="ml-2 h-5" variant="secondary">{fixes.length}</Badge> : null}</TabsTrigger>
              <TabsTrigger value="sections">Sections</TabsTrigger>
              <TabsTrigger value="keywords">Keywords</TabsTrigger>
              <TabsTrigger value="skills">Skills</TabsTrigger>
              <TabsTrigger value="gap-intel">Gap Intelligence {gapReport ? <Badge className="ml-2 h-5" variant="secondary">{gapReport.gaps?.length || 0}</Badge> : null}</TabsTrigger>
              <TabsTrigger value="recruiter">Recruiter</TabsTrigger>
            </TabsList>

            {/* Overview */}
            <TabsContent value="overview" className="space-y-4">
              <GlassCard className="p-5">
                <div className="flex items-center gap-2 mb-3"><TrendingUp className="w-4 h-4" /> <h3 className="font-medium">All 14 Scores</h3></div>
                <ScoreBars scores={scores} />
              </GlassCard>
              {ri.recruiter_summary && (
                <GlassCard className="p-5 space-y-2">
                  <div className="flex items-center gap-2"><Wand2 className="w-4 h-4" /> <h3 className="font-medium">Recruiter Summary</h3></div>
                  <p className="text-sm text-muted-foreground">{ri.recruiter_summary}</p>
                  {report.executive_summary && <><div className="text-xs uppercase tracking-wider text-muted-foreground mt-3">Executive Summary</div><p className="text-sm">{report.executive_summary}</p></>}
                </GlassCard>
              )}
            </TabsContent>

            {/* Priority fixes */}
            <TabsContent value="fixes" className="space-y-4">
              {grouped.filter(g => g.items.length).map(({ group, items }) => (
                <GlassCard key={group} className="p-5">
                  <div className="flex items-center gap-2 mb-3">
                    <Badge className={priBg[group]}>{group.toUpperCase()}</Badge>
                    <span className="text-sm text-muted-foreground">{items.length} recommendation{items.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className="space-y-3">
                    {items.map((rec, i) => {
                      const applied = !!appliedVersion[rec.title]
                      const Icon = priIcon[rec.priority] || Info
                      return (
                        <div key={i} className={`rounded-xl border ${applied ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-white/5 bg-white/2'} p-4`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <Icon className="w-4 h-4 text-muted-foreground" />
                                <h4 className="font-medium truncate">{rec.title}</h4>
                                {applied && <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[10px]">Accepted</Badge>}
                              </div>
                              <p className="text-sm text-muted-foreground mt-1">{rec.reason || rec.why_matters}</p>
                              {rec.fix || rec.how_to_improve ? <p className="text-xs text-muted-foreground/70 mt-2">💡 {rec.fix || rec.how_to_improve}</p> : null}
                              <div className="flex flex-wrap gap-2 mt-3 text-[10px]">
                                {rec.impact && <Badge variant="outline">Impact: {rec.impact}</Badge>}
                                {rec.difficulty && <Badge variant="outline">Difficulty: {rec.difficulty}</Badge>}
                                {rec.estimated_gain != null && <Badge variant="outline" className="text-emerald-300">+{rec.estimated_gain} pts</Badge>}
                                {rec.source && <Badge variant="outline" className="text-muted-foreground">from {rec.source.replace(/_/g, ' ')}</Badge>}
                              </div>
                            </div>
                            <div className="flex flex-col gap-2 shrink-0">
                              <Button size="sm" variant="outline" onClick={() => openPreviewFor(rec)} disabled={applied} className="rounded-lg gap-1"><Eye className="w-3.5 h-3.5" /> Preview</Button>
                              <Button size="sm" onClick={() => openPreviewFor(rec)} disabled={applied} className="rounded-lg bg-purple-500 hover:bg-purple-600 gap-1"><Zap className="w-3.5 h-3.5" /> Fix</Button>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </GlassCard>
              ))}
              {!fixes.length && <GlassCard className="p-6 text-center text-muted-foreground text-sm">No priority fixes — nice work.</GlassCard>}
            </TabsContent>

            {/* Sections */}
            <TabsContent value="sections" className="space-y-3">
              {Object.entries(sections).map(([code, sec]) => (
                <GlassCard key={code} className="p-5">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-3">
                      <div className={`text-2xl font-bold ${scoreTone(sec.score)}`}>{sec.score}</div>
                      <div>
                        <div className="font-medium capitalize">{sec.name || code}</div>
                        <Progress value={sec.score} className="w-40 h-1.5 mt-1" />
                      </div>
                    </div>
                    {sec.recommendations?.length ? <Button size="sm" variant="outline" onClick={() => openPreviewFor({ title: `Rewrite ${sec.name || code} section`, section: code, reason: sec.recommendations[0].reason, priority: sec.recommendations[0].priority || 'medium', estimated_gain: 8 })} className="rounded-lg gap-1"><Wand2 className="w-3.5 h-3.5" /> Rewrite Section</Button> : null}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3 text-xs">
                    <div>
                      <div className="text-emerald-400 flex items-center gap-1 mb-1"><CheckCircle2 className="w-3 h-3" /> Strengths</div>
                      {sec.strengths?.length ? sec.strengths.map((s, i) => <div key={i} className="text-muted-foreground">• {s}</div>) : <div className="text-muted-foreground/60">—</div>}
                    </div>
                    <div>
                      <div className="text-amber-400 flex items-center gap-1 mb-1"><AlertTriangle className="w-3 h-3" /> Weaknesses</div>
                      {sec.weaknesses?.length ? sec.weaknesses.map((s, i) => <div key={i} className="text-muted-foreground">• {s}</div>) : <div className="text-muted-foreground/60">—</div>}
                    </div>
                    <div>
                      <div className="text-rose-400 flex items-center gap-1 mb-1"><XCircle className="w-3 h-3" /> Missing</div>
                      {sec.missing?.length ? sec.missing.map((s, i) => <div key={i} className="text-muted-foreground">• {s}</div>) : <div className="text-muted-foreground/60">—</div>}
                    </div>
                  </div>
                </GlassCard>
              ))}
              {!Object.keys(sections).length && <GlassCard className="p-6 text-center text-muted-foreground text-sm">Older report — re-run analysis to see per-section breakdown.</GlassCard>}
            </TabsContent>

            {/* Keywords */}
            <TabsContent value="keywords" className="space-y-4">
              <GlassCard className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-medium">Coverage</h3>
                  <Badge variant="outline">{ki.coverage_pct || 0}% coverage · {ki.placement_pct || 0}% placement</Badge>
                </div>
                <Progress value={ki.coverage_pct || 0} className="h-2" />
              </GlassCard>
              <GlassCard className="p-5">
                <h3 className="font-medium mb-2 text-emerald-400 flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> Matched keywords <Badge variant="secondary" className="ml-1">{ki.matched?.length || 0}</Badge></h3>
                <div className="flex flex-wrap gap-2">
                  {(ki.matched || []).slice(0, 40).map((k, i) => <KeywordChip key={i} keyword={k} kind="matched" resume={resume} />)}
                  {!ki.matched?.length && <span className="text-xs text-muted-foreground">None</span>}
                </div>
              </GlassCard>
              <GlassCard className="p-5">
                <h3 className="font-medium mb-2 text-rose-400 flex items-center gap-2"><XCircle className="w-4 h-4" /> Missing keywords <Badge variant="secondary" className="ml-1">{ki.missing?.length || 0}</Badge></h3>
                <div className="flex flex-wrap gap-2">
                  {(ki.missing || []).slice(0, 40).map((k, i) => <KeywordChip key={i} keyword={k} kind="missing" resume={resume} />)}
                  {!ki.missing?.length && <span className="text-xs text-muted-foreground">None</span>}
                </div>
              </GlassCard>
              {ki.overused?.length ? (
                <GlassCard className="p-5">
                  <h3 className="font-medium mb-2 text-amber-400 flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Overused</h3>
                  <div className="flex flex-wrap gap-2">
                    {ki.overused.map((o, i) => <Badge key={i} variant="outline" className="text-amber-300 border-amber-500/30">{o.term} · {o.count}×</Badge>)}
                  </div>
                </GlassCard>
              ) : null}
            </TabsContent>

            {/* Skills */}
            <TabsContent value="skills" className="space-y-4">
              <GlassCard className="p-5">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-medium">Skill Match</h3>
                  <Badge variant="outline">{si.match_pct || 0}% match</Badge>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <SkillList title="Matched" tone="text-emerald-400" items={si.matched || []} />
                  <SkillList title="Critical Missing" tone="text-rose-400" items={si.critical_missing || []} />
                  <SkillList title="Transferable" tone="text-blue-300" items={si.transferable || []} />
                  <SkillList title="Emerging" tone="text-purple-300" items={si.emerging || []} />
                </div>
                {si.recommended?.length ? (
                  <div className="mt-4">
                    <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Learning priority</div>
                    <div className="flex flex-wrap gap-2">
                      {si.recommended.slice(0, 8).map((s, i) => <Badge key={i} className="bg-purple-500/15 text-purple-300 border-purple-500/30">{s}</Badge>)}
                    </div>
                  </div>
                ) : null}
              </GlassCard>
            </TabsContent>

            {/* Gap Intelligence — Phase 11: connects the Phase 6 gap-intelligence service, */}
            {/* which was built but never reachable from any page until now. */}
            <TabsContent value="gap-intel" className="space-y-4">
              <GlassCard className="p-5 space-y-3">
                <div className="flex items-center gap-2 text-muted-foreground text-sm"><Layers className="w-4 h-4" /> Evidence-based skill gap analysis against a target job description — six tiers, from &ldquo;already present&rdquo; to &ldquo;do not claim this.&rdquo;</div>
                <Textarea rows={5} placeholder="Paste the target job description to run 6-tier gap analysis" value={gapJd} onChange={e => setGapJd(e.target.value)} />
                <Button onClick={runGapAnalysis} disabled={gapLoading || !gapJd.trim()} className="rounded-xl bg-purple-500 hover:bg-purple-600 gap-2">
                  {gapLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} {gapReport ? 'Re-run Gap Analysis' : 'Run Gap Analysis'}
                </Button>
                {gapError && <div className="text-xs text-rose-400">{gapError}</div>}
              </GlassCard>

              {gapReport && (
                <>
                  <GlassCard className="p-5">
                    <div className="flex flex-wrap gap-2">
                      {GAP_TIERS.map(t => (
                        <Badge key={t.key} className={t.badge}>{t.label}: {gapReport.summary?.[t.key] || 0}</Badge>
                      ))}
                    </div>
                    <div className="text-xs text-muted-foreground mt-2">{gapReport.total_jd_skills || 0} skills detected in the job description · analysed {gapReport.generated_at ? new Date(gapReport.generated_at).toLocaleString() : ''}</div>
                  </GlassCard>

                  {GAP_TIERS.map(t => {
                    const items = gapReport.by_tier?.[t.key] || []
                    if (!items.length) return null
                    const Icon = t.icon
                    return (
                      <GlassCard key={t.key} className="p-5">
                        <div className="flex items-center gap-2 mb-1">
                          <Icon className={`w-4 h-4 ${t.tone}`} />
                          <h3 className={`font-medium ${t.tone}`}>{t.label}</h3>
                          <Badge variant="outline">{items.length}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground mb-3">{t.blurb}</p>
                        <div className="space-y-2">
                          {items.map((g, i) => (
                            <div key={i} className="rounded-xl border border-white/5 bg-white/2 p-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-sm">{g.skill}</span>
                                {(t.key === 'genuinely_missing' || t.key === 'transferable') && (
                                  <Link href="/roadmap"><Button size="sm" variant="outline" className="rounded-lg h-7 text-xs gap-1">View learning plan <ArrowUpRight className="w-3 h-3" /></Button></Link>
                                )}
                                {(t.key === 'present_but_weak' || t.key === 'other_experience_evidence') && (
                                  <Link href="/resume"><Button size="sm" variant="outline" className="rounded-lg h-7 text-xs gap-1">Strengthen in Resume <ArrowUpRight className="w-3 h-3" /></Button></Link>
                                )}
                              </div>
                              {g.evidence?.length ? <p className="text-xs text-muted-foreground mt-1">{g.evidence[0]}</p> : null}
                              {g.coaching_note ? <p className="text-xs text-muted-foreground/70 mt-1">💡 {g.coaching_note}</p> : null}
                            </div>
                          ))}
                        </div>
                      </GlassCard>
                    )
                  })}
                </>
              )}
            </TabsContent>

            {/* Recruiter */}
            <TabsContent value="recruiter" className="space-y-4">
              <GlassCard className="p-5 space-y-3">
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div><div className="text-muted-foreground uppercase tracking-wider">Hiring confidence</div><div className="text-xl font-medium mt-1">{ri.hiring_confidence || '—'}</div></div>
                  <div><div className="text-muted-foreground uppercase tracking-wider">Interview readiness</div><div className="text-xl font-medium mt-1">{ri.interview_readiness || '—'}</div></div>
                  <div><div className="text-muted-foreground uppercase tracking-wider">Recruiter score</div><div className="text-xl font-medium mt-1">{scores.recruiter_readiness || 0}</div></div>
                </div>
                {ri.recruiter_recommendation && <div className="rounded-xl border border-white/5 bg-white/2 p-3 text-sm">{ri.recruiter_recommendation}</div>}
              </GlassCard>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <GlassCard className="p-5">
                  <h3 className="text-emerald-400 flex items-center gap-2 mb-2"><CheckCircle2 className="w-4 h-4" /> Top Strengths</h3>
                  <ul className="space-y-1 text-sm text-muted-foreground">{(ri.top_strengths || []).map((s, i) => <li key={i}>• {s}</li>)}</ul>
                </GlassCard>
                <GlassCard className="p-5">
                  <h3 className="text-rose-400 flex items-center gap-2 mb-2"><AlertTriangle className="w-4 h-4" /> Top Risks</h3>
                  <ul className="space-y-1 text-sm text-muted-foreground">{(ri.top_risks || []).map((s, i) => <li key={i}>• {s}</li>)}</ul>
                </GlassCard>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      )}

      {report && (
        <CareerIntelligenceStudio resume={resume} atsReport={report} onGain={(g) => setGainAccrued((x) => x + g)} />
      )}

      {/* --------- Preview / Apply modal --------- */}
      <Dialog open={previewOpen} onOpenChange={(o) => { if (!o) { setPreviewOpen(false); setPreviewData(null); setEditingPreview(false); setEditedText('') } }}>        <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Wand2 className="w-4 h-4" /> {previewData?.rec?.title || 'AI Rewrite Preview'}</DialogTitle>
          </DialogHeader>
          {previewData?.loading ? (
            <div className="py-10 flex items-center justify-center text-muted-foreground gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Generating rewrite…</div>
          ) : previewData?.response ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {previewData.response.ats_gain_estimate != null && <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30">+{previewData.response.ats_gain_estimate} ATS points</Badge>}
                {previewData.response._ai_provider && <Badge variant="outline">via {previewData.response._ai_provider}</Badge>}
                {previewData.response.engine_version && <Badge variant="outline">engine {previewData.response.engine_version}</Badge>}
              </div>
              {previewData.response.reason && <p className="text-sm text-muted-foreground">{previewData.response.reason}</p>}
              {previewData.response.original && (
                <div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Before</div>
                  <div className="rounded-xl border border-white/5 bg-rose-500/5 p-3 whitespace-pre-wrap text-sm">{previewData.response.original}</div>
                </div>
              )}
              {(previewData.response.improved || previewData.response.improved_section || previewData.response.improved_resume) && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <div className="text-xs uppercase tracking-wider text-muted-foreground">After{editingPreview ? ' (editing)' : ''}</div>
                    {!editingPreview && <Button size="sm" variant="ghost" onClick={startEditingPreview} className="h-6 px-2 gap-1 text-xs"><Pencil className="w-3 h-3" /> Edit</Button>}
                  </div>
                  {editingPreview ? (
                    <Textarea rows={8} value={editedText} onChange={e => setEditedText(e.target.value)} className="text-sm" />
                  ) : (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 whitespace-pre-wrap text-sm">{previewData.response.improved || previewData.response.improved_section || previewData.response.improved_resume}</div>
                  )}
                </div>
              )}
              {!editingPreview && previewData.response.changes?.length ? (
                <div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Specific changes</div>
                  <ul className="space-y-1 text-xs text-muted-foreground">{previewData.response.changes.slice(0, 6).map((c, i) => <li key={i}>• {typeof c === 'string' ? c : (c.why || `${c.before} → ${c.after}`)}</li>)}</ul>
                </div>
              ) : null}
              <DialogFooter className="gap-2">
                {editingPreview ? (
                  <>
                    <Button variant="outline" onClick={() => setEditingPreview(false)} className="rounded-xl gap-1">Cancel Edit</Button>
                    <Button onClick={saveEditedPreview} className="rounded-xl bg-emerald-500 hover:bg-emerald-600 gap-1"><CheckCircle2 className="w-4 h-4" /> Save Edited Version</Button>
                  </>
                ) : (
                  <>
                    <Button variant="outline" onClick={rejectCurrentPreview} className="rounded-xl gap-1"><XCircle className="w-4 h-4" /> Reject</Button>
                    <Button onClick={acceptCurrentPreview} className="rounded-xl bg-emerald-500 hover:bg-emerald-600 gap-1"><CheckCircle2 className="w-4 h-4" /> Accept & Apply</Button>
                  </>
                )}
              </DialogFooter>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
      </div>
    </Room>
  )
}

// ---------------- Keyword chip w/ explain popover ----------------
function KeywordChip({ keyword, kind, resume }) {
  const inResume = resume?.resume_text?.toLowerCase().includes(String(keyword).toLowerCase())
  const color = kind === 'matched' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className={`text-xs px-2 py-0.5 rounded-full border ${color} hover:brightness-125 transition`}>{keyword}</button>
      </PopoverTrigger>
      <PopoverContent className="max-w-xs text-xs space-y-1">
        <div className="font-medium text-sm">{keyword}</div>
        <div className="text-muted-foreground">{kind === 'matched' ? 'Present on your resume — the ATS scanner finds this term.' : 'Missing from your resume. Recruiters and parsers weight this keyword when scoring your fit.'}</div>
        {kind === 'missing' && <div><span className="text-muted-foreground">Best placement:</span> Skills or Summary section (top 25% of the resume).</div>}
        {kind === 'missing' && <div><span className="text-muted-foreground">Estimated ATS gain:</span> +2 to +4 points</div>}
      </PopoverContent>
    </Popover>
  )
}

function SkillList({ title, tone, items }) {
  return (
    <div>
      <div className={`${tone} uppercase tracking-wider text-[10px] mb-1`}>{title}</div>
      <div className="flex flex-wrap gap-1.5">
        {items?.length ? items.slice(0, 24).map((s, i) => <Badge key={i} variant="outline" className="text-[10px]">{s}</Badge>) : <span className="text-muted-foreground/60">—</span>}
      </div>
    </div>
  )
}
