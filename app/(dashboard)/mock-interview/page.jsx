'use client'
// v4.1.0 — Mock Interview page (skeleton).
// Phase 2 delivers the setup wizard and feature-flag guard. Live WebRTC lands
// in Phase 7 once OPENAI_API_KEY + VOICE_INTERVIEW_ENABLED=true are set.
import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Room, RoomHeader } from '@/packages/ui/os/Room'
import { GlassCard } from '@/packages/ui/cards/GlassCard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Mic, Sparkles, Lock, Loader2, Play, ShieldCheck, Building2, Target, Layers } from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import LimitReachedNotice from '@/components/billing/LimitReachedNotice'
import { parseLimitError } from '@/lib/billing/limit-error'

const INTERVIEW_TYPES = ['HR', 'Behavioural', 'Technical', 'Leadership', 'SystemDesign']
const DIFFICULTIES = ['easy', 'balanced', 'hard', 'very-high']

export default function MockInterviewPage() {
  const [flag, setFlag] = useState(null)
  const [companies, setCompanies] = useState([])
  const [resumes, setResumes] = useState([])
  const [jds, setJds] = useState([])
  const [starting, setStarting] = useState(false)
  // Set when the server refuses the start because the voice allowance is used up (or voice is not in the plan).
  const [limit, setLimit] = useState(null)

  const [resumeId, setResumeId] = useState('')
  const [jobDescriptionId, setJobDescriptionId] = useState('')
  const [interviewType, setInterviewType] = useState('Behavioural')
  const [difficulty, setDifficulty] = useState('balanced')
  const [company, setCompany] = useState('')
  const [roleFamily, setRoleFamily] = useState('')

  useEffect(() => { (async () => {
    try {
      const [f, c, r] = await Promise.all([
        fetch('/api/voice/interview/status').then(x => x.json()).catch(() => ({ enabled: false })),
        fetch('/api/voice/interview/companies').then(x => x.json()).catch(() => ({ companies: [] })),
        fetch('/api/resume/list').then(x => x.json()).catch(() => ({ items: [] })),
      ])
      setFlag(f); setCompanies(c.companies || []); setResumes(r.items || r.resumes || [])
      // JD listing endpoint is optional; degrade gracefully.
      try { const j = await fetch('/api/job-descriptions').then(x => x.json()); setJds(j.items || []) } catch {}
    } catch { setFlag({ enabled: false, reason: 'unreachable' }) }
  })() }, [])

  const start = async () => {
    if (!resumeId || !interviewType) { toast.error('Pick a resume and an interview type.'); return }
    setStarting(true)
    setLimit(null)
    try {
      const r = await fetch('/api/voice/interview/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resumeId, jobDescriptionId: jobDescriptionId || null, interviewType, difficulty, company: company || null, roleFamily: roleFamily || null }) })
      const d = await r.json().catch(() => null)
      const limitReached = parseLimitError(d, r.status)
      if (limitReached) { setLimit(limitReached); return }
      if (!r.ok) throw new Error(d?.error || 'Could not start')
      // Phase 8 fix: this previously redirected to `/mock-interview/live`,
      // a route that does not exist anywhere in the app — a genuine
      // dead-end 404 found during the Phase 8 audio-reliability audit. The
      // server-side session/ephemeral-token minting here (services/voice/*)
      // is real and does hit a live OpenAI Realtime endpoint, but no
      // client-side WebRTC negotiation code (RTCPeerConnection, offer/
      // answer, audio streaming, live transcript UI) exists yet anywhere in
      // the repo — building that live room is Phase 9-scale work (it's
      // meant to share an evaluation engine across Text/Audio/Video per the
      // roadmap), not a Phase 8 fix. In today's deployment this path is
      // only reachable once an operator sets VOICE_INTERVIEW_ENABLED=true
      // with a real OPENAI_API_KEY (the button above stays disabled
      // otherwise), but it would 404 immediately for whoever tests it once
      // that happens. Until the live room is built, be honest about it
      // instead of navigating into a dead end.
      toast.success('Session created — the live voice room is still being built. Try the free browser-voice mock interview below in the meantime.')
    } catch (e) { toast.error(e.message) } finally { setStarting(false) }
  }

  const enabled = !!flag?.enabled
  const providerReady = !!flag?.provider_available

  return (
    <Room accent="purple">
      <RoomHeader
        eyebrow="Flagship · v4.1"
        title="AI Voice Mock Interview"
        subtitle="A real interviewer — powered by voice AI — trained on your resume, the job description, and the interview style of the company you’re targeting."
        icon={<Mic className="w-5 h-5" />}
      />

      {/* Feature-flag banner */}
      {!enabled && (
        <GlassCard className="p-5 md:p-6 mb-6 flex items-start gap-4 border-primary/25">
          <span className="w-11 h-11 grid place-items-center rounded-xl bg-gradient-to-br from-primary/25 to-secondary/25 text-primary shrink-0">
            <Lock className="w-5 h-5" />
          </span>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-foreground">Voice interviews are currently in staged rollout.</div>
            <p className="text-[12px] text-muted-foreground mt-1 max-w-2xl">
              The server-side orchestration is built — setup wizard, planner, prompt builder, session storage, scoring and PDF report. The live voice room itself (the real-time conversation UI) is still being built — starting a session mints a real backend session, but does not yet open a working call.
            </p>
            {flag?.reason ? <div className="text-[11px] text-muted-foreground mt-1">Reason: {flag.reason}</div> : null}
          </div>
          <Badge variant="outline" className="text-[10px] uppercase tracking-widest">{providerReady ? 'Provider ready' : 'Awaiting key'}</Badge>
        </GlassCard>
      )}

      {/* Setup wizard */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-5">
        <GlassCard className="p-5 md:p-6">
          <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground mb-3">Interview setup</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Resume" icon={Target}>
              <select value={resumeId} onChange={(e) => setResumeId(e.target.value)} className="w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm">
                <option value="">Select a resume…</option>
                {resumes.map((r) => <option key={r.id} value={r.id}>{r.file_name || r.name || r.job_title || r.id}</option>)}
              </select>
            </Field>
            <Field label="Interview type" icon={Layers}>
              <select value={interviewType} onChange={(e) => setInterviewType(e.target.value)} className="w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm">
                {INTERVIEW_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Difficulty" icon={Sparkles}>
              <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)} className="w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm">
                {DIFFICULTIES.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </Field>
            <Field label="Company (optional)" icon={Building2}>
              <select value={company} onChange={(e) => setCompany(e.target.value)} className="w-full bg-background border border-white/10 rounded-md h-10 px-3 text-sm capitalize">
                <option value="">General</option>
                {companies.map((c) => <option key={c} value={c} className="capitalize">{c}</option>)}
              </select>
            </Field>
            <Field label="Role family (optional)" icon={Target}>
              <Input value={roleFamily} onChange={(e) => setRoleFamily(e.target.value)} placeholder="e.g. Senior Product Manager" />
            </Field>
            <Field label="Job description ID (optional)" icon={Layers}>
              <Input value={jobDescriptionId} onChange={(e) => setJobDescriptionId(e.target.value)} placeholder="Paste JD id" />
            </Field>
          </div>
          {limit ? (
            <LimitReachedNotice
              limit={limit}
              onPurchased={() => { setLimit(null); start() }}
              onDismiss={() => setLimit(null)}
              className="mt-5"
            />
          ) : null}
          <div className="mt-5 flex flex-wrap items-center gap-2 justify-end">
            {/* Round 25 — interview-engine consolidation: this used to link to
                /mock-interview/browser, a second live interview engine. That
                route now redirects to /interview (next.config.js redirects()),
                so it points there directly — same destination, no extra hop,
                and copy that matches what's actually behind it. */}
            <Link href="/interview" className="text-[12px] uppercase tracking-widest text-primary hover:brightness-125 transition inline-flex items-center gap-1">
              <Mic className="w-3 h-3" /> Try the free voice interview →
            </Link>
            <Link href="/interview" className="text-[12px] uppercase tracking-widest text-muted-foreground hover:text-foreground transition">Back to Interview</Link>
            <Button disabled={!enabled || starting} onClick={start} className="rounded-full bg-gradient-to-r from-primary to-secondary text-black gap-1.5">
              {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />} Start interview
            </Button>
          </div>
        </GlassCard>

        <GlassCard className="p-5 md:p-6">
          <div className="text-[10px] uppercase tracking-[0.24em] text-muted-foreground mb-2">What to expect</div>
          <ul className="text-sm text-foreground/90 space-y-2">
            <li className="flex gap-2"><Mic className="w-4 h-4 text-primary mt-0.5" /> Live voice conversation with an AI interviewer.</li>
            <li className="flex gap-2"><Sparkles className="w-4 h-4 text-primary mt-0.5" /> Questions built from your resume + JD + company style.</li>
            <li className="flex gap-2"><ShieldCheck className="w-4 h-4 text-primary mt-0.5" /> 9-dimension scoring with evidence + fixes.</li>
            <li className="flex gap-2"><Layers className="w-4 h-4 text-primary mt-0.5" /> PDF report added to your Interview history.</li>
          </ul>
          <div className="mt-4 text-[11px] text-muted-foreground border-t border-white/[0.06] pt-3">
            Max 20 min per session · 3 sessions / day · one active at a time.
          </div>
        </GlassCard>
      </div>
    </Room>
  )
}

function Field({ label, icon: Icon, children }) {
  return (
    <label className="block">
      <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground flex items-center gap-1.5">
        {Icon ? <Icon className="w-3 h-3" /> : null}{label}
      </span>
      <div className="mt-1">{children}</div>
    </label>
  )
}
