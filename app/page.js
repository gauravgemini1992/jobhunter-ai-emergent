'use client'

import { useState, useCallback, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  LayoutDashboard, FileText, Target, Briefcase, Building2, ListChecks, Bot,
  FileBarChart2, BarChart3, Bell, Settings, Search, Upload, Sparkles, TrendingUp,
  CheckCircle2, AlertTriangle, Zap, ArrowRight, Loader2, Star, ChevronRight,
  Award, BrainCircuit, X, Lightbulb
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'resume', label: 'Resume Intelligence', icon: FileText },
  { key: 'ats', label: 'ATS Intelligence', icon: Target },
  { key: 'jobs', label: 'Smart Job Match', icon: Briefcase },
  { key: 'company', label: 'Company Intel', icon: Building2 },
  { key: 'applications', label: 'Applications', icon: ListChecks },
  { key: 'coach', label: 'AI Career Coach', icon: Bot },
  { key: 'reports', label: 'Reports', icon: FileBarChart2 },
  { key: 'analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'settings', label: 'Settings', icon: Settings },
]

function Sidebar({ active, setActive }) {
  return (
    <aside className="hidden lg:flex w-[260px] flex-col border-r border-border/50 bg-card/30 backdrop-blur-xl px-4 py-6 gap-1 sticky top-0 h-screen">
      <div className="flex items-center gap-3 px-3 pb-6 mb-2 border-b border-border/40">
        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-purple-500 to-purple-700 grid place-items-center purple-glow">
          <BrainCircuit className="w-5 h-5 text-white" />
        </div>
        <div>
          <div className="font-semibold text-sm tracking-tight">JobHunter AI</div>
          <div className="text-[10px] text-muted-foreground uppercase tracking-wider">Career OS</div>
        </div>
      </div>
      <ScrollArea className="flex-1 -mx-2 px-2">
        <div className="flex flex-col gap-1">
          {NAV.map(item => {
            const Icon = item.icon
            const isActive = active === item.key
            return (
              <button key={item.key} onClick={() => setActive(item.key)}
                className={`group relative flex items-center gap-3 px-3 py-2.5 rounded-2xl text-sm transition-all ${
                  isActive ? 'bg-purple-500/15 text-white' : 'text-muted-foreground hover:text-white hover:bg-white/5'
                }`}>
                {isActive && <span className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-purple-500 rounded-r-full" />}
                <Icon className={`w-4 h-4 ${isActive ? 'text-purple-400' : ''}`} />
                <span className="font-medium">{item.label}</span>
              </button>
            )
          })}
        </div>
      </ScrollArea>
      <div className="mt-4 p-4 rounded-3xl glass-strong">
        <div className="flex items-center gap-2 mb-2">
          <Sparkles className="w-4 h-4 text-purple-400" />
          <span className="text-xs font-semibold">Pro Plan</span>
        </div>
        <p className="text-[11px] text-muted-foreground leading-relaxed mb-3">Unlock unlimited resume rewrites, ATS scans and job matches.</p>
        <Button size="sm" className="w-full h-8 bg-purple-500 hover:bg-purple-600 text-white rounded-xl text-xs">Upgrade</Button>
      </div>
    </aside>
  )
}

function Topbar() {
  return (
    <div className="sticky top-0 z-30 flex items-center justify-between gap-4 px-6 lg:px-10 py-4 border-b border-border/40 bg-background/70 backdrop-blur-xl">
      <div className="flex-1 max-w-xl relative">
        <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input placeholder="Search jobs, skills, companies…" className="pl-11 h-11 bg-secondary/60 border-border/60 rounded-2xl" />
      </div>
      <div className="flex items-center gap-3">
        <button className="relative w-11 h-11 rounded-2xl grid place-items-center bg-secondary/60 hover:bg-secondary">
          <Bell className="w-4 h-4" />
          <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-purple-500" />
        </button>
        <div className="flex items-center gap-3 pl-3 border-l border-border/40">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-purple-500 to-pink-500 grid place-items-center text-sm font-semibold text-white">JD</div>
          <div className="hidden md:block">
            <div className="text-sm font-medium">Jane Doe</div>
            <div className="text-[11px] text-muted-foreground">Senior Engineer</div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ProgressRing({ value = 0, size = 140, stroke = 10, label, sublabel }) {
  const radius = (size - stroke) / 2
  const circ = 2 * Math.PI * radius
  const offset = circ - (value / 100) * circ
  const color = value >= 80 ? '#22c55e' : value >= 60 ? '#a855f7' : value >= 40 ? '#f59e0b' : '#ef4444'
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size/2} cy={size/2} r={radius} stroke="rgba(255,255,255,0.06)" strokeWidth={stroke} fill="none" />
        <motion.circle
          cx={size/2} cy={size/2} r={radius} stroke={color} strokeWidth={stroke} fill="none"
          strokeLinecap="round" strokeDasharray={circ}
          initial={{ strokeDashoffset: circ }}
          animate={{ strokeDashoffset: offset }}
          transition={{ duration: 1.2, ease: 'easeOut' }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-3xl font-bold tracking-tight">{Math.round(value)}</div>
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
          {sublabel && <div className="text-[10px] text-muted-foreground mt-0.5">{sublabel}</div>}
        </div>
      </div>
    </div>
  )
}

function StatCard({ icon: Icon, label, value, hint, tone = 'purple' }) {
  const tones = {
    purple: 'from-purple-500/20 to-purple-500/0 text-purple-400',
    green: 'from-emerald-500/20 to-emerald-500/0 text-emerald-400',
    blue: 'from-blue-500/20 to-blue-500/0 text-blue-400',
    amber: 'from-amber-500/20 to-amber-500/0 text-amber-400',
  }
  return (
    <motion.div whileHover={{ y: -2 }} className="glass rounded-3xl p-5 relative overflow-hidden group">
      <div className={`absolute -top-10 -right-10 w-32 h-32 rounded-full bg-gradient-to-br ${tones[tone]} blur-2xl opacity-70`} />
      <div className="flex items-center justify-between mb-4 relative">
        <div className={`w-10 h-10 rounded-2xl grid place-items-center bg-white/5 ${tones[tone].split(' ').pop()}`}>
          <Icon className="w-4 h-4" />
        </div>
        {hint && <Badge variant="outline" className="text-[10px] border-white/10 bg-white/5">{hint}</Badge>}
      </div>
      <div className="text-2xl font-semibold tracking-tight">{value}</div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </motion.div>
  )
}

function EmptyDashboard({ onUploadClick }) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      <div className="lg:col-span-2 glass-strong rounded-3xl p-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-64 h-64 bg-purple-500/20 rounded-full blur-3xl -translate-y-1/3 translate-x-1/3" />
        <Badge className="bg-purple-500/20 text-purple-300 border-purple-500/30 mb-4">AI Daily Brief</Badge>
        <h2 className="text-2xl font-semibold mb-2 tracking-tight">Get your career operating system started</h2>
        <p className="text-muted-foreground max-w-lg mb-6">Upload your resume and JobHunter AI will run a full ATS scan, keyword analysis, skill-gap detection, and personalized coaching in under 30 seconds.</p>
        <Button onClick={onUploadClick} className="bg-purple-500 hover:bg-purple-600 text-white rounded-2xl h-11 px-6 gap-2 purple-glow">
          <Upload className="w-4 h-4" /> Upload Resume
        </Button>
      </div>
      <div className="glass rounded-3xl p-6">
        <div className="text-xs uppercase tracking-wider text-muted-foreground mb-3">What you'll get</div>
        <ul className="space-y-3 text-sm">
          {['ATS score breakdown', 'Missing keywords & skills', 'AI rewrite examples', 'Job match recommendations', 'Personalized career coaching'].map(t => (
            <li key={t} className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-purple-400 mt-0.5 shrink-0" /><span>{t}</span></li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function UploadDropzone({ onAnalyze, loading }) {
  const [file, setFile] = useState(null)
  const [jobTitle, setJobTitle] = useState('Senior Software Engineer')
  const [jobDesc, setJobDesc] = useState('')
  const [drag, setDrag] = useState(false)
  const inputRef = useRef(null)

  const handleFile = (f) => {
    if (!f) return
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      toast.error('Please upload a PDF file')
      return
    }
    if (f.size > 10 * 1024 * 1024) { toast.error('PDF must be under 10MB'); return }
    setFile(f)
  }

  const submit = () => {
    if (!file) { toast.error('Please upload a resume PDF first'); return }
    onAnalyze({ file, jobTitle, jobDescription: jobDesc })
  }

  return (
    <div className="glass-strong rounded-3xl p-6 md:p-8">
      <div className="flex items-center gap-2 mb-4">
        <Zap className="w-4 h-4 text-purple-400" />
        <h3 className="text-lg font-semibold tracking-tight">Instant AI Resume Analysis</h3>
      </div>
      <div className="grid md:grid-cols-2 gap-5">
        <div
          onDragOver={e => { e.preventDefault(); setDrag(true) }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files?.[0]) }}
          onClick={() => inputRef.current?.click()}
          className={`cursor-pointer rounded-3xl border-2 border-dashed transition-all p-8 grid place-items-center text-center min-h-[220px] ${drag ? 'border-purple-500 bg-purple-500/10' : 'border-border/60 bg-secondary/30 hover:border-purple-500/50 hover:bg-purple-500/5'}`}
        >
          <input ref={inputRef} type="file" accept="application/pdf" className="hidden" onChange={e => handleFile(e.target.files?.[0])} />
          {file ? (
            <div className="flex flex-col items-center gap-2">
              <div className="w-14 h-14 rounded-2xl bg-purple-500/20 grid place-items-center">
                <FileText className="w-6 h-6 text-purple-400" />
              </div>
              <div className="text-sm font-medium">{file.name}</div>
              <div className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(0)} KB · Click to replace</div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="w-14 h-14 rounded-2xl bg-white/5 grid place-items-center">
                <Upload className="w-6 h-6 text-purple-400" />
              </div>
              <div className="text-sm font-medium">Drop your resume PDF here</div>
              <div className="text-xs text-muted-foreground">or click to browse — up to 10MB</div>
            </div>
          )}
        </div>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">Target Role</label>
            <Input value={jobTitle} onChange={e => setJobTitle(e.target.value)} placeholder="e.g. Senior Product Manager" className="bg-secondary/60 border-border/60 h-11 rounded-2xl" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground mb-1.5 block">Job Description <span className="opacity-60">(optional — better match)</span></label>
            <Textarea value={jobDesc} onChange={e => setJobDesc(e.target.value)} placeholder="Paste the JD to get a tailored match score…" className="bg-secondary/60 border-border/60 rounded-2xl min-h-[92px] resize-none" />
          </div>
          <Button onClick={submit} disabled={loading || !file} className="w-full h-11 bg-purple-500 hover:bg-purple-600 text-white rounded-2xl gap-2 purple-glow">
            {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> Analyzing…</> : <><Sparkles className="w-4 h-4" /> Run AI Analysis</>}
          </Button>
        </div>
      </div>
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      {[0,1,2,3,4,5].map(i => (
        <div key={i} className="glass rounded-3xl p-6 h-40 animate-pulse">
          <div className="h-4 w-24 bg-white/10 rounded mb-4" />
          <div className="h-10 w-16 bg-white/10 rounded mb-2" />
          <div className="h-3 w-32 bg-white/10 rounded" />
        </div>
      ))}
    </div>
  )
}

function ResultsView({ data, onReset }) {
  const sb = data.score_breakdown || {}
  const priColor = { high: 'bg-red-500/20 text-red-300 border-red-500/30', medium: 'bg-amber-500/20 text-amber-300 border-amber-500/30', low: 'bg-blue-500/20 text-blue-300 border-blue-500/30' }
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 mb-2">Analysis Complete</Badge>
          <h2 className="text-2xl font-semibold tracking-tight">{data.candidate_name || 'Your Resume'} — {data.current_title || 'Analysis'}</h2>
          <p className="text-sm text-muted-foreground mt-1 max-w-2xl">{data.summary}</p>
        </div>
        <Button variant="outline" onClick={onReset} className="rounded-2xl border-border/60">Analyze another</Button>
      </div>

      {/* Hero scores */}
      <div className="grid lg:grid-cols-4 gap-5">
        <div className="lg:col-span-2 glass-strong rounded-3xl p-6 flex flex-col md:flex-row items-center gap-6">
          <ProgressRing value={data.ats_score || 0} label="ATS Score" sublabel="out of 100" size={160} />
          <div className="flex-1">
            <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">AI Daily Brief</div>
            <p className="text-sm leading-relaxed">{data.daily_brief}</p>
          </div>
        </div>
        <div className="glass rounded-3xl p-6 flex flex-col items-center justify-center">
          <ProgressRing value={data.job_match_score || 0} label="Job Match" size={130} stroke={9} />
        </div>
        <div className="glass rounded-3xl p-6 flex flex-col items-center justify-center">
          <ProgressRing value={data.resume_health_score || 0} label="Health" size={130} stroke={9} />
        </div>
      </div>

      {/* Score breakdown */}
      <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-4">
        {[
          { k: 'keyword_match', label: 'Keyword Match' },
          { k: 'formatting', label: 'Formatting' },
          { k: 'impact_quantification', label: 'Impact' },
          { k: 'skills_relevance', label: 'Skills Fit' },
          { k: 'experience_relevance', label: 'Experience' },
        ].map(item => (
          <div key={item.k} className="glass rounded-3xl p-5">
            <div className="text-xs text-muted-foreground mb-2">{item.label}</div>
            <div className="text-2xl font-semibold mb-2">{sb[item.k] ?? 0}<span className="text-sm text-muted-foreground">/100</span></div>
            <Progress value={sb[item.k] ?? 0} className="h-1.5" />
          </div>
        ))}
      </div>

      {/* Strengths + Issues */}
      <div className="grid lg:grid-cols-2 gap-5">
        <div className="glass rounded-3xl p-6">
          <div className="flex items-center gap-2 mb-4"><Award className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold">Top Strengths</h3></div>
          <ul className="space-y-3">
            {(data.top_strengths || []).map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-sm"><CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" /><span>{s}</span></li>
            ))}
          </ul>
        </div>
        <div className="glass rounded-3xl p-6">
          <div className="flex items-center gap-2 mb-4"><AlertTriangle className="w-4 h-4 text-amber-400" /><h3 className="font-semibold">Critical Issues</h3></div>
          <ul className="space-y-3">
            {(data.critical_issues || []).map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-sm"><ChevronRight className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" /><span>{s}</span></li>
            ))}
          </ul>
        </div>
      </div>

      {/* Keywords */}
      <div className="grid lg:grid-cols-2 gap-5">
        <div className="glass rounded-3xl p-6">
          <div className="flex items-center gap-2 mb-4"><Target className="w-4 h-4 text-emerald-400" /><h3 className="font-semibold">Matched Keywords</h3></div>
          <div className="flex flex-wrap gap-2">
            {(data.matched_keywords || []).slice(0, 30).map((k, i) => (
              <Badge key={i} className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 rounded-lg">{k}</Badge>
            ))}
          </div>
        </div>
        <div className="glass rounded-3xl p-6">
          <div className="flex items-center gap-2 mb-4"><AlertTriangle className="w-4 h-4 text-red-400" /><h3 className="font-semibold">Missing Keywords</h3></div>
          <div className="flex flex-wrap gap-2">
            {(data.missing_keywords || []).slice(0, 30).map((k, i) => (
              <Badge key={i} className="bg-red-500/10 text-red-300 border-red-500/30 rounded-lg">{k}</Badge>
            ))}
          </div>
        </div>
      </div>

      {/* Missing skills */}
      {(data.missing_skills || []).length > 0 && (
        <div className="glass rounded-3xl p-6">
          <div className="flex items-center gap-2 mb-4"><TrendingUp className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">Skill Gap Analysis</h3></div>
          <div className="grid md:grid-cols-2 gap-3">
            {data.missing_skills.map((s, i) => (
              <div key={i} className="flex items-start gap-3 p-3 rounded-2xl bg-white/[0.03] border border-white/5">
                <Badge className={`shrink-0 ${priColor[s.importance] || priColor.medium}`}>{s.importance}</Badge>
                <div>
                  <div className="font-medium text-sm">{s.skill}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{s.why}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AI Suggestions */}
      <div className="glass-strong rounded-3xl p-6">
        <div className="flex items-center gap-2 mb-4"><Lightbulb className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">AI-Powered Suggestions</h3></div>
        <div className="space-y-3">
          {(data.ai_suggestions || []).map((s, i) => (
            <div key={i} className="p-4 rounded-2xl bg-white/[0.03] border border-white/5">
              <div className="flex items-center gap-3 mb-1.5">
                <Badge className={priColor[s.priority] || priColor.medium}>{s.priority}</Badge>
                <h4 className="font-medium">{s.title}</h4>
              </div>
              <p className="text-sm text-muted-foreground leading-relaxed">{s.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Rewrite examples */}
      {(data.rewrite_examples || []).length > 0 && (
        <div className="glass rounded-3xl p-6">
          <div className="flex items-center gap-2 mb-4"><Sparkles className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">AI Rewrite Examples</h3></div>
          <div className="space-y-4">
            {data.rewrite_examples.map((r, i) => (
              <div key={i} className="grid md:grid-cols-2 gap-3">
                <div className="p-4 rounded-2xl bg-red-500/5 border border-red-500/20">
                  <div className="text-[10px] uppercase tracking-wider text-red-400 mb-1.5 flex items-center gap-1"><X className="w-3 h-3" /> Before {r.section && `— ${r.section}`}</div>
                  <div className="text-sm text-muted-foreground">{r.original}</div>
                </div>
                <div className="p-4 rounded-2xl bg-emerald-500/5 border border-emerald-500/20">
                  <div className="text-[10px] uppercase tracking-wider text-emerald-400 mb-1.5 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> After</div>
                  <div className="text-sm">{r.improved}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recommended roles */}
      {(data.recommended_roles || []).length > 0 && (
        <div className="glass rounded-3xl p-6">
          <div className="flex items-center gap-2 mb-4"><Briefcase className="w-4 h-4 text-purple-400" /><h3 className="font-semibold">Recommended Roles</h3></div>
          <div className="grid md:grid-cols-3 gap-3">
            {data.recommended_roles.map((r, i) => (
              <div key={i} className="p-4 rounded-2xl bg-white/[0.03] border border-white/5">
                <div className="flex items-center justify-between mb-2">
                  <div className="font-medium text-sm">{r.title}</div>
                  <Badge className="bg-purple-500/20 text-purple-300 border-purple-500/30">{r.fit}%</Badge>
                </div>
                <Progress value={r.fit} className="h-1.5 mb-2" />
                <div className="text-xs text-muted-foreground">{r.reason}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </motion.div>
  )
}

function Home() {
  const [active, setActive] = useState('dashboard')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState(null)
  const uploadRef = useRef(null)

  const runAnalysis = useCallback(async ({ file, jobTitle, jobDescription }) => {
    setLoading(true)
    setResult(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('jobTitle', jobTitle)
      fd.append('jobDescription', jobDescription)
      const res = await fetch('/api/resume/analyze', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Analysis failed')
      setResult(data)
      toast.success('Analysis complete!')
      setTimeout(() => document.getElementById('results-anchor')?.scrollIntoView({ behavior: 'smooth' }), 200)
    } catch (e) {
      toast.error(e.message || 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }, [])

  const scrollToUpload = () => uploadRef.current?.scrollIntoView({ behavior: 'smooth' })

  return (
    <div className="min-h-screen grid-bg">
      <div className="flex">
        <Sidebar active={active} setActive={setActive} />
        <div className="flex-1 min-w-0">
          <Topbar />
          <main className="px-6 lg:px-10 py-8 max-w-[1400px] mx-auto space-y-6">
            <div className="flex items-start justify-between flex-wrap gap-4">
              <div>
                <div className="text-xs uppercase tracking-wider text-purple-400 mb-2">Dashboard</div>
                <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Welcome back to <span className="gradient-text">JobHunter AI</span></h1>
                <p className="text-muted-foreground mt-2">Your AI Career Operating System — resume, ATS, jobs, coaching in one place.</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge className="bg-white/5 border-white/10 text-muted-foreground gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />gpt-4o-mini online</Badge>
              </div>
            </div>

            {/* Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <StatCard icon={FileText} label="Resume Health" value={result?.resume_health_score ?? '—'} hint={result ? 'live' : 'no data'} tone="purple" />
              <StatCard icon={Target} label="ATS Score" value={result?.ats_score ?? '—'} hint={result ? 'analyzed' : 'no data'} tone="green" />
              <StatCard icon={Briefcase} label="Job Matches" value={result?.recommended_roles?.length ?? '—'} hint="AI curated" tone="blue" />
              <StatCard icon={FileBarChart2} label="Reports" value={result ? 1 : '—'} hint="generated" tone="amber" />
            </div>

            {!result && !loading && <EmptyDashboard onUploadClick={scrollToUpload} />}

            <div ref={uploadRef} className="scroll-mt-8">
              <UploadDropzone onAnalyze={runAnalysis} loading={loading} />
            </div>

            <div id="results-anchor" />
            <AnimatePresence mode="wait">
              {loading && (
                <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-5">
                  <div className="glass rounded-3xl p-8 flex items-center gap-4">
                    <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
                    <div>
                      <div className="font-medium">Running JobHunter AI…</div>
                      <div className="text-sm text-muted-foreground">Parsing PDF · Extracting entities · Scoring ATS · Generating insights</div>
                    </div>
                  </div>
                  <LoadingSkeleton />
                </motion.div>
              )}
              {result && !loading && (
                <motion.div key="result" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <ResultsView data={result} onReset={() => { setResult(null); scrollToUpload() }} />
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        </div>
      </div>
    </div>
  )
}

function App() { return <Home /> }
export default App
