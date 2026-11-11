'use client'
// v3.2.4 — Cinematic AI Career OS · Creative Direction Lock
// Every scene has its OWN atmosphere, lighting, composition, rhythm.
// The AI narrator threads the film together. Design system unchanged.
import { useState, useEffect, useRef, useMemo } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence, useMotionValue, animate, useScroll, useTransform } from 'framer-motion'
import { GoldMandalaLogo, GradientButton, ScorePill, AICompanion } from '@/components/ds'
import { SiteFooter } from '@/packages/seo/SiteFooter'
import HomeInterviewer from '@/packages/seo/HomeInterviewer'
import { EXTRA_VIDEO, FREE_HAS_VIDEO, freePlanPromise, paymentsSoonNote, videoPlans } from '@/packages/seo/video-interview'
import { NovaAssistant } from '@/packages/ui/nova/NovaAssistant' // eslint-disable-line no-unused-vars -- kept for backward compat, no longer rendered on marketing
import {
  Sparkles, Brain, Target, Rocket, LineChart, Send, ArrowRight, Star,
  FileText, MapPin, Trophy, Compass, GraduationCap, TrendingUp, CheckCircle2,
  Building2, MessageSquare, Zap, Volume2, Wand2, Radio, ChevronRight, Bell,
} from 'lucide-react'

// The star fields and the ring of satellites are placed with Math.sin and Math.cos. The last digits of those differ a little between the
// server and the browser, and React then reports (in development) that the server's HTML did not match what the browser drew. Rounded to
// two decimals the server and the browser write the same number, and nobody can see a hundredth of a unit.
const tidy = (n) => Math.round(n * 100) / 100

/* ---------------------------------- Hooks --------------------------------- */
function useTyped(text, speed = 26, startDelay = 0) {
  const [out, setOut] = useState('')
  useEffect(() => {
    if (!text) { setOut(''); return }
    setOut('')
    const start = setTimeout(() => {
      let i = 0
      const t = setInterval(() => {
        i += 1
        setOut(text.slice(0, i))
        if (i >= text.length) clearInterval(t)
      }, speed)
      return () => clearInterval(t)
    }, startDelay)
    return () => clearTimeout(start)
  }, [text, speed, startDelay])
  return out
}

function LiveNumber({ value, suffix = '', duration = 1.2 }) {
  const mv = useMotionValue(0)
  const [d, setD] = useState(0)
  useEffect(() => {
    const c = animate(mv, value, { duration, onUpdate: (v) => setD(Math.round(v)) })
    return () => c.stop()
  }, [value, mv, duration])
  return <span className="tabular-nums">{d}{suffix}</span>
}

/* ------------------------------- UI Fragments ----------------------------- */
function Scene({ id, className = '', bg, children }) {
  return (
    <section id={id} className={`relative w-full overflow-hidden ${className}`}>
      {bg}
      <div className="relative z-10 w-full">{children}</div>
    </section>
  )
}

// AI narrator caption — subtle film subtitle that types in.
function Narrator({ text, tone = 'gold', when = true, delay = 0.4 }) {
  const typed = useTyped(when ? text : '', 24, delay * 1000)
  const dot = tone === 'purple' ? 'bg-secondary' : tone === 'cyan' ? 'bg-cyan-400' : 'bg-primary'
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.6, delay }}
      className="inline-flex items-center gap-2.5 rounded-full glass border-primary/25 px-3.5 py-1.5 max-w-[90vw]"
    >
      <span className="relative flex h-1.5 w-1.5 flex-shrink-0">
        <span className={`absolute inline-flex h-full w-full rounded-full ${dot} opacity-70 animate-ping`} />
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dot}`} />
      </span>
      <span className="font-sans-brand text-[12.5px] leading-none tracking-[0.01em] text-foreground/85">
        {typed}<span className="opacity-40">{typed && when && typed.length < text.length ? '▎' : ''}</span>
      </span>
    </motion.div>
  )
}

// Chapter marker — tiny nav-cue at the top of each scene.
function Chapter({ n, title, tone = 'gold' }) {
  const line = tone === 'purple' ? 'bg-secondary/50' : tone === 'cyan' ? 'bg-cyan-300/50' : 'bg-primary/50'
  const txt  = tone === 'purple' ? 'text-secondary/80' : tone === 'cyan' ? 'text-cyan-200/80' : 'text-primary/80'
  return (
    <div className={`inline-flex items-center gap-3 text-[10px] uppercase tracking-[0.34em] ${txt}`}>
      <span className="tabular-nums font-medium">{n}</span>
      <span className={`h-px w-9 ${line}`} />
      <span>{title}</span>
    </div>
  )
}

/* --------------------------------- Data ----------------------------------- */
const GOALS = [
  { id: 'ai',   icon: Brain,     title: 'AI Engineer',    tag: 'Build the future',      hint: 'PyTorch · LLMs · Systems' },
  { id: 'pm',   icon: Target,    title: 'Product Leader', tag: 'Ship what matters',     hint: 'Strategy · Discovery · Ops' },
  { id: 'fnd',  icon: Rocket,    title: 'Founder',        tag: 'Own the outcome',       hint: 'Fundraise · GTM · Vision' },
  { id: 'data', icon: LineChart, title: 'Data Scientist', tag: 'Turn data into insight',hint: 'Statistics · ML · Story' },
]

// Only employers whose career pages are in our job-source list (services/jobs/sources/registry.json).
const COMPANIES = ['Stripe','Anthropic','Ramp','OpenAI','Airbnb','Notion','Linear','Databricks','Swiggy','Razorpay','CRED','NVIDIA']

/* =================================== APP ================================= */
export default function HomePage() {
  const [logoStage, setLogoStage] = useState(0)   // 0..3
  const [goalId, setGoalId]       = useState(null)
  const [thinking, setThinking]   = useState(false)
  const [roadmapReady, setRoadmapReady] = useState(false)
  const [atsScore, setAtsScore]   = useState(46)

  // Scene 1 choreography. The logo film covers the whole page until it ends, so it is kept short: the headline, the plain sentence and the
  // Start free button are on screen about two and a half seconds after the page opens (it used to be nearly five).
  useEffect(() => {
    const t1 = setTimeout(() => setLogoStage(1), 400)
    const t2 = setTimeout(() => setLogoStage(2), 900)
    const t3 = setTimeout(() => setLogoStage(3), 1700)
    return () => [t1, t2, t3].forEach(clearTimeout)
  }, [])

  const pickGoal = (id) => {
    setGoalId(id); setRoadmapReady(false); setThinking(true)
    setTimeout(() => { setThinking(false); setRoadmapReady(true) }, 2600)
  }
  const goal = GOALS.find((g) => g.id === goalId)

  return (
    <div className="w-full">

      {/* =========================================================
           SCENE 01 · LOGO REVEAL  (deep space, gold, silence)
      ========================================================== */}
      <AnimatePresence>
        {logoStage < 3 && (
          <motion.section
            key="s1"
            className="fixed inset-0 z-[90] flex items-center justify-center overflow-hidden bg-[#020306]"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          >
            {/* drifting gold particles */}
            <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1000 1000" aria-hidden>
              {Array.from({ length: 64 }).map((_, i) => {
                const x = tidy((Math.sin(i * 13.3) * 0.5 + 0.5) * 1000)
                const y = tidy((Math.cos(i * 9.7) * 0.5 + 0.5) * 1000)
                const r = 0.4 + (i % 5) * 0.35
                return (
                  <circle key={i} cx={x} cy={y} r={r} fill="#F5C97B" opacity={0.55}>
                    <animate attributeName="opacity" values="0.05;0.75;0.05" dur={`${5 + (i % 6)}s`} repeatCount="indefinite" />
                    <animate attributeName="cx" values={`${x};${x + (i % 2 ? 12 : -12)};${x}`} dur={`${18 + (i % 7)}s`} repeatCount="indefinite" />
                  </circle>
                )
              })}
            </svg>
            {/* vignette */}
            <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(closest-side, transparent 40%, rgba(0,0,0,0.85) 100%)' }} />
            {/* halo */}
            <AnimatePresence>
              {logoStage >= 1 && (
                <motion.div
                  initial={{ scale: 0.35, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }}
                  transition={{ duration: 1.5, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute h-[560px] w-[560px] rounded-full"
                  style={{ background: 'radial-gradient(closest-side, rgba(245,201,123,0.32), transparent 70%)' }}
                />
              )}
            </AnimatePresence>
            {/* mandala + tagline */}
            <AnimatePresence>
              {logoStage >= 2 && (
                <motion.div
                  initial={{ scale: 0.72, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }}
                  transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }}
                  className="relative flex flex-col items-center gap-6"
                >
                  <GoldMandalaLogo size={180} subtitle="" />
                  <motion.div
                    initial={{ opacity: 0, letterSpacing: '0.5em' }}
                    animate={{ opacity: 1, letterSpacing: '0.32em' }}
                    transition={{ delay: 0.5, duration: 1.2 }}
                    className="text-[10px] uppercase tracking-[0.32em] text-primary/80"
                  >
                    The Career Operating System
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Persistent nav (appears once logo clears) */}
      <motion.header
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: logoStage === 3 ? 1 : 0, y: logoStage === 3 ? 0 : -12 }}
        transition={{ delay: 0.2, duration: 0.6 }}
        className="fixed inset-x-0 top-0 z-50 border-b border-white/5 bg-[#050308]/40 backdrop-blur-xl"
      >
        <div className="container mx-auto flex items-center justify-between gap-3 px-4 sm:px-6 py-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <GoldMandalaLogo size={30} animated={false} />
            <div className="text-sm font-medium whitespace-nowrap">Not <span className="font-display italic">Cooked</span> Jobs</div>
          </div>
          <div className="hidden lg:flex items-center gap-5 xl:gap-8 whitespace-nowrap text-[11px] xl:text-[12px] uppercase tracking-[0.14em] xl:tracking-[0.22em] text-foreground/60">
            <a href="#s3" className="hover:text-foreground transition">Choose</a>
            <a href="#s5" className="hover:text-foreground transition">Opportunities</a>
            <a href="#s6" className="hover:text-foreground transition">Resume</a>
            <a href="#s7" className="hover:text-foreground transition">Video interview</a>
            <a href="#s9" className="hover:text-foreground transition">Career OS</a>
            <Link href="/pricing" className="hover:text-foreground transition">Pricing</Link>
          </div>
          <Link href="/sign-up" className="shrink-0">
            <GradientButton variant="gold" size="sm" icon={ArrowRight}>Start free</GradientButton>
          </Link>
        </div>
      </motion.header>

      {/* =========================================================
           SCENE 02 · AI WELCOME  (warm sunrise, breathing orb)
      ========================================================== */}
      <Scene
        id="s2"
        className="flex min-h-[100svh] items-center pb-20 pt-24"
        bg={<>
          <div className="absolute inset-0 bg-gradient-to-b from-[#1B1120] via-[#150E1F] to-[#08060E]" />
          {/* warm horizon */}
          <div className="absolute inset-x-0 bottom-0 h-[70%] opacity-70"
               style={{ background: 'radial-gradient(60% 100% at 50% 100%, #F5C97B 0%, rgba(245,201,123,0.15) 35%, transparent 70%)' }} />
          {/* soft aurora above */}
          <div className="absolute -top-40 left-1/2 h-[900px] w-[900px] -translate-x-1/2 rounded-full opacity-40"
               style={{ background: 'radial-gradient(closest-side, #A88BFA 0%, transparent 70%)', filter: 'blur(80px)' }} />
          {/* tiny stars */}
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1600 900" aria-hidden>
            {Array.from({ length: 30 }).map((_, i) => {
              const x = tidy((Math.sin(i * 5.7) * 0.5 + 0.5) * 1600)
              const y = tidy((Math.cos(i * 3.3) * 0.5 + 0.5) * 500)
              return (
                <circle key={i} cx={x} cy={y} r={0.6 + (i % 3) * 0.3} fill="#FFE4A8" opacity={0.35}>
                  <animate attributeName="opacity" values="0.05;0.6;0.05" dur={`${4 + (i % 5)}s`} repeatCount="indefinite" />
                </circle>
              )
            })}
          </svg>
        </>}
      >
        <div className="container mx-auto grid items-center gap-16 px-6 lg:grid-cols-[1.05fr_1fr]">
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: logoStage === 3 ? 1 : 0, y: logoStage === 3 ? 0 : 24 }}
            transition={{ delay: 0.2, duration: 0.9 }}
          >
            <Chapter n="01" title="Awakening" />
            <h1 className="mt-6 font-display text-6xl leading-[0.98] md:text-7xl md:[@media(min-height:901px)]:text-8xl">
              <span className="text-gold-gradient">Hello.</span><br />
              <span className="italic text-foreground/90">Let’s build your future</span><br />
              <span className="italic text-purple-gradient">together.</span>
            </h1>
            {/* In plain words for a first-time visitor: what this is, what starting costs, and one button. The line beside the button is
                freePlanPromise(): it is read from the plan catalog and never suggests the Free plan includes a video interview when it does not. */}
            <p className="mt-5 max-w-xl text-base leading-relaxed text-foreground/75 sm:text-lg" data-testid="home-plain-intro">
              Practise interviews on video with a live AI interviewer, check your resume with an ATS-style score, find openings on company career pages and track every application in one place.
            </p>
            <div className="mt-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-5">
              <Link href="/sign-up" data-testid="home-hero-start-free" className="shrink-0">
                <GradientButton variant="gold" size="lg" icon={ArrowRight}>Start free</GradientButton>
              </Link>
              <span className="max-w-sm text-sm leading-snug text-foreground/60" data-testid="home-hero-promise">{freePlanPromise()}</span>
            </div>
            <div className="mt-6">
              <Narrator text="I’m Nova, your AI Career Coach. I’ve been waiting for you." delay={1.6} />
            </div>
          </motion.div>

          {/* Living AI orb — breathing + orbit rings + micro-satellites */}
          <motion.div
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: logoStage === 3 ? 1 : 0, scale: logoStage === 3 ? 1 : 0.85 }}
            transition={{ delay: 0.4, duration: 1.2 }}
            className="relative mx-auto aspect-square w-full max-w-[500px]"
          >
            <motion.div
              animate={{ scale: [1, 1.055, 1], opacity: [0.85, 1, 0.85] }}
              transition={{ duration: 4.6, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute inset-[20%] rounded-full"
              style={{
                background: 'radial-gradient(circle at 38% 34%, #FFE4A8 0%, #F5C97B 26%, #C283F5 55%, #4C1E80 100%)',
                boxShadow: '0 0 90px rgba(245,201,123,0.65), 0 0 260px rgba(168,139,250,0.45)',
              }}
            />
            {[0, 1, 2].map((r) => (
              <motion.div
                key={r}
                animate={{ rotate: r % 2 ? -360 : 360 }}
                transition={{ duration: 26 + r * 12, repeat: Infinity, ease: 'linear' }}
                className="absolute inset-0"
                style={{ padding: `${r * 6}%` }}
              >
                <div className="h-full w-full rounded-full border border-primary/15" />
                {/* micro-satellite */}
                <div
                  className="absolute h-2 w-2 rounded-full bg-primary shadow-[0_0_14px_rgba(245,201,123,0.9)]"
                  style={{ top: `${r * 6}%`, left: '50%', transform: 'translate(-50%,-50%)' }}
                />
              </motion.div>
            ))}
          </motion.div>
        </div>
      </Scene>

      {/* =========================================================
           SCENE 03 · CHOOSE YOUR FUTURE  (cold void + tarot cards)
      ========================================================== */}
      <Scene
        id="s3"
        className="flex min-h-[100svh] items-center py-32"
        bg={<>
          <div className="absolute inset-0 bg-[#04060E]" />
          <div className="absolute inset-0 opacity-[0.06]"
               style={{ backgroundImage: 'radial-gradient(circle, #F5C97B 1px, transparent 1px)', backgroundSize: '96px 96px' }} />
          {/* faint horizon line */}
          <div className="absolute inset-x-0 top-[38%] h-px bg-gradient-to-r from-transparent via-primary/20 to-transparent" />
        </>}
      >
        <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 text-center">
          <Chapter n="02" title="The Question" />
          <motion.h2
            initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-80px' }}
            transition={{ duration: 0.9 }}
            className="mt-10 font-display leading-[1.02] text-foreground/95 text-[clamp(2.25rem,9vw,6rem)] md:text-8xl md:leading-[0.96]"
          >
            Where do you want to be
            <br />
            <span className="italic text-gold-gradient">in 2030?</span>
          </motion.h2>

          {/* Tarot-style choice cards — each floats independently */}
          <div className="mt-16 md:mt-28 grid grid-cols-1 xs:grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 md:gap-6">
            {GOALS.map((g, i) => {
              const dim = goalId && goalId !== g.id
              const active = goalId === g.id
              return (
                <motion.button
                  key={g.id}
                  onClick={() => pickGoal(g.id)}
                  initial={{ opacity: 0, y: 30, rotate: (i - 1.5) * 2.5 }}
                  whileInView={{ opacity: dim ? 0.28 : 1, y: 0, rotate: (i - 1.5) * 1.2 }}
                  viewport={{ once: false, margin: '-40px' }}
                  transition={{ delay: i * 0.11, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ y: -14, rotate: 0, scale: 1.03 }}
                  whileTap={{ scale: 0.98 }}
                  className={`group relative min-h-[260px] md:aspect-[3/4] md:min-h-0 flex flex-col rounded-3xl border p-5 text-left backdrop-blur-md transition-colors
                    ${active ? 'border-primary/60 bg-primary/[0.09] shadow-[0_0_60px_rgba(245,201,123,0.35)]'
                              : 'border-white/10 bg-white/[0.025] hover:border-primary/40'}`}
                >
                  <div className="flex items-start justify-between">
                    <div className={`grid h-10 w-10 place-items-center rounded-2xl border ${active ? 'border-primary/60 bg-primary/20' : 'border-primary/25 bg-primary/10'}`}>
                      <g.icon className="h-5 w-5 text-primary" />
                    </div>
                    <div className="font-display text-[11px] italic text-muted-foreground">0{i + 1}</div>
                  </div>
                  <div className="mt-8 md:mt-12 font-display text-lg md:text-xl leading-tight text-foreground/95 break-words">{g.title}</div>
                  <div className="mt-1 text-[11px] text-muted-foreground">{g.tag}</div>
                  <div className="mt-auto pt-6 border-t border-white/5 text-[10px] uppercase tracking-[0.18em] text-muted-foreground/70">
                    {g.hint}
                  </div>
                  {/* corner glyph */}
                  <span className="pointer-events-none absolute right-3 bottom-3 h-4 w-4 rounded-full border border-primary/25" />
                </motion.button>
              )
            })}
          </div>

          <div className="mt-14 flex flex-col items-center gap-3">
            <Narrator
              text={goal ? `Good choice. Composing your path to ${goal.title}…` : 'Pick one. The world will react.'}
              delay={0.1}
            />
            {!goalId && (
              <div className="mt-1 text-[10px] uppercase tracking-[0.28em] text-muted-foreground/60">Click any card</div>
            )}
          </div>
        </div>
      </Scene>

      {/* =========================================================
           SCENE 04 · THE AI THINKS  (electric indigo, neural web)
      ========================================================== */}
      <AnimatePresence>
        {(thinking || roadmapReady) && goal && (
          <motion.div key="s4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }}>
            <Scene
              id="s4"
              className="flex min-h-[100svh] items-center py-24"
              bg={<>
                <div className="absolute inset-0 bg-gradient-to-b from-[#0A0838] via-[#0C1240] to-[#050813]" />
                <div className="absolute inset-0 opacity-40"
                     style={{ backgroundImage: 'linear-gradient(rgba(168,139,250,0.09) 1px, transparent 1px), linear-gradient(90deg, rgba(168,139,250,0.09) 1px, transparent 1px)', backgroundSize: '48px 48px' }} />
                {/* electric arcs */}
                <svg className="absolute inset-0 h-full w-full opacity-40" viewBox="0 0 1600 900" aria-hidden>
                  {[0,1,2].map(i => (
                    <motion.path
                      key={i}
                      d={`M0 ${200 + i*220} Q 400 ${100 + i*220}, 800 ${260 + i*220} T 1600 ${180 + i*220}`}
                      stroke="#A88BFA" strokeWidth="1.2" fill="none" opacity={0.4}
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: 3 + i, repeat: Infinity, repeatType: 'reverse' }}
                    />
                  ))}
                </svg>
              </>}
            >
              <div className="container mx-auto grid gap-10 px-6 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
                {/* Left — AI reasoning terminal */}
                <div>
                  <Chapter n="03" title={thinking ? 'AI Composing' : 'Roadmap Composed'} tone="purple" />
                  <h3 className="mt-8 font-display text-4xl leading-[1.02] text-purple-gradient md:text-6xl">
                    {thinking ? 'Reading your trajectory…' : `Your path to ${goal.title}.`}
                  </h3>
                  <div className="mt-8 glass rounded-2xl p-5 font-mono text-[12px] leading-relaxed text-foreground/70">
                    <div className="flex items-center gap-2 border-b border-white/5 pb-2 mb-3">
                      <div className="flex gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-red-400/70" />
                        <span className="h-2 w-2 rounded-full bg-yellow-400/70" />
                        <span className="h-2 w-2 rounded-full bg-green-400/70" />
                      </div>
                      <span className="ml-2 text-[10px] uppercase tracking-[0.22em] text-secondary/70">example.preview</span>
                    </div>
                    <ReasoningStream ready={roadmapReady} goal={goal} />
                  </div>
                  <div className="mt-6 flex items-center gap-4">
                    <div className="flex-1">
                      <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-1.5">{roadmapReady ? 'Example roadmap · not based on your data' : 'Composing an example roadmap'}</div>
                      <div className="relative h-1.5 w-full rounded-full bg-white/5 overflow-hidden">
                        <motion.div
                          initial={{ width: '0%' }} animate={{ width: roadmapReady ? '100%' : '28%' }}
                          transition={{ duration: roadmapReady ? 1.6 : 2.2, ease: 'easeOut' }}
                          className="absolute inset-y-0 left-0 rounded-full"
                          style={{ background: 'linear-gradient(90deg, #A88BFA, #F5C97B)' }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right — Neural graph */}
                <NeuralRoadmap ready={roadmapReady} goal={goal} />
              </div>
            </Scene>
          </motion.div>
        )}
      </AnimatePresence>

      {/* =========================================================
           SCENE 05 · THE FUTURE OPENS  (amber horizon, marquee)
      ========================================================== */}
      {roadmapReady && (
        <Scene
          id="s5"
          className="flex min-h-[100svh] items-center py-32"
          bg={<>
            <div className="absolute inset-0 bg-gradient-to-b from-[#1B0B08] via-[#2A160A] to-[#0A0714]" />
            {/* golden-hour horizon */}
            <div className="absolute inset-x-0 bottom-0 h-[65%] opacity-80"
                 style={{ background: 'radial-gradient(60% 100% at 50% 100%, #E88540 0%, rgba(232,133,64,0.35) 30%, transparent 70%)' }} />
            <div className="absolute inset-x-0 top-[45%] h-px bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
          </>}
        >
          <div className="container mx-auto px-6">
            <div className="grid gap-4 md:grid-cols-[auto_1fr] md:items-end">
              <div>
                <Chapter n="04" title="The Future Opens" />
                <h3 className="mt-6 max-w-3xl font-display text-4xl leading-[1.02] text-gold-gradient md:text-6xl">
                  Opportunities <span className="italic">arrive</span> at your horizon.
                </h3>
              </div>
              <div className="md:pl-8 md:text-right">
                <Narrator text="Roles read straight from employer career pages, then matched to your resume." />
              </div>
            </div>

            {/* Company marquee */}
            <div className="relative mt-14 overflow-hidden rounded-full glass py-3.5">
              <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-[#1B0B08] to-transparent" />
              <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-[#1B0B08] to-transparent" />
              <motion.div
                animate={{ x: ['0%', '-50%'] }}
                transition={{ duration: 40, repeat: Infinity, ease: 'linear' }}
                className="flex whitespace-nowrap gap-14 text-[13px] uppercase tracking-[0.28em] text-foreground/60"
              >
                {[...COMPANIES, ...COMPANIES].map((c, i) => (
                  <span key={i} className="inline-flex items-center gap-2.5">
                    <Building2 className="h-3.5 w-3.5 text-primary/70" />{c}
                  </span>
                ))}
              </motion.div>
            </div>

            <p className="mt-3 text-center text-[10px] uppercase tracking-[0.22em] text-muted-foreground/80">Some of the employers whose career pages we read</p>

            {/* Cinematic opportunity cards (illustrations, the caption below says so) */}
            <div className="mt-14 grid gap-6 md:grid-cols-3">
              {[
                { c: 'Stripe',    r: 'Staff PM · Fintech',      m: 94, s: '₹65–85 LPA', dir: -1, offset: -12 },
                { c: 'Anthropic', r: 'ML Engineer · Alignment', m: 88, s: '$220–280k',  dir:  1, offset: 0 },
                { c: 'Ramp',      r: 'Head of Data',            m: 82, s: '$260–320k',  dir: -1, offset: 18 },
              ].map((j, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, x: j.dir * 120, rotate: j.dir * 6 }}
                  whileInView={{ opacity: 1, x: 0, rotate: 0 }}
                  viewport={{ once: true, margin: '-60px' }}
                  transition={{ delay: i * 0.18, duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
                  style={{ y: j.offset }}
                  className="glass rounded-3xl p-6 transition hover:border-primary/40"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/25 to-secondary/25 font-medium text-primary">
                      {j.c[0]}
                    </div>
                    <ScorePill value={j.m + '%'} label="match" variant={j.m >= 90 ? 'gold' : 'purple'} />
                  </div>
                  <div className="font-display text-xl leading-tight">{j.r}</div>
                  <div className="mt-1 text-sm text-muted-foreground">{j.c}</div>
                  <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2 text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                    <div>Growth • <span className="text-primary/85">High</span></div>
                    <div>Culture • <span className="text-primary/85">4.6★</span></div>
                    <div>Salary • <span className="text-primary/85">{j.s}</span></div>
                    <div>Impact • <span className="text-primary/85">Global</span></div>
                  </div>
                  <div className="mt-5 flex items-center justify-between border-t border-white/5 pt-4 text-[11px]">
                    <span className="text-muted-foreground">Example card · not a live listing</span>
                    <ChevronRight className="h-4 w-4 text-primary/70" />
                  </div>
                </motion.div>
              ))}
            </div>
            <p className="mt-3 text-center text-[10px] uppercase tracking-[0.22em] text-muted-foreground/80">Example cards. Match scores, pay and ratings are illustrations, not real listings</p>
          </div>
        </Scene>
      )}

      {/* =========================================================
           SCENE 06 · RESUME INTELLIGENCE  (editorial paper, dial)
      ========================================================== */}
      <Scene
        id="s6"
        className="flex min-h-[100svh] items-center py-32"
        bg={<>
          <div className="absolute inset-0 bg-[#0A0912]" />
          {/* overhead spotlight */}
          <div className="absolute inset-x-0 top-0 h-[70%] opacity-60"
               style={{ background: 'radial-gradient(50% 90% at 50% 0%, rgba(245,201,123,0.22) 0%, transparent 70%)' }} />
          {/* subtle paper grain */}
          <div className="absolute inset-0 opacity-[0.04] mix-blend-overlay"
               style={{ backgroundImage: 'radial-gradient(rgba(245,201,123,0.4) 1px, transparent 1px)', backgroundSize: '3px 3px' }} />
        </>}
      >
        <div className="container mx-auto px-6">
          <div className="flex flex-col items-center gap-4 text-center">
            <Chapter n="05" title="Resume Intelligence" />
            <h3 className="max-w-3xl font-display text-4xl leading-[1.02] text-gold-gradient md:text-6xl">
              Your resume, <span className="italic">in the light.</span>
            </h3>
            <Narrator text="I see six lines a recruiter would miss. Let me highlight them." delay={0.6} />
          </div>

          <div className="mt-16 grid gap-8 lg:grid-cols-[0.85fr_1fr_0.85fr] lg:items-center">
            {/* LEFT — AI fix suggestions */}
            <div className="space-y-3">
              {[
                { fix: 'Quantify “led team” → “led team of 8”', ok: true },
                { fix: 'Move “A/B testing” to top-line skills', ok: true },
                { fix: 'Rewrite bullet 3 with STAR structure', ok: false },
                { fix: 'Add impact metric to “launched dashboard”', ok: false },
                { fix: 'Trim summary to 32 words', ok: false },
              ].map((f, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, x: -16 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
                  transition={{ delay: 0.2 + i * 0.1 }}
                  className="glass flex items-start gap-3 rounded-2xl p-3.5"
                >
                  <div className={`mt-0.5 grid h-5 w-5 place-items-center rounded-full border ${f.ok ? 'border-primary/60 bg-primary/20' : 'border-white/15 bg-white/[0.04]'}`}>
                    {f.ok
                      ? <CheckCircle2 className="h-3 w-3 text-primary" />
                      : <Zap className="h-3 w-3 text-muted-foreground" />}
                  </div>
                  <div className="text-[12.5px] leading-relaxed text-foreground/85">{f.fix}</div>
                </motion.div>
              ))}
            </div>

            {/* CENTER — Resume document */}
            <motion.div
              initial={{ opacity: 0, y: 30, rotate: -1.5 }}
              whileInView={{ opacity: 1, y: 0, rotate: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 1, ease: [0.22, 1, 0.36, 1] }}
              className="relative mx-auto aspect-[3/4] w-full max-w-md overflow-hidden rounded-2xl"
              style={{
                background: 'linear-gradient(135deg, #F5EEDD 0%, #E8D9B8 100%)',
                boxShadow: '0 40px 100px rgba(0,0,0,0.55), 0 0 0 1px rgba(245,201,123,0.35)',
              }}
            >
              <div className="space-y-3 p-8 font-sans-brand text-sm text-[#2A1650]">
                <div className="flex items-start justify-between border-b border-[#2A1650]/20 pb-3">
                  <div>
                    <div className="font-display text-2xl leading-none">Alex Chen</div>
                    <div className="mt-1 text-xs opacity-70">Senior Product Manager · SF</div>
                  </div>
                  <div className="text-[9px] uppercase tracking-widest opacity-60">CV · 2026</div>
                </div>
                <div className="pt-1 text-[10px] uppercase tracking-wider opacity-60">Experience</div>
                {[
                  { l: '8y product experience across fintech and dev-tools', h: false },
                  { l: 'Led team of 8 · reduced churn 40% in Q3', h: true },
                  { l: 'Shipped 3 flagship features owning P&L end-to-end', h: false },
                  { l: 'Ran 20+ A/B tests · lifted activation 22%', h: true },
                ].map((r, i) => (
                  <motion.div
                    key={i}
                    whileInView={r.h ? { backgroundColor: ['transparent', 'rgba(245,201,123,0.55)', 'rgba(245,201,123,0.28)'] } : {}}
                    viewport={{ once: true }}
                    transition={{ delay: 0.9 + i * 0.4, duration: 1.2 }}
                    className="rounded px-1.5 py-0.5 leading-relaxed"
                  >
                    {r.l}
                  </motion.div>
                ))}
                <div className="pt-2 text-[10px] uppercase tracking-wider opacity-60">Skills</div>
                <div className="flex flex-wrap gap-1.5">
                  {['Strategy','Discovery','A/B Testing','SQL','Roadmap','Analytics'].map((s) => (
                    <span key={s} className="rounded-full bg-[#2A1650]/10 px-2 py-0.5 text-[10px]">{s}</span>
                  ))}
                </div>
              </div>
              {/* scanline sweep */}
              <motion.div
                initial={{ y: '-30%' }} whileInView={{ y: '130%' }} viewport={{ once: true }}
                transition={{ duration: 2.6, delay: 0.4, ease: 'easeInOut' }}
                className="pointer-events-none absolute inset-x-0 h-24"
                style={{ background: 'linear-gradient(180deg, transparent, rgba(245,201,123,0.42), transparent)' }}
              />
              {/* annotation callout */}
              <motion.div
                initial={{ opacity: 0, x: 20 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
                transition={{ delay: 2.4, duration: 0.6 }}
                className="absolute right-4 top-[42%] flex items-center gap-2 rounded-full bg-[#2A1650] px-3 py-1.5 text-[10px] uppercase tracking-widest text-primary shadow-lg"
              >
                <Wand2 className="h-3 w-3" /> quantified
              </motion.div>
            </motion.div>

            {/* RIGHT — ATS score dial */}
            <div className="flex flex-col items-center gap-4">
              <AtsDial value={atsScore} />
              <div className="text-center">
                <div className="font-display text-lg leading-tight text-foreground">ATS Optimisation Score</div>
                <div className="mt-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Example score · weighted checks</div>
              </div>
              <GradientButton variant="gold" size="sm" icon={Sparkles} onClick={() => setAtsScore((s) => Math.min(97, s + 15))}>
                Apply next fix
              </GradientButton>
            </div>
          </div>
        </div>
      </Scene>

      {/* =========================================================
           SCENE 07 · INTERVIEW STUDIO  (dark studio, coach, waveform)
      ========================================================== */}
      <Scene
        id="s7"
        className="flex min-h-[100svh] items-center py-32"
        bg={<>
          <div className="absolute inset-0 bg-[#03040A]" />
          {/* volumetric top-cone spotlight */}
          <div className="absolute left-1/2 top-0 h-full w-[110vw] -translate-x-1/2 opacity-60"
               style={{ background: 'radial-gradient(closest-side, rgba(168,139,250,0.30) 0%, rgba(168,139,250,0.05) 40%, transparent 65%)' }} />
          {/* stage floor light */}
          <div className="absolute inset-x-0 bottom-0 h-[38%] opacity-70"
               style={{ background: 'radial-gradient(60% 100% at 50% 100%, rgba(168,139,250,0.35) 0%, transparent 65%)', filter: 'blur(20px)' }} />
          {/* camera frame corners */}
          {['top-8 left-8','top-8 right-8','bottom-8 left-8','bottom-8 right-8'].map((pos, i) => (
            <div key={i} className={`absolute ${pos} h-6 w-6`}>
              <div className={`absolute h-px w-full ${pos.includes('bottom') ? 'bottom-0' : 'top-0'} bg-secondary/40`} />
              <div className={`absolute w-px h-full ${pos.includes('right') ? 'right-0' : 'left-0'} bg-secondary/40`} />
            </div>
          ))}
        </>}
      >
        <div className="container mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-col items-center text-center">
            <Chapter n="06" title="Video Interview" tone="purple" />
            <h3 className="mt-8 max-w-3xl font-display leading-[1.02] text-[clamp(2rem,8vw,4rem)] md:text-6xl md:leading-[0.98]">
              <span className="text-purple-gradient">Rehearse</span> on camera until the <span className="italic">real thing</span> feels easier.
            </h3>
            <p className="mt-5 max-w-2xl text-[15px] leading-relaxed text-muted-foreground">
              A live AI interviewer asks the question, listens and follows up on what you said. Do it on video, by voice only or as text, and read a scored report when you finish.
            </p>
          </div>

          {/* Studio layout */}
          <div className="mt-10 md:mt-14 grid gap-6 md:gap-8 lg:grid-cols-[0.8fr_1.2fr_0.8fr] lg:items-center">
            {/* CENTER — the interviewer: a real face on a video tile, nine to choose from, and a button that plays the selected one asking an example
                question (a recording, once it has been made; rendered first on mobile so the face and the button are the anchor) */}
            <div className="order-1 lg:order-2 flex flex-col items-center">
              <HomeInterviewer />
            </div>

            {/* LEFT — an example conversation (the caption says so) */}
            <div className="order-2 lg:order-1">
            <div className="space-y-2.5">
              {[
                { who: 'Interviewer', t: 'Walk me through a product you shipped end-to-end.' },
                { who: 'You',         t: 'At Ramp, I owned the onboarding funnel…' },
                { who: 'Interviewer', t: 'Great. What was the metric you moved?' },
              ].map((m, i) => (
                <motion.div
                  key={i}
                  initial={{ opacity: 0, x: -12 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
                  transition={{ delay: 0.3 + i * 0.4 }}
                  className={`rounded-2xl px-3.5 py-2.5 text-[12.5px] leading-relaxed ${m.who === 'Interviewer' ? 'glass border-secondary/25' : 'bg-secondary/10 border border-secondary/30 ml-6'}`}
                >
                  <div className={`mb-1 text-[9px] uppercase tracking-[0.24em] ${m.who === 'Interviewer' ? 'text-secondary/80' : 'text-primary/80'}`}>{m.who}</div>
                  <div className="text-foreground/90">{m.t}</div>
                </motion.div>
              ))}
            </div>
            <p className="mt-3 text-center text-[10px] uppercase tracking-[0.22em] text-muted-foreground/80">Example conversation</p>
            </div>

            {/* RIGHT — rubric mini-rings (the numbers are an example, and the caption says so) */}
            <div className="order-3 lg:order-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2.5 md:gap-3">
              {[
                { l: 'STAR', v: 87, c: '#F5C97B' },
                { l: 'Comms', v: 92, c: '#A88BFA' },
                { l: 'Impact', v: 79, c: '#F5C97B' },
                { l: 'Structure', v: 84, c: '#A88BFA' },
              ].map((r, i) => (
                <motion.div
                  key={r.l}
                  initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
                  transition={{ delay: 0.4 + i * 0.1 }}
                  className="glass rounded-2xl p-2.5 md:p-3 min-w-0"
                >
                  <MiniRing value={r.v} color={r.c} />
                  <div className="mt-1.5 text-center text-[10px] uppercase tracking-[0.2em] text-muted-foreground truncate">{r.l}</div>
                </motion.div>
              ))}
            </div>
            <p className="mt-3 text-center text-[10px] uppercase tracking-[0.22em] text-muted-foreground/80">Example report scores</p>
            </div>
          </div>

          {/* Which plans include it, and how to start. The numbers are read from the plans (packages/seo/video-interview.js). */}
          <div className="mx-auto mt-10 max-w-3xl text-center md:mt-14">
            <div className="text-[10px] uppercase tracking-[0.3em] text-secondary/80">Video interviews in each plan</div>
            <ul aria-label="Video interviews in each plan" className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {videoPlans().map((plan) => (
                <li key={plan.code} className="rounded-full border border-white/12 bg-white/[0.04] px-3.5 py-1.5 text-[12px] text-muted-foreground">
                  <span className="font-medium text-foreground/90">{plan.name}</span> · {plan.text}
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
              {FREE_HAS_VIDEO ? 'The Free plan includes one too.' : 'The Free plan does not include one.'} An extra video interview is {EXTRA_VIDEO.priceLabel} on any plan.
              {paymentsSoonNote() ? <>{' '}<span data-testid="home-payments-note">{paymentsSoonNote()}</span></> : null}
            </p>
            <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/sign-up">
                <GradientButton variant="gold" size="lg" icon={ArrowRight}>Start free</GradientButton>
              </Link>
              <Link href="/video-interview" className="inline-flex items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.04] px-6 py-3 text-sm font-medium tracking-tight text-foreground transition hover:border-secondary/50 hover:bg-secondary/10">
                How a video interview works
              </Link>
              <Link href="/pricing#video-interview" className="inline-flex items-center justify-center gap-2 rounded-full px-4 py-3 text-sm tracking-tight text-muted-foreground underline underline-offset-4 transition hover:text-foreground">
                See the plans
              </Link>
            </div>
          </div>

          <div className="mt-10 md:mt-14 flex justify-center">
            <Narrator text="A live AI interviewer. A scored report. So every practice counts." tone="purple" />
          </div>
        </div>
      </Scene>

      {/* =========================================================
           SCENE 08 · APPLICATION COMMAND CENTER  (cyan mission-control)
      ========================================================== */}
      <Scene
        id="s8"
        className="flex min-h-[100svh] items-center py-32"
        bg={<>
          <div className="absolute inset-0 bg-[#02040A]" />
          <div className="absolute inset-0 opacity-40"
               style={{ backgroundImage: 'linear-gradient(rgba(76,201,240,0.10) 1px, transparent 1px), linear-gradient(90deg, rgba(76,201,240,0.10) 1px, transparent 1px)', backgroundSize: '28px 28px', maskImage: 'radial-gradient(ellipse at center, black 40%, transparent 90%)' }} />
          {/* cyan flare */}
          <div className="absolute right-[-20%] top-[10%] h-[600px] w-[600px] rounded-full opacity-30"
               style={{ background: 'radial-gradient(closest-side, #4CC9F0 0%, transparent 70%)', filter: 'blur(80px)' }} />
        </>}
      >
        <div className="container mx-auto px-6">
          <div className="grid gap-4 md:grid-cols-[auto_1fr] md:items-end">
            <div>
              <Chapter n="07" title="Command Center" tone="cyan" />
              <h3 className="mt-6 max-w-3xl font-display text-4xl leading-[1.02] md:text-6xl">
                <span className="text-foreground/95">Every application</span><br />
                <span className="italic text-gold-gradient">flows through your OS.</span>
              </h3>
            </div>
            <div className="md:text-right">
              <Narrator text="An example pipeline. Yours fills as you save roles and apply." tone="cyan" />
            </div>
          </div>

          {/* Live pipeline with moving card */}
          <PipelineBoard />

          {/* Activity feed */}
          <div className="mt-10 rounded-2xl glass p-5">
            <div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-[0.24em] text-cyan-200/80">
              <Radio className="h-3 w-3" /> Example · Activity
            </div>
            <div className="space-y-2 font-mono text-[12px] text-foreground/70">
              <ActivityLine when="08:12" text="Resume tailored for Stripe · Staff PM → exported" />
              <ActivityLine when="08:14" text="Role saved · Ramp · Head of Data · moved to Applied" tone="cyan" />
              <ActivityLine when="08:29" text="Practice interview finished · Anthropic · report ready" tone="purple" />
              <ActivityLine when="08:41" text="Stage changed by you · Ramp · Head of Data · Offer" tone="gold" />
            </div>
          </div>
        </div>
      </Scene>

      {/* =========================================================
           SCENE 09 · CAREER OS CLIMAX  (cosmic universe, you at core)
      ========================================================== */}
      <Scene
        id="s9"
        className="flex min-h-[100svh] items-center justify-center py-32"
        bg={<>
          <div className="absolute inset-0 bg-[#050813]" />
          <div className="absolute inset-0"
               style={{ background: 'radial-gradient(circle at center, rgba(168,139,250,0.22) 0%, transparent 55%), radial-gradient(circle at 20% 30%, rgba(245,201,123,0.18) 0%, transparent 45%), radial-gradient(circle at 82% 70%, rgba(76,201,240,0.12) 0%, transparent 45%)' }} />
          <svg className="absolute inset-0 h-full w-full opacity-50" viewBox="0 0 1000 800" aria-hidden>
            {Array.from({ length: 90 }).map((_, i) => {
              const x = tidy((Math.sin(i * 11.3) * 0.5 + 0.5) * 1000)
              const y = tidy((Math.cos(i * 7.7) * 0.5 + 0.5) * 800)
              const c = i % 3 === 0 ? '#F5C97B' : i % 3 === 1 ? '#A88BFA' : '#4CC9F0'
              return (
                <circle key={i} cx={x} cy={y} r={0.5 + (i % 4) * 0.35} fill={c} opacity={0.55}>
                  <animate attributeName="opacity" values="0.1;0.9;0.1" dur={`${3 + (i % 6)}s`} repeatCount="indefinite" />
                </circle>
              )
            })}
          </svg>
        </>}
      >
        <div className="container mx-auto px-6 text-center">
          <div className="flex justify-center"><Chapter n="08" title="The Climax" /></div>
          <h3 className="mt-8 mx-auto max-w-4xl font-display text-4xl leading-[0.98] md:text-7xl">
            <span className="text-gold-gradient">Every capability</span>,<br />
            <span className="italic text-purple-gradient">orbiting you.</span>
          </h3>

          <CareerOrbit />

          <div className="mt-10 flex justify-center">
            <Narrator text="One system. One narrative. Everything alive with your data." />
          </div>
        </div>
      </Scene>

      {/* =========================================================
           SCENE 10 · THE PROMISE  (pure black minimal, poetic)
      ========================================================== */}
      <Scene
        id="s10"
        className="flex min-h-[100svh] items-center justify-center py-40"
        bg={<>
          <div className="absolute inset-0 bg-[#030206]" />
          {/* single soft gold breath */}
          <div className="absolute inset-0 opacity-45"
               style={{ background: 'radial-gradient(35% 60% at 50% 55%, rgba(245,201,123,0.16) 0%, transparent 65%)' }} />
          <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1600 900" aria-hidden>
            {Array.from({ length: 18 }).map((_, i) => {
              const x = tidy((Math.sin(i * 2.1) * 0.5 + 0.5) * 1600)
              const y = tidy((Math.cos(i * 1.7) * 0.5 + 0.5) * 900)
              return (
                <circle key={i} cx={x} cy={y} r={0.6} fill="#F5C97B" opacity={0.5}>
                  <animate attributeName="opacity" values="0.1;0.7;0.1" dur={`${8 + (i % 5)}s`} repeatCount="indefinite" />
                </circle>
              )
            })}
          </svg>
        </>}
      >
        <div className="container mx-auto max-w-3xl px-6 text-center">
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }} whileInView={{ opacity: 1, scale: 1 }} viewport={{ once: true }}
            transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
            className="flex justify-center"
          >
            <GoldMandalaLogo size={72} animated={false} />
          </motion.div>
          <motion.h2
            initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
            transition={{ delay: 0.3, duration: 1.4 }}
            className="mt-14 font-display text-5xl leading-[1.04] md:text-7xl"
          >
            <span className="text-gold-gradient">The future isn’t</span><br />
            <span className="italic text-purple-gradient">predetermined.</span><br />
            <span className="text-foreground/95">Build it.</span>
          </motion.h2>
          <motion.div
            initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
            transition={{ delay: 1, duration: 0.9 }}
            className="mt-14"
          >
            <Link href="/sign-up">
              <GradientButton variant="gold" size="lg" icon={Send}>Start free</GradientButton>
            </Link>
          </motion.div>
          <motion.div
            initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }}
            transition={{ delay: 1.6, duration: 1 }}
            className="mt-24 flex items-center justify-center gap-3 text-[10px] uppercase tracking-[0.32em] text-muted-foreground"
          >
            <span className="h-px w-8 bg-muted-foreground/30" />
            <span>Not Cooked Jobs · The Career Operating System</span>
            <span className="h-px w-8 bg-muted-foreground/30" />
          </motion.div>
        </div>
      </Scene>

      {/* The footer. The homepage is a film with no site chrome, so this is how a visitor (and a payment provider's reviewer) finds
          what Not Cooked Jobs is, the plans, and the terms, privacy, refund, delivery and contact pages from the first page they
          see. It is the same footer as on every other public page (packages/seo/SiteFooter.jsx); its bottom row is plain links with
          no animation, so they are always there. */}
      <div className="relative z-10 bg-[#050813]">
        <SiteFooter variant="home" />
      </div>

      {/* v4.1 Post-Beta — Nova appears ONLY inside the authenticated OS. Marketing homepage no longer mounts it. */}
    </div>
  )
}

/* =========================================================================
   Scene-scoped sub-components
========================================================================== */

function ReasoningStream({ ready, goal }) {
  const label = goal ? goal.title : 'your next chapter'
  const lines = useMemo(() => ([
    `✓ Reading the goal you picked`,
    `✓ Sketching a path to ${label}`,
    `✓ Choosing example milestones`,
    `✓ Laying out the steps`,
    ready ? `✓ Example roadmap ready` : `… composing`,
  ]), [ready, label])
  return (
    <div className="space-y-1.5">
      {lines.map((l, i) => (
        <motion.div key={l}
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.15 + i * 0.35 }}
          className={`text-[13px] md:text-sm ${i === lines.length - 1 && ready ? 'text-primary font-medium' : 'text-muted-foreground'}`}
        >{l}</motion.div>
      ))}
    </div>
  )
}

function NeuralRoadmap({ ready, goal }) {
  // Branching neural graph. Nodes activate as ready toggles.
  const nodes = [
    { x: 60,  y: 130, l: 'Now',   sub: 'Assess' },
    { x: 220, y:  70, l: 'Y1',    sub: 'Learn' },
    { x: 220, y: 190, l: 'Y1.5',  sub: 'Portfolio' },
    { x: 380, y: 130, l: 'Y2',    sub: 'Build' },
    { x: 540, y:  70, l: 'Y3',    sub: 'Ship' },
    { x: 540, y: 190, l: 'Y3.5',  sub: 'Network' },
    { x: 700, y: 130, l: 'Y5',    sub: goal ? goal.title.split(' ')[0] : 'Peak' },
  ]
  const edges = [
    [0,1],[0,2],[1,3],[2,3],[3,4],[3,5],[4,6],[5,6],
  ]
  return (
    <div className="relative w-full">
      <div className="relative h-[320px] w-full rounded-3xl glass p-6">
        <svg viewBox="0 0 760 260" className="absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)]">
          <defs>
            <linearGradient id="edge-g" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#A88BFA" />
              <stop offset="100%" stopColor="#F5C97B" />
            </linearGradient>
            <filter id="glow"><feGaussianBlur stdDeviation="3.2" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
          </defs>
          {edges.map(([a,b], i) => (
            <motion.line key={i}
              x1={nodes[a].x} y1={nodes[a].y} x2={nodes[b].x} y2={nodes[b].y}
              stroke="url(#edge-g)" strokeWidth="1.6" strokeLinecap="round"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: ready ? 1 : 0.15, opacity: ready ? 0.75 : 0.2 }}
              transition={{ delay: 0.15 + i * 0.15, duration: 0.6 }}
            />
          ))}
          {nodes.map((n, i) => (
            <motion.g key={i}
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.1 + i * 0.12, type: 'spring', stiffness: 200, damping: 14 }}
              style={{ transformOrigin: `${n.x}px ${n.y}px` }}
            >
              <circle cx={n.x} cy={n.y} r={ready ? 11 : 7} fill="#F5C97B" filter="url(#glow)" opacity={ready ? 1 : 0.4} />
              <circle cx={n.x} cy={n.y} r={16} fill="none" stroke="#F5C97B" strokeOpacity={0.25} />
              <text x={n.x} y={n.y + 34} fill="#F5C97B" fontSize="9" textAnchor="middle" opacity={0.85} style={{ letterSpacing: '0.16em', textTransform: 'uppercase' }}>{n.l}</text>
              <text x={n.x} y={n.y + 46} fill="rgba(255,255,255,0.55)" fontSize="9" textAnchor="middle">{n.sub}</text>
            </motion.g>
          ))}
        </svg>
        {/* AI thinking pulse in corner */}
        <div className="absolute right-4 top-4 flex items-center gap-2 text-[9px] uppercase tracking-[0.22em] text-secondary/80">
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-secondary opacity-70" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-secondary" />
          </span>
          {ready ? 'preview.ready' : 'preview.composing'}
        </div>
      </div>
    </div>
  )
}

function AtsDial({ value }) {
  const clamped = Math.max(0, Math.min(100, value))
  const c = 2 * Math.PI * 62 // circumference
  const dash = (clamped / 100) * c
  return (
    <div className="relative h-48 w-48">
      <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90">
        <defs>
          <linearGradient id="ats-g" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="#FFE4A8" />
            <stop offset="55%" stopColor="#F5C97B" />
            <stop offset="100%" stopColor="#A88BFA" />
          </linearGradient>
        </defs>
        <circle cx="80" cy="80" r="62" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="10" />
        <motion.circle
          cx="80" cy="80" r="62" fill="none"
          stroke="url(#ats-g)" strokeWidth="10" strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c - dash }}
          transition={{ duration: 1.4, ease: 'easeOut' }}
          style={{ filter: 'drop-shadow(0 0 12px rgba(245,201,123,0.5))' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="font-display text-5xl text-gold-gradient"><LiveNumber value={clamped} /></div>
        <div className="mt-1 text-[9px] uppercase tracking-[0.28em] text-muted-foreground">score / 100</div>
      </div>
    </div>
  )
}

function MiniRing({ value, color }) {
  const c = 2 * Math.PI * 22
  const dash = (value / 100) * c
  return (
    <div className="relative mx-auto h-16 w-16">
      <svg viewBox="0 0 60 60" className="h-full w-full -rotate-90">
        <circle cx="30" cy="30" r="22" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="5" />
        <motion.circle
          cx="30" cy="30" r="22" fill="none"
          stroke={color} strokeWidth="5" strokeLinecap="round" strokeDasharray={c}
          initial={{ strokeDashoffset: c }} whileInView={{ strokeDashoffset: c - dash }} viewport={{ once: true }}
          transition={{ duration: 1.2, ease: 'easeOut' }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-sm font-medium tabular-nums text-foreground/90">{value}</div>
    </div>
  )
}

function PipelineBoard() {
  // Cards physically migrate between columns on a 6s cycle.
  const cols = ['Applied', 'Recruiter', 'Screening', 'Interview', 'Offer']
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTick((x) => (x + 1) % 5), 4200)
    return () => clearInterval(t)
  }, [])

  const cards = [
    { c: 'Stripe',    r: 'Staff PM',    base: 0 },
    { c: 'Anthropic', r: 'ML Engineer', base: 1 },
    { c: 'Ramp',      r: 'Head of Data',base: 3 },
    { c: 'Databricks', r: 'Data Engineer', base: 2 },
    { c: 'Linear',    r: 'PM',          base: 0 },
    { c: 'Notion',    r: 'Sr. PMM',     base: 4 },
  ]

  const counts = cols.map((_, i) => cards.filter((c) => (c.base + Math.floor(tick / 2)) % 5 === i).length)

  return (
    <div className="mt-12 grid grid-cols-2 gap-3 md:grid-cols-5">
      {cols.map((col, i) => (
        <div key={col} className="relative overflow-hidden rounded-2xl glass p-4 min-h-[220px]">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-[10px] uppercase tracking-[0.22em] text-cyan-200/85">{col}</div>
            <div className="font-display text-2xl text-foreground/95 tabular-nums"><LiveNumber value={counts[i] * 3 + (i === 0 ? 6 : i)} /></div>
          </div>
          <div className="space-y-2">
            <AnimatePresence>
              {cards.filter((c) => (c.base + Math.floor(tick / 2)) % 5 === i).map((c) => (
                <motion.div
                  key={c.c + col}
                  initial={{ opacity: 0, y: -12, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.92 }}
                  transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                  className="rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-[11.5px]"
                >
                  <div className="font-medium text-foreground/95">{c.c}</div>
                  <div className="text-muted-foreground">{c.r}</div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          {i < cols.length - 1 && (
            <div className="pointer-events-none absolute -right-2 top-1/2 hidden -translate-y-1/2 md:block">
              <ArrowRight className="h-4 w-4 text-cyan-300/70" />
            </div>
          )}
          {/* mini activity indicator */}
          <div className="absolute bottom-3 left-4 right-4 flex items-center gap-1.5 text-[9px] uppercase tracking-[0.22em] text-cyan-200/60">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-300 opacity-70" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-cyan-300" />
            </span>
            {['+2 saved', 'waiting', 'prepare', 'practise', 'decide'][i]}
          </div>
        </div>
      ))}
    </div>
  )
}

function ActivityLine({ when, text, tone = 'gold' }) {
  const color = tone === 'cyan' ? 'text-cyan-300' : tone === 'purple' ? 'text-secondary' : 'text-primary'
  return (
    <div className="flex items-center gap-3">
      <span className={`${color} tabular-nums`}>{when}</span>
      <span className="text-muted-foreground/50">→</span>
      <span>{text}</span>
    </div>
  )
}

function CareerOrbit() {
  const satellites = [
    { l: 'Resume',       icon: FileText },
    { l: 'ATS',          icon: Trophy },
    { l: 'Career',       icon: Compass },
    { l: 'Roadmap',      icon: MapPin },
    { l: 'Interview',    icon: Brain },
    { l: 'Applications', icon: Send },
    { l: 'Offers',       icon: Star },
    { l: 'Learning',     icon: GraduationCap },
    { l: 'Salary',       icon: TrendingUp },
    { l: 'Copilot',      icon: Sparkles },
  ].map((s, i, arr) => ({ ...s, angle: -90 + (360 / arr.length) * i }))
  return (
    <div className="relative mx-auto mt-16 aspect-square w-full max-w-[680px]">
      {/* orbital rings */}
      {[94, 78, 62].map((sz, r) => (
        <div key={r} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-primary/15"
             style={{ width: `${sz}%`, height: `${sz}%`,
                      animation: `spin${r} ${28 + r * 8}s linear infinite ${r % 2 ? 'reverse' : 'normal'}` }} />
      ))}
      {/* expanding pulse */}
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
        {[0, 1].map((k) => (
          <motion.div key={k}
            initial={{ scale: 0.4, opacity: 0.7 }}
            animate={{ scale: 2.6, opacity: 0 }}
            transition={{ duration: 4, delay: k * 2, repeat: Infinity, ease: 'easeOut' }}
            className="h-32 w-32 rounded-full border border-primary/25"
          />
        ))}
      </div>
      {/* You core */}
      <motion.div
        initial={{ scale: 0.85, opacity: 0 }} whileInView={{ scale: 1, opacity: 1 }} viewport={{ once: true }}
        transition={{ duration: 1.2 }}
        className="absolute left-1/2 top-1/2 aspect-square w-[26%] -translate-x-1/2 -translate-y-1/2 grid place-items-center rounded-full"
        style={{ background: 'radial-gradient(circle at 30% 30%, #FFE4A8 0%, #F5C97B 30%, #7A4CB0 70%, #2A1650 100%)',
                 boxShadow: '0 0 100px rgba(245,201,123,0.65), 0 0 260px rgba(168,139,250,0.45)' }}
      >
        <div className="font-display italic text-3xl text-white/95 drop-shadow-lg md:text-5xl">You</div>
      </motion.div>
      {/* satellites */}
      {satellites.map((s, i) => {
        const rad = (s.angle * Math.PI) / 180
        const r = 42
        const x = tidy(50 + Math.cos(rad) * r)
        const y = tidy(50 + Math.sin(rad) * r)
        return (
          <motion.div
            key={s.l}
            initial={{ opacity: 0, scale: 0.5 }}
            whileInView={{ opacity: 1, scale: 1 }}
            viewport={{ once: true }}
            transition={{ delay: 0.35 + i * 0.08, type: 'spring', stiffness: 180, damping: 14 }}
            style={{ left: `${x}%`, top: `${y}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1.5"
          >
            <motion.div
              whileHover={{ scale: 1.15, y: -3 }}
              className="grid h-12 w-12 place-items-center rounded-full glass border-primary/30 shadow-[0_0_24px_rgba(245,201,123,0.28)]"
            >
              <s.icon className="h-4 w-4 text-primary" />
            </motion.div>
            <div className="whitespace-nowrap text-[10px] uppercase tracking-[0.18em] text-foreground/85">{s.l}</div>
          </motion.div>
        )
      })}
      <style jsx>{`
        @keyframes spin0 { from { transform: translate(-50%,-50%) rotate(0deg);} to { transform: translate(-50%,-50%) rotate(360deg);} }
        @keyframes spin1 { from { transform: translate(-50%,-50%) rotate(0deg);} to { transform: translate(-50%,-50%) rotate(360deg);} }
        @keyframes spin2 { from { transform: translate(-50%,-50%) rotate(0deg);} to { transform: translate(-50%,-50%) rotate(360deg);} }
      `}</style>
    </div>
  )
}
