'use client'
import { useEffect, useState, useMemo } from 'react'
import { Search, RefreshCw, Loader2, Eye, EyeOff, Trash2, ExternalLink, Filter } from 'lucide-react'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { AdminSectionHeader, AdminEmptyState, AdminKpiCard } from '@/packages/ui/admin/primitives'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { timeAgo } from '@/packages/utils/format'

const CATEGORIES = ['all', 'resume-examples', 'interview-questions', 'career-roadmap', 'salary', 'company']

export default function AdminSeoPage() {
  const [items, setItems] = useState([])
  const [audit, setAudit] = useState(null)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')

  const load = async () => {
    setLoading(true)
    try {
      const [r1, r2] = await Promise.all([
        fetch(`/api/admin/seo?limit=500${cat !== 'all' ? `&category=${cat}` : ''}`, { cache: 'no-store' }),
        fetch('/api/admin/seo/audit', { cache: 'no-store' }),
      ])
      if (r1.ok) { const d = await r1.json(); setItems(d.items || []) }
      if (r2.ok) setAudit(await r2.json())
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [cat])

  const filtered = useMemo(() => q ? items.filter(i => (i.slug + ' ' + (i.title || '')).toLowerCase().includes(q.toLowerCase())) : items, [items, q])

  const regen = async (category, slug) => {
    toast.loading('Regenerating…', { id: `regen-${slug}` })
    const r = await fetch('/api/admin/seo/regenerate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category, slug }) })
    if (r.ok) { toast.success('Regenerated', { id: `regen-${slug}` }); await load() } else {
      let why = ''
      try { why = (await r.json())?.reason || '' } catch (_) { /* no body */ }
      toast.error(why ? `Not regenerated (${why}); the saved page is unchanged` : 'Failed', { id: `regen-${slug}` })
    }
  }
  const togglePublish = async (item) => {
    const r = await fetch(`/api/admin/seo/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: item.category, slug: item.slug, published: !item.published }) })
    if (r.ok) { toast.success(item.published ? 'Unpublished' : 'Published'); await load() }
  }
  const remove = async (item) => {
    if (!confirm('Delete this SEO page? It will be regenerated on next crawl.')) return
    const r = await fetch(`/api/admin/seo?category=${item.category}&slug=${item.slug}`, { method: 'DELETE' })
    if (r.ok) { toast.success('Deleted'); await load() }
  }

  return (
    <div className="space-y-6">
      <AdminSectionHeader title="SEO Pages" subtitle="Content management for programmatic SEO. Regenerate, publish, or delete." icon={Search}
        right={<Button size="sm" variant="outline" onClick={load} className="rounded-xl gap-2"><RefreshCw className="w-3.5 h-3.5" /> Refresh</Button>}
      />

      {audit && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <AdminKpiCard icon={Search} label="Sitemap URLs" value={audit.sitemap_urls} tone="purple" />
          <AdminKpiCard icon={Filter} label="Cached pages"  value={audit.cached_pages}  tone="emerald" />
          <AdminKpiCard icon={Eye}    label="Published"     value={audit.published_count} tone="sky" />
          <AdminKpiCard icon={Filter} label="Fallback stubs" value={audit.fallback_count} tone={audit.fallback_count > 0 ? 'red' : 'muted'} />
        </div>
      )}

      {audit?.checks?.length > 0 && (
        <GlassCard className="p-4">
          <div className="text-sm font-semibold mb-3">SEO Readiness Report</div>
          <div className="space-y-1.5">{audit.checks.map((c, i) => (
            <div key={i} className="flex items-center gap-3 p-2 rounded-xl hover:bg-white/5">
              <Badge className={statusColor(c.status)}>{c.status}</Badge>
              <div className="flex-1 min-w-0 text-xs"><span className="font-medium">{c.name}</span>{c.detail && <span className="text-muted-foreground"> — {c.detail}</span>}</div>
              {c.remediation && <div className="text-[10px] text-purple-300 shrink-0">{c.remediation}</div>}
            </div>
          ))}</div>
        </GlassCard>
      )}

      <GlassCard className="p-4">
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <Search className="w-3.5 h-3.5 text-muted-foreground" />
          <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search by slug or title…" className="h-9 rounded-xl bg-secondary/60 border-border/60 max-w-sm" />
          <div className="flex gap-1">{CATEGORIES.map(c => <button key={c} onClick={() => setCat(c)} className={`px-3 py-1.5 text-xs rounded-xl transition ${cat === c ? 'bg-purple-500 text-white' : 'bg-secondary/60 hover:bg-secondary'}`}>{c}</button>)}</div>
        </div>
        {loading ? <div className="flex items-center gap-2 text-muted-foreground py-6 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
         : filtered.length === 0 ? <AdminEmptyState icon={Search} title="No pages generated yet" hint="Pages are generated lazily on first crawl. Visit any SEO URL to trigger generation." />
         : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-[10px] uppercase tracking-wider text-muted-foreground border-b border-border/30"><th className="py-2 pr-2">Category</th><th className="pr-2">Slug</th><th className="pr-2">Title</th><th className="pr-2">Updated</th><th className="pr-2">Status</th><th className="pr-2"></th></tr></thead>
              <tbody>{filtered.map(it => (
                <tr key={it.id || (it.category + '::' + it.slug)} className="border-b border-border/20 hover:bg-white/5">
                  <td className="py-2 pr-2"><Badge variant="outline" className="text-[10px]">{it.category}</Badge></td>
                  <td className="pr-2 font-mono text-purple-300 max-w-[200px] truncate">{it.slug}</td>
                  <td className="pr-2 max-w-[280px] truncate">{it.title}</td>
                  <td className="pr-2 whitespace-nowrap text-muted-foreground">{timeAgo(it.updatedAt)}</td>
                  <td className="pr-2">{it.fallback ? <Badge className="bg-red-500/15 text-red-300">stub</Badge> : it.published ? <Badge className="bg-emerald-500/15 text-emerald-300">published</Badge> : <Badge className="bg-secondary text-muted-foreground">draft</Badge>}</td>
                  <td className="pr-2"><div className="flex items-center gap-1">
                    <a href={`/${it.category}/${it.slug}`} target="_blank" rel="noreferrer" className="w-7 h-7 grid place-items-center rounded-lg hover:bg-white/5" title="View"><ExternalLink className="w-3 h-3" /></a>
                    <button onClick={() => regen(it.category, it.slug)} className="w-7 h-7 grid place-items-center rounded-lg hover:bg-purple-500/20 hover:text-purple-300" title="Regenerate"><RefreshCw className="w-3 h-3" /></button>
                    <button onClick={() => togglePublish(it)} className="w-7 h-7 grid place-items-center rounded-lg hover:bg-white/5" title={it.published ? 'Unpublish' : 'Publish'}>{it.published ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}</button>
                    <button onClick={() => remove(it)} className="w-7 h-7 grid place-items-center rounded-lg hover:bg-red-500/20 hover:text-red-400" title="Delete"><Trash2 className="w-3 h-3" /></button>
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

function statusColor(s) { return { PASS: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', WARNING: 'bg-amber-500/15 text-amber-300 border-amber-500/30', FAIL: 'bg-red-500/15 text-red-300 border-red-500/30' }[s] || 'bg-secondary' }
