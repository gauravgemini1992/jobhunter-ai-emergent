'use client'
// v3.2.2 — AI-Narrated Interactive OS.
// Same design system. Same backend. New interaction model.
// The homepage is now a live demo. An AI narrator strip guides the user,
// and every interaction mutates shared journey state that all downstream
// scenes react to. Almost zero "static features grid" \u2014 the OS reacts.
import { useState, useEffect, useRef, useCallback } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence, useMotionValue, animate } from 'framer-motion'
import {
  AuroraBg, GlassCard, GoldMandalaLogo, GradientButton, GlowRing,
  StatCounter, ScorePill, SectionHeader, MotionSection, ChoiceCard,
  JourneyTimeline, AICompanion,
} from '@/components/ds'
import { CareerOrbit, ParticleField } from '@/components/ds/three'
import {
  Sparkles, Brain, Target, Rocket, Compass, LineChart, Briefcase, Play, Pause,
  FileText, Users, Trophy, Sun, ArrowRight, Star, Zap, TrendingUp, MapPin, Send,
  CheckCircle2, MessageCircle, Wand2, GitCompare, Mic,
} from 'lucide-react'

const GOALS = [
  { id: 'ai',   icon: Brain,     title: 'AI Engineer',       skills: ['Python', 'PyTorch', 'LLMs', 'MLOps'] },
  { id: 'pm',   icon: Target,    title: 'Product Leader',    skills: ['Strategy', 'Discovery', 'A/B Testing', 'Roadmap'] },
  { id: 'fnd',  icon: Rocket,    title: 'Founder',           skills: ['Fundraising', 'Sales', 'Product', 'Ops'] },
  { id: 'data', icon: LineChart, title: 'Data Scientist',    skills: ['SQL', 'Stats', 'Modelling', 'Storytelling'] },
]

const OPPORTUNITIES = [
  { c: 'Stripe',    r: 'Staff PM · Fintech',       loc: 'Bengaluru · Hybrid', match: 94, sal: '₹ 65–85 LPA', tag: 'Hiring fast' },
  { c: 'Anthropic', r: 'ML Engineer · Alignment',  loc: 'Remote · SF',        match: 88, sal: '$220–280k',   tag: 'Sponsors visa' },
  { c: 'Ramp',     r: 'Head of Data',             loc: 'New York · Onsite',  match: 82, sal: '$260–320k',   tag: 'New listing' },
]

const APP_STAGES = ['Applied', 'Recruiter', 'Screening', 'Tech Interview', 'Offer']
const RESUME_FIXES = [
  'Quantified 3 leadership bullets with $ impact',
  'Added missing keywords: PyTorch, MLOps, LLM inference',
  'Rewrote summary to lead with 8y strategy experience',
  'Tightened Experience section from 640 → 420 words',
]

// AI narrator "typing" hook. Streams text char-by-char.
function useTypedText(text, speed = 28) {
  const [out, setOut] = useState('')
  useEffect(() => {
    if (!text) { setOut(''); return }
    setOut('')
    let i = 0
    const t = setInterval(() => { i++; setOut(text.slice(0, i)); if (i >= text.length) clearInterval(t) }, speed)
    return () => clearInterval(t)
  }, [text, speed])
  return out
}

// Animated number that tweens from -> to whenever `to` changes.
function LiveNumber({ value, duration = 1.2, className = '', suffix = '' }) {
  const mv = useMotionValue(0)
  const [display, setDisplay] = useState(0)
  useEffect(() => {
    const controls = animate(mv, value, { duration, ease: [0.22, 1, 0.36, 1], onUpdate: v => setDisplay(Math.round(v)) })
    return controls.stop
  }, [value, duration, mv])
  return <span className={`tabular-nums ${className}`}>{display}{suffix}</span>
}

export default function HomePage() {
  // ---- Journey state ----
  const [logoDone, setLogoDone] = useState(false)
  const [goalId, setGoalId] = useState(null)
  const [roadmapStep, setRoadmapStep] = useState(-1)
  const [pickedOpportunities, setPickedOpportunities] = useState([])
  const [atsScore, setAtsScore] = useState(45)
  const [appliedFixes, setAppliedFixes] = useState([])
  const [interviewScore, setInterviewScore] = useState(0)
  const [interviewMsgs, setInterviewMsgs] = useState([])
  const [appStage, setAppStage] = useState(-1)
  const [offerBest, setOfferBest] = useState(0)
  const [autoPlay, setAutoPlay] = useState(false)
  const [narrator, setNarrator] = useState("Hi \u2014 I'm your Career Copilot. Let's build your OS together. Pick a destination below.")
  const typed = useTypedText(narrator, 22)

  useEffect(() => { const t = setTimeout(() => setLogoDone(true), 1500); return () => clearTimeout(t) }, [])

  const goal = GOALS.find(g => g.id === goalId)

  // ---- Reactions ----
  const pickGoal = useCallback((id) => {
    const g = GOALS.find(x => x.id === id); if (!g) return
    setGoalId(id); setRoadmapStep(-1); setPickedOpportunities([]); setAtsScore(45); setAppliedFixes([])
    setInterviewScore(0); setInterviewMsgs([]); setAppStage(-1); setOfferBest(0)
    setNarrator(`Analysing your target: ${g.title}. Building a 5-year roadmap grounded in ATS + Career Gap intelligence…`)
    // Progressively build roadmap milestones.
    const total = 5
    let s = 0
    const tick = () => { s++; setRoadmapStep(s); if (s < total) setTimeout(tick, 420); else setNarrator(`Roadmap ready. Here are 3 AI-matched opportunities on that trajectory \u2014 tap any to save to your journey.`) }
    setTimeout(tick, 500)
  }, [])

  const pickOpp = (idx) => {
    setPickedOpportunities(prev => prev.includes(idx) ? prev.filter(x => x !== idx) : [...prev, idx])
    setNarrator(`Saved. Now let's make sure your resume beats ${OPPORTUNITIES[idx].c}'s ATS. Watch the score climb as I apply fixes.`)
  }

  const applyFix = (idx) => {
    if (appliedFixes.includes(idx)) return
    setAppliedFixes(prev => [...prev, idx])
    setAtsScore(prev => Math.min(97, prev + 12 + Math.floor(Math.random() * 4)))
    setNarrator(`Applied: "${RESUME_FIXES[idx].slice(0, 46)}${RESUME_FIXES[idx].length > 46 ? '…' : ''}". Recomputing ATS…`)
  }

  const startMock = () => {
    setInterviewMsgs([]); setInterviewScore(0)
    setNarrator("Starting a mock behavioural interview. I'll evaluate STAR, communication, business impact and 6 more rubrics deterministically \u2014 no fabricated numbers.")
    const script = [
      { r: 'ai', t: 'Tell me about a time you had to influence a stakeholder without authority.' },
      { r: 'me', t: 'When I joined the platform team, we had 60% churn. I led a 5-engineer squad, redesigned the onboarding flow, ran A/B tests, and reduced churn by 40% in Q3.' },
      { r: 'ai', t: 'Strong STAR structure. Business impact quantified. Consider adding the stakeholder alignment step you skipped.' },
    ]
    let i = 0
    const tick = () => {
      setInterviewMsgs(prev => [...prev, script[i]])
      setInterviewScore(prev => Math.min(85, prev + (i === 1 ? 40 : 25)))
      i++
      if (i < script.length) setTimeout(tick, 1200)
      else setNarrator("Rubric complete. Overall 82 · Communication 88 · Business Impact 92. Great result.")
    }
    setTimeout(tick, 450)
  }

  const flowApplication = () => {
    setAppStage(-1); setNarrator("Watching an application flow through every stage in your OS \u2014 timeline, reminders, documents all sync automatically.")
    let s = 0
    const tick = () => { setAppStage(s); s++; if (s < APP_STAGES.length) setTimeout(tick, 700); else setNarrator("Offer stage reached. Let's evaluate it.") }
    setTimeout(tick, 300)
  }

  const compareOffers = () => {
    setNarrator("Two competing offers. I score them across 8 dimensions deterministically. Watch the recommendation update in real-time.")
    setOfferBest(0)
    setTimeout(() => setOfferBest(1), 1400)
    setTimeout(() => setNarrator("Ramp wins on financial fit + growth potential. Stripe wins on career fit + brand. Grounded suggestion: negotiate Stripe base +18% before deciding."), 2200)
  }

  // ---- Auto-play the whole demo ----
  useEffect(() => {
    if (!autoPlay) return
    const seq = [
      () => pickGoal('ai'),
      () => pickOpp(0),
      () => { applyFix(0); setTimeout(() => applyFix(1), 800); setTimeout(() => applyFix(2), 1600); setTimeout(() => applyFix(3), 2400) },
      () => startMock(),
      () => flowApplication(),
      () => compareOffers(),
    ]
    let i = 0
    const run = () => { if (!autoPlay) return; seq[i](); i++; if (i < seq.length) setTimeout(run, 5500) }
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay])

  return (
    <AuroraBg className="min-h-screen">
      {/* Logo reveal */}
      <AnimatePresence>
        {!logoDone && (
          <motion.div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#050813]"
            initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.8 }}>
            <GoldMandalaLogo size={220} subtitle="The Career Operating System" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sticky top bar */}
      <motion.header initial={{ opacity: 0, y: -14 }} animate={{ opacity: logoDone ? 1 : 0, y: logoDone ? 0 : -14 }}
        transition={{ delay: 0.15, duration: 0.5 }}
        className="fixed top-0 inset-x-0 z-40 backdrop-blur-xl border-b border-white/5 bg-background/40">
        <div className="container mx-auto px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3"><GoldMandalaLogo size={32} animated={false} />
            <div className="text-sm font-medium tracking-tight">Not <span className="italic font-display">Cooked</span> Jobs</div></div>
          <div className="flex items-center gap-2">
            <GradientButton size="sm" variant="ghost" icon={autoPlay ? Pause : Play} onClick={() => setAutoPlay(a => !a)}>
              {autoPlay ? 'Pause demo' : 'Run guided demo'}
            </GradientButton>
            <Link href="/sign-up"><GradientButton variant="gold" size="sm" icon={ArrowRight}>Enter the OS</GradientButton></Link>
          </div>
        </div>
        {/* AI Narrator strip */}
        <div className="container mx-auto px-6 pb-3">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-3 rounded-full glass border-primary/25 px-4 py-2">
            <div className="relative flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-primary/60 to-secondary/60 flex-shrink-0">
              <Sparkles className="h-3 w-3 text-[#1A1200]" />
              <span className="absolute inset-0 rounded-full border border-primary/40 animate-ping" />
            </div>
            <div className="text-[13px] text-foreground/90 leading-snug">{typed}<span className="ml-0.5 inline-block h-3 w-[1.5px] bg-primary align-middle animate-pulse" /></div>
          </motion.div>
        </div>
      </motion.header>

      {/* ============ INTERACTIVE HERO (single-viewport control panel) ============ */}
      <section className="relative min-h-[100svh] pt-40 pb-16 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none opacity-60"><ParticleField className="h-full w-full" density={70} /></div>
        <div className="container mx-auto px-6 relative">
          {/* Two-column live OS panel */}
          <div className="grid lg:grid-cols-[1.15fr_1fr] gap-8 items-start">
            {/* LEFT: The interactive story column */}
            <div className="space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/8 px-3 py-1 text-[11px] uppercase tracking-[0.22em] text-primary/90">
                <Sun className="h-3 w-3" /> Live demo · No sign-up needed
              </div>
              <h1 className="font-display leading-[0.95] text-5xl md:text-6xl">
                <span className="text-gold-gradient">Build the career</span><br />
                <span className="italic text-purple-gradient">only you can build.</span>
              </h1>

              {/* Step 1 — Goal */}
              <GlassCard glow={goalId ? 'gold' : 'soft'} className="!p-5">
                <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80 mb-3">Step 1 · Pick a destination</div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {GOALS.map(g => <ChoiceCard key={g.id} icon={g.icon} title={g.title} selected={goalId === g.id} onClick={() => pickGoal(g.id)} />)}
                </div>
              </GlassCard>

              {/* Step 2 — Roadmap that builds progressively */}
              <AnimatePresence>
                {goal && (
                  <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }}>
                    <GlassCard glow="gold" className="!p-5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">Step 2 · Roadmap · {goal.title}</div>
                        <ScorePill label={roadmapStep >= 5 ? 'Ready' : 'Composing…'} variant={roadmapStep >= 5 ? 'gold' : 'purple'} icon={Sparkles} />
                      </div>
                      <JourneyTimeline activeIndex={roadmapStep} items={[
                        { year: 'Now', title: 'Assess',  sub: 'ATS + Gap' },
                        { year: 'Y1',  title: 'Learn',   sub: goal.skills[0] + ' + ' + goal.skills[1] },
                        { year: 'Y2',  title: 'Build',   sub: '3 flagship projects' },
                        { year: 'Y3',  title: 'Apply',   sub: 'Interview + land' },
                        { year: 'Y5',  title: goal.title.split(' ')[0], sub: 'Lead + scale' },
                      ]} />
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {goal.skills.map(s => <ScorePill key={s} label={s} variant="gold" icon={Sparkles} />)}
                      </div>
                    </GlassCard>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Step 3 — Opportunities that animate in after roadmap */}
              <AnimatePresence>
                {roadmapStep >= 5 && (
                  <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
                    <GlassCard className="!p-5">
                      <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80 mb-3">Step 3 · AI-matched opportunities · tap to save</div>
                      <div className="space-y-2.5">
                        {OPPORTUNITIES.map((j, i) => {
                          const saved = pickedOpportunities.includes(i)
                          return (
                            <motion.button key={i} onClick={() => pickOpp(i)}
                              initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.12, duration: 0.45 }}
                              className={`w-full text-left glass rounded-2xl p-3.5 flex items-center gap-3 transition-all ${saved ? 'border-primary/60 glow-gold' : 'hover:border-primary/30'}`}>
                              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-primary/25 to-secondary/25 flex items-center justify-center border border-primary/25 text-primary text-xs font-medium">{j.c[0]}</div>
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-medium truncate">{j.r} · <span className="text-muted-foreground">{j.c}</span></div>
                                <div className="text-[11px] text-muted-foreground truncate">{j.loc} · {j.sal}</div>
                              </div>
                              <ScorePill value={j.match + '%'} label="match" variant={j.match >= 90 ? 'gold' : 'purple'} size="sm" />
                              {saved && <CheckCircle2 className="h-4 w-4 text-primary" />}
                            </motion.button>
                          )
                        })}
                      </div>
                    </GlassCard>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Step 4 — Resume + ATS live boost */}
              <AnimatePresence>
                {pickedOpportunities.length > 0 && (
                  <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
                    <GlassCard glow="purple" className="!p-5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">Step 4 · One-click ATS boosts</div>
                        <ScorePill value={<LiveNumber value={atsScore} />} label="ATS" variant={atsScore >= 80 ? 'gold' : atsScore >= 60 ? 'purple' : 'danger'} icon={Trophy} />
                      </div>
                      <div className="grid gap-2">
                        {RESUME_FIXES.map((f, i) => {
                          const applied = appliedFixes.includes(i)
                          return (
                            <motion.button key={i} onClick={() => applyFix(i)} disabled={applied}
                              className={`w-full text-left rounded-xl p-3 flex items-center gap-3 transition-all border ${applied ? 'bg-emerald-500/8 border-emerald-500/25' : 'bg-white/4 border-white/8 hover:border-primary/40'}`}>
                              {applied ? <CheckCircle2 className="h-4 w-4 text-emerald-400 flex-shrink-0" /> : <Wand2 className="h-4 w-4 text-primary flex-shrink-0" />}
                              <span className={`text-sm ${applied ? 'text-emerald-200 line-through opacity-70' : 'text-foreground/85'}`}>{f}</span>
                              {!applied && <span className="ml-auto text-[10px] uppercase tracking-[0.2em] text-primary/70">Apply</span>}
                            </motion.button>
                          )
                        })}
                      </div>
                    </GlassCard>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Step 5 — Interview chat */}
              <AnimatePresence>
                {appliedFixes.length >= 2 && (
                  <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
                    <GlassCard glow="gold" className="!p-5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">Step 5 · Live mock interview</div>
                        <div className="flex gap-2">
                          <ScorePill value={<LiveNumber value={interviewScore} />} label="Readiness" variant={interviewScore >= 70 ? 'gold' : 'purple'} icon={Brain} />
                          <GradientButton variant="ghost" size="sm" icon={Mic} onClick={startMock}>Start mock</GradientButton>
                        </div>
                      </div>
                      <div className="space-y-2 min-h-[80px]">
                        {interviewMsgs.map((m, i) => (
                          <motion.div key={i} initial={{ opacity: 0, x: m.r === 'me' ? 20 : -20 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.35 }}
                            className={`flex ${m.r === 'me' ? 'justify-end' : 'justify-start'}`}>
                            <div className={`max-w-[86%] rounded-2xl px-3 py-2 text-xs ${m.r === 'me' ? 'bg-gradient-to-br from-primary/25 to-secondary/25 border border-primary/25' : 'glass'}`}>
                              {m.t}
                            </div>
                          </motion.div>
                        ))}
                        {interviewMsgs.length === 0 && <div className="text-xs text-muted-foreground italic">Press Start mock to see the coach react in real-time.</div>}
                      </div>
                    </GlassCard>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Step 6 — Application flow */}
              <AnimatePresence>
                {interviewScore >= 50 && (
                  <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
                    <GlassCard className="!p-5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">Step 6 · Application flowing through your OS</div>
                        <GradientButton variant="ghost" size="sm" icon={Play} onClick={flowApplication}>Run flow</GradientButton>
                      </div>
                      <div className="relative">
                        <div className="grid grid-cols-5 gap-2">
                          {APP_STAGES.map((s, i) => (
                            <div key={s} className={`relative rounded-lg p-2 text-center text-[10px] uppercase tracking-[0.15em] border transition-all ${appStage >= i ? 'border-primary/50 bg-primary/12 text-primary' : 'border-white/8 bg-white/4 text-muted-foreground'}`}>
                              {s}
                              {appStage === i && (<motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute -top-1 left-1/2 -translate-x-1/2 h-2 w-2 rounded-full bg-primary shadow-[0_0_12px_currentColor]" />)}
                            </div>
                          ))}
                        </div>
                      </div>
                    </GlassCard>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Step 7 — Offer compare */}
              <AnimatePresence>
                {appStage >= APP_STAGES.length - 1 && (
                  <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
                    <GlassCard glow="gold" className="!p-5">
                      <div className="flex items-center justify-between mb-3">
                        <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">Step 7 · Compare offers</div>
                        <GradientButton variant="ghost" size="sm" icon={GitCompare} onClick={compareOffers}>Compare</GradientButton>
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        {[{ c: 'Stripe', tc: '₹78 LPA', dim: [82, 88, 75] }, { c: 'Ramp', tc: '$290k', dim: [90, 78, 88] }].map((o, i) => (
                          <motion.div key={o.c} animate={{ scale: offerBest === i ? 1.03 : 1, borderColor: offerBest === i ? 'rgba(245,201,123,0.6)' : 'rgba(255,255,255,0.08)' }}
                            className="rounded-2xl border p-4 bg-white/4">
                            <div className="flex items-center justify-between">
                              <div className="font-medium">{o.c}</div>
                              {offerBest === i && <ScorePill label="Recommended" variant="gold" icon={Star} size="sm" />}
                            </div>
                            <div className="mt-1 text-lg font-display text-gold-gradient">{o.tc}</div>
                            <div className="mt-3 flex flex-col gap-1.5">
                              {['Financial', 'Career fit', 'Growth'].map((k, j) => (
                                <div key={k} className="flex items-center gap-2">
                                  <div className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground w-20">{k}</div>
                                  <div className="flex-1 h-1.5 rounded-full bg-white/8 overflow-hidden"><motion.div initial={{ width: 0 }} animate={{ width: `${o.dim[j]}%` }} transition={{ delay: j * 0.15, duration: 0.7 }}
                                    className="h-full bg-gradient-to-r from-primary to-secondary" /></div>
                                  <div className="text-[10px] tabular-nums text-foreground/70 w-6 text-right">{o.dim[j]}</div>
                                </div>
                              ))}
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    </GlassCard>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* RIGHT: The persistent OS visualisation (sticky, reacts to journey) */}
            <div className="lg:sticky lg:top-40 space-y-4">
              <div className="relative aspect-square max-w-[520px] mx-auto w-full">
                <CareerOrbit className="absolute inset-0" coreLabel={goal ? goal.title.split(' ')[0] : 'You'} />
                <div className="pointer-events-none absolute inset-[-6%] rounded-full bg-[radial-gradient(closest-side,rgba(245,201,123,0.22),transparent_65%)]" />
              </div>
              <GlassCard className="!p-4">
                <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80 mb-3">Live OS · Everything revolves around you</div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { l: 'ATS',        v: atsScore,       max: 100 },
                    { l: 'Readiness',  v: interviewScore, max: 100 },
                    { l: 'Journey',    v: (roadmapStep >= 0 ? Math.min(100, roadmapStep * 20) : 0), max: 100 },
                  ].map(k => (
                    <div key={k.l} className="rounded-xl p-3 bg-white/4 border border-white/8 text-center">
                      <div className="font-display text-2xl text-gold-gradient"><LiveNumber value={k.v} /></div>
                      <div className="text-[9px] uppercase tracking-[0.2em] text-muted-foreground mt-1">{k.l}</div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="rounded-xl p-2.5 bg-white/4 border border-white/8">
                    <div className="text-[9px] uppercase tracking-[0.2em] text-muted-foreground">Opportunities saved</div>
                    <div className="mt-0.5 font-display text-2xl text-foreground/90">{pickedOpportunities.length}</div>
                  </div>
                  <div className="rounded-xl p-2.5 bg-white/4 border border-white/8">
                    <div className="text-[9px] uppercase tracking-[0.2em] text-muted-foreground">Fixes applied</div>
                    <div className="mt-0.5 font-display text-2xl text-foreground/90">{appliedFixes.length}<span className="text-sm text-muted-foreground">/{RESUME_FIXES.length}</span></div>
                  </div>
                </div>
              </GlassCard>
              <div className="flex gap-2">
                <Link href="/sign-up" className="flex-1"><GradientButton variant="gold" size="lg" icon={Send} className="w-full">Enter the OS</GradientButton></Link>
                <GradientButton variant="ghost" size="lg" icon={autoPlay ? Pause : Play} onClick={() => setAutoPlay(a => !a)}>{autoPlay ? 'Pause' : 'Auto'}</GradientButton>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============ Trailing sections (compact, no repetition of the demo) ============ */}
      <MotionSection className="py-24">
        <div className="container mx-auto px-6">
          <SectionHeader kicker="Trusted by builders" title={<>Careers, <span className="italic">un-cooked</span>.</>} />
          <div className="mt-10 grid md:grid-cols-3 gap-4">
            {[
              { n: 'Aditi Rao',    r: 'Senior PM · Fintech',    q: 'Two rewrites after the ATS boost, I had three interviews.' },
              { n: 'Marcus Chen',  r: 'Staff Engineer',         q: 'The mock rubric caught habits my managers never bothered to name.' },
              { n: 'Priya Sharma', r: 'Head of Data',           q: 'Negotiation prep alone paid for a year of the subscription.' },
            ].map(t => (
              <GlassCard key={t.n} className="!p-5 flex flex-col gap-3">
                <div className="flex gap-1">{Array.from({ length: 5 }).map((_, k) => <Star key={k} className="h-3.5 w-3.5 text-primary fill-primary" />)}</div>
                <div className="font-display italic text-base leading-snug">"{t.q}"</div>
                <div className="mt-auto"><div className="text-sm font-medium">{t.n}</div><div className="text-xs text-muted-foreground">{t.r}</div></div>
              </GlassCard>
            ))}
          </div>
        </div>
      </MotionSection>

      <MotionSection className="py-24" id="pricing">
        <div className="container mx-auto px-6">
          <SectionHeader kicker="Pricing" title="Simple. Grounded. Fair." />
          <div className="mt-10 grid md:grid-cols-3 gap-4">
            {[
              { n: 'Explorer',  p: 'Free', s: 'forever',   f: ['3 resume scans', 'Career Copilot', 'Basic ATS'], v: 'outline', h: false },
              { n: 'Pro',       p: '$19',  s: 'per month', f: ['Unlimited ATS + rewrite', 'Full mock lifecycle', 'Career roadmap'],  v: 'gold', h: true },
              { n: 'Executive', p: '$49',  s: 'per month', f: ['Offer negotiation', 'Multi-offer compare', 'Priority Copilot'],       v: 'purple', h: false },
            ].map(p => (
              <GlassCard key={p.n} glow={p.h ? 'gold' : 'soft'} className={`!p-6 flex flex-col gap-3 ${p.h ? 'border-primary/40' : ''}`}>
                <div className="flex items-center justify-between"><div className="font-display text-xl">{p.n}</div>{p.h && <ScorePill label="Popular" variant="gold" icon={Star} />}</div>
                <div className="flex items-baseline gap-1.5"><span className={`font-display text-4xl ${p.h ? 'text-gold-gradient' : ''}`}>{p.p}</span><span className="text-xs text-muted-foreground">{p.s}</span></div>
                <ul className="space-y-1.5 text-sm text-foreground/85 pt-1">{p.f.map(f => <li key={f} className="flex gap-2 items-start"><Sparkles className="h-3.5 w-3.5 mt-0.5 text-primary/80" />{f}</li>)}</ul>
                <div className="mt-auto pt-3"><GradientButton variant={p.v} className="w-full" icon={ArrowRight}>{p.h ? 'Go Pro' : 'Start'}</GradientButton></div>
              </GlassCard>
            ))}
          </div>
        </div>
      </MotionSection>

      {/* Final CTA */}
      <section className="relative py-24 overflow-hidden">
        <div className="absolute inset-0 pointer-events-none"><ParticleField className="h-full w-full opacity-40" /></div>
        <div className="container mx-auto px-6 relative text-center max-w-3xl">
          <GoldMandalaLogo size={72} subtitle="The Career Operating System" />
          <h2 className="mt-6 font-display text-4xl md:text-6xl leading-[1.02]"><span className="text-gold-gradient">Every honest worker</span><br /><span className="italic text-purple-gradient">deserves an unfair advantage.</span></h2>
          <div className="mt-6 flex flex-wrap gap-3 justify-center"><Link href="/sign-up"><GradientButton variant="gold" size="lg" icon={Send}>Enter the OS</GradientButton></Link></div>
        </div>
      </section>

      <footer className="border-t border-white/5 py-8">
        <div className="container mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-3"><GoldMandalaLogo size={26} animated={false} /><div className="text-xs text-muted-foreground">Not Cooked Jobs · Career OS · v3.2.2</div></div>
          <div className="text-xs italic font-display text-muted-foreground">The future isn't predetermined. Build it.</div>
        </div>
      </footer>

      <div className="fixed bottom-6 right-6 z-30 hidden md:block"><AICompanion greeting="Career Copilot" /></div>
    </AuroraBg>
  )
}
