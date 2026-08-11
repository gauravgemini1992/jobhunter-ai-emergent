'use client'
import { useEffect, useState } from 'react'
import { Users, Loader2, RefreshCw, Check, X, MailCheck, MoreVertical } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { timeAgo } from '@/packages/utils/format'
import { toast } from 'sonner'

const STATUS_META = {
  pending:  { color: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  approved: { color: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  invited:  { color: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  rejected: { color: 'bg-red-500/15 text-red-300 border-red-500/30' },
}

export default function AdminBetaWaitlistPage() {
  const [items, setItems] = useState([])
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const [r1, r2] = await Promise.all([
        fetch(`/api/admin/beta/waitlist${status ? `?status=${status}` : ''}`, { cache: 'no-store' }),
        fetch('/api/admin/beta/waitlist/summary', { cache: 'no-store' }),
      ])
      if (r1.ok) { const d = await r1.json(); setItems(d.items || []) }
      if (r2.ok) setSummary(await r2.json())
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [status])

  const filtered = q ? items.filter(i => (i.name + ' ' + i.email + ' ' + (i.role || '')).toLowerCase().includes(q.toLowerCase())) : items

  const update = async (id, newStatus) => {
    const r = await fetch(`/api/admin/beta/waitlist/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: newStatus }) })
    if (r.ok) { toast.success(`Marked ${newStatus}`); load() } else toast.error('Failed')
  }

  return (
    <div className="space-y-6">
      <AdminSectionHeader title="Beta Waitlist" subtitle="Approve, invite or reject beta requests. All entries stored in `beta_waitlist`." icon={Users}
        right={<div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => exportCsv('beta_waitlist.csv', filtered)} className="rounded-xl gap-2">Export CSV</Button>
          <Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>
        </div>}
      />

      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <AdminKpiCard icon={Users} label="Total signups" value={summary.total} tone="purple" />
          <AdminKpiCard icon={Users} label="Pending" value={summary.pending} tone="amber" />
          <AdminKpiCard icon={Users} label="Approved" value={summary.approved} tone="sky" />
          <AdminKpiCard icon={MailCheck} label="Invited" value={summary.invited} tone="emerald" />
          <AdminKpiCard icon={X} label="Rejected" value={summary.rejected} tone="red" />
        </div>
      )}

      <GlassCard className="p-4">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, email or role…" className="h-9 rounded-xl bg-secondary/60 border-border/60 max-w-sm" />
          <div className="flex gap-1 ml-auto">{[['', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['invited', 'Invited'], ['rejected', 'Rejected']].map(([k, l]) => (
            <button key={k} onClick={() => setStatus(k)} className={`px-3 py-1.5 text-xs rounded-xl transition ${status === k ? 'bg-purple-500 text-white' : 'bg-secondary/60 hover:bg-secondary'}`}>{l}</button>
          ))}</div>
        </div>
        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
         : filtered.length === 0 ? <AdminEmptyState icon={Users} title="No signups yet" hint="Once users request beta access at /beta, they will appear here." />
         : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30">
                <th className="py-2 pr-2">When</th><th className="pr-2">Name</th><th className="pr-2">Email</th><th className="pr-2">Role</th><th className="pr-2">Exp</th><th className="pr-2">Country</th><th className="pr-2">Status</th><th className="pr-2">Actions</th>
              </tr></thead>
              <tbody>{filtered.map(w => (
                <tr key={w.id} className="border-b border-border/20 hover:bg-white/5">
                  <td className="py-2 pr-2 whitespace-nowrap text-muted-foreground">{timeAgo(w.createdAt)}</td>
                  <td className="pr-2 font-medium">{w.name}{w.job_seeking && <span className="ml-1 text-[9px] text-emerald-400">• active</span>}</td>
                  <td className="pr-2 text-purple-300 max-w-[220px] truncate">{w.email}</td>
                  <td className="pr-2 max-w-[160px] truncate">{w.role}</td>
                  <td className="pr-2">{w.experience}</td>
                  <td className="pr-2">{w.country}</td>
                  <td className="pr-2"><Badge className={STATUS_META[w.status]?.color}>{w.status}</Badge></td>
                  <td className="pr-2"><div className="flex gap-1">
                    {w.status !== 'approved' && <button onClick={() => update(w.id, 'approved')} className="w-7 h-7 rounded-lg grid place-items-center hover:bg-sky-500/20 hover:text-sky-300" title="Approve"><Check className="w-3 h-3" /></button>}
                    {w.status === 'approved' && <button onClick={() => update(w.id, 'invited')} className="w-7 h-7 rounded-lg grid place-items-center hover:bg-emerald-500/20 hover:text-emerald-300" title="Mark invited"><MailCheck className="w-3 h-3" /></button>}
                    {w.status !== 'rejected' && <button onClick={() => update(w.id, 'rejected')} className="w-7 h-7 rounded-lg grid place-items-center hover:bg-red-500/20 hover:text-red-400" title="Reject"><X className="w-3 h-3" /></button>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
         )}
      </GlassCard>
    </div>
  )
}
