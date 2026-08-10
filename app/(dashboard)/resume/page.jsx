'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { FileText, Loader2, Trash2, ArrowLeft, Sparkles } from 'lucide-react'
import { UploadDropzone } from '@/packages/ui/resume/UploadDropzone'
import { AnalysisResults } from '@/packages/ui/resume/AnalysisResults'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { timeAgo } from '@/packages/utils/format'
import { toast } from 'sonner'

export default function ResumePage() {
  const [loading, setLoading] = useState(false)
  const [current, setCurrent] = useState(null)  // active resume being viewed
  const [history, setHistory] = useState([])
  const [listLoading, setListLoading] = useState(true)

  const refresh = async () => {
    setListLoading(true)
    try {
      const r = await fetch('/api/resume/list')
      const d = await r.json()
      if (r.ok) setHistory(d.items || [])
    } finally { setListLoading(false) }
  }

  useEffect(() => { refresh() }, [])

  const openResume = async (id) => {
    setLoading(true)
    try {
      const r = await fetch(`/api/resume/${id}`)
      const d = await r.json()
      if (r.ok) setCurrent(d)
      else toast.error(d.error || 'Failed to load')
    } finally { setLoading(false); setTimeout(() => document.getElementById('results-anchor')?.scrollIntoView({ behavior: 'smooth' }), 200) }
  }

  const removeResume = async (id) => {
    if (!confirm('Delete this analysis?')) return
    const r = await fetch(`/api/resume/${id}`, { method: 'DELETE' })
    if (r.ok) { toast.success('Deleted'); refresh(); if (current?.id === id) setCurrent(null) } else toast.error('Delete failed')
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">Resume Intelligence</div>
          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight flex items-center gap-2">
            Analyze <span className="gradient-text">smarter</span>, apply faster
          </h1>
          <p className="text-muted-foreground mt-1">Upload your resume PDF and get instant AI-powered ATS scoring, keyword analysis, and personalized rewrites.</p>
        </div>
        <Badge className="bg-white/5 border-white/10 text-muted-foreground gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> gpt-4o-mini online</Badge>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link href="/resume/templates">
          <Button variant="outline" className="rounded-2xl h-9 gap-2 border-purple-500/30 text-purple-300 hover:bg-purple-500/10">
            <Sparkles className="w-3.5 h-3.5" /> Browse 10 ATS-friendly Templates
          </Button>
        </Link>
      </div>

      {!current && <UploadDropzone onUploaded={(d) => { setCurrent(d); refresh(); setTimeout(() => document.getElementById('results-anchor')?.scrollIntoView({ behavior: 'smooth' }), 200) }} loading={loading} setLoading={setLoading} />}

      {current && (
        <div className="flex items-center justify-between">
          <Button variant="ghost" onClick={() => setCurrent(null)} className="gap-2"><ArrowLeft className="w-4 h-4" /> Back to upload</Button>
          <div className="text-xs text-muted-foreground">{current.file_name} · {timeAgo(current.createdAt)}</div>
        </div>
      )}

      <div id="results-anchor" />

      <AnimatePresence mode="wait">
        {loading && !current && (
          <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-4">
            <GlassCard className="p-8 flex items-center gap-4">
              <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
              <div>
                <div className="font-medium">Running JobHunter AI…</div>
                <div className="text-sm text-muted-foreground">Parsing PDF · extracting entities · scoring ATS · generating insights</div>
              </div>
            </GlassCard>
            <LoadingSkeleton count={4} height="h-32" className="grid-cols-1 md:grid-cols-2" />
          </motion.div>
        )}
        {current && !loading && <AnalysisResults key="result" resume={current} onReset={() => setCurrent(null)} />}
      </AnimatePresence>

      {!current && (
        <GlassCard className="p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-sm flex items-center gap-2"><FileText className="w-4 h-4 text-purple-400" /> Recent Analyses</h3>
            <div className="text-xs text-muted-foreground">{history.length} total</div>
          </div>
          {listLoading ? <LoadingSkeleton count={3} height="h-16" /> :
            history.length === 0 ? (
              <div className="text-center py-8">
                <div className="w-12 h-12 mx-auto rounded-2xl gradient-purple grid place-items-center mb-3 soft-glow"><Sparkles className="w-5 h-5 text-white" /></div>
                <div className="text-sm font-medium">No analyses yet</div>
                <div className="text-xs text-muted-foreground mt-1">Upload your first resume above to get started.</div>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {history.map(r => (
                  <div key={r.id} className="flex items-center gap-4 p-3 rounded-2xl bg-background/40 hover:bg-background/70 transition-colors">
                    <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-400 grid place-items-center shrink-0"><FileText className="w-4 h-4" /></div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{r.file_name}</div>
                      <div className="text-xs text-muted-foreground truncate">{r.job_title || 'Untargeted'} · ATS {r.analysis?.ats_score ?? '—'}% · {timeAgo(r.createdAt)}</div>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => openResume(r.id)}>Open</Button>
                    <Button size="sm" variant="ghost" onClick={() => removeResume(r.id)} className="text-red-400 hover:text-red-300 hover:bg-red-500/10"><Trash2 className="w-4 h-4" /></Button>
                  </div>
                ))}
              </div>
            )
          }
        </GlassCard>
      )}
    </div>
  )
}
