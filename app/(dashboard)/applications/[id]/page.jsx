'use client'
// Step 5 — Application Command Center: the Application Workspace.
//
// This is where a user actually DOES the application, instead of vanishing
// into an external site the moment they click Apply. It is reached only via
// applicationsService.applyToJob() (Jobs page / Opportunity Intelligence
// dialog) or by opening an existing application from the Applications list —
// never created directly by this page. Every mutation here goes through
// EXISTING v3.1.7 application sub-routes (stage/link/notes/reminders) — no
// new backend surface beyond POST /applications/apply and the checklist
// field, both added alongside this page.
import { useEffect, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { Room, RoomHeader, Panel } from '@/packages/ui/os/Room'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { EmptyState } from '@/packages/ui/feedback/EmptyState'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { planRefusalMessage } from '@/lib/billing/limit-error'
import { ArrowLeft, ExternalLink, CheckCircle2, Clock, Building2, Link2, AlertTriangle, FileEdit, Target, Sparkles, Briefcase, X, Plus } from 'lucide-react'
import { timeAgo, formatMoney } from '@/packages/utils/format'
import { isAppliedOrLater, nextActionForStage, reminderUrgency, REMINDER_URGENCY_STYLES } from '@/packages/utils/application-status'
import { isSafeExternalUrl } from '@/services/applications/url-safety'

const DEFAULT_CHECKLIST = [
  { id: 'review_jd', label: 'Read the full job description carefully', done: false },
  { id: 'tailor_resume', label: 'Tailor your resume to this job (Link a resume/ATS report below)', done: false },
  { id: 'cover_letter', label: 'Write or adapt a cover letter', done: false },
  { id: 'submit', label: 'Submit the application on the employer portal', done: false },
  { id: 'follow_up', label: 'Set a follow-up reminder', done: false },
]

export default function ApplicationWorkspacePage() {
  const { id } = useParams()
  const router = useRouter()
  const [app, setApp] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [resumes, setResumes] = useState([])
  const [atsReports, setAtsReports] = useState([])
  const [note, setNote] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [changingStage, setChangingStage] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkResumeId, setLinkResumeId] = useState('')
  const [linkAtsId, setLinkAtsId] = useState('')
  const [linking, setLinking] = useState(false)
  const [reminderDate, setReminderDate] = useState('')
  const [reminderMsg, setReminderMsg] = useState('')
  const [addingReminder, setAddingReminder] = useState(false)
  const [popupBlocked, setPopupBlocked] = useState(false)
  // Step 7 (Application Tracking) — read-only signals from OTHER existing,
  // already-tested engines. Neither of these adds a new backend capability:
  // interview-progress reuses interviewIntelService.applicationProgress()
  // (role-matched mock-interview history — zero changes to Interview's own
  // write path), and offers reuses GET /offers/by-application/:id. Both are
  // best-effort: a failure here must never block the Workspace itself.
  const [interviewProgress, setInterviewProgress] = useState(null)
  const [offers, setOffers] = useState([])
  const [dismissingReminder, setDismissingReminder] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const ar = await fetch(`/api/applications/${id}`)
      if (ar.status === 404) { setNotFound(true); return }
      const ad = await ar.json()
      setApp(ad)
      if (!cfg) {
        const cr = await fetch('/api/applications/config')
        setCfg(await cr.json().catch(() => null))
      }
    } catch {
      toast.error('Could not load this application')
    } finally { setLoading(false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    // Cheap list calls purely to LABEL an already-linked resume/ATS report —
    // mirrors the pre-Step-5 Kanban board's own link dialog. Nothing here
    // computes or recomputes a score.
    fetch('/api/resume/list').then(r => r.json()).then(d => setResumes(d.items || [])).catch(() => {})
    fetch('/api/ats/list').then(r => r.json()).then(d => setAtsReports(d.items || [])).catch(() => {})
  }, [])
  // Step 7 — once the application itself has loaded, pull in the two other
  // read-only signals. Guarded on the fields each one actually needs so an
  // application with no linked resume yet, or no offers, does nothing.
  useEffect(() => {
    if (!app) return
    if (app.links?.resumeId) {
      fetch('/api/interview/application-progress', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resumeId: app.links.resumeId, targetRole: app.role, atsReportId: app.links?.atsReportId || null }),
      }).then(r => r.json()).then(d => setInterviewProgress(d?.total_mock_sessions ? d : null)).catch(() => setInterviewProgress(null))
    }
    fetch(`/api/offers/by-application/${id}`).then(r => r.json()).then(d => setOffers(d.items || [])).catch(() => setOffers([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app?.id, app?.links?.resumeId])

  async function changeStage(stage) {
    setChangingStage(true)
    try {
      const r = await fetch(`/api/applications/${id}/stage`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stage }) })
      const d = await r.json().catch(() => null)
      if (!r.ok) throw new Error(d?.error || 'Could not update stage')
      toast.success(`Moved to ${cfg?.stage_labels?.[stage] || stage}`)
      load()
    } catch (e) { toast.error(e.message) } finally { setChangingStage(false) }
  }

  // The ONLY place the external employer portal ever opens from in this
  // whole app. Opening it honestly means "Application Started" — never
  // "Applied." That still requires the user's own explicit confirmation via
  // markApplied() below; nothing here fakes a real submission.
  //
  // Step 6 (External Career Portal Workspace) — two changes from the Step 5
  // version:
  //  1. Popup-safety (section 17): window.open() is called synchronously,
  //     right here in the click handler, using the URL already on the
  //     ownership-checked `app` object (never a fetch first — an awaited
  //     round-trip before window.open() can lose the browser's "this came
  //     from a real user click" attribution and get auto-blocked). Its
  //     return value is checked: a falsy result means the browser didn't
  //     actually open anything, so nothing is recorded as a success — no
  //     stage change, no event — and a visible retry banner is shown
  //     instead of a toast that vanishes.
  //  2. The actual "this counts as Application Started" decision moves
  //     server-side (POST .../launch -> applicationsService.launchExternal()):
  //     it re-derives and re-validates the URL from the stored record (never
  //     trusts anything this client sends), records a dedicated
  //     external_portal_opened timeline event on every launch, and advances
  //     the stage via the same changeStage() used everywhere else.
  function openEmployerApplication() {
    if (!app?.url || !isSafeExternalUrl(app.url)) {
      toast.error('No valid application URL on file for this job — add one via Link below, or edit it from the Applications list.')
      return
    }
    const win = window.open(app.url, '_blank', 'noopener,noreferrer')
    if (!win) {
      setPopupBlocked(true)
      toast.error('Your browser blocked the employer application window.')
      return
    }
    setPopupBlocked(false)
    fetch(`/api/applications/${id}/launch`, { method: 'POST' }).catch(() => {}).finally(() => load())
  }

  async function markApplied() { await changeStage('applied') }

  async function addNote() {
    if (!note.trim()) return
    setSavingNote(true)
    try {
      const r = await fetch(`/api/applications/${id}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }) })
      if (!r.ok) { const d = await r.json().catch(() => null); throw new Error(planRefusalMessage(d, r.status) || 'Could not save note') }
      setNote('')
      load()
    } catch (e) { toast.error(e.message) } finally { setSavingNote(false) }
  }

  async function saveLink() {
    setLinking(true)
    try {
      const r = await fetch(`/api/applications/${id}/link`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: linkResumeId || null, atsReportId: linkAtsId || null }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Linking failed')
      toast.success('Linked — score will refresh below')
      setLinkOpen(false)
      load()
    } catch (e) { toast.error(e.message) } finally { setLinking(false) }
  }

  async function addReminder() {
    if (!reminderDate) { toast.error('Pick a follow-up date'); return }
    setAddingReminder(true)
    try {
      const r = await fetch(`/api/applications/${id}/reminders`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'personal_reminder', due_at: new Date(reminderDate).toISOString(), message: reminderMsg || 'Follow up on this application.' }) })
      if (!r.ok) { const d = await r.json().catch(() => null); throw new Error(planRefusalMessage(d, r.status) || 'Could not save reminder') }
      setReminderDate(''); setReminderMsg('')
      toast.success('Follow-up reminder set')
      load()
    } catch (e) { toast.error(e.message) } finally { setAddingReminder(false) }
  }

  // Step 7 — reminders could always be created here, but never edited or
  // dismissed from the Workspace even though remindersService.update()/
  // .remove() (and their PATCH/DELETE routes) already existed. "Dismiss"
  // covers the directive's "update a follow-up" ask without adding a full
  // edit-in-place form for a v1.
  async function dismissReminder(reminderId) {
    setDismissingReminder(reminderId)
    try {
      const r = await fetch(`/api/applications/${id}/reminders/${reminderId}`, { method: 'DELETE' })
      if (!r.ok) { const d = await r.json().catch(() => null); throw new Error(planRefusalMessage(d, r.status) || 'Could not dismiss reminder') }
      load()
    } catch (e) { toast.error(e.message) } finally { setDismissingReminder(null) }
  }

  // Step 6 section 9 — resume handoff. Reuses the EXACT same sessionStorage
  // handoff the Jobs page's "Optimize Resume for This Job" already uses
  // (ncj:optimize-for-job -> /ats?optimize=1) rather than inventing a second
  // mechanism, so the receiving /ats page needs no changes at all.
  function optimizeForThisJob() {
    try {
      sessionStorage.setItem('ncj:optimize-for-job', JSON.stringify({
        jobDescription: app?.job_description || '',
        jobTitle: app?.role, company: app?.company,
        url: app?.url || null, source: app?.job_source || app?.source || 'application_workspace',
        externalId: app?.job_external_id || null,
        // Resume Intelligence / Job-Specific Optimization phase — STEP G.
        // Without this, /ats had no way to know a job-specific resume
        // generated from THIS handoff belonged back to THIS application —
        // "Use This Resume For Application" would have had to create a
        // brand-new duplicate application instead of linking back to it.
        applicationId: app?.id || null,
      }))
    } catch { /* sessionStorage unavailable (private mode etc) — /ats still works manually */ }
    router.push('/ats?optimize=1')
  }

  const checklist = app?.checklist?.length ? app.checklist : DEFAULT_CHECKLIST
  async function toggleChecklistItem(itemId) {
    const next = checklist.map(c => c.id === itemId ? { ...c, done: !c.done } : c)
    setApp(a => ({ ...a, checklist: next })) // optimistic — this field has no dedicated route, just the generic PATCH
    try {
      const r = await fetch(`/api/applications/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checklist: next }) })
      if (!r.ok) {
        // The tracker is a tool on the plan: if it refused, say why in the plan's own words and show what is really saved.
        const d = await r.json().catch(() => null)
        const why = planRefusalMessage(d, r.status)
        if (why) { toast.error(why); load() }
      }
    } catch { /* best-effort; next load() reconciles from the server */ }
  }

  if (loading && !app) return <Room tone="applications"><LoadingSkeleton count={3} /></Room>
  if (notFound || !app) {
    return (
      <Room tone="applications">
        <EmptyState icon={Building2} title="Application not found" description="It may have been deleted, or belongs to a different account." action={<Button onClick={() => router.push('/applications')} className="rounded-2xl">Back to Applications</Button>} />
      </Room>
    )
  }

  const stageLabels = cfg?.stage_labels || {}
  const stages = cfg?.stages || []
  const pendingReminders = (app.reminders || []).filter(r => r.state === 'pending')

  return (
    <Room tone="applications">
      <RoomHeader
        chapterN="07"
        chapterTitle="Application Workspace"
        title={app.role || 'This role'}
        emphasis={`@ ${app.company || 'Unknown company'}`}
        narrator={`Currently: ${stageLabels[app.stage] || app.stage}${app.applied_at ? ` · Applied ${timeAgo(app.applied_at)}` : ''}`}
        tone="cyan"
        actions={<Button variant="outline" onClick={() => router.push('/applications')} className="rounded-2xl gap-2"><ArrowLeft className="w-4 h-4" />All Applications</Button>}
        kpis={[
          { label: 'Stage', value: stageLabels[app.stage] || app.stage },
          { label: 'ATS Score', value: app.resume_score_after ?? app.snapshot?.ats_score ?? '—' },
          { label: 'Interview Readiness', value: app.snapshot?.interview_readiness != null ? `${app.snapshot.interview_readiness}%` : '—' },
          { label: 'Follow-ups', value: pendingReminders.length },
        ]}
      />

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <Panel title="Take action" subtitle="Nothing here is ever marked Applied automatically — only you confirm a real submission.">
            {/* Step 7 (Application Tracking) — deterministic "what should I
                do next", rule-based off the current stage (spec section B).
                No AI call: every stage's next step is unambiguous. */}
            <div className="mb-3 flex items-start gap-2 text-sm rounded-xl border border-purple-500/20 bg-purple-500/[0.06] p-3">
              <Target className="w-4 h-4 mt-0.5 text-purple-300 shrink-0" />
              <div><span className="text-purple-200 font-medium">Next: </span><span className="text-foreground/90">{nextActionForStage(app.stage)}</span></div>
            </div>
            {popupBlocked && (
              <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200 flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" />Your browser blocked the employer application window.</span>
                <Button size="sm" onClick={openEmployerApplication} className="rounded-xl bg-amber-500 hover:bg-amber-600 text-black">Open Employer Application</Button>
              </div>
            )}
            <div className="flex flex-wrap gap-2 items-center">
              <Button onClick={openEmployerApplication} className="rounded-2xl gap-2 bg-purple-500 hover:bg-purple-600"><ExternalLink className="w-4 h-4" />Open Employer Application</Button>
              <Button onClick={markApplied} disabled={changingStage || isAppliedOrLater(app.stage)} variant="outline" className="rounded-2xl gap-2">
                <CheckCircle2 className="w-4 h-4" />{isAppliedOrLater(app.stage) ? 'Already marked Applied' : 'Mark as Applied'}
              </Button>
              <select value={app.stage} onChange={e => changeStage(e.target.value)} disabled={changingStage || !stages.length} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                {(stages.length ? stages : [app.stage]).map(s => <option key={s} value={s}>{stageLabels[s] || s}</option>)}
              </select>
            </div>
            {app.url ? (
              // Step 6 audit fix: this used to be a raw <a href={app.url}
              // target="_blank"> — a second, untracked way to open the
              // portal that bypassed openEmployerApplication() entirely (no
              // popup-safety check, no application_started stage change, no
              // external_portal_opened event). Now routes through the exact
              // same handler as the main button above.
              <div className="mt-3 text-xs text-muted-foreground truncate">Portal: <button type="button" onClick={openEmployerApplication} className="text-purple-300 hover:underline truncate">{app.url}</button></div>
            ) : (
              <div className="mt-3 text-xs text-amber-300">No application URL on file for this job.</div>
            )}
          </Panel>

          {/* Step 6 section 7 — Return experience. Shown every time the
              candidate is on the workspace while the portal has been opened
              but not yet confirmed submitted; "Not yet" genuinely does
              nothing (server-side stage stays Application Started either
              way) rather than hiding this permanently on a client-only flag. */}
          {app.stage === 'application_started' && (
            <Panel title="Application Started" subtitle="You opened the employer's application page.">
              <div className="text-sm mb-3">Did you complete the employer application?</div>
              <div className="flex gap-2">
                <Button onClick={markApplied} disabled={changingStage} className="rounded-2xl bg-emerald-500 hover:bg-emerald-600 gap-2"><CheckCircle2 className="w-4 h-4" />Mark as Applied</Button>
                <Button variant="outline" onClick={() => toast.message("Okay — we'll check back later.")} className="rounded-2xl">Not yet</Button>
              </div>
            </Panel>
          )}

          <Panel title="Checklist">
            <div className="space-y-2">
              {checklist.map(item => (
                <label key={item.id} className="flex items-center gap-2.5 text-sm cursor-pointer">
                  <input type="checkbox" checked={!!item.done} onChange={() => toggleChecklistItem(item.id)} className="w-4 h-4 rounded accent-purple-500" />
                  <span className={item.done ? 'line-through text-muted-foreground' : ''}>{item.label}</span>
                </label>
              ))}
            </div>
          </Panel>

          <Panel title="Resume &amp; ATS" right={<Button size="sm" variant="outline" onClick={() => { setLinkResumeId(app.links?.resumeId || ''); setLinkAtsId(app.links?.atsReportId || ''); setLinkOpen(true) }} className="rounded-xl gap-1.5"><Link2 className="w-3.5 h-3.5" />Link</Button>}>
            {app.links?.resumeId || app.links?.atsReportId ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {app.links?.resumeId && <Badge variant="outline">Resume: {resumes.find(r => r.id === app.links.resumeId)?.file_name || 'linked'}</Badge>}
                {app.resume_score_before != null && <Badge variant="outline">Before: {app.resume_score_before}%</Badge>}
                {app.resume_score_after != null && <Badge variant="outline">After: {app.resume_score_after}%</Badge>}
                {/* Step 6 section 9 — a real, existing route (no fabricated
                    resume-id deep link or download endpoint — this repo has
                    no verified per-resume URL contract to link to yet). */}
                <Button size="sm" variant="ghost" onClick={() => router.push('/resume')} className="h-7 rounded-lg text-purple-300 hover:text-purple-200">View in Resume Intelligence</Button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-xs text-muted-foreground">No resume or ATS report linked yet.</div>
                <Button size="sm" onClick={optimizeForThisJob} className="rounded-xl gap-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300"><FileEdit className="w-3.5 h-3.5" />Optimize Resume for This Job</Button>
              </div>
            )}
          </Panel>

          {/* Step 7 — this data was already being fetched (detail() has
              always returned `intelligence`) but never rendered. Job-
              specific, not the generic resume score above: missing/matched
              skills computed against THIS job's role/description. */}
          {app.intelligence?.gap_summary && (app.intelligence.gap_summary.missing?.length > 0) && (
            <Panel title="Skill gap for this job">
              <div className="flex flex-wrap gap-1.5">
                {app.intelligence.gap_summary.missing.slice(0, 8).map((s, i) => (
                  <Badge key={i} variant="outline" className="text-[10px] border-amber-500/30 text-amber-300">{s}</Badge>
                ))}
              </div>
              {app.intelligence.gap_summary.readiness_pct != null && (
                <div className="mt-2 text-xs text-muted-foreground">Career readiness for this role: {app.intelligence.gap_summary.readiness_pct}%</div>
              )}
            </Panel>
          )}

          {/* Step 7 — role-matched mock-interview history via the EXISTING
              interviewIntelService.applicationProgress() (no changes to
              Interview's own session/recording pipeline). Only shown once
              there's real data — most applications will show nothing here
              until Interview practice for this role actually happens. */}
          {interviewProgress && (
            <Panel title="Interview prep for this role">
              <div className="flex items-center gap-4 text-sm">
                <div className="flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-purple-300" />{interviewProgress.total_mock_sessions} mock session{interviewProgress.total_mock_sessions > 1 ? 's' : ''}</div>
                {interviewProgress.average_answer_score != null && <div className="text-muted-foreground">Avg score: {interviewProgress.average_answer_score}%</div>}
              </div>
            </Panel>
          )}

          {/* Step 7 → v3.1.8 Offer Intelligence UI now exists (app/(dashboard)/
              offers/*) — this used to be read-only ("out of scope — offer
              management is its own future phase"); now each row opens the
              real Offer workspace, and an empty state offers a real "Add
              Offer" entry point pre-filled from this application instead of
              a dead end. */}
          <Panel
            title="Offer"
            right={offers.length === 0 && (
              <Button
                size="sm" variant="outline"
                onClick={() => router.push(`/offers?applicationId=${id}&company=${encodeURIComponent(app.company || '')}&role=${encodeURIComponent(app.role || '')}`)}
                className="rounded-xl gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />Add Offer
              </Button>
            )}
          >
            {offers.length > 0 ? (
              <div className="space-y-1.5">
                {offers.map(o => (
                  <button
                    key={o.id} type="button" onClick={() => router.push(`/offers/${o.id}`)}
                    className="w-full flex items-center gap-2 text-sm text-left hover:bg-white/5 rounded-lg p-1.5 -m-1.5"
                  >
                    <Briefcase className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                    <Badge variant="outline" className="text-[10px]">{o.status || 'received'}</Badge>
                    {o.compensation?.base_annual ? <span className="text-muted-foreground">{formatMoney(o.compensation.base_annual, o.currency)} base</span> : null}
                    <ExternalLink className="w-3 h-3 text-muted-foreground ml-auto shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">No offer logged for this application yet.</div>
            )}
          </Panel>

          <Panel title="Notes">
            <div className="space-y-2 mb-3 max-h-64 overflow-y-auto">
              {(app.notes || []).length === 0 && <div className="text-xs text-muted-foreground">No notes yet.</div>}
              {[...(app.notes || [])].reverse().map(n => (
                <div key={n.id} className="text-xs p-2.5 rounded-xl bg-background/40 border border-border/30">
                  <div>{n.text}</div>
                  <div className="text-[10px] text-muted-foreground mt-1">{timeAgo(n.at)}</div>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <Textarea value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note…" className="text-sm rounded-xl" rows={2} />
              <Button onClick={addNote} disabled={savingNote || !note.trim()} className="rounded-xl shrink-0">Add</Button>
            </div>
          </Panel>

          <Panel title="Timeline">
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {(app.timeline || []).length === 0 && <div className="text-xs text-muted-foreground">No activity yet.</div>}
              {(app.timeline || []).map(ev => (
                <div key={ev.id} className="flex items-start gap-2 text-xs">
                  <Clock className="w-3 h-3 mt-0.5 text-muted-foreground shrink-0" />
                  <div><span className="text-foreground/90">{ev.detail || ev.type}</span><span className="text-muted-foreground"> · {timeAgo(ev.at)}</span></div>
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Follow-up">
            <div className="space-y-2">
              <Input type="date" value={reminderDate} onChange={e => setReminderDate(e.target.value)} className="h-10 rounded-xl" />
              <Input value={reminderMsg} onChange={e => setReminderMsg(e.target.value)} placeholder="What should this remind you to do?" className="h-10 rounded-xl" />
              <Button onClick={addReminder} disabled={addingReminder} className="w-full rounded-xl">Set reminder</Button>
            </div>
            {pendingReminders.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {/* Step 7 — urgency coloring (same reminderUrgency() bucket
                    as the Applications table) plus a Dismiss action; both
                    reuse the existing reminders architecture — create()/
                    remove() already existed, only the UI didn't expose
                    dismiss or any due-date urgency signal. */}
                {pendingReminders.map(r => {
                  const urgency = reminderUrgency(r.due_at)
                  const style = REMINDER_URGENCY_STYLES[urgency] || REMINDER_URGENCY_STYLES.upcoming
                  return (
                    <div key={r.id} className="text-xs p-2 rounded-lg bg-background/40 border border-border/30 flex items-start justify-between gap-2">
                      <div>{r.message} — <span className={style.className}>{new Date(r.due_at).toLocaleDateString()}{urgency === 'overdue' ? ' (overdue)' : urgency === 'today' ? ' (today)' : ''}</span></div>
                      <button onClick={() => dismissReminder(r.id)} disabled={dismissingReminder === r.id} className="text-muted-foreground hover:text-foreground shrink-0" aria-label="Dismiss reminder" title="Dismiss">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </Panel>

          <Panel title="Job details">
            <div className="text-xs space-y-1.5 text-muted-foreground">
              <div><span className="text-foreground/80">Company:</span> {app.company || '—'}</div>
              <div><span className="text-foreground/80">Role:</span> {app.role || '—'}</div>
              <div><span className="text-foreground/80">Source:</span> {app.job_source || app.source || '—'}</div>
              <div><span className="text-foreground/80">Application method:</span> {app.application_method === 'external_portal' ? 'Employer career portal' : app.application_method === 'internal' ? 'NotCookedJobs' : app.application_method === 'email' ? 'Email' : app.application_method ? 'Other' : '—'}</div>
              <div><span className="text-foreground/80">Added:</span> {app.createdAt ? timeAgo(app.createdAt) : '—'}</div>
              {app.application_started_at && <div><span className="text-foreground/80">Portal opened:</span> {timeAgo(app.application_started_at)}</div>}
              {app.applied_at && <div><span className="text-foreground/80">Applied:</span> {timeAgo(app.applied_at)}</div>}
            </div>
          </Panel>
        </div>
      </div>

      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader><DialogTitle>Link resume &amp; ATS report</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <div>
              <label className="text-xs text-muted-foreground">Resume</label>
              <select value={linkResumeId} onChange={e => {
                const next = e.target.value
                setLinkResumeId(next)
                if (next && linkAtsId) { const stillValid = atsReports.some(t => t.id === linkAtsId && t.resumeId === next); if (!stillValid) setLinkAtsId('') }
              }} className="w-full mt-1 h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                <option value="">— none —</option>
                {resumes.map(r => <option key={r.id} value={r.id}>{r.file_name || 'Resume'}{r.job_title ? ` (${r.job_title})` : ''}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground">ATS report</label>
              <select value={linkAtsId} onChange={e => setLinkAtsId(e.target.value)} className="w-full mt-1 h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                <option value="">— none —</option>
                {(linkResumeId ? atsReports.filter(t => t.resumeId === linkResumeId) : atsReports).map(t => <option key={t.id} value={t.id}>Score {t.overall_ats_score ?? '—'}</option>)}
              </select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkOpen(false)}>Cancel</Button>
            <Button onClick={saveLink} disabled={linking} className="bg-purple-500 hover:bg-purple-600">{linking ? 'Linking…' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Room>
  )
}
