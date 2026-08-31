'use client'
import { useEffect, useState } from 'react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Plus, Trash2, Building2, Link2, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { APPLICATION_STATUS, APPLICATION_STATUS_LABELS } from '@/packages/config/constants'
import { motion } from 'framer-motion'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { NovaEmptyState, NOVA_EMPTY_PRESETS } from '@/packages/ui/nova/NovaEmptyState'
import { timeAgo } from '@/packages/utils/format'

const COLUMN_STYLES = {
  wishlist: 'from-slate-500/20 to-slate-500/0', saved: 'from-slate-400/20 to-slate-400/0',
  applied: 'from-blue-500/20 to-blue-500/0', recruiter_contacted: 'from-indigo-500/20 to-indigo-500/0',
  assessment: 'from-cyan-500/20 to-cyan-500/0', interview_r1: 'from-purple-500/20 to-purple-500/0',
  interview_r2: 'from-fuchsia-500/20 to-fuchsia-500/0', manager: 'from-violet-500/20 to-violet-500/0',
  hr: 'from-pink-500/20 to-pink-500/0', offer: 'from-emerald-500/20 to-emerald-500/0',
  accepted: 'from-green-500/20 to-green-500/0', rejected: 'from-red-500/20 to-red-500/0',
  archived: 'from-neutral-500/20 to-neutral-500/0',
}

export default function ApplicationsPage() {
  const [items, setItems] = useState([])
  const [company, setCompany] = useState(''); const [role, setRole] = useState('')

  // ROUND 6 — APPLICATION WORKFLOW: applications already carry a `links`
  // object (resumeId/resumeVersionId/atsReportId/...) and a compact
  // `snapshot` (ats_score/interview_readiness/career_readiness_pct) via the
  // existing applicationsService.link()/buildSnapshot() backend — nothing
  // on the server changed here. This page previously never read either
  // field. resumes/reports are fetched once (cheap list calls, no LLM work)
  // purely to label whichever resume/report is already linked.
  const [resumes, setResumes] = useState([])
  const [atsReports, setAtsReports] = useState([])
  const [linkFor, setLinkFor] = useState(null)      // application being linked
  const [linkResumeId, setLinkResumeId] = useState('')
  const [linkAtsId, setLinkAtsId] = useState('')
  const [linking, setLinking] = useState(false)

  const load = async () => {
    const [ar, rr, tr] = await Promise.all([
      fetch('/api/applications'), fetch('/api/resume/list'), fetch('/api/ats/list'),
    ])
    const [ad, rd, td] = await Promise.all([ar.json(), rr.json().catch(() => ({})), tr.json().catch(() => ({}))])
    setItems(ad.items || [])
    setResumes(rd.items || [])
    setAtsReports(td.items || [])
  }
  useEffect(() => { load() }, [])

  const resumeLabel = (id) => { const r = resumes.find(x => x.id === id); return r ? (r.job_title ? `${r.file_name || 'Resume'} (${r.job_title})` : (r.file_name || 'Resume')) : null }

  const openLinkDialog = (app) => {
    setLinkFor(app)
    setLinkResumeId(app.links?.resumeId || '')
    setLinkAtsId(app.links?.atsReportId || '')
  }
  const saveLink = async () => {
    if (!linkFor) return
    setLinking(true)
    try {
      const r = await fetch(`/api/applications/${linkFor.id}/link`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId: linkResumeId || null, atsReportId: linkAtsId || null }) })
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || 'Linking failed') }
      toast.success('Linked — JD Match, ATS and readiness will refresh below')
      setLinkFor(null); load()
    } catch (e) { toast.error(e.message) } finally { setLinking(false) }
  }

  const add = async () => {
    if (!company || !role) { toast.error('Company and role required'); return }
    const r = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company, role, status: 'wishlist' }) })
    if (r.ok) { toast.success('Added'); setCompany(''); setRole(''); load() }
  }
  const move = async (id, status) => { await fetch(`/api/applications/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }); load() }
  const del = async (id) => { if (!confirm('Delete?')) return; await fetch(`/api/applications/${id}`, { method: 'DELETE' }); load() }

  const stageCount = (s) => items.filter(i => i.status === s).length
  return (
    <Room tone="applications">
      <RoomHeader
        chapterN="07"
        chapterTitle="Command Center"
        title="Every application"
        emphasis="flows through your OS."
        narrator={`${items.length} in pipeline · ${stageCount('offer') + stageCount('accepted')} offers · ${stageCount('interview_r1') + stageCount('interview_r2')} interviews live`}
        tone="cyan"
        kpis={[
          { label: 'In pipeline', value: items.length },
          { label: 'Interviewing', value: stageCount('interview_r1') + stageCount('interview_r2') + stageCount('manager') + stageCount('hr') },
          { label: 'Offers', value: stageCount('offer') + stageCount('accepted') },
          { label: 'Wishlist', value: stageCount('wishlist') + stageCount('saved') },
        ]}
      />
      <div data-nova-tour="applications-board" className="space-y-6">

      <GlassCard strong className="p-4 flex flex-col md:flex-row gap-3">
        <Input value={company} onChange={e => setCompany(e.target.value)} placeholder="Company" className="h-11 bg-secondary/60 border-border/60 rounded-2xl md:w-56" />
        <Input value={role} onChange={e => setRole(e.target.value)} placeholder="Role" className="h-11 bg-secondary/60 border-border/60 rounded-2xl flex-1" />
        <Button onClick={add} className="h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-5"><Plus className="w-4 h-4" /> Add</Button>
      </GlassCard>

      {/* v4.1 Phase 7 — Nova empty state when the whole pipeline is empty */}
      {items.length === 0 && (
        <NovaEmptyState {...NOVA_EMPTY_PRESETS.no_applications} />
      )}

      <div className="overflow-x-auto scrollbar-thin -mx-2 px-2">
        <div className="flex gap-3 min-w-max pb-2">
          {APPLICATION_STATUS.map(status => {
            const cards = items.filter(i => i.status === status)
            return (
              <div key={status} className={`glass rounded-3xl p-4 w-[260px] min-h-[400px] bg-gradient-to-b ${COLUMN_STYLES[status]}`}>
                <div className="flex items-center justify-between mb-3">
                  <div className="text-sm font-semibold">{APPLICATION_STATUS_LABELS[status]}</div>
                  <Badge className="bg-white/5 border-white/10 text-muted-foreground">{cards.length}</Badge>
                </div>
                <div className="space-y-2">
                  {cards.map(a => {
                    const linkedResumeLabel = a.links?.resumeId ? resumeLabel(a.links.resumeId) : null
                    const atsScore = a.snapshot?.ats_score
                    const jdMatch = a.snapshot?.career_readiness_pct
                    const interviewScore = a.snapshot?.interview_readiness
                    return (
                    <motion.div key={a.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="p-3 rounded-2xl bg-background/60 border border-white/5">
                      <div className="flex items-start gap-2">
                        <div className="w-8 h-8 rounded-xl bg-purple-500/15 grid place-items-center shrink-0"><Building2 className="w-3.5 h-3.5 text-purple-400" /></div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate">{a.role}</div>
                          <div className="text-xs text-muted-foreground truncate">{a.company}</div>
                        </div>
                        <button onClick={() => del(a.id)} className="text-red-400 opacity-40 hover:opacity-100"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>

                      {/* ROUND 6 — APPLICATION WORKFLOW: Job → Resume Version → Application status,
                          read from application.links + application.snapshot (both already computed
                          server-side by applicationsService.link()). */}
                      {linkedResumeLabel && (
                        <div className="mt-2 text-[10px] text-muted-foreground truncate flex items-center gap-1"><FileText className="w-3 h-3 shrink-0" />Applied with: <span className="text-foreground/80 truncate">{linkedResumeLabel}</span></div>
                      )}
                      {(atsScore != null || jdMatch != null || interviewScore != null) && (
                        <div className="flex flex-wrap gap-1 mt-2">
                          {jdMatch != null && <Badge variant="outline" className="text-[9px] px-1.5 py-0">JD Match: {jdMatch}%</Badge>}
                          {atsScore != null && <Badge variant="outline" className="text-[9px] px-1.5 py-0">ATS: {atsScore}%</Badge>}
                          {interviewScore != null && <Badge variant="outline" className="text-[9px] px-1.5 py-0">Interview: {interviewScore}%</Badge>}
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 mt-2">
                        <select value={a.status} onChange={e => move(a.id, e.target.value)} className="flex-1 text-xs bg-background/60 border border-border/40 rounded-lg px-2 py-1.5">
                          {APPLICATION_STATUS.map(s => <option key={s} value={s}>→ {APPLICATION_STATUS_LABELS[s]}</option>)}
                        </select>
                        <button onClick={() => openLinkDialog(a)} title="Link a resume version / ATS report" className="w-8 h-8 shrink-0 rounded-lg bg-secondary/60 hover:bg-purple-500/20 grid place-items-center"><Link2 className="w-3.5 h-3.5" /></button>
                      </div>
                    </motion.div>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      </div>
      </div>

      <Dialog open={!!linkFor} onOpenChange={(o) => !o && setLinkFor(null)}>
        <DialogContent className="max-w-md rounded-3xl">
          <DialogHeader><DialogTitle>Link resume &amp; ATS report{linkFor ? ` — ${linkFor.role} @ ${linkFor.company}` : ''}</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <div>
              <label className="text-xs text-muted-foreground">Resume version applied with</label>
              <select value={linkResumeId} onChange={e => {
                const nextResumeId = e.target.value
                setLinkResumeId(nextResumeId)
                // ROUND 7 FIX: if the currently-picked ATS report doesn't belong
                // to the newly-selected resume, drop it rather than silently
                // keeping a now-mismatched pair queued up to save.
                if (nextResumeId && linkAtsId) {
                  const stillValid = atsReports.some(t => t.id === linkAtsId && t.resumeId === nextResumeId)
                  if (!stillValid) setLinkAtsId('')
                }
              }} className="w-full mt-1 h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                <option value="">— none —</option>
                {resumes.map(r => <option key={r.id} value={r.id}>{r.file_name || 'Resume'}{r.job_title ? ` (${r.job_title})` : ''}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-muted-foreground">ATS report (drives ATS score shown on the board)</label>
              <select value={linkAtsId} onChange={e => setLinkAtsId(e.target.value)} className="w-full mt-1 h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
                <option value="">— none —</option>
                {/* ROUND 7 FIX: this used to list every ATS report the user
                    has ever run, regardless of which resume they belonged
                    to — a user could pick "Resume A" above and a report
                    scored against an entirely unrelated "Resume B" here,
                    and nothing stopped it. The Applications board then
                    showed that ATS score/JD-match as if it applied to the
                    linked resume, which is stale/incorrect data. Once a
                    resume is selected, only reports for THAT resume are
                    offered; with no resume selected yet, show all reports
                    so the dropdown still starts populated. */}
                {(linkResumeId ? atsReports.filter(t => t.resumeId === linkResumeId) : atsReports).map(t => <option key={t.id} value={t.id}>Score {t.overall_ats_score ?? '—'} · {t.createdAt ? timeAgo(t.createdAt) : ''}</option>)}
              </select>
            </div>
            <p className="text-[11px] text-muted-foreground">JD Match and Interview readiness are computed automatically from the linked resume and this application's role/JD — no separate step needed.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkFor(null)}>Cancel</Button>
            <Button onClick={saveLink} disabled={linking} className="bg-purple-500 hover:bg-purple-600">{linking ? 'Linking…' : 'Save Link'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Room>
  )
}
