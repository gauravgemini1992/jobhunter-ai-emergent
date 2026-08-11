'use client'
import { useEffect, useState, useMemo } from 'react'
import { ThumbsUp, ThumbsDown, RefreshCw, Loader2, MessageSquareText } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminKpiCard, AdminSectionHeader, AdminEmptyState, exportCsv } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { timeAgo } from '@/packages/utils/format'

const RATING_FILTERS = [
  { key: '',     label: 'All' },
  { key: 'up',   label: '👍 Positive' },
  { key: 'down', label: '👎 Negative' },
]

export default function AdminAiFeedbackPage() {
  const [items, setItems] = useState([])
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [rating, setRating] = useState('')
  const [feature, setFeature] = useState('')
  const [provider, setProvider] = useState('')
  const [days, setDays] = useState(30)

  const params = useMemo(() => {
    const q = new URLSearchParams()
    if (rating) q.set('rating', rating)
    if (feature) q.set('feature', feature)
    if (provider) q.set('provider', provider)
    q.set('days', String(days))
    q.set('limit', '300')
    return q.toString()
  }, [rating, feature, provider, days])

  const load = async () => {
    setLoading(true)
    try {
      const [r1, r2] = await Promise.all([
        fetch(`/api/admin/ai-feedback?${params}`, { cache: 'no-store' }),
        fetch(`/api/admin/ai-feedback/summary?days=${days}`, { cache: 'no-store' }),
      ])
      if (r1.ok) { const d = await r1.json(); setItems(d.items || []) }
      if (r2.ok) setSummary(await r2.json())
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [params, days])

  const uniqueFeatures = useMemo(() => Array.from(new Set(items.map(i => i.feature).filter(Boolean))).sort(), [items])
  const uniqueProviders = useMemo(() => Array.from(new Set(items.map(i => i.provider).filter(Boolean))).sort(), [items])

  const positiveTotal = (summary?.byRating || []).find(r => r._id === 'up')?.count || 0
  const negativeTotal = (summary?.byRating || []).find(r => r._id === 'down')?.count || 0
  const total = positiveTotal + negativeTotal
  const approval = total ? Math.round((positiveTotal / total) * 100) : 0

  return (
    <div className="space-y-6">
      <AdminSectionHeader
        title="AI Feedback"
        subtitle="Every 👍/👎 users leave on AI-generated content. This is our prompt optimization engine."
        icon={MessageSquareText}
        right={<div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => exportCsv('ai_feedback.csv', items)} className="rounded-xl gap-2">Export CSV</Button>
          <Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>
        </div>}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <AdminKpiCard icon={ThumbsUp} label="Positive" value={positiveTotal} tone="emerald" />
        <AdminKpiCard icon={ThumbsDown} label="Negative" value={negativeTotal} tone={negativeTotal > positiveTotal ? 'red' : 'amber'} />
        <AdminKpiCard icon={MessageSquareText} label="Total feedback" value={total} tone="purple" />
        <AdminKpiCard icon={ThumbsUp} label={`Approval · ${days}d`} value={total ? `${approval}%` : '—'} tone={approval >= 70 ? 'emerald' : approval >= 50 ? 'amber' : 'red'} />
      </div>

      {summary?.byFeature?.length > 0 && (
        <GlassCard className="p-4">
          <div className="text-sm font-semibold mb-3">Per-feature approval</div>
          <div className="space-y-1.5">
            {summary.byFeature.map((f, i) => {
              const t = (f.up || 0) + (f.down || 0)
              const pct = t ? Math.round((f.up / t) * 100) : 0
              return (
                <div key={i} className="flex items-center gap-3 p-2 rounded-xl hover:bg-white/5">
                  <div className="w-56 truncate text-sm">{f._id}</div>
                  <div className="flex-1 h-2 rounded-full bg-secondary/60 overflow-hidden"><div className="h-full bg-gradient-to-r from-emerald-500 to-purple-500" style={{ width: `${pct}%` }} /></div>
                  <div className="text-xs w-14 text-right">{pct}%</div>
                  <div className="text-[11px] text-muted-foreground w-32 text-right">👍 {f.up || 0} · 👎 {f.down || 0} · {t} total</div>
                </div>
              )
            })}
          </div>
        </GlassCard>
      )}

      <GlassCard className="p-4">
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <div className="flex gap-1">{RATING_FILTERS.map(r => (
            <button key={r.key} onClick={() => setRating(r.key)} className={`px-3 py-1.5 text-xs rounded-xl transition ${rating === r.key ? 'bg-purple-500 text-white' : 'bg-secondary/60 hover:bg-secondary'}`}>{r.label}</button>
          ))}</div>
          <select value={feature} onChange={e => setFeature(e.target.value)} className="h-8 px-2 rounded-xl bg-secondary/60 border border-border/60 text-xs">
            <option value="">All features</option>{uniqueFeatures.map(f => <option key={f} value={f}>{f}</option>)}
          </select>
          <select value={provider} onChange={e => setProvider(e.target.value)} className="h-8 px-2 rounded-xl bg-secondary/60 border border-border/60 text-xs">
            <option value="">All providers</option>{uniqueProviders.map(f => <option key={f} value={f}>{f}</option>)}
          </select>
          <div className="flex gap-1 ml-auto">{[7, 14, 30, 90].map(d => (
            <button key={d} onClick={() => setDays(d)} className={`px-3 py-1.5 text-xs rounded-xl transition ${days === d ? 'bg-purple-500 text-white' : 'bg-secondary/60 hover:bg-secondary'}`}>{d}d</button>
          ))}</div>
        </div>

        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
         : items.length === 0 ? <AdminEmptyState icon={MessageSquareText} title="No feedback yet" hint="Once users interact with AI results, feedback will appear here." />
         : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30">
                <th className="py-2 pr-2">When</th>
                <th className="pr-2">Feature</th>
                <th className="pr-2">Rating</th>
                <th className="pr-2">Provider</th>
                <th className="pr-2">Page</th>
                <th className="pr-2">Note</th>
                <th className="pr-2">Device</th>
                <th className="pr-2">User</th>
              </tr></thead>
              <tbody>{items.map(f => (
                <tr key={f.id} className="border-b border-border/20 hover:bg-white/5">
                  <td className="py-2 pr-2 whitespace-nowrap text-muted-foreground">{timeAgo(f.createdAt)}</td>
                  <td className="pr-2"><Badge variant="outline" className="text-[10px]">{f.feature}</Badge></td>
                  <td className="pr-2">{f.rating === 'up' ? <span className="text-emerald-400">👍</span> : <span className="text-red-400">👎</span>}</td>
                  <td className="pr-2">{f.provider || '—'}</td>
                  <td className="pr-2 max-w-[160px] truncate font-mono text-purple-300">{f.page}</td>
                  <td className="pr-2 max-w-[280px] truncate" title={f.feedback}>{f.feedback || '—'}</td>
                  <td className="pr-2">{f.device}·{f.browser}</td>
                  <td className="pr-2 max-w-[100px] truncate text-muted-foreground text-[10px] font-mono">{f.userId?.slice(0, 10)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
         )}
      </GlassCard>
    </div>
  )
}
