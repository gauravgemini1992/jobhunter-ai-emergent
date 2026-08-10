'use client'
import { useEffect, useState } from 'react'
import { Users, Search, Loader2, RefreshCw, Download } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { timeAgo } from '@/packages/utils/format'

export default function UsersPage() {
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)

  const load = async (query = q) => {
    setLoading(true)
    try {
      const url = `/api/admin/users?limit=100${query ? `&q=${encodeURIComponent(query)}` : ''}`
      const r = await fetch(url); const d = await r.json()
      setRows(d.items || []); setTotal(d.total || 0)
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Users"
        subtitle="Signed-up users with per-user activity snapshots."
        icon={Users}
        right={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => exportCsv('users.csv', rows)} className="rounded-xl gap-2"><Download className="w-3.5 h-3.5" /> Export</Button><Button size="sm" variant="outline" onClick={() => load(q)} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button></div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={Users} label="Total users"    value={total} tone="purple" />
        <AdminKpiCard icon={Users} label="Loaded"         value={rows.length} tone="sky" />
        <AdminKpiCard icon={Users} label="Paying"         value={rows.filter(u => u.subscription).length} tone="emerald" />
        <AdminKpiCard icon={Users} label="With resume"    value={rows.filter(u => u.resumes > 0).length} tone="amber" />
      </div>

      <GlassCard className="p-4">
        <form onSubmit={e => { e.preventDefault(); load(q) }} className="flex items-center gap-2 mb-3">
          <Search className="w-3.5 h-3.5 text-muted-foreground" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by email, name or Clerk ID…" className="h-9 rounded-xl bg-secondary/60 border-border/60" />
          <Button size="sm" type="submit" className="h-9 rounded-xl bg-purple-500 hover:bg-purple-600">Search</Button>
        </form>

        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          : rows.length === 0 ? <AdminEmptyState icon={Users} title="No users yet" hint="Users are created on first sign-in via Clerk webhook or on-demand." />
          : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30"><th className="py-2 pr-2">Email</th><th className="pr-2">Name</th><th className="pr-2">Joined</th><th className="pr-2 text-right">Resumes</th><th className="pr-2 text-right">ATS</th><th className="pr-2 text-right">Apps</th><th className="pr-2">Tier</th></tr></thead>
              <tbody>
                {rows.map(u => (
                  <tr key={u.id} className="border-b border-border/20">
                    <td className="py-2 pr-2 font-mono text-purple-300 max-w-[220px] truncate" title={u.email}>{u.email}</td>
                    <td className="pr-2">{u.full_name || '—'}</td>
                    <td className="pr-2 text-muted-foreground">{timeAgo(u.createdAt)}</td>
                    <td className="pr-2 text-right">{u.resumes}</td>
                    <td className="pr-2 text-right">{u.ats_reports}</td>
                    <td className="pr-2 text-right">{u.applications}</td>
                    <td className="pr-2">{u.subscription ? <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/25">{u.subscription.plan}</Badge> : <Badge variant="outline" className="text-muted-foreground">{u.tier}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  )
}
