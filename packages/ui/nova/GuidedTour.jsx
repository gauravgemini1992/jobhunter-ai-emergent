'use client'
// v4.1 Nova V3 · Batch 1 — Enhanced Guided Tour Engine.
//
// Extends the previous tour from a sidebar-only walkthrough into a full guided
// career journey. Each step can:
//   1. Auto-navigate to a destination `href`
//   2. Wait for a `data-nova-tour="<target>"` element to appear on that page
//   3. Spotlight the destination section (not just the sidebar)
//   4. Show Nova's approved explanation copy
//   5. Display estimated time remaining
//
// Reuses all existing patterns (localStorage completion, spotlight animation,
// analytics events, keyboard-accessible controls). Recommendation Engine, Daily
// Coach Mode, Nova Memory are NOT touched.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Sparkles, X, Pause, Play, RotateCcw, ChevronLeft, ChevronRight,
  Volume2, VolumeX, Clock, Rocket, ArrowRight, MessageSquare, Compass,
} from 'lucide-react'
import { nova } from '@/packages/config/nova.js'
import { useNovaVoice } from '@/hooks/useNovaVoice'

async function trackEvent(event, meta = {}) {
  try {
    await fetch('/api/nova/events', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, meta }),
    })
  } catch {}
}

function storageKey(tourId) { return `nova.tour.${tourId}` }

// Poll for a data-nova-tour target — some pages need a moment for their client
// components to mount after route change.
async function waitForTarget(target, { timeoutMs = 4000, intervalMs = 120 } = {}) {
  if (!target) return null
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const el = document.querySelector(`[data-nova-tour="${target}"]`)
    if (el) return el
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return null
}

function TourSpotlight({ rect }) {
  if (!rect) return null
  // v4.1 Nova V3 · mobile responsive — smaller spotlight padding on narrow viewports
  // so the highlighted section doesn't spill off-screen on small phones.
  const pad = typeof window !== 'undefined' && window.innerWidth < 640 ? 6 : 10
  const cx = rect.left - window.scrollX + rect.width / 2
  const cy = rect.top - window.scrollY + rect.height / 2
  const r  = Math.max(rect.width, rect.height) / 2 + pad
  const mask = `radial-gradient(circle at ${cx}px ${cy}px, transparent ${r}px, black ${r + 24}px)`
  return (
    <motion.div
      className="pointer-events-none fixed inset-0 z-[70]"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.45 }}
    >
      <div className="absolute inset-0 bg-black/72" style={{ WebkitMaskImage: mask, maskImage: mask }} />
      <div
        className="absolute rounded-2xl border-2 border-primary/70 ring-2 sm:ring-4 ring-primary/20 shadow-2xl transition-all duration-500"
        style={{
          top: (rect.top  - window.scrollY) - pad,
          left:(rect.left - window.scrollX) - pad,
          width:  rect.width  + pad * 2,
          height: rect.height + pad * 2,
        }}
      />
    </motion.div>
  )
}

// Completion screen — shown when the user finishes the last step.
function CompletionScreen({ onPrimary, onSecondary, onTalk, onClose }) {
  const journey = [
    'Upload Resume',
    'Improve ATS Score',
    'Find Matching Jobs',
    'Save Target Companies',
    'Track Applications',
    'Practice Mock Interviews',
    'Improve Career Readiness',
    'Apply with Confidence',
  ]
  return (
    <motion.div
      role="dialog" aria-label="Guided Tour Complete"
      initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.4 }}
      className="fixed inset-0 z-[85] grid place-items-center px-3 py-6 overflow-y-auto bg-black/70"
    >
      <div className="glass rounded-3xl max-w-2xl w-full p-5 sm:p-6 md:p-8 border border-primary/30 shadow-2xl relative my-auto">
        <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 grid h-8 w-8 place-items-center rounded-full border border-white/[0.08] text-muted-foreground hover:text-foreground transition z-10">
          <X className="w-4 h-4" />
        </button>

        <div className="text-center pr-6">
          <div className="text-2xl sm:text-3xl">🎉</div>
          <h2 className="mt-1 font-display text-xl sm:text-2xl md:text-3xl leading-tight text-foreground/95">You're Ready to Begin!</h2>
          <p className="mt-2 text-[12px] sm:text-[13px] md:text-[14px] text-muted-foreground max-w-lg mx-auto leading-relaxed">
            You now know how every part of NotCookedJobs works. I'll continue guiding you throughout your career journey.
            You never have to remember what to do next — I will.
          </p>
        </div>

        <div className="mt-5 sm:mt-6 rounded-2xl border border-primary/25 bg-primary/5 p-4">
          <div className="text-[10px] uppercase tracking-[0.22em] text-primary/85 inline-flex items-center gap-1.5">
            <Compass className="w-3 h-3" /> Recommended First Action
          </div>
          <div className="mt-1 font-display text-lg sm:text-xl text-foreground/95">Upload Your Resume</div>
          <div className="mt-1 text-[10.5px] sm:text-[11px] uppercase tracking-[0.22em] text-muted-foreground inline-flex items-center gap-1">
            <Clock className="w-3 h-3" /> Estimated time · ≈ 2 minutes
          </div>
        </div>

        <div className="mt-5">
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">🛤 Your Journey</div>
          <ol className="grid gap-1.5 sm:grid-cols-2 text-[12.5px] sm:text-[13px]">
            {journey.map((label, i) => (
              <li key={i} className="flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2">
                <span className="text-[10px] mt-0.5 font-mono tabular-nums text-primary/80">{String(i + 1).padStart(2, '0')}</span>
                <span className="text-foreground/85">{label}</span>
              </li>
            ))}
          </ol>
          <div className="mt-3 text-[10.5px] sm:text-[11px] text-muted-foreground italic">
            Estimated journey · 30–45 minutes across all modules (complete over multiple sessions).
          </div>
        </div>

        <div className="mt-5 sm:mt-6 grid gap-2 sm:flex sm:justify-end sm:flex-wrap">
          <button onClick={onTalk} className="rounded-full border border-white/[0.12] px-4 py-2.5 text-[11px] sm:text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition inline-flex items-center justify-center gap-1">
            <MessageSquare className="w-3 h-3" /> Talk to {nova.name}
          </button>
          <Link href="/dashboard" onClick={onSecondary} className="rounded-full border border-white/[0.12] px-4 py-2.5 text-[11px] sm:text-[12px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition text-center">
            Explore the platform
          </Link>
          <Link href="/resume" onClick={onPrimary} className="rounded-full bg-gradient-to-r from-primary to-secondary px-5 py-2.5 text-[11px] sm:text-[12px] uppercase tracking-[0.22em] text-black hover:brightness-110 transition inline-flex items-center gap-1.5 justify-center">
            <Rocket className="w-3.5 h-3.5" /> Upload my resume
          </Link>
        </div>
      </div>
    </motion.div>
  )
}

export function NovaGuidedTour({ tourId = 'dashboard-v3', steps = [], autoStart = true, onComplete }) {
  const [state, setState] = useState('idle') // idle | running | paused | done | complete
  const [index, setIndex] = useState(0)
  const [rect, setRect] = useState(null)
  const bootedRef = useRef(false)
  const router = useRouter()
  const pathname = usePathname()
  const voice = useNovaVoice()

  const step = steps[index]

  // Restore prior state on mount.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const prior = window.localStorage.getItem(storageKey(tourId))
    if (prior === 'done') { setState('done'); return }
    if (prior === 'paused') { setState('paused'); return }
    if (!autoStart || bootedRef.current) return

    // For a brand-new user, packages/ui/onboarding/BootSequence.jsx's
    // full-screen overlay is (or is about to be) open. Starting this tour
    // underneath it used to silently drive router.push() route changes and
    // voice narration the user never saw, then surface mid-tour the moment
    // BootSequence closed (confirmed during Milestone 1.1 QA). Wait for
    // BootSequence's completion signal instead — with a fallback timer in
    // case BootSequence never mounts on this route.
    const BOOT_KEY = 'ncj_boot_completed_v1'
    let startTimer = null
    let fallbackTimer = null
    const start = () => {
      if (bootedRef.current) return
      bootedRef.current = true
      startTimer = setTimeout(() => setState('running'), 900)
    }

    if (window.localStorage.getItem(BOOT_KEY)) {
      start()
    } else {
      window.addEventListener('ncj:boot-completed', start, { once: true })
      fallbackTimer = setTimeout(start, 15000)
    }

    return () => {
      window.removeEventListener('ncj:boot-completed', start)
      if (startTimer) clearTimeout(startTimer)
      if (fallbackTimer) clearTimeout(fallbackTimer)
    }
  }, [tourId, autoStart])

  useEffect(() => {
    if (state === 'running' && index === 0) trackEvent('nova_tour_start', { tourId, version: 'v3' })
  }, [state, index, tourId])

  // v3 — On step change, auto-navigate if needed, then wait for target.
  const recompute = useCallback(async () => {
    if (state !== 'running' || !step) { setRect(null); return }
    // Auto-navigate if this step lives on a different route.
    if (step.href && pathname !== step.href) {
      router.push(step.href)
      // Do NOT set rect yet — the pathname effect below will re-run recompute
      // once the new route is active.
      return
    }
    const el = await waitForTarget(step.target)
    if (!el) { setRect(null); return }
    const r = el.getBoundingClientRect()
    setRect({ top: r.top + window.scrollY, left: r.left + window.scrollX, width: r.width, height: r.height })
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [state, step, pathname, router])

  useLayoutEffect(() => { recompute() }, [recompute])
  useEffect(() => {
    if (state !== 'running') return
    const onResize = () => recompute()
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onResize, { passive: true })
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onResize)
    }
  }, [state, recompute])

  // Nova speaks each step's title + body (respects mute + browser support).
  useEffect(() => {
    if (state !== 'running' || !step) return
    if (!voice.canSpeak || voice.isMuted) return
    const text = [step.title, step.body].filter(Boolean).join('. ')
    voice.cancelSpeak()
    const t = setTimeout(() => voice.speak(text).catch(() => {}), 380)
    return () => { clearTimeout(t); voice.cancelSpeak() }
  }, [state, index, step, voice.canSpeak, voice.isMuted])

  function speakCurrent() {
    if (!step || !voice.canSpeak || voice.isMuted) return
    voice.cancelSpeak()
    voice.speak([step.title, step.body].filter(Boolean).join('. ')).catch(() => {})
  }

  function persist(v) { if (typeof window !== 'undefined') window.localStorage.setItem(storageKey(tourId), v) }

  function next() {
    if (index >= steps.length - 1) {
      persist('done'); setState('complete')
      trackEvent('nova_tour_complete', { tourId, total: steps.length })
      onComplete?.()
      return
    }
    trackEvent('nova_tour_step', { tourId, from: index, to: index + 1 })
    setIndex(index + 1)
  }
  function prev() { if (index > 0) setIndex(index - 1) }
  function skip() { persist('done'); setState('done'); trackEvent('nova_tour_skip', { tourId, atStep: index }) }
  function pause() { persist('paused'); setState('paused'); trackEvent('nova_tour_pause', { tourId, atStep: index }) }
  function resume() { persist(''); setState('running'); trackEvent('nova_tour_resume', { tourId, atStep: index }) }
  function restart() { persist(''); setIndex(0); setState('running'); trackEvent('nova_tour_restart', { tourId }) }
  function closeCompletion() { setState('done') }

  // Public API — used by Nova drawer / Settings / Help buttons to trigger replay.
  useEffect(() => {
    if (typeof window === 'undefined') return
    window.__novaTour = { ...(window.__novaTour || {}), [tourId]: { restart, pause, resume, skip } }
  }, [tourId])

  if (state === 'idle' || !step) return null
  if (state === 'done') return null

  const totalSteps = steps.length
  const remainingMins = steps.slice(index).reduce((s, x) => s + (Number(x.minutes) || 0), 0)

  return (
    <AnimatePresence mode="wait">
      {state === 'complete' && (
        <CompletionScreen
          key="complete"
          onPrimary={() => { closeCompletion(); trackEvent('nova_tour_cta', { choice: 'primary' }) }}
          onSecondary={() => { closeCompletion(); trackEvent('nova_tour_cta', { choice: 'explore' }) }}
          onTalk={() => {
            closeCompletion()
            trackEvent('nova_tour_cta', { choice: 'talk' })
            // Open the Nova orb via click if present.
            const orb = document.querySelector('[data-nova-tour="nova-orb"]')
            if (orb) orb.click?.()
          }}
          onClose={closeCompletion}
        />
      )}
      {state === 'running' && (
        <>
          <TourSpotlight rect={rect} />
          <motion.div
            key={`step-${index}`}
            initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.35 }}
            // v4.1 Nova V3 · mobile responsive — full-width until md (768px). Above md, centered card capped at max-w-md.
            // On mobile the card sits at `bottom-24` so it clears the Nova orb (bottom-6 right-5 z-40; card is z-80 so tap-through is not blocked).
            className="fixed z-[80] left-3 right-3 bottom-24 md:left-1/2 md:right-auto md:-translate-x-1/2 md:bottom-10 md:max-w-md md:w-[calc(100%-2rem)] max-h-[70vh] overflow-y-auto"
            role="dialog" aria-label={`${nova.name} tour step ${index + 1} of ${totalSteps}`}
          >
            <div className="glass rounded-3xl p-4 md:p-5 border border-primary/30 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="relative flex-shrink-0">
                  <div className="absolute inset-0 rounded-full bg-primary/30 blur-md animate-pulse" />
                  <div className="relative grid h-9 w-9 place-items-center rounded-full border border-primary/50 bg-black/40">
                    <Sparkles className="w-4 h-4 text-primary" />
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[9.5px] md:text-[10px] uppercase tracking-[0.18em] md:tracking-[0.22em] text-primary/80 flex items-center gap-2 flex-wrap">
                    <span>{nova.name} · Step {index + 1} of {totalSteps}</span>
                    {remainingMins > 0 && (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Clock className="w-3 h-3" /> ≈ {remainingMins} min
                      </span>
                    )}
                  </div>
                  <div className="mt-1 font-display text-[15px] md:text-[16px] leading-snug text-foreground/95">{step.title}</div>
                  {step.body && <p className="mt-1.5 text-[12px] md:text-[12.5px] text-muted-foreground leading-relaxed">{step.body}</p>}
                </div>
                <button onClick={skip} aria-label="Skip tour" className="grid h-7 w-7 flex-shrink-0 place-items-center rounded-full border border-white/[0.08] text-muted-foreground hover:text-foreground transition">
                  <X className="w-3 h-3" />
                </button>
              </div>
              {/* v4.1 Nova V3 · mobile responsive — actions grouped into two rows on tiny screens.
                  Row 1: primary progress (dots + Next). Row 2: secondary controls (Back / Pause / Voice / Replay). */}
              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                  {steps.map((_, i) => (
                    <span key={i} className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${i === index ? 'bg-primary' : 'bg-white/[0.12]'}`} />
                  ))}
                </div>
                <button onClick={next}
                  className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3.5 py-1.5 text-[11px] uppercase tracking-[0.22em] text-primary hover:bg-primary/20 transition flex-shrink-0">
                  {index === steps.length - 1 ? 'Finish' : 'Next'} <ChevronRight className="w-3 h-3" />
                </button>
              </div>
              <div className="mt-2 flex items-center flex-wrap gap-x-3 gap-y-1.5 text-[10.5px] uppercase tracking-[0.18em] md:tracking-[0.22em]">
                <button onClick={prev} disabled={index === 0}
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-30 transition">
                  <ChevronLeft className="w-3 h-3" /> Back
                </button>
                <button onClick={pause}
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground transition">
                  <Pause className="w-3 h-3" /> Pause
                </button>
                {voice.canSpeak && (
                  <>
                    <button onClick={voice.toggleMute}
                      aria-label={voice.isMuted ? 'Unmute Nova' : 'Mute Nova'}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground transition">
                      {voice.isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                      <span className="hidden xs:inline">{voice.isMuted ? 'Muted' : 'Voice'}</span>
                    </button>
                    <button onClick={speakCurrent} disabled={voice.isMuted || voice.isSpeaking}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-30 transition">
                      <RotateCcw className="w-3 h-3" /> <span className="hidden xs:inline">Replay</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        </>
      )}
      {state === 'paused' && (
        <motion.div
          initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }}
          className="fixed z-[80] right-4 bottom-24 max-w-sm"
        >
          <div className="glass rounded-2xl p-3 flex items-center gap-3 border border-white/[0.08]">
            <span className="text-[12px] text-muted-foreground">{nova.name} tour paused</span>
            <button onClick={resume} className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-[11px] uppercase tracking-[0.22em] text-primary hover:bg-primary/20 transition">
              <Play className="w-3 h-3" /> Resume
            </button>
            <button onClick={restart} className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
              <RotateCcw className="w-3 h-3" /> Restart
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

// v4.1 Nova V3 · APPROVED 12-STEP TOUR — approved copy verbatim.
// Every step includes an `href` for auto-navigation and a `target` matching a
// data-nova-tour marker on the destination page.
// `minutes` is a rough estimate for the "≈ N min left" indicator.
export const DASHBOARD_TOUR_STEPS = [
  {
    href: '/dashboard', target: 'today-with-nova', minutes: 1,
    title: 'Welcome to NotCookedJobs.',
    body: `I'm ${nova.name}, your personal AI Career Coach. I'll guide you through every stage of your job search — from improving your resume to preparing for interviews and tracking your applications. Let's begin.`,
  },
  {
    href: '/resume', target: 'resume-upload', minutes: 2,
    title: 'This is where your journey begins.',
    body: `Upload your resume and I'll help improve its quality, readability and recruiter impact.`,
  },
  {
    href: '/ats', target: 'ats-primary', minutes: 3,
    title: 'ATS — the recruiter filter.',
    body: `This score estimates how effectively your resume can pass Applicant Tracking Systems. Improving this score increases your chances of reaching a recruiter.`,
  },
  {
    href: '/jobs', target: 'jobs-matches', minutes: 3,
    title: 'Job Matches.',
    body: `Here you'll discover opportunities that best match your profile. As your resume improves, your job matches should become stronger.`,
  },
  {
    href: '/companies', target: 'companies-grid', minutes: 2,
    title: 'Target Companies.',
    body: `Save companies you want to target so you can prepare more effectively and stay focused on employers that match your career goals.`,
  },
  {
    href: '/applications', target: 'applications-board', minutes: 2,
    title: 'Track every application.',
    body: `Track every application from submission to offer. Staying organized helps you understand where opportunities are progressing.`,
  },
  {
    href: '/interview', target: 'interview-hub', minutes: 4,
    title: 'Mock Interview.',
    body: `Practice realistic interviews before the real one. The more you practise, the more confident you'll become.`,
  },
  {
    href: '/roadmap', target: 'roadmap-primary', minutes: 3,
    title: 'Career Roadmap.',
    body: `This roadmap recommends the next improvements that will have the greatest impact on your career.`,
  },
  {
    href: '/timeline', target: 'timeline-primary', minutes: 2,
    title: 'Career Timeline.',
    body: `This timeline records your progress and achievements as you move closer to your next opportunity.`,
  },
  {
    href: '/reports', target: 'reports-primary', minutes: 2,
    title: 'Reports.',
    body: `Download professional reports summarizing your resume analysis, ATS performance and interview progress.`,
  },
  {
    href: '/dashboard', target: 'nova-orb', minutes: 1,
    title: `Talk to ${nova.name} anytime.`,
    body: `You can talk to me anytime. Ask questions, improve your resume, prepare for interviews or get career guidance whenever you need it.`,
  },
  {
    href: '/dashboard', target: 'today-with-nova', minutes: 1,
    title: `You're ready to begin.`,
    body: `I'll guide you step by step until you're confident enough to apply for your next opportunity.`,
  },
]

// Helper — public function callers can use to trigger a replay from Settings, Help, or Nova drawer.
export function replayNovaTour(tourId = 'dashboard-v3') {
  if (typeof window === 'undefined') return
  window.localStorage.removeItem(storageKey(tourId))
  // If the tour is mounted, use its imperative API.
  if (window.__novaTour?.[tourId]?.restart) window.__novaTour[tourId].restart()
  else window.location.href = '/dashboard'
}
