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
import { planRefusalMessage } from '@/lib/billing/limit-error'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { CareerIntelligenceStudio } from '@/packages/ui/studio/CareerIntelligenceStudio'
// ---------------- helpers ----------------
const scoreTone = (v) => v >= 80 ? 'text-emerald-400' : v >= 65 ? 'text-lime-400' : v >= 50 ? 'text-amber-400' : 'text-rose-400'
const priBg = { high: 'bg-red-500/15 text-red-300 border-red-500/30', critical: 'bg-red-500/25 text-red-200 border-red-500/40', medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30', low: 'bg-blue-500/15 text-blue-300 border-blue-500/30' }
const priIcon = { high: Flame, critical: Flame, medium: TrendingUp, low: Info }
const groupOrder = ['critical', 'high', 'medium', 'low']

// STEP D: rewriteSection()/rewriteBullet() return a flat diff.service.js
// diffText() shape ({chunks:[...]}); rewriteFull()'s fallback (used when a
// recommendation names a section the resume doesn't have yet) returns the
// section-aware diffResumes() shape instead ({overall:{chunks:[...]}, ...}).
// Normalize both into one flat chunk list so the preview modal never needs
// to know which rewrite path produced this particular response.
function diffChunksFor(response) {
  return response?.diff?.chunks || response?.diff?.overall?.chunks || []
}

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

  // Live-preview state — Studio (a separate wizard, untouched by this phase)
  // still reports its own gains additively via the onGain callback below.
  // This phase's own accept/edit flow no longer adds a guessed number to
  // this — see `realProjectedOverall`, which holds a real re-scored number.
  const [gainAccrued, setGainAccrued] = useState(0)
  const [acceptedRecs, setAcceptedRecs] = useState({})

  // Resume Intelligence / Job-Specific Optimization phase — STEP D/E.
  // `workingDraftText`: the accumulated resume text after every accepted or
  // edited change so far this session (null = "just the master"). Passed as
  // `baseText` on every new rewrite call so fix #2 builds on fix #1's
  // already-accepted text instead of silently reverting to the untouched
  // master (directive §10 "accepted changes update a working draft" / §12
  // "COPY → WORKING VERSION → OPTIMIZED VERSION").
  // `realProjectedOverall`: the last REAL re-scored overall from
  // /api/resume/project-score (STEP E) — never an LLM guess. Once set, it
  // takes precedence over the legacy gainAccrued-based display below.
  const [workingDraftText, setWorkingDraftText] = useState(null)
  const [realProjectedOverall, setRealProjectedOverall] = useState(null)
  // STEP F/G — `latestVersionId` is the versionId behind the CURRENT
  // workingDraftText (the most recently accepted/edited version) — exactly
  // what /resume/:id/finalize-version needs to materialize a real,
  // independent job-specific resume from. `jobSpecificVariant` holds the
  // result once generated ({resumeId, atsReportId, versionId, score}) so
  // the "Use This Resume For Application" step (STEP G) knows what to link.
  // Any further accept/edit invalidates a previously-generated variant —
  // it was built from an older draft — so it's cleared alongside a new
  // latestVersionId, never left stale.
  const [latestVersionId, setLatestVersionId] = useState(null)
  const [jobSpecificVariant, setJobSpecificVariant] = useState(null)
  const [generatingVariant, setGeneratingVariant] = useState(false)
  const [linkingApplication, setLinkingApplication] = useState(false)

  // Modals
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewData, setPreviewData] = useState(null) // { rec, response, loading, gapContext, projected, projectedLoading }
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
    setWorkingDraftText(null); setRealProjectedOverall(null)
    setLatestVersionId(null); setJobSpecificVariant(null)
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

  // When the server refuses an export it says why ("PDF export is not part of the Free plan ..."). Show that sentence; a bare "failed" would
  // make a plan limit look like a fault.
  const exportRefusal = async (r, fallback) => {
    try { const d = await r.json(); return d?.message || d?.error || fallback } catch { return fallback }
  }
  const downloadPdf  = async () => {
    if (!report) return
    try {
      const r = await fetch(`/api/ats/${report.id}/pdf`)
      if (!r.ok) { const e = new Error(await exportRefusal(r, 'PDF export failed. Please try again.')); e.refused = true; throw e }
      const blob = await r.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = `ATS_Report_${report.id}.pdf`
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url)
    } catch (e) { toast.error(e?.refused ? e.message : 'PDF export failed. Please try again.') }
  }
  // STEP D/§22 fix: download the CURRENT working draft (every accepted/edited
  // change applied so far), not always the untouched master. Falls back to
  // the master when nothing has been accepted yet, exactly like before.
  const downloadDocx = async () => {
    if (!resume) return
    const r = await fetch('/api/resume/export/docx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(workingDraftText ? { resume_text: workingDraftText } : { resume_text: resume.resume_text }) })
    if (!r.ok) return toast.error(await exportRefusal(r, 'DOCX export failed'))
    const blob = await r.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = workingDraftText ? 'resume_optimized.docx' : 'resume.docx'; a.click(); URL.revokeObjectURL(url)
  }
  // STEP D/§22: the actual resume document as a PDF (distinct from
  // downloadPdf() above, which exports the ATS *analysis report* — see the
  // STEP A audit's §7 finding that no such export existed on this page at all).
  const downloadResumePdf = async () => {
    if (!resume) return
    const r = await fetch('/api/resume/export/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, resume_text: workingDraftText || resume.resume_text }) })
    if (!r.ok) return toast.error(await exportRefusal(r, 'Resume PDF export failed'))
    const blob = await r.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a'); a.href = url; a.download = workingDraftText ? 'resume_optimized.pdf' : 'resume.pdf'; a.click(); URL.revokeObjectURL(url)
  }

  // `gapContext` (optional): one entry from the Gap Intelligence tab's
  // gaps[] (STEP C) — { tier, skill, evidence } — passed straight through to
  // the existing, already-guardrailed rewrite pipeline so a fix anchored to
  // a real gap gets the honest fabrication guardrail, never a generic rewrite.
  const openPreviewFor = async (rec, gapContext = null) => {
    if (!resume || !report) return
    setPreviewOpen(true); setPreviewData({ rec, gapContext, response: null, loading: true, projected: null, projectedLoading: false }); setEditingPreview(false); setEditedText('')
    try {
      const r = await fetch('/api/resume/rewrite/apply-recommendation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, recommendation: rec, atsReportId: report.id, gapContext, baseText: workingDraftText }) })
      const d = await r.json()
      if (!r.ok) {
        // Directive §7: a would_fabricate gap is refused deterministically,
        // before any LLM call — surface that as an honest, calm state, not
        // a scary generic failure (the backend's own message already names
        // the reason; WOULD_FABRICATE just changes the tone here).
        if (d.code === 'WOULD_FABRICATE') { toast.message('Cannot safely add this claim — that’s expected, not an error. Real experience is the only honest fix.') }
        else toast.error(d.error || 'Rewrite failed')
        setPreviewOpen(false); setPreviewData(null)
        return
      }
      setPreviewData({ rec, gapContext, response: d, loading: false, projected: null, projectedLoading: true })
      // STEP E: fetch the REAL, re-scored projected number for this specific
      // proposed version — never the LLM's own ats_gain_estimate guess.
      // Resolves the version's full text server-side (versionId), so we
      // don't need the whole patched resume in this response.
      try {
        const pr = await fetch('/api/resume/project-score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, versionId: d.version_id, jobDescription: jd || null }) })
        const pd = await pr.json()
        setPreviewData(prev => (prev?.response?.version_id === d.version_id ? { ...prev, projected: pr.ok ? pd : null, projectedLoading: false } : prev))
      } catch { setPreviewData(prev => (prev?.response?.version_id === d.version_id ? { ...prev, projectedLoading: false } : prev)) }
    } catch (e) {
      toast.error(e.message); setPreviewOpen(false); setPreviewData(null)
    }
  }

  const acceptCurrentPreview = async () => {
    if (!previewData?.response?.version_id) return
    const versionId = previewData.response.version_id
    const r = await fetch(`/api/resume/versions/${versionId}/accept`, { method: 'POST' })
    if (!r.ok) { const d = await r.json().catch(() => null); return toast.error(planRefusalMessage(d, r.status) || 'Accept failed') }
    // STEP D: this fix's text becomes the new working draft, so the NEXT
    // accepted fix builds on top of it instead of the untouched master.
    const newDraft = previewData.projected?.scored_resume_text || null
    if (newDraft) setWorkingDraftText(newDraft)
    // STEP E: the real, re-scored overall now becomes the displayed score —
    // no more LLM-guessed/hardcoded-+3 accrual.
    if (typeof previewData.projected?.projected_overall === 'number') setRealProjectedOverall(previewData.projected.projected_overall)
    // STEP F: this accepted version is now the one a "Generate Job-Specific
    // Resume" action would finalize — and any earlier-generated variant is
    // stale the moment a new change lands on top of it.
    setLatestVersionId(versionId); setJobSpecificVariant(null)
    const delta = previewData.projected?.delta
    setAcceptedRecs(prev => ({ ...prev, [previewData.rec.title]: { versionId, delta, at: new Date().toISOString() } }))
    setAppliedVersion(prev => ({ ...prev, [previewData.rec.title]: versionId }))
    toast.success(typeof delta === 'number' ? `Fix accepted — re-scored ${delta >= 0 ? '+' : ''}${delta} ATS points` : 'Fix accepted')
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
    // STEP E: re-score the ACTUAL edited text the user just saved — the
    // AI's gain estimate for the pre-edit proposal is no longer relevant
    // once the user has changed the wording themselves.
    let delta = null
    try {
      const pr = await fetch('/api/resume/project-score', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: resume.id, versionId, jobDescription: jd || null }) })
      const pd = await pr.json()
      if (pr.ok) {
        delta = pd.delta
        setWorkingDraftText(pd.scored_resume_text || null)
        if (typeof pd.projected_overall === 'number') setRealProjectedOverall(pd.projected_overall)
      }
    } catch { /* re-score is a display nicety here; the edit itself already saved successfully */ }
    // STEP F: same rule as accept — the edited version becomes the new
    // finalize target, and any previously-generated variant is now stale.
    setLatestVersionId(versionId); setJobSpecificVariant(null)
    setAcceptedRecs(prev => ({ ...prev, [previewData.rec.title]: { versionId, delta, at: new Date().toISOString(), edited: true } }))
    setAppliedVersion(prev => ({ ...prev, [previewData.rec.title]: versionId }))
    toast.success(typeof delta === 'number' ? `Your edited version was saved — re-scored ${delta >= 0 ? '+' : ''}${delta} ATS points` : 'Your edited version was saved')
    setPreviewOpen(false); setPreviewData(null); setEditingPreview(false); setEditedText('')
  }

  // STEP C: called from the Gap Intelligence tab's "Fix this" action.
  const fixGap = (gap) => {
    if (!gap.recommendation) return
    openPreviewFor(gap.recommendation, { tier: gap.tier, skill: gap.skill, evidence: gap.evidence })
  }

  // STEP F: materializes every accepted/edited change so far into a REAL,
  // independent, versioned resume (services/resume/variant.service.js's
  // finalizeVersionAsResume — never re-generates content, just persists
  // the already-approved text). The master resume is never touched.
  const generateJobSpecificResume = async () => {
    if (!resume || !latestVersionId) return
    setGeneratingVariant(true)
    try {
      const r = await fetch(`/api/resume/${resume.id}/finalize-version`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          versionId: latestVersionId,
          jobDescription: jd || optimizeContext?.jobDescription || null,
          jobTitle: optimizeContext?.jobTitle || saveRole || resume.job_title || null,
          note: optimizeContext?.company ? `Optimized for ${optimizeContext.jobTitle || 'this role'} at ${optimizeContext.company}` : null,
        }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not generate the job-specific resume')
      setJobSpecificVariant({
        resumeId: d.variant?.id,
        atsReportId: d.rescore?.id || null,
        versionId: latestVersionId,
        score: typeof d.rescore?.overall_ats_score === 'number' ? d.rescore.overall_ats_score : null,
      })
      toast.success('Job-specific resume created — saved as its own version. Your master resume is untouched.')
    } catch (e) { toast.error(e.message) } finally { setGeneratingVariant(false) }
  }

  // STEP G: attaches the job-specific resume to the Application Workspace —
  // via the EXISTING applicationsService.link() (already resumeVersionId-
  // aware). Links straight back to the application this optimization came
  // from when one is known (either the deep-link's own applicationId, or
  // one already saved via "Save to Applications" this session); otherwise
  // falls back to that same create-and-link dialog, which now prefers this
  // variant once one exists.
  const useForApplication = async () => {
    if (!jobSpecificVariant) return
    const targetAppId = optimizeContext?.applicationId || savedApplicationId
    if (!targetAppId) { setSaveAppOpen(true); return }
    setLinkingApplication(true)
    try {
      const r = await fetch(`/api/applications/${targetAppId}/link`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resumeId: jobSpecificVariant.resumeId, atsReportId: jobSpecificVariant.atsReportId, resumeVersionId: jobSpecificVariant.versionId }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Could not link this resume to the application')
      setSavedApplicationId(targetAppId)
      toast.success('Linked — this job-specific resume is now attached to your application')
    } catch (e) { toast.error(e.message) } finally { setLinkingApplication(false) }
  }

  if (loadingResume) return <LoadingSkeleton count={4} height="h-32" />
  if (!resume) return <EmptyState icon={Target} title="No resume yet" description="Upload a resume in Resume Intelligence first — then run a deep ATS analysis here." action={<Link href="/resume"><Button className="bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2"><Sparkles className="w-4 h-4" /> Upload Resume</Button></Link>} />

  const scores = report?.detailed_scores || {}
  // STEP E: once this session has a real re-scored number, it replaces the
  // legacy guessed-gain display entirely rather than stacking on top of it.
  // Studio's separately-reported gainAccrued still applies on top of the
  // ORIGINAL score when this phase's own flow hasn't produced a real number
  // yet, preserving Studio's existing, untouched behavior.
  const overall = typeof realProjectedOverall === 'number' ? realProjectedOverall : Math.min(100, (report?.overall_ats_score || 0) + gainAccrued)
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
            <Button size="sm" variant="outline" onClick={downloadResumePdf} className="rounded-full h-9 gap-1.5 border-white/10 hover:border-primary/40"><Download className="w-3.5 h-3.5" /> Resume PDF{workingDraftText ? ' (optimized)' : ''}</Button>
            <Button size="sm" variant="outline" onClick={downloadDocx} className="rounded-full h-9 gap-1.5 border-white/10 hover:border-primary/40"><Download className="w-3.5 h-3.5" /> DOCX{workingDraftText ? ' (optimized)' : ''}</Button>
            <Button size="sm" variant="outline" onClick={downloadPdf} className="rounded-full h-9 gap-1.5 border-white/10 hover:border-primary/40"><Download className="w-3.5 h-3.5" /> Analysis Report PDF</Button>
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
            <p className="text-xs text-muted-foreground">This will save an application with {jobSpecificVariant ? 'your job-specific resume version' : `the current resume (${resume?.file_name || 'your resume'})`} and ATS report (score {jobSpecificVariant?.score ?? overall}) linked to it — shown on your Applications board as "Applied with: {resume?.file_name || 'this resume'}", JD Match and ATS score.</p>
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
                  // STEP G: prefer the job-specific resume/version/re-score
                  // once one has been generated, rather than always linking
                  // the plain master resume + its original (non-job-specific) report.
                  const linkRes = await fetch(`/api/applications/${app.id}/link`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      resumeId: jobSpecificVariant?.resumeId || resume.id,
                      atsReportId: jobSpecificVariant?.atsReportId || report?.id || null,
                      resumeVersionId: jobSpecificVariant?.versionId || null,
                    }),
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

      {/* Resume Intelligence / Job-Specific Optimization phase — STEP F/G.
          Appears once at least one fix has been accepted or edited this
          session (latestVersionId), i.e. exactly the point the directive's
          flow calls "GENERATE JOB-SPECIFIC RESUME" — never before there is
          anything real to save. */}
      {report && latestVersionId && (
        <GlassCard className="p-4 flex flex-wrap items-center gap-3 border-emerald-500/20 bg-emerald-500/5">
          <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="text-sm flex-1 min-w-[220px]">
            {jobSpecificVariant ? (
              <>Job-specific resume saved{typeof jobSpecificVariant.score === 'number' ? <> — re-scored <span className="font-semibold text-emerald-400">{jobSpecificVariant.score}</span></> : null}. Your master resume ({resume.file_name}) was never changed.</>
            ) : (
              <>You have accepted changes on top of your master resume. Generate a real, saved job-specific resume from them — your master resume ({resume.file_name}) is never touched.</>
            )}
          </div>
          {!jobSpecificVariant ? (
            <Button size="sm" onClick={generateJobSpecificResume} disabled={generatingVariant} className="rounded-full h-9 gap-1.5 bg-emerald-500 hover:bg-emerald-600 text-white shrink-0">
              {generatingVariant ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Generate Job-Specific Resume
            </Button>
          ) : (
            <Button size="sm" onClick={useForApplication} disabled={linkingApplication} className="rounded-full h-9 gap-1.5 bg-purple-500 hover:bg-purple-600 text-white shrink-0">
              {linkingApplication ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUpRight className="w-3.5 h-3.5" />} Use This Resume For Application
            </Button>
          )}
        </GlassCard>
      )}

      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
          {/* -------- Left rail: primary scores -------- */}
          <div className="space-y-4">
            <GlassCard className="p-4 space-y-3">
              <div className="flex flex-col items-center py-2">
                <ProgressRing value={overall} size={140} label="ATS Score" sublabel={overall >= 82 ? 'Excellent' : overall >= 65 ? 'Good' : overall >= 45 ? 'Fair' : 'Needs work'} />
                {typeof realProjectedOverall === 'number' ? (
                  <div className="text-[11px] text-emerald-400 mt-2">re-scored from {report?.overall_ats_score ?? 0} · real, not guessed</div>
                ) : gainAccrued > 0 && <div className="text-[11px] text-emerald-400 mt-2">+{gainAccrued} projected (Studio)</div>}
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
                  <GlassCard className="p-5 space-y-3">
                    <div className="flex flex-wrap gap-2">
                      {GAP_TIERS.map(t => (
                        <Badge key={t.key} className={t.badge}>{t.label}: {gapReport.summary?.[t.key] || 0}</Badge>
                      ))}
                    </div>
                    {/* Directive §3/§5: required vs preferred are never treated the same. */}
                    {gapReport.importance_summary && (
                      <div className="flex flex-wrap items-center gap-2 text-xs pt-1 border-t border-white/5">
                        <span className="text-muted-foreground">Required gaps still open:</span>
                        <Badge className={gapReport.importance_summary.required_open > 0 ? 'bg-red-500/20 text-red-300 border-red-500/30' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'}>{gapReport.importance_summary.required_open}</Badge>
                        <span className="text-muted-foreground/60">·</span>
                        <span className="text-muted-foreground">{gapReport.importance_summary.required || 0} required</span>
                        <span className="text-muted-foreground">{gapReport.importance_summary.preferred || 0} preferred</span>
                      </div>
                    )}
                    <div className="text-xs text-muted-foreground">{gapReport.total_jd_skills || 0} skills detected in the job description · analysed {gapReport.generated_at ? new Date(gapReport.generated_at).toLocaleString() : ''}</div>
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
                          {items.map((g, i) => {
                            const applied = g.recommendation && !!appliedVersion[g.recommendation.title]
                            return (
                            <div key={i} className="rounded-xl border border-white/5 bg-white/2 p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-sm">{g.skill}</span>
                                  {g.importance === 'required' && <Badge className="bg-red-500/15 text-red-300 border-red-500/30 text-[10px]">Required</Badge>}
                                  {g.importance === 'preferred' && <Badge variant="outline" className="text-[10px]">Preferred</Badge>}
                                  {g.status && <Badge variant="outline" className="text-[10px]">{g.status}</Badge>}
                                  {applied && <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[10px]">Accepted</Badge>}
                                </div>
                                <div className="flex flex-col items-end gap-1 shrink-0">
                                  {g.recommendation && t.key !== 'would_fabricate' && (
                                    <Button size="sm" variant="outline" onClick={() => fixGap(g)} disabled={applied} className="rounded-lg h-7 text-xs gap-1"><Wand2 className="w-3 h-3" /> Fix this</Button>
                                  )}
                                  {(t.key === 'genuinely_missing' || t.key === 'transferable') && (
                                    <Link href="/roadmap"><Button size="sm" variant="ghost" className="rounded-lg h-6 text-[11px] gap-1 text-muted-foreground">View learning plan <ArrowUpRight className="w-3 h-3" /></Button></Link>
                                  )}
                                </div>
                              </div>
                              {g.evidence?.length ? <p className="text-xs text-muted-foreground mt-1">{g.evidence[0]}</p> : null}
                              {g.coaching_note ? <p className="text-xs text-muted-foreground/70 mt-1">💡 {g.coaching_note}</p> : null}
                              {/* Directive §7: would_fabricate is never a clickable action — the
                                  refusal is shown directly, since the backend guardrail would
                                  refuse it deterministically before any LLM call anyway. */}
                              {t.key === 'would_fabricate' && g.recommendation?.fix ? (
                                <p className="text-xs text-rose-300 mt-2 flex items-start gap-1"><ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" /> {g.recommendation.fix}</p>
                              ) : null}
                              {g.recommendation?.reason ? <p className="text-xs text-muted-foreground/70 mt-1">{g.recommendation.reason}</p> : null}
                            </div>
                          )})}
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
              {/* STEP E: the real, re-scored projected number — never the LLM's own guess. */}
              <div className="rounded-xl border border-white/5 bg-white/2 p-3">
                {previewData.projectedLoading ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Re-running the ATS engine against this proposed text…</div>
                ) : previewData.projected ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant="outline">Current {previewData.projected.original_overall}</Badge>
                    <ArrowUpRight className="w-3 h-3 text-muted-foreground" />
                    <Badge className={previewData.projected.delta >= 0 ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-rose-500/20 text-rose-300 border-rose-500/30'}>Projected {previewData.projected.projected_overall} ({previewData.projected.delta >= 0 ? '+' : ''}{previewData.projected.delta})</Badge>
                    <span className="text-muted-foreground/70">PROJECTED — not guaranteed until accepted</span>
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground">Re-score unavailable for this preview — accepting will still save the change.</div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {previewData.gapContext?.tier && <Badge variant="outline">gap: {previewData.gapContext.skill} ({previewData.gapContext.tier.replace(/_/g, ' ')})</Badge>}
                {previewData.response._ai_provider && <Badge variant="outline">via {previewData.response._ai_provider}</Badge>}
                {previewData.response.engine_version && <Badge variant="outline">engine {previewData.response.engine_version}</Badge>}
              </div>
              {previewData.response.reason && <p className="text-sm text-muted-foreground">{previewData.response.reason}</p>}
              {editingPreview && previewData.response.original && (
                <div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Before</div>
                  <div className="rounded-xl border border-white/5 bg-rose-500/5 p-3 whitespace-pre-wrap text-sm">{previewData.response.original}</div>
                </div>
              )}
              {!editingPreview && diffChunksFor(previewData.response).length > 0 ? (
                <div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Before → After</div>
                  <DiffView chunks={diffChunksFor(previewData.response)} />
                </div>
              ) : !editingPreview && previewData.response.original ? (
                <div>
                  <div className="text-xs uppercase tracking-wider text-muted-foreground mb-1">Before</div>
                  <div className="rounded-xl border border-white/5 bg-rose-500/5 p-3 whitespace-pre-wrap text-sm">{previewData.response.original}</div>
                </div>
              ) : null}
              {(previewData.response.improved || previewData.response.improved_section || previewData.response.improved_resume) && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <div className="text-xs uppercase tracking-wider text-muted-foreground">After{editingPreview ? ' (editing)' : ''}</div>
                    {!editingPreview && <Button size="sm" variant="ghost" onClick={startEditingPreview} className="h-6 px-2 gap-1 text-xs"><Pencil className="w-3 h-3" /> Edit</Button>}
                  </div>
                  {editingPreview ? (
                    <Textarea rows={8} value={editedText} onChange={e => setEditedText(e.target.value)} className="text-sm" />
                  ) : !diffChunksFor(previewData.response).length ? (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 whitespace-pre-wrap text-sm">{previewData.response.improved || previewData.response.improved_section || previewData.response.improved_resume}</div>
                  ) : null}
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

// STEP D: renders diff.service.js's chunk list ({kind: 'added'|'removed'|'kept', value})
// as one flowing, highlighted Before→After view — real, computed differences,
// not two disconnected text blocks the reader has to compare by eye.
function DiffView({ chunks }) {
  if (!chunks?.length) return null
  return (
    <div className="rounded-xl border border-white/10 bg-white/2 p-3 text-sm whitespace-pre-wrap leading-relaxed">
      {chunks.map((c, i) => {
        if (c.kind === 'added') return <span key={i} className="bg-emerald-500/20 text-emerald-200 rounded px-0.5">{c.value}</span>
        if (c.kind === 'removed') return <span key={i} className="bg-rose-500/20 text-rose-300/80 line-through rounded px-0.5">{c.value}</span>
        return <span key={i} className="text-muted-foreground">{c.value}</span>
      })}
    </div>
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
