'use client'
import { useEffect, useState, useMemo } from 'react'
import { Brain, Loader2, RefreshCw, Download, Search } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

export default function AiUsagePage() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/admin/usage'); const d = await r.json()
      setRows(d.items || [])
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])

  const filtered = useMemo(() => {
    if (!q) return rows
    const n = q.toLowerCase()
    return rows.filter(r => (r._id?.provider || '').toLowerCase().includes(n) || (r._id?.operation || '').toLowerCase().includes(n))
  }, [rows, q])

  const totalCalls = rows.reduce((s, r) => s + (r.count || 0), 0)
  const totalErrors = rows.reduce((s, r) => s + (r.errors || 0), 0)
  const totalPrompt = rows.reduce((s, r) => s + (r.total_prompt_chars || 0), 0)
  const totalResp = rows.reduce((s, r) => s + (r.total_response_chars || 0), 0)
  const errorRate = totalCalls ? Math.round((totalErrors / totalCalls) * 100) : 0

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="AI Usage"
        subtitle="Per-provider, per-operation call volume over the last 7 days."
        icon={Brain}
        right={<div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => exportCsv('ai_usage.csv', rows.map(r => ({ provider: r._id?.provider, operation: r._id?.operation, calls: r.count, errors: r.errors, prompt_chars: r.total_prompt_chars, response_chars: r.total_response_chars, avg_latency_ms: Math.round(r.avg_latency || 0) })))} className="rounded-xl gap-2"><Download className="w-3.5 h-3.5" /> Export CSV</Button><Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button></div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={Brain} label="Total AI calls (7d)" value={totalCalls.toLocaleString()} tone="purple" />
        <AdminKpiCard icon={Brain} label="Errors" value={totalErrors.toLocaleString()} tone={errorRate > 5 ? 'red' : 'emerald'} sub={`${errorRate}% error rate`} />
        <AdminKpiCard icon={Brain} label="Prompt chars" value={totalPrompt.toLocaleString()} tone="sky" />
        <AdminKpiCard icon={Brain} label="Response chars" value={totalResp.toLocaleString()} tone="amber" />
      </div>

      <GlassCard className="p-4">
        <div className="flex items-center gap-2 mb-3">
          <Search className="w-3.5 h-3.5 text-muted-foreground" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter by provider or operation…" className="h-9 rounded-xl bg-secondary/60 border-border/60" />
        </div>
        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          : filtered.length === 0 ? <AdminEmptyState icon={Brain} title="No AI calls recorded yet" hint="Once users start using AI-powered features, per-provider metrics will appear here." />
          : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30"><th className="py-2 pr-2">Provider</th><th className="pr-2">Operation</th><th className="pr-2 text-right">Calls</th><th className="pr-2 text-right">Errors</th><th className="pr-2 text-right">Prompt chars</th><th className="pr-2 text-right">Response chars</th><th className="pr-2 text-right">Avg latency</th></tr></thead>
              <tbody>
                {filtered.map((r, i) => (
                  <tr key={i} className="border-b border-border/20">
                    <td className="py-2 pr-2"><Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30">{r._id?.provider}</Badge></td>
                    <td className="pr-2 text-xs">{r._id?.operation}</td>
                    <td className="pr-2 text-right font-semibold">{r.count?.toLocaleString()}</td>
                    <td className={`pr-2 text-right ${r.errors ? 'text-red-400' : 'text-emerald-400'}`}>{r.errors ?? 0}</td>
                    <td className="pr-2 text-right text-muted-foreground">{r.total_prompt_chars?.toLocaleString()}</td>
                    <td className="pr-2 text-right text-muted-foreground">{r.total_response_chars?.toLocaleString()}</td>
                    <td className="pr-2 text-right">{Math.round(r.avg_latency || 0)}ms</td>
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
