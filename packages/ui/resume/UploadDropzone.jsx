'use client'
import { useState, useRef } from 'react'
import { motion } from 'framer-motion'
import { Upload, FileText, Sparkles, Loader2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { cn } from '@/packages/utils/cn'

export function UploadDropzone({ onUploaded, loading, setLoading }) {
  const [file, setFile] = useState(null)
  const [jobTitle, setJobTitle] = useState('Senior Software Engineer')
  const [jobDesc, setJobDesc] = useState('')
  const [drag, setDrag] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const inputRef = useRef(null)

  const handleFile = (f) => {
    if (!f) return
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { toast.error('PDF files only'); return }
    if (f.size > 10 * 1024 * 1024) { toast.error('Max 10MB'); return }
    setFile(f)
  }

  const submit = async () => {
    if (!file) { toast.error('Please choose a PDF first'); return }
    setLoading(true); setUploadProgress(15)
    try {
      const fd = new FormData()
      fd.append('file', file); fd.append('jobTitle', jobTitle); fd.append('jobDescription', jobDesc)
      // Progress ticker while awaiting AI (upload is fast; AI takes ~5-15s)
      const iv = setInterval(() => setUploadProgress(p => Math.min(p + 4, 92)), 500)
      const res = await fetch('/api/resume/upload', { method: 'POST', body: fd })
      clearInterval(iv); setUploadProgress(98)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Analysis failed')
      setUploadProgress(100)
      toast.success('Analysis complete!')
      onUploaded?.(data)
    } catch (e) {
      toast.error(e.message || 'Something went wrong')
    } finally {
      setTimeout(() => { setLoading(false); setUploadProgress(0) }, 400)
    }
  }

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="glass-strong rounded-3xl p-6 md:p-8">
      <div className="flex items-center gap-2 mb-4">
        <div className="w-8 h-8 rounded-xl gradient-purple grid place-items-center"><Sparkles className="w-4 h-4 text-white" /></div>
        <h3 className="text-lg font-semibold tracking-tight">Instant AI Resume Analysis</h3>
      </div>
      <div className="grid md:grid-cols-2 gap-5">
        <div
          onDragOver={e => { e.preventDefault(); setDrag(true) }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files?.[0]) }}
          onClick={() => !loading && inputRef.current?.click()}
          className={cn('cursor-pointer rounded-3xl border-2 border-dashed transition-all p-8 grid place-items-center text-center min-h-[220px]',
            drag ? 'border-purple-500 bg-purple-500/10' : 'border-border/60 bg-secondary/30 hover:border-purple-500/50 hover:bg-purple-500/5',
            loading && 'opacity-70 pointer-events-none')}
        >
          <input ref={inputRef} type="file" accept="application/pdf" className="hidden" onChange={e => handleFile(e.target.files?.[0])} />
          {file ? (
            <div className="flex flex-col items-center gap-2">
              <div className="w-14 h-14 rounded-2xl bg-purple-500/20 grid place-items-center"><FileText className="w-6 h-6 text-purple-400" /></div>
              <div className="text-sm font-medium">{file.name}</div>
              <div className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(0)} KB · click to replace</div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="w-14 h-14 rounded-2xl bg-white/5 grid place-items-center"><Upload className="w-6 h-6 text-purple-400" /></div>
              <div className="text-sm font-medium">Drop your resume PDF here</div>
              <div className="text-xs text-muted-foreground">or click to browse — up to 10MB</div>
            </div>
          )}
        </div>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">Target Role</label>
            <Input value={jobTitle} onChange={e => setJobTitle(e.target.value)} className="bg-secondary/60 border-border/60 h-11 rounded-2xl" placeholder="e.g. Senior Product Manager" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">Job Description <span className="opacity-60">(optional — better match)</span></label>
            <Textarea value={jobDesc} onChange={e => setJobDesc(e.target.value)} className="bg-secondary/60 border-border/60 rounded-2xl min-h-[92px] resize-none" placeholder="Paste the JD for a tailored match score…" />
          </div>
          <Button onClick={submit} disabled={loading || !file} className="w-full h-11 bg-purple-500 hover:bg-purple-600 rounded-2xl gap-2 purple-glow">
            {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> Analyzing…</> : <><Sparkles className="w-4 h-4" /> Run AI Analysis</>}
          </Button>
          {loading && (
            <div className="h-1.5 rounded-full bg-secondary/60 overflow-hidden">
              <motion.div className="h-full gradient-purple" initial={{ width: 0 }} animate={{ width: `${uploadProgress}%` }} transition={{ duration: 0.3 }} />
            </div>
          )}
        </div>
      </div>
    </motion.div>
  )
}
