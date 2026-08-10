'use client'
import { useEffect, useState, useMemo } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Bug, Search, Loader2, Download, RefreshCw, ExternalLink, ChevronRight } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { timeAgo } from '@/packages/utils/format'

export default function ErrorsPage() {
  const [summary, setSummary] = useState([])
  const [recent, setRecent] = useState([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState(null)

  const load = async () => {
    setLoading(true)
    try {
      const [s, r] = await Promise.all([
        fetch('/api/admin/errors/summary').then(x => x.json()),
        fetch('/api/admin/errors/recent').then(x => x.json()),
      ])
      setSummary(s.items || [])
      setRecent(r.items || [])
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const filtered = useMemo(() => {
    if (!q) return recent
    const needle = q.toLowerCase()
    return recent.filter(e =>
      (e.message || '').toLowerCase().includes(needle) ||
      (e.url || '').toLowerCase().includes(needle) ||
      (e.userId || '').toLowerCase().includes(needle)
    )
  }, [recent, q])

  const totalErrors = summary.reduce((s, r) => s + (r.count || 0), 0)

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Errors"
        subtitle="Client-side crashes reported by the error boundary. Last 24h grouped, last 200 raw."
        icon={Bug}
        right={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => exportCsv('errors.csv', recent)} className="rounded-xl gap-2"><Download className="w-3.5 h-3.5" /> Export CSV</Button><Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button></div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={Bug} label="Total errors 24h" value={totalErrors} tone="red" />
        <AdminKpiCard icon={Bug} label="Distinct messages" value={summary.length} tone="amber" />
        <AdminKpiCard icon={Bug} label="Recent captured" value={recent.length} tone="purple" />
        <AdminKpiCard icon={Bug} label="Top error count" value={summary[0]?.count || 0} tone="sky" sub={summary[0]?.message?.slice(0, 32) || '—'} />
      </div>

      <GlassCard className="p-4">
        <div className="text-sm font-semibold mb-3">Top messages · 24h</div>
        {summary.length === 0 ? (
          <AdminEmptyState icon={Bug} title="No errors captured in the last 24h" hint="That's a good thing. Client crashes will surface here automatically." />
        ) : (
          <div className="space-y-1.5">
            {summary.slice(0, 12).map((s, i) => (
              <div key={i} className="flex items-center gap-3 p-2 rounded-xl hover:bg-white/5">
                <div className="w-16 shrink-0"><Badge className="bg-red-500/15 text-red-300 border-red-500/25">× {s.count}</Badge></div>
                <div className="flex-1 min-w-0 text-xs truncate" title={s.message}>{s.message}</div>
                <div className="text-[10px] text-muted-foreground shrink-0">{timeAgo(s.latest)}</div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      <GlassCard className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <Search className="w-3.5 h-3.5 text-muted-foreground" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by message, URL or userId…" className="h-9 rounded-xl bg-secondary/60 border-border/60" />
          <Badge variant="outline">{filtered.length}</Badge>
        </div>
        {loading ? (
          <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading errors…</div>
        ) : filtered.length === 0 ? (
          <AdminEmptyState icon={Bug} title="No matching errors" hint="Try widening the filter or refresh." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30">
                  <th className="py-2 pr-2">When</th>
                  <th className="pr-2">Message</th>
                  <th className="pr-2">URL</th>
                  <th className="pr-2">User</th>
                  <th className="pr-2"></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(e => (
                  <tr key={e.id} className="border-b border-border/20 hover:bg-white/5 cursor-pointer" onClick={() => setSelected(e)}>
                    <td className="py-2 pr-2 whitespace-nowrap text-muted-foreground">{timeAgo(e.createdAt)}</td>
                    <td className="pr-2 max-w-[420px] truncate" title={e.message}>{e.message}</td>
                    <td className="pr-2 max-w-[220px] truncate text-purple-300" title={e.url}>{e.url || '—'}</td>
                    <td className="pr-2 max-w-[120px] truncate">{e.userId || <span className="text-muted-foreground">anon</span>}</td>
                    <td className="pr-2"><ChevronRight className="w-3.5 h-3.5 text-muted-foreground" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      <Sheet open={!!selected} onOpenChange={o => !o && setSelected(null)}>
        <SheetContent className="bg-background/95 backdrop-blur border-border/60 sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle className="flex items-center gap-2"><Bug className="w-4 h-4 text-red-400" /> Error detail</SheetTitle></SheetHeader>
          {selected && (
            <div className="space-y-3 mt-4 text-xs">
              <Field label="Message" value={selected.message} />
              <Field label="Digest" value={selected.digest || '—'} />
              <Field label="URL"     value={selected.url || '—'} link />
              <Field label="User"    value={selected.userId || 'anonymous'} />
              <Field label="Source"  value={selected.source} />
              <Field label="Agent"   value={selected.user_agent || '—'} />
              <Field label="When"    value={selected.createdAt} />
              {selected.stack && (
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Stack</div>
                  <pre className="bg-background/40 border border-border/40 rounded-xl p-3 text-[10px] whitespace-pre-wrap break-all">{selected.stack}</pre>
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}

function Field({ label, value, link }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      {link && value?.startsWith('http')
        ? <a href={value} target="_blank" rel="noreferrer" className="text-purple-300 break-all hover:underline flex items-center gap-1">{value} <ExternalLink className="w-3 h-3" /></a>
        : <div className="break-all">{value}</div>}
    </div>
  )
}
