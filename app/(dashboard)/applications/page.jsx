'use client'
// Step 5 — Application Command Center: upgraded Applications list.
//
// This is the SAME route/page as before (upgraded, not duplicated) — it now
// defaults to a sortable/filterable Table view with the columns the
// Application Command Center calls for (Company, Role, Stage, Applied,
// ATS Score, Follow-up, Source), while keeping the original Kanban Board
// view available via a toggle rather than deleting it outright. Per-row
// stage changes and resume/ATS linking now live in the Application
// Workspace (/applications/[id]) instead of being duplicated here — every
// row's primary action is "Open," which is also what a row click does.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table'
import { Plus, Trash2, Building2, ArrowUpDown, LayoutGrid, List, ExternalLink, Bell, AlertCircle } from 'lucide-react'
import { toast } from 'sonner'
import { planRefusalMessage } from '@/lib/billing/limit-error'
import { APPLICATION_STATUS } from '@/packages/config/constants'
import { motion } from 'framer-motion'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { NovaEmptyState, NOVA_EMPTY_PRESETS } from '@/packages/ui/nova/NovaEmptyState'
import { timeAgo } from '@/packages/utils/format'
import { reminderUrgency, REMINDER_URGENCY_STYLES } from '@/packages/utils/application-status'

const COLUMN_STYLES = {
  saved: 'from-slate-400/20 to-slate-400/0',
  preparing: 'from-sky-500/20 to-sky-500/0',
  application_started: 'from-indigo-500/20 to-indigo-500/0',
  applied: 'from-blue-500/20 to-blue-500/0',
  recruiter_viewed: 'from-indigo-500/20 to-indigo-500/0',
  screening: 'from-cyan-500/20 to-cyan-500/0',
  hr_interview: 'from-pink-500/20 to-pink-500/0',
  technical_interview: 'from-purple-500/20 to-purple-500/0',
  assignment: 'from-cyan-500/20 to-cyan-500/0',
  manager_round: 'from-violet-500/20 to-violet-500/0',
  final_round: 'from-fuchsia-500/20 to-fuchsia-500/0',
  offer: 'from-emerald-500/20 to-emerald-500/0',
  accepted: 'from-green-500/20 to-green-500/0',
  rejected: 'from-red-500/20 to-red-500/0',
  withdrawn: 'from-neutral-500/20 to-neutral-500/0',
  closed: 'from-neutral-600/20 to-neutral-600/0',
}

const SORT_OPTIONS = [
  { code: 'newest', label: 'Newest first' },
  { code: 'oldest', label: 'Oldest first' },
  { code: 'company', label: 'Company (A–Z)' },
  { code: 'ats_score', label: 'ATS Score (high→low)' },
  { code: 'follow_up', label: 'Follow-up (soonest)' },
]

const ACTIVE_INTERVIEW_STAGES = ['technical_interview', 'hr_interview', 'manager_round', 'final_round']

export default function ApplicationsPage() {
  const router = useRouter()
  const [items, setItems] = useState([])
  const [cfg, setCfg] = useState(null)
  const [truncated, setTruncated] = useState(false)
  const [company, setCompany] = useState(''); const [role, setRole] = useState('')
  const [view, setView] = useState('table')
  const [q, setQ] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const [sortBy, setSortBy] = useState('newest')

  const load = async () => {
    const [ar, cr] = await Promise.all([fetch('/api/applications'), fetch('/api/applications/config')])
    const [ad, cd] = await Promise.all([ar.json(), cr.json().catch(() => null)])
    setItems(ad.items || [])
    setTruncated(!!ad.truncated)
    setCfg(cd)
  }
  useEffect(() => { load() }, [])

  const add = async () => {
    if (!company || !role) { toast.error('Company and role required'); return }
    const r = await fetch('/api/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ company, role, status: 'wishlist' }) })
    if (r.ok) { toast.success('Added'); setCompany(''); setRole(''); load(); return }
    // The tracker is a tool on the plan: when it is refused, say why in the plan's own words instead of doing nothing.
    const d = await r.json().catch(() => null)
    toast.error(planRefusalMessage(d, r.status) || 'Could not add this application')
  }
  const del = async (id) => {
    if (!confirm('Delete?')) return
    const r = await fetch(`/api/applications/${id}`, { method: 'DELETE' })
    if (!r.ok) { const d = await r.json().catch(() => null); toast.error(planRefusalMessage(d, r.status) || 'Could not delete this application'); return }
    load()
  }
  const open = (id) => router.push(`/applications/${id}`)

  const stageLabels = cfg?.stage_labels || {}
  const stages = cfg?.stages?.length ? cfg.stages : APPLICATION_STATUS

  const filtered = items.filter(a => {
    if (stageFilter && a.stage !== stageFilter) return false
    if (q) {
      const hay = `${a.company || ''} ${a.role || ''}`.toLowerCase()
      if (!hay.includes(q.toLowerCase())) return false
    }
    return true
  })
  const sorted = [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'oldest': return new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
      case 'company': return (a.company || '').localeCompare(b.company || '')
      case 'ats_score': return (b.resume_score_after ?? b.snapshot?.ats_score ?? -1) - (a.resume_score_after ?? a.snapshot?.ats_score ?? -1)
      case 'follow_up': {
        if (!a.next_reminder_due_at && !b.next_reminder_due_at) return 0
        if (!a.next_reminder_due_at) return 1
        if (!b.next_reminder_due_at) return -1
        return new Date(a.next_reminder_due_at) - new Date(b.next_reminder_due_at)
      }
      case 'newest':
      default: return new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
    }
  })

  return (
    <Room tone="applications">
      <RoomHeader
        chapterN="07"
        chapterTitle="Command Center"
        title="Every application"
        emphasis="flows through your OS."
        narrator={`${items.length} in pipeline · ${items.filter(i => ['offer', 'accepted'].includes(i.stage)).length} offers · ${items.filter(i => ACTIVE_INTERVIEW_STAGES.includes(i.stage)).length} interviews live`}
        tone="cyan"
        kpis={[
          { label: 'In pipeline', value: items.length },
          { label: 'Interviewing', value: items.filter(i => ACTIVE_INTERVIEW_STAGES.includes(i.stage)).length },
          { label: 'Offers', value: items.filter(i => ['offer', 'accepted'].includes(i.stage)).length },
          { label: 'Follow-ups due', value: items.filter(i => i.next_reminder_due_at).length },
          // Step 7 — same reminderUrgency() bucket used on the Follow-up
          // column below, so this count and the red dates always agree.
          { label: 'Overdue', value: items.filter(i => reminderUrgency(i.next_reminder_due_at) === 'overdue').length },
        ]}
      />
      {truncated && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Showing your {items.length} most recent applications. Older ones aren&apos;t deleted — narrowing your search will help until pagination lands here.
        </div>
      )}
      <div data-nova-tour="applications-board" className="space-y-6">

      <GlassCard strong className="p-4 flex flex-col md:flex-row gap-3">
        <Input value={company} onChange={e => setCompany(e.target.value)} placeholder="Company" className="h-11 bg-secondary/60 border-border/60 rounded-2xl md:w-56" />
        <Input value={role} onChange={e => setRole(e.target.value)} placeholder="Role" className="h-11 bg-secondary/60 border-border/60 rounded-2xl flex-1" />
        <Button onClick={add} className="h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-5"><Plus className="w-4 h-4" /> Add</Button>
      </GlassCard>

      {items.length === 0 && (
        <NovaEmptyState {...NOVA_EMPTY_PRESETS.no_applications} />
      )}

      {items.length > 0 && (
        <>
        <GlassCard className="p-3 flex flex-wrap items-center gap-2">
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search company or role…" className="h-10 rounded-xl flex-1 min-w-[180px]" />
          <select value={stageFilter} onChange={e => setStageFilter(e.target.value)} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-3 text-sm">
            <option value="">All stages</option>
            {stages.map(s => <option key={s} value={s}>{stageLabels[s] || s}</option>)}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <ArrowUpDown className="w-3.5 h-3.5" />
            <select value={sortBy} onChange={e => setSortBy(e.target.value)} className="h-10 rounded-xl bg-secondary/60 border border-border/60 px-2 text-sm">
              {SORT_OPTIONS.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}
            </select>
          </label>
          <div className="ml-auto flex items-center gap-1 bg-secondary/40 rounded-xl p-1">
            <button onClick={() => setView('table')} className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 ${view === 'table' ? 'bg-purple-500 text-white' : 'text-muted-foreground'}`}><List className="w-3.5 h-3.5" />Table</button>
            <button onClick={() => setView('board')} className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 ${view === 'board' ? 'bg-purple-500 text-white' : 'text-muted-foreground'}`}><LayoutGrid className="w-3.5 h-3.5" />Board</button>
          </div>
        </GlassCard>

        {view === 'table' ? (
          <GlassCard className="p-0 overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Company</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Stage</TableHead>
                    <TableHead>Applied</TableHead>
                    <TableHead>ATS Score</TableHead>
                    <TableHead>Follow-up</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sorted.map(a => (
                    <TableRow key={a.id} className="cursor-pointer hover:bg-white/5" onClick={() => open(a.id)}>
                      <TableCell className="font-medium">{a.company || '—'}</TableCell>
                      <TableCell>{a.role || '—'}</TableCell>
                      <TableCell><Badge variant="outline" className="text-[10px]">{stageLabels[a.stage] || a.stage}</Badge></TableCell>
                      <TableCell className="text-xs text-muted-foreground">{a.applied_at ? timeAgo(a.applied_at) : '—'}</TableCell>
                      <TableCell className="text-xs">{a.resume_score_after ?? a.snapshot?.ats_score ?? '—'}</TableCell>
                      <TableCell className="text-xs">
                        {a.next_reminder_due_at ? (() => {
                          const urgency = reminderUrgency(a.next_reminder_due_at)
                          const style = REMINDER_URGENCY_STYLES[urgency] || REMINDER_URGENCY_STYLES.upcoming
                          return (
                            <span className={`inline-flex items-center gap-1 ${style.className}`} title={style.label}>
                              <Bell className="w-3 h-3" />{new Date(a.next_reminder_due_at).toLocaleDateString()}
                              {urgency === 'overdue' && <span className="text-[9px] uppercase tracking-wide">· overdue</span>}
                            </span>
                          )
                        })() : '—'}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground truncate max-w-[120px]">{a.job_source || a.source || '—'}</TableCell>
                      <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => open(a.id)} className="h-8 rounded-lg gap-1"><ExternalLink className="w-3 h-3" />Open</Button>
                          <button onClick={() => del(a.id)} className="text-red-400 opacity-40 hover:opacity-100 w-8 h-8 grid place-items-center"><Trash2 className="w-3.5 h-3.5" /></button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {sorted.length === 0 && (
                    <TableRow><TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-8">No applications match these filters.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </GlassCard>
        ) : (
          <div className="overflow-x-auto scrollbar-thin -mx-2 px-2">
            <div className="flex gap-3 min-w-max pb-2">
              {stages.map(stage => {
                const cards = sorted.filter(i => i.stage === stage)
                return (
                  <div key={stage} className={`glass rounded-3xl p-4 w-[260px] min-h-[400px] bg-gradient-to-b ${COLUMN_STYLES[stage] || COLUMN_STYLES.saved}`}>
                    <div className="flex items-center justify-between mb-3">
                      <div className="text-sm font-semibold">{stageLabels[stage] || stage}</div>
                      <Badge className="bg-white/5 border-white/10 text-muted-foreground">{cards.length}</Badge>
                    </div>
                    <div className="space-y-2">
                      {cards.map(a => (
                        <motion.div key={a.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="p-3 rounded-2xl bg-background/60 border border-white/5 cursor-pointer" onClick={() => open(a.id)}>
                          <div className="flex items-start gap-2">
                            <div className="w-8 h-8 rounded-xl bg-purple-500/15 grid place-items-center shrink-0"><Building2 className="w-3.5 h-3.5 text-purple-400" /></div>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium truncate">{a.role}</div>
                              <div className="text-xs text-muted-foreground truncate">{a.company}</div>
                            </div>
                            <button onClick={(e) => { e.stopPropagation(); del(a.id) }} className="text-red-400 opacity-40 hover:opacity-100"><Trash2 className="w-3.5 h-3.5" /></button>
                          </div>
                          {(a.resume_score_after != null || a.snapshot?.ats_score != null) && (
                            <div className="flex flex-wrap gap-1 mt-2">
                              <Badge variant="outline" className="text-[9px] px-1.5 py-0">ATS: {a.resume_score_after ?? a.snapshot?.ats_score}%</Badge>
                            </div>
                          )}
                        </motion.div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}
        </>
      )}
      </div>
    </Room>
  )
}
