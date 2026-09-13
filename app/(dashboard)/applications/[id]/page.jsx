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
import { ArrowLeft, ExternalLink, CheckCircle2, Clock, Building2, Link2 } from 'lucide-react'
import { timeAgo } from '@/packages/utils/format'

// Stages that mean "already applied or further along" — used only to decide
// whether "Mark as Applied" should still be offered as an action.
const APPLIED_OR_LATER = ['applied', 'recruiter_viewed', 'screening', 'hr_interview', 'technical_interview', 'assignment', 'manager_round', 'final_round', 'offer', 'accepted']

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
  function openEmployerApplication() {
    if (!app?.url) { toast.error('No application URL on file for this job — add one via Link below, or edit it from the Applications list.'); return }
    window.open(app.url, '_blank', 'noopener,noreferrer')
    if (app.stage === 'saved' || app.stage === 'preparing') changeStage('application_started')
  }

  async function markApplied() { await changeStage('applied') }

  async function addNote() {
    if (!note.trim()) return
    setSavingNote(true)
    try {
      const r = await fetch(`/api/applications/${id}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }) })
      if (!r.ok) throw new Error('Could not save note')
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
      if (!r.ok) throw new Error('Could not save reminder')
      setReminderDate(''); setReminderMsg('')
      toast.success('Follow-up reminder set')
      load()
    } catch (e) { toast.error(e.message) } finally { setAddingReminder(false) }
  }

  const checklist = app?.checklist?.length ? app.checklist : DEFAULT_CHECKLIST
  async function toggleChecklistItem(itemId) {
    const next = checklist.map(c => c.id === itemId ? { ...c, done: !c.done } : c)
    setApp(a => ({ ...a, checklist: next })) // optimistic — this field has no dedicated route, just the generic PATCH
    try {
      await fetch(`/api/applications/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checklist: next }) })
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
            <div className="flex flex-wrap gap-2 items-center">
              <Button onClick={openEmployerApplication} className="rounded-2xl gap-2 bg-purple-500 hover:bg-purple-600"><ExternalLink className="w-4 h-4" />Open Employer Application</Button>
              <Button onClick={markApplied} disabled={changingStage || APPLIED_OR_LATER.includes(app.stage)} variant="outline" className="rounded-2xl gap-2">
                <CheckCircle2 className="w-4 h-4" />{APPLIED_OR_LATER.includes(app.stage) ? 'Already marked Applied' : 'Mark as Applied'}
              </Button>
              <select value={app.stage} onChange={e => changeStage(e.target.value)} disabled={changingStage || !stages.length} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                {(stages.length ? stages : [app.stage]).map(s => <option key={s} value={s}>{stageLabels[s] || s}</option>)}
              </select>
            </div>
            {app.url ? (
              <div className="mt-3 text-xs text-muted-foreground truncate">Portal: <a href={app.url} target="_blank" rel="noreferrer" className="text-purple-300 hover:underline">{app.url}</a></div>
            ) : (
              <div className="mt-3 text-xs text-amber-300">No application URL on file for this job.</div>
            )}
          </Panel>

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
              <div className="flex flex-wrap gap-2 text-xs">
                {app.links?.resumeId && <Badge variant="outline">Resume: {resumes.find(r => r.id === app.links.resumeId)?.file_name || 'linked'}</Badge>}
                {app.resume_score_before != null && <Badge variant="outline">Before: {app.resume_score_before}%</Badge>}
                {app.resume_score_after != null && <Badge variant="outline">After: {app.resume_score_after}%</Badge>}
              </div>
            ) : <div className="text-xs text-muted-foreground">No resume or ATS report linked yet.</div>}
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
                {pendingReminders.map(r => (
                  <div key={r.id} className="text-xs p-2 rounded-lg bg-background/40 border border-border/30">{r.message} — <span className="text-muted-foreground">{new Date(r.due_at).toLocaleDateString()}</span></div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Job details">
            <div className="text-xs space-y-1.5 text-muted-foreground">
              <div><span className="text-foreground/80">Company:</span> {app.company || '—'}</div>
              <div><span className="text-foreground/80">Role:</span> {app.role || '—'}</div>
              <div><span className="text-foreground/80">Source:</span> {app.job_source || app.source || '—'}</div>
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
