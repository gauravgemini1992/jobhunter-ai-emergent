'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { FileText, Loader2, Trash2, ArrowLeft, Sparkles, Target, ArrowRight } from 'lucide-react'
import { UploadDropzone } from '@/packages/ui/resume/UploadDropzone'
import { AnalysisResults } from '@/packages/ui/resume/AnalysisResults'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { LoadingSkeleton } from '@/packages/ui/feedback/LoadingSkeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { timeAgo } from '@/packages/utils/format'
import { toast } from 'sonner'
import { Room, RoomHeader } from '@/packages/ui/os/Room'

export default function ResumePage() {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [current, setCurrent] = useState(null)  // active resume being viewed
  const [history, setHistory] = useState([])
  const [listLoading, setListLoading] = useState(true)
  // ROUND 6 — Resume Intelligence previously had no JD-comparison entry
  // point at all. Rather than re-implement JD parsing/matching here (that
  // engine already exists, fully built, on /ats), this hands the pasted JD
  // off through the same sessionStorage mechanism the Jobs page uses and
  // sends the user straight into that existing comparison workspace.
  const [compareJd, setCompareJd] = useState('')

  const compareAgainstJd = () => {
    if (!compareJd.trim()) { toast.error('Paste a job description first'); return }
    try { sessionStorage.setItem('ncj:optimize-for-job', JSON.stringify({ jobDescription: compareJd, jobTitle: '', company: '', source: 'resume_intelligence' })) } catch {}
    router.push('/ats?optimize=1')
  }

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
    <Room tone="resume">
      <RoomHeader
        chapterN="02"
        chapterTitle="Resume Intelligence"
        title="Your resume,"
        emphasis="in the light."
        narrator={history.length ? `${history.length} analysis${history.length > 1 ? 'es' : ''} on file. Upload another to compare, or open one below.` : 'Upload your resume. Watch the AI scan every line, highlight what recruiters miss, and lift your ATS score in real-time.'}
        tone="gold"
        actions={
          <Link href="/resume/templates">
            <Button variant="outline" className="rounded-full h-10 gap-2 border-primary/30 text-primary hover:bg-primary/10">
              <Sparkles className="w-3.5 h-3.5" /> Browse 10 ATS-friendly templates
            </Button>
          </Link>
        }
      />
      <div className="space-y-6">

      {!current && <div data-nova-tour="resume-upload"><UploadDropzone onUploaded={(d) => { setCurrent(d); refresh(); setTimeout(() => document.getElementById('results-anchor')?.scrollIntoView({ behavior: 'smooth' }), 200) }} loading={loading} setLoading={setLoading} /></div>}

      {!current && (
        <GlassCard className="p-5">
          <div className="flex items-center gap-2 mb-2"><Target className="w-4 h-4 text-purple-400" /><h3 className="font-semibold text-sm">Targeting a specific role? Compare your resume against its job description.</h3></div>
          <p className="text-xs text-muted-foreground mb-3">Paste a JD to see your JD Match Score, ATS Score, and exactly which requirements your resume already covers, weakly covers, or is missing — with recommendations you can accept, edit, or reject before anything changes.</p>
          <Textarea rows={4} placeholder="Paste the job description you're targeting…" value={compareJd} onChange={e => setCompareJd(e.target.value)} className="mb-3" />
          <Button onClick={compareAgainstJd} className="rounded-xl bg-purple-500 hover:bg-purple-600 gap-2">Analyze Match <ArrowRight className="w-4 h-4" /></Button>
        </GlassCard>
      )}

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
                <div className="font-medium">Analysing your resume…</div>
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
    </Room>
  )
}
