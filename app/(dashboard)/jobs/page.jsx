'use client'
import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
// Perf: only load the AI opportunity dialog when the user actually clicks Analyse.
const OpportunityIntelligenceDialog = dynamic(() => import('@/packages/ui/intelligence/OpportunityIntelligenceDialog').then(m => m.OpportunityIntelligenceDialog), { ssr: false })
import { Search, MapPin, Bookmark, BookmarkCheck, ExternalLink, Loader2, Sparkles } from 'lucide-react'
import { timeAgo } from '@/packages/utils/format'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'

export default function JobsPage() {
  const [q, setQ] = useState('')
  const [loc, setLoc] = useState('')
  const [loading, setLoading] = useState(false)
  const [jobs, setJobs] = useState([])
  const [meta, setMeta] = useState(null)
  const [tab, setTab] = useState('discover')
  const [oppJob, setOppJob] = useState(null)

  const search = async ({ refresh = false } = {}) => {
    setLoading(true)
    try {
      const url = tab === 'saved'
        ? '/api/jobs/saved'
        : `/api/jobs/search?q=${encodeURIComponent(q)}&location=${encodeURIComponent(loc)}${refresh ? '&refresh=1' : ''}`
      const r = await fetch(url); const d = await r.json()
      setJobs(d.items || [])
      setMeta(d._meta || null)
      if (refresh) toast.success('Fresh jobs pulled from providers')
    } finally { setLoading(false) }
  }
  useEffect(() => { search() /* eslint-disable-next-line */ }, [tab])

  const toggleSave = async (j) => {
    try {
      if (j.saved) { await fetch('/api/jobs/unsave', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ external_id: j.external_id }) }); toast.success('Removed') }
      else { await fetch('/api/jobs/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(j) }); toast.success('Saved') }
      setJobs(prev => prev.map(x => x.external_id === j.external_id ? { ...x, saved: !x.saved } : x))
    } catch (e) { toast.error(e.message) }
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">Smart Job Match</div>
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Find your <span className="gradient-text">next role</span></h1>
        <p className="text-muted-foreground mt-1">Real jobs, AI-scored against your resume. Powered by Arbeitnow.</p>
      </div>

      <GlassCard strong className="p-4">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="flex-1 relative"><Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. Product Manager, React, DevOps" className="pl-11 h-11 bg-secondary/60 border-border/60 rounded-2xl" onKeyDown={e => e.key === 'Enter' && search()} /></div>
          <div className="md:w-64 relative"><MapPin className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input value={loc} onChange={e => setLoc(e.target.value)} placeholder="Location or Remote" className="pl-11 h-11 bg-secondary/60 border-border/60 rounded-2xl" onKeyDown={e => e.key === 'Enter' && search()} /></div>
          <Button onClick={() => search()} className="h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 px-6">{loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} Search</Button>
          <Button onClick={() => search({ refresh: true })} variant="outline" className="h-11 rounded-2xl gap-2 px-4 border-purple-500/30 text-purple-300" title="Force fresh fetch from providers">↻ Refresh</Button>
        </div>
        {meta && tab !== 'saved' && (
          <div className="text-[10px] text-muted-foreground mt-2 flex items-center gap-2">
            <span className={meta.cache === 'fresh' ? 'text-emerald-400' : 'text-purple-300'}>
              {meta.cache === 'fresh' ? '● Fresh' : `● Cached ${meta.cache_age_min}m ago`}
            </span>
            <span>· Auto-refresh hourly · Next: {new Date(meta.next_refresh).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
        )}
        <div className="flex gap-1 mt-3">
          {['discover', 'saved'].map(t => (
            <button key={t} onClick={() => setTab(t)} className={cn('px-3 py-1.5 rounded-xl text-sm capitalize', tab === t ? 'bg-purple-500/20 text-purple-300' : 'text-muted-foreground hover:text-foreground')}>{t}</button>
          ))}
        </div>
      </GlassCard>

      {loading ? <LoadingSkeleton count={4} height="h-32" /> :
        jobs.length === 0 ? <GlassCard className="p-10 text-center text-sm text-muted-foreground">No jobs found. Try a different query.</GlassCard> :
        <div className="grid md:grid-cols-2 gap-4">
          {jobs.map(j => (
            <GlassCard key={j.external_id} className="p-5">
              <div className="flex items-start justify-between mb-3">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold truncate">{j.title}</div>
                  <div className="text-sm text-muted-foreground truncate">{j.company}</div>
                </div>
                <button onClick={() => toggleSave(j)} className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 grid place-items-center shrink-0 ml-2">
                  {j.saved ? <BookmarkCheck className="w-4 h-4 text-purple-400" /> : <Bookmark className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex items-center gap-1 text-xs text-muted-foreground mb-3"><MapPin className="w-3 h-3" /> {j.location} {j.remote && '· Remote'} · {timeAgo(j.posted_at)}</div>
              <div className="flex flex-wrap gap-1.5 mb-3">{(j.tags || []).slice(0, 5).map((t, i) => <Badge key={i} variant="outline" className="text-[10px] border-border/60 rounded-md">{t}</Badge>)}</div>
              <div className="flex items-center justify-between gap-2">
                <div className={cn('text-sm font-semibold', j.match >= 80 ? 'text-emerald-400' : j.match >= 60 ? 'text-purple-400' : 'text-amber-400')}>{j.match ?? 50}% Match</div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setOppJob(j)} className="h-7 px-2 gap-1 text-xs text-purple-400 hover:text-purple-300 hover:bg-purple-500/10 rounded-lg">
                    <Sparkles className="w-3 h-3" /> AI Analyse
                  </Button>
                  <a href={j.url} target="_blank" rel="noreferrer" className="text-xs text-muted-foreground hover:text-foreground hover:underline flex items-center gap-1">View <ExternalLink className="w-3 h-3" /></a>
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      }
      <OpportunityIntelligenceDialog open={!!oppJob} onOpenChange={(o) => !o && setOppJob(null)} job={oppJob} />
    </div>
  )
}
