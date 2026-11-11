'use client'
// v3.8.0 — Career OS Boot Sequence. Cinematic first-login onboarding.
// Auto-mounts on first dashboard visit (localStorage flag). Skippable.
// No backend calls — pure client experience. AI narrator introduces each module.
import { useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  Sparkles, Heart, FileText, Shield, Compass, MessageSquare, Send, Star,
  ArrowRight, X, LayoutDashboard, Rocket, CheckCircle2, Target,
} from 'lucide-react'
import { GoldMandalaLogo, GradientButton } from '@/components/ds'
import { cn } from '@/packages/utils/cn'
import { useWelcomeClear } from '@/packages/ui/welcome/useWelcomeClear.js'

const KEY = 'ncj_boot_completed_v1'

const STEPS = [
  {
    icon: Sparkles,        chapter: '00 · Booting',
    title: 'Welcome to your',    emph: 'Career Operating System.',
    narrate: "I'm Nova, your AI Career Coach. I'll walk you through each system as it comes online.",
    tone: 'gold',
    visual: 'welcome',
  },
  {
    icon: Heart,           chapter: '01 · Career Health',
    title: 'Career Health,',      emph: 'online.',
    narrate: 'Every action across the OS composes one unified score. Everything I score, I can explain.',
    tone: 'gold',
    visual: 'health',
  },
  {
    icon: FileText,        chapter: '02 · Resume Intelligence',
    title: 'Resume Intelligence,',emph: 'activating.',
    narrate: 'Upload once. I highlight lines a recruiter would miss and rewrite them with your permission.',
    tone: 'gold',
    visual: 'resume',
  },
  {
    icon: Shield,          chapter: '03 · ATS',
    title: 'ATS scanner,',        emph: 'running.',
    narrate: 'Clear checks, plus an AI meaning-match when you add a job description. I explain the score.',
    tone: 'gold',
    visual: 'ats',
  },
  {
    icon: Compass,         chapter: '04 · Career Roadmap',
    title: 'Your 5-year path,',   emph: 'composing.',
    narrate: 'Given your goals I compose the milestones. You approve, edit, or reroute at any time.',
    tone: 'purple',
    visual: 'roadmap',
  },
  {
    icon: MessageSquare,   chapter: '05 · Interview Studio',
    title: 'Interview Studio,',   emph: 'warm.',
    narrate: 'Rehearse. Nine criteria score each answer, and I explain them. Every rep counts.',
    tone: 'purple',
    visual: 'interview',
  },
  {
    icon: Send,            chapter: '06 · Applications',
    title: 'Applications pipeline,', emph: 'live.',
    narrate: '13 stages, one truth. I remind you before follow-ups get cold.',
    tone: 'cyan',
    visual: 'apps',
  },
  {
    icon: Star,            chapter: '07 · Offers',
    title: 'Offer intelligence,', emph: 'ready.',
    narrate: 'When an offer arrives, I compare against public market data and coach the negotiation.',
    tone: 'gold',
    visual: 'offers',
  },
  {
    icon: LayoutDashboard, chapter: '08 · Boot complete',
    title: 'Career Operating System', emph: 'online.',
    narrate: 'Everything above is one system. Everything alive with your data. Let’s begin.',
    tone: 'gold',
    visual: 'complete',
  },
]

function Visual({ kind }) {
  if (kind === 'welcome' || kind === 'complete') {
    return (
      <div className="relative aspect-square w-full max-w-[280px] mx-auto grid place-items-center">
        <motion.div
          animate={{ scale: [1, 1.06, 1], opacity: [0.85, 1, 0.85] }}
          transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute inset-[15%] rounded-full"
          style={{ background: 'radial-gradient(circle at 38% 34%, #FFE4A8 0%, #F5C97B 26%, #C283F5 55%, #4C1E80 100%)', boxShadow: '0 0 90px rgba(245,201,123,0.55)' }}
        />
        <div className="relative z-10"><GoldMandalaLogo size={80} animated={false} /></div>
        {[0,1,2].map((r) => (
          <motion.div key={r} animate={{ rotate: r % 2 ? -360 : 360 }} transition={{ duration: 24 + r * 8, repeat: Infinity, ease: 'linear' }} className="absolute inset-0" style={{ padding: `${r * 8}%` }}>
            <div className="h-full w-full rounded-full border border-primary/15" />
          </motion.div>
        ))}
      </div>
    )
  }
  if (kind === 'health') {
    return (
      <div className="relative w-full max-w-sm mx-auto">
        <svg viewBox="0 0 200 200" className="w-full -rotate-90">
          <defs><linearGradient id="boot-g" x1="0" x2="1"><stop offset="0%" stopColor="#FFE4A8" /><stop offset="55%" stopColor="#F5C97B" /><stop offset="100%" stopColor="#A88BFA" /></linearGradient></defs>
          <circle cx="100" cy="100" r="78" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="12" />
          <motion.circle cx="100" cy="100" r="78" fill="none" stroke="url(#boot-g)" strokeWidth="12" strokeLinecap="round" strokeDasharray={2 * Math.PI * 78}
            initial={{ strokeDashoffset: 2 * Math.PI * 78 }} animate={{ strokeDashoffset: 2 * Math.PI * 78 - (0.84 * 2 * Math.PI * 78) }} transition={{ duration: 1.6, ease: 'easeOut' }}
            style={{ filter: 'drop-shadow(0 0 12px rgba(245,201,123,0.55))' }} />
        </svg>
        <div className="absolute inset-0 grid place-items-center">
          <div className="text-center">
            <div className="font-display text-5xl text-gold-gradient tabular-nums">84<span className="text-2xl text-primary/60">%</span></div>
            <div className="mt-1 text-[10px] uppercase tracking-[0.28em] text-muted-foreground">Career Health</div>
          </div>
        </div>
      </div>
    )
  }
  if (kind === 'resume') {
    return (
      <div className="relative mx-auto aspect-[3/4] w-full max-w-[240px] rounded-2xl overflow-hidden" style={{ background: 'linear-gradient(135deg, #F5EEDD 0%, #E8D9B8 100%)', boxShadow: '0 20px 60px rgba(0,0,0,0.4), 0 0 0 1px rgba(245,201,123,0.35)' }}>
        <div className="p-4 text-[#2A1650] space-y-2 text-[10px]">
          <div className="font-display text-sm">Alex Chen</div>
          <div className="opacity-70">Senior PM</div>
          <div className="h-px bg-[#2A1650]/20" />
          <div className="leading-relaxed">Led 8-person team</div>
          <motion.div initial={{ backgroundColor: 'transparent' }} animate={{ backgroundColor: 'rgba(245,201,123,0.5)' }} transition={{ delay: 0.6, duration: 1 }} className="leading-relaxed px-1 rounded">Reduced churn 40% Q3</motion.div>
          <div className="leading-relaxed">Ran 20+ A/B tests</div>
        </div>
        <motion.div initial={{ y: '-30%' }} animate={{ y: '130%' }} transition={{ duration: 2.4, delay: 0.3 }} className="absolute inset-x-0 h-16 pointer-events-none" style={{ background: 'linear-gradient(180deg, transparent, rgba(245,201,123,0.45), transparent)' }} />
      </div>
    )
  }
  if (kind === 'ats') {
    return (
      <div className="grid grid-cols-2 gap-3 max-w-md mx-auto">
        {[{l:'Keywords',v:88},{l:'Structure',v:96},{l:'Impact',v:82},{l:'Balance',v:90}].map((r,i) => (
          <motion.div key={r.l} initial={{ opacity:0, y:6 }} animate={{ opacity:1, y:0 }} transition={{ delay: i*0.12 }} className="glass rounded-2xl p-3">
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{r.l}</div>
            <div className="mt-1 font-display text-2xl text-gold-gradient tabular-nums">{r.v}</div>
            <div className="mt-2 h-1 rounded-full bg-white/[0.05] overflow-hidden"><motion.div initial={{ width: 0 }} animate={{ width: `${r.v}%` }} transition={{ delay: 0.2 + i*0.12, duration: 0.8 }} className="h-full" style={{ background: 'linear-gradient(90deg, #A88BFA, #F5C97B)' }} /></div>
          </motion.div>
        ))}
      </div>
    )
  }
  if (kind === 'roadmap') {
    return (
      <div className="relative h-32 w-full max-w-md mx-auto">
        <svg viewBox="0 0 500 100" className="absolute inset-0 h-full w-full">
          <defs><linearGradient id="boot-r" x1="0" x2="1"><stop offset="0%" stopColor="#A88BFA" /><stop offset="100%" stopColor="#F5C97B" /></linearGradient></defs>
          {[0,1,2,3].map(i => <motion.line key={i} x1={40+i*120} y1={50} x2={160+i*120} y2={50} stroke="url(#boot-r)" strokeWidth="2" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.2 + i*0.18, duration: 0.5 }} />)}
          {[0,1,2,3,4].map(i => <motion.circle key={i} cx={40+i*120} cy={50} r="8" fill="#F5C97B" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.1 + i*0.16, type: 'spring' }} style={{ filter: 'drop-shadow(0 0 8px rgba(245,201,123,0.7))' }} />)}
        </svg>
      </div>
    )
  }
  if (kind === 'interview') {
    return (
      <div className="flex flex-col items-center gap-4 max-w-md mx-auto">
        <div className="relative aspect-square w-24">
          <div className="absolute inset-0 rounded-full" style={{ background: 'radial-gradient(circle at 40% 35%, #E9DDFF 0%, #A88BFA 40%, #4C1E80 100%)', boxShadow: '0 0 40px rgba(168,139,250,0.55)' }} />
          <div className="absolute inset-0 grid place-items-center font-display text-xl italic text-white/95">AI</div>
        </div>
        <div className="flex items-end gap-1 h-12">
          {Array.from({length:22}).map((_,i)=> (
            <motion.div key={i} className="w-1 rounded-full bg-gradient-to-t from-secondary to-primary" animate={{ height: [4, 10 + (i%7)*3, 4] }} transition={{ duration: 0.8+(i%3)*0.2, repeat: Infinity, delay: (i%8)*0.06 }} />
          ))}
        </div>
      </div>
    )
  }
  if (kind === 'apps') {
    return (
      <div className="grid grid-cols-5 gap-2 max-w-md mx-auto">
        {['Applied','Screen','Interview','Offer','Signed'].map((l, i) => (
          <motion.div key={l} initial={{ opacity:0, y:8 }} animate={{ opacity:1, y:0 }} transition={{ delay: i*0.12 }} className="glass rounded-xl p-2 text-center">
            <div className="text-[8px] uppercase tracking-[0.2em] text-cyan-200/85">{l}</div>
            <div className="font-display text-lg mt-1 tabular-nums">{[18,9,5,3,1][i]}</div>
          </motion.div>
        ))}
      </div>
    )
  }
  if (kind === 'offers') {
    return (
      <div className="glass rounded-2xl p-5 max-w-md mx-auto">
        <div className="text-[10px] uppercase tracking-[0.24em] text-primary/70">Ramp · Head of Data</div>
        <div className="mt-2 font-display text-3xl text-gold-gradient tabular-nums">$280k <span className="text-lg text-primary/60">+ 0.15%</span></div>
        <div className="mt-3 text-[11px] text-muted-foreground">Above 75th percentile · room to push +$25k</div>
      </div>
    )
  }
  return null
}

export function BootSequence() {
  const [open, setOpen] = useState(false)
  const [i, setI] = useState(0)
  // 'tour' = the existing cinematic walkthrough, unchanged. 'profile' = the new,
  // short, real data-capture step shown once the tour finishes — same modal
  // chrome (backdrop/particles/gold tone), not a separate flow or a second UI.
  const [phase, setPhase] = useState('tour')
  const [saving, setSaving] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const [taxonomy, setTaxonomy] = useState({ industries: [], seniorities: [] })
  const [profile, setProfile] = useState({ target_role: '', seniority: '', industry: '', career_goal: '', location: '', work_mode: '' })
  const step = STEPS[i]
  // First visit: the one-time welcome step (full name, Terms) comes first, so the animation opens only once it is out of the way.
  // (People who have already done it, or whose welcome step could not be loaded, are not held up: see packages/ui/welcome.)
  const welcomeClear = useWelcomeClear()

  useEffect(() => {
    if (typeof window === 'undefined' || !welcomeClear) return
    try { if (!localStorage.getItem(KEY)) setOpen(true) } catch (_) {}
  }, [welcomeClear])

  // Only fetch the real taxonomy (same lists resume templates use) once the
  // user actually reaches the capture step — no wasted call for returning users.
  useEffect(() => {
    if (phase !== 'profile') return
    let cancelled = false
    fetch('/api/resume/templates').then(r => r.ok ? r.json() : null).then(d => {
      if (!cancelled && d) setTaxonomy({ industries: d.industries || [], seniorities: d.seniorities || [] })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [phase])

  const complete = () => {
    try { localStorage.setItem(KEY, '1') } catch (_) {}
    // Lets the dashboard's NovaGuidedTour (packages/ui/nova/GuidedTour.jsx)
    // know it's safe to start — it waits for this so it doesn't silently
    // drive route changes/voice narration underneath this full-screen overlay.
    try { window.dispatchEvent(new CustomEvent('ncj:boot-completed')) } catch (_) {}
    setOpen(false)
  }

  // Seeds the existing career_profile store — no new profile system. Best-effort:
  // a failed write never blocks the user from entering the product; they can
  // always fill this in later from Settings → Career Profile.
  const saveProfile = async (skip = false) => {
    if (skip || !profile.target_role.trim()) { complete(); return }
    setSaving(true)
    try {
      await fetch('/api/career-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_role: profile.target_role.trim(),
          ...(profile.seniority ? { seniority: profile.seniority } : {}),
          ...(profile.industry ? { industries: [profile.industry] } : {}),
          ...(profile.career_goal.trim() ? { career_goal: profile.career_goal.trim() } : {}),
          ...(profile.location.trim() ? { location: profile.location.trim() } : {}),
          ...(profile.work_mode ? { work_mode: profile.work_mode } : {}),
        }),
      })
    } catch (_) {
      // swallow — see comment above
    } finally {
      setSaving(false)
      complete()
    }
  }

  const next = () => {
    if (i < STEPS.length - 1) { setI(i + 1); return }
    setPhase('profile') // tour finished — one short real question before entering
  }
  const back = () => {
    if (phase === 'profile') { setPhase('tour'); return }
    setI(Math.max(0, i - 1))
  }

  const tone = step?.tone || 'gold'
  const toneAccent = tone === 'purple' ? 'text-secondary' : tone === 'cyan' ? 'text-cyan-300' : 'text-primary'

  return (
    <AnimatePresence>
      {open && (phase === 'profile' || step) && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }}
          className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-[#020306]"
          role="dialog" aria-modal="true"
        >
          {/* ambient backdrop matched to step tone */}
          <div className="pointer-events-none absolute inset-0" style={{ background: tone === 'purple' ? 'radial-gradient(45% 60% at 30% 20%, rgba(168,139,250,0.18) 0%, transparent 60%), radial-gradient(35% 45% at 80% 80%, rgba(245,201,123,0.10) 0%, transparent 60%)' : tone === 'cyan' ? 'radial-gradient(45% 60% at 30% 20%, rgba(76,201,240,0.16) 0%, transparent 60%), radial-gradient(35% 45% at 80% 80%, rgba(168,139,250,0.10) 0%, transparent 60%)' : 'radial-gradient(45% 60% at 30% 20%, rgba(245,201,123,0.18) 0%, transparent 60%), radial-gradient(35% 45% at 80% 80%, rgba(168,139,250,0.12) 0%, transparent 60%)' }} />
          {/* particles */}
          <svg className="absolute inset-0 h-full w-full opacity-40" viewBox="0 0 1600 900" aria-hidden>
            {Array.from({ length: 40 }).map((_, k) => {
              const x = (Math.sin(k * 4.7 + i) * 0.5 + 0.5) * 1600
              const y = (Math.cos(k * 3.3 + i) * 0.5 + 0.5) * 900
              return <circle key={k} cx={x} cy={y} r={0.6 + (k % 4) * 0.3} fill="#F5C97B" opacity={0.4}><animate attributeName="opacity" values="0.05;0.6;0.05" dur={`${4 + (k % 5)}s`} repeatCount="indefinite" /></circle>
            })}
          </svg>

          {/* Skip */}
          <button onClick={() => (phase === 'profile' ? saveProfile(true) : complete())} className="absolute top-6 right-6 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
            {phase === 'profile' ? 'Skip for now' : 'Skip'} <X className="h-3 w-3" />
          </button>

          {/* Content */}
          {phase === 'tour' && step && (
          <div className="relative z-10 w-full max-w-5xl px-4 sm:px-6 grid gap-10 lg:grid-cols-[1.15fr_1fr] lg:items-center">
            <div>
              <AnimatePresence mode="wait">
                <motion.div key={i} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.5 }}>
                  <div className={`inline-flex items-center gap-3 text-[10px] uppercase tracking-[0.34em] ${toneAccent}`}>
                    <step.icon className="h-3.5 w-3.5" />
                    <span>{step.chapter}</span>
                  </div>
                  <h1 className="mt-6 font-display leading-[1.05] text-[clamp(1.75rem,7vw,3.75rem)] md:text-6xl md:leading-[1.02] break-words">
                    <span className={tone === 'purple' ? 'text-purple-gradient' : tone === 'cyan' ? 'text-cyan-300' : 'text-gold-gradient'}>{step.title}</span>{' '}
                    <span className="italic text-foreground/95">{step.emph}</span>
                  </h1>
                  <div className="mt-6 inline-flex items-center gap-2.5 rounded-full glass border-primary/25 px-3.5 py-1.5">
                    <span className="relative flex h-1.5 w-1.5">
                      <span className={`absolute inline-flex h-full w-full rounded-full ${tone === 'purple' ? 'bg-secondary' : tone === 'cyan' ? 'bg-cyan-400' : 'bg-primary'} opacity-70 animate-ping`} />
                      <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${tone === 'purple' ? 'bg-secondary' : tone === 'cyan' ? 'bg-cyan-400' : 'bg-primary'}`} />
                    </span>
                    <span className="text-[12.5px] text-foreground/90">{step.narrate}</span>
                  </div>
                </motion.div>
              </AnimatePresence>

              <div className="mt-10 flex items-center gap-3">
                {i > 0 && (
                  <button onClick={back} className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">← Back</button>
                )}
                {i === STEPS.length - 1
                  ? <GradientButton variant="gold" icon={Rocket} onClick={next}>Continue</GradientButton>
                  : <GradientButton variant="gold" icon={ArrowRight} onClick={next}>Continue</GradientButton>}
                <span className="ml-auto text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{String(i+1).padStart(2,'0')} / {STEPS.length}</span>
              </div>

              {/* Progress steps */}
              <div className="mt-6 flex gap-1">
                {STEPS.map((_, k) => (
                  <div key={k} className={`h-0.5 flex-1 rounded-full transition ${k <= i ? 'bg-primary/70' : 'bg-white/[0.06]'}`} />
                ))}
              </div>
            </div>

            <div className="lg:pl-6">
              <AnimatePresence mode="wait">
                <motion.div key={step.visual} initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ duration: 0.5 }}>
                  <Visual kind={step.visual} />
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
          )}

          {/* Real data capture — the one short, functional step, shown once the
              cinematic tour finishes. Same modal chrome, same gold tone, no
              second onboarding system. Seeds the existing career_profile store. */}
          {phase === 'profile' && (
          <div className="relative z-10 w-full max-w-2xl px-4 sm:px-6">
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
              <div className="inline-flex items-center gap-3 text-[10px] uppercase tracking-[0.34em] text-primary">
                <Target className="h-3.5 w-3.5" />
                <span>09 · Career Profile</span>
              </div>
              <h1 className="mt-6 font-display leading-[1.05] text-[clamp(1.5rem,6vw,2.75rem)]">
                <span className="text-gold-gradient">One last thing</span>{' '}
                <span className="italic text-foreground/95">before you begin.</span>
              </h1>
              <p className="mt-3 text-[13px] text-muted-foreground leading-relaxed max-w-lg">
                Tell Nova what you&rsquo;re aiming for — it seeds every recommendation across the OS. Takes twenty seconds, and you can change it anytime from Settings.
              </p>

              <div className="mt-8 max-w-lg space-y-5">
                <div>
                  <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Target role</label>
                  <input
                    type="text" autoFocus
                    value={profile.target_role}
                    onChange={(e) => setProfile((p) => ({ ...p, target_role: e.target.value }))}
                    placeholder="e.g. Product Manager"
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary/50"
                  />
                </div>

                <div>
                  <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Career level</label>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {(taxonomy.seniorities.length ? taxonomy.seniorities : ['junior', 'mid', 'senior', 'lead', 'principal', 'executive']).map((s) => (
                      <button
                        key={s} type="button"
                        onClick={() => setProfile((p) => ({ ...p, seniority: p.seniority === s ? '' : s }))}
                        className={cn('px-3 py-1.5 rounded-full text-xs border capitalize transition', profile.seniority === s ? 'border-primary/60 bg-primary/15 text-foreground' : 'border-white/10 text-muted-foreground hover:border-white/25')}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Industry</label>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {(taxonomy.industries.length ? taxonomy.industries : ['Technology', 'Product', 'Sales', 'Finance', 'Healthcare']).map((ind) => (
                      <button
                        key={ind} type="button"
                        onClick={() => setProfile((p) => ({ ...p, industry: p.industry === ind ? '' : ind }))}
                        className={cn('px-3 py-1.5 rounded-full text-xs border transition', profile.industry === ind ? 'border-secondary/60 bg-secondary/15 text-foreground' : 'border-white/10 text-muted-foreground hover:border-white/25')}
                      >
                        {ind}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Career goal <span className="normal-case text-muted-foreground/60">(optional)</span></label>
                  <input
                    type="text"
                    value={profile.career_goal}
                    onChange={(e) => setProfile((p) => ({ ...p, career_goal: e.target.value }))}
                    placeholder="e.g. Move into a Product Manager role within 12 months"
                    className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary/50"
                  />
                </div>

                {!showMore ? (
                  <button type="button" onClick={() => setShowMore(true)} className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground hover:text-primary transition">
                    + Add location &amp; work mode (optional)
                  </button>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Location</label>
                      <input
                        type="text"
                        value={profile.location}
                        onChange={(e) => setProfile((p) => ({ ...p, location: e.target.value }))}
                        placeholder="e.g. Bengaluru, India"
                        className="mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary/50"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Work mode</label>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {['remote', 'hybrid', 'onsite'].map((m) => (
                          <button
                            key={m} type="button"
                            onClick={() => setProfile((p) => ({ ...p, work_mode: p.work_mode === m ? '' : m }))}
                            className={cn('px-3 py-1.5 rounded-full text-xs border capitalize transition', profile.work_mode === m ? 'border-primary/60 bg-primary/15 text-foreground' : 'border-white/10 text-muted-foreground hover:border-white/25')}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-8 flex items-center gap-3">
                <button onClick={back} className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">← Back</button>
                <GradientButton variant="gold" icon={Rocket} onClick={() => saveProfile(false)} disabled={saving}>
                  {saving ? 'Saving…' : 'Enter the OS'}
                </GradientButton>
              </div>
            </motion.div>
          </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
