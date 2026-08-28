'use client'
import { useEffect, useState, useMemo } from 'react'
import { ScrollText, Loader2, RefreshCw, Download, Search } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { timeAgo } from '@/packages/utils/format'
import { cn } from '@/packages/utils/cn'

const LEVEL = {
  error: 'bg-red-500/15 text-red-300 border-red-500/25',
  warn:  'bg-amber-500/15 text-amber-300 border-amber-500/25',
  info:  'bg-purple-500/15 text-purple-300 border-purple-500/25',
}

export default function LogsPage() {
  const [events, setEvents] = useState([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [level, setLevel] = useState('all')

  const load = async () => {
    setLoading(true)
    try { const r = await fetch('/api/admin/logs?limit=200'); const d = await r.json(); setEvents(d.events || []) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const filtered = useMemo(() => {
    return events.filter(e => {
      if (level !== 'all' && e.level !== level) return false
      if (q) { const n = q.toLowerCase(); if (!((e.message || '').toLowerCase().includes(n) || (e.type || '').toLowerCase().includes(n))) return false }
      return true
    })
  }, [events, q, level])

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="Logs"
        subtitle="Cross-collection operational stream: errors, feedback, user activity."
        icon={ScrollText}
        right={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => exportCsv('logs.csv', filtered)} className="rounded-xl gap-2"><Download className="w-3.5 h-3.5" /> Export</Button><Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button></div>}
      />

      <GlassCard className="p-4">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <Search className="w-3.5 h-3.5 text-muted-foreground" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter…" className="h-9 flex-1 min-w-[200px] rounded-xl bg-secondary/60 border-border/60" />
          <div className="flex gap-1">
            {['all', 'error', 'warn', 'info'].map(l => (
              <Button key={l} size="sm" variant={level === l ? 'default' : 'outline'} onClick={() => setLevel(l)} className={cn('rounded-xl h-8 px-3 text-xs capitalize', level === l && 'bg-purple-500 hover:bg-purple-600')}>{l}</Button>
            ))}
          </div>
          <Badge variant="outline">{filtered.length}</Badge>
        </div>

        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          : filtered.length === 0 ? <AdminEmptyState icon={ScrollText} title="Log stream is empty" hint="Try clearing the filter or wait for activity." />
          : (
          <div className="space-y-1 max-h-[70vh] overflow-y-auto">
            {filtered.map((e, i) => (
              <div key={i} className="flex items-start gap-3 p-2 rounded-xl hover:bg-white/5 text-xs">
                <div className="w-24 shrink-0 text-muted-foreground text-[10px]">{timeAgo(e.createdAt)}</div>
                <Badge className={cn('shrink-0 text-[10px]', LEVEL[e.level] || LEVEL.info)}>{e.level}</Badge>
                <div className="w-32 shrink-0 text-muted-foreground text-[10px] truncate" title={e.type}>{e.type}</div>
                <div className="flex-1 min-w-0 truncate">{e.message}</div>
                {e.meta?.userId && <div className="text-[10px] text-muted-foreground shrink-0 truncate max-w-[80px]">{e.meta.userId}</div>}
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </div>
  )
}
