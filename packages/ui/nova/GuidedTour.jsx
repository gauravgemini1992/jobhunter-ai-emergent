'use client'
// v4.1.0 Phase 5+6 — Nova Guided Tour Engine (voice-enabled).

import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Sparkles, X, ArrowRight, Pause, Play, RotateCcw, ChevronLeft, ChevronRight, Volume2, VolumeX } from 'lucide-react'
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

function getTargetRect(target) {
  if (!target) return null
  const el = document.querySelector(`[data-nova-tour="${target}"]`)
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { top: r.top + window.scrollY, left: r.left + window.scrollX, width: r.width, height: r.height, el }
}

function TourSpotlight({ rect }) {
  if (!rect) return null
  const pad = 8
  return (
    <motion.div
      className="pointer-events-none fixed inset-0 z-[70]"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    >
      <div className="absolute inset-0 bg-black/70" style={{
        WebkitMaskImage: `radial-gradient(circle at ${rect.left - window.scrollX + rect.width / 2}px ${rect.top - window.scrollY + rect.height / 2}px, transparent ${Math.max(rect.width, rect.height) / 2 + pad}px, black ${Math.max(rect.width, rect.height) / 2 + pad + 20}px)`,
        maskImage:       `radial-gradient(circle at ${rect.left - window.scrollX + rect.width / 2}px ${rect.top - window.scrollY + rect.height / 2}px, transparent ${Math.max(rect.width, rect.height) / 2 + pad}px, black ${Math.max(rect.width, rect.height) / 2 + pad + 20}px)`,
      }} />
      <div
        className="absolute rounded-2xl border-2 border-primary/70 ring-4 ring-primary/20 shadow-2xl"
        style={{
          top:  (rect.top  - window.scrollY) - pad,
          left: (rect.left - window.scrollX) - pad,
          width:  rect.width  + pad * 2,
          height: rect.height + pad * 2,
        }}
      />
    </motion.div>
  )
}

export function NovaGuidedTour({ tourId = 'dashboard', steps = [], autoStart = true, onComplete }) {
  const [state, setState] = useState('idle') // idle | running | paused | done
  const [index, setIndex] = useState(0)
  const [rect, setRect] = useState(null)
  const bootedRef = useRef(false)
  const voice = useNovaVoice()

  const step = steps[index]

  // v4.1 Phase 6 — speak the current step (title + body). Respects mute + browser support.
  useEffect(() => {
    if (state !== 'running' || !step) return
    if (!voice.canSpeak || voice.isMuted) return
    const text = [step.title, step.body].filter(Boolean).join('. ')
    voice.cancelSpeak()
    // Delay slightly so the spotlight animation finishes before Nova starts speaking.
    const t = setTimeout(() => voice.speak(text).catch(() => {}), 260)
    return () => { clearTimeout(t); voice.cancelSpeak() }
  }, [state, index, step, voice.canSpeak, voice.isMuted])

  function speakCurrent() {
    if (!step || !voice.canSpeak || voice.isMuted) return
    voice.cancelSpeak()
    voice.speak([step.title, step.body].filter(Boolean).join('. ')).catch(() => {})
  }

  // Restore prior state on mount.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const prior = window.localStorage.getItem(storageKey(tourId))
    if (prior === 'done') { setState('done'); return }
    if (prior === 'paused') { setState('paused'); return }
    if (autoStart && !bootedRef.current) {
      bootedRef.current = true
      const t = setTimeout(() => setState('running'), 900) // let the page settle
      return () => clearTimeout(t)
    }
  }, [tourId, autoStart])

  // Emit start event once.
  useEffect(() => {
    if (state === 'running' && index === 0) trackEvent('nova_tour_start', { tourId })
  }, [state, index, tourId])

  // Recompute spotlight rect when step changes or on resize/scroll.
  const recompute = useCallback(() => {
    if (state !== 'running' || !step?.target) { setRect(null); return }
    const r = getTargetRect(step.target)
    setRect(r)
    if (r?.el?.scrollIntoView) r.el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [state, step])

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

  function persist(v) {
    if (typeof window !== 'undefined') window.localStorage.setItem(storageKey(tourId), v)
  }

  function next() {
    if (index >= steps.length - 1) {
      persist('done')
      setState('done')
      trackEvent('nova_tour_complete', { tourId, total: steps.length })
      onComplete?.()
      return
    }
    trackEvent('nova_tour_step', { tourId, from: index, to: index + 1 })
    setIndex(index + 1)
  }
  function prev() { if (index > 0) setIndex(index - 1) }
  function skip() {
    persist('done'); setState('done')
    trackEvent('nova_tour_skip', { tourId, atStep: index })
  }
  function pause() {
    persist('paused'); setState('paused')
    trackEvent('nova_tour_pause', { tourId, atStep: index })
  }
  function resume() {
    persist(''); setState('running')
    trackEvent('nova_tour_resume', { tourId, atStep: index })
  }
  function restart() {
    persist(''); setIndex(0); setState('running')
    trackEvent('nova_tour_restart', { tourId })
  }

  // Public API on window for external "Restart tour" buttons.
  useEffect(() => {
    if (typeof window === 'undefined') return
    window.__novaTour = { ...(window.__novaTour || {}), [tourId]: { restart, pause, resume, skip } }
  }, [tourId])

  if (state === 'done' || state === 'idle' || !step) return null

  const totalSteps = steps.length

  return (
    <AnimatePresence>
      {state === 'running' && (
        <>
          <TourSpotlight rect={rect} />
          {/* Coach card */}
          <motion.div
            key={`step-${index}`}
            initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }}
            transition={{ duration: 0.3 }}
            className="fixed z-[80] left-1/2 -translate-x-1/2 bottom-6 md:bottom-10 max-w-md w-[calc(100%-2rem)]"
            role="dialog" aria-label={`${nova.name} tour step ${index + 1} of ${totalSteps}`}
          >
            <div className="glass rounded-3xl p-5 border border-primary/30 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="relative">
                  <div className="absolute inset-0 rounded-full bg-primary/30 blur-md animate-pulse" />
                  <div className="relative grid h-9 w-9 place-items-center rounded-full border border-primary/50 bg-black/40">
                    <Sparkles className="w-4 h-4 text-primary" />
                  </div>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80">
                    {nova.name} · Step {index + 1} of {totalSteps}
                  </div>
                  <div className="mt-1 font-display text-[16px] text-foreground/95">{step.title}</div>
                  {step.body && <p className="mt-1.5 text-[12.5px] text-muted-foreground leading-relaxed">{step.body}</p>}
                </div>
                <button onClick={skip} aria-label="Skip tour" className="grid h-7 w-7 place-items-center rounded-full border border-white/[0.08] text-muted-foreground hover:text-foreground transition">
                  <X className="w-3 h-3" />
                </button>
              </div>
              <div className="mt-4 flex items-center gap-2">
                <button onClick={prev} disabled={index === 0}
                  className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground disabled:opacity-30 transition">
                  <ChevronLeft className="w-3 h-3" /> Back
                </button>
                <button onClick={pause}
                  className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
                  <Pause className="w-3 h-3" /> Pause
                </button>
                {voice.canSpeak && (
                  <>
                    <button onClick={voice.toggleMute}
                      aria-label={voice.isMuted ? 'Unmute Nova' : 'Mute Nova'}
                      className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground transition">
                      {voice.isMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                      {voice.isMuted ? 'Muted' : 'Voice'}
                    </button>
                    <button onClick={speakCurrent} disabled={voice.isMuted || voice.isSpeaking}
                      className="inline-flex items-center gap-1 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-foreground disabled:opacity-30 transition">
                      <RotateCcw className="w-3 h-3" /> Replay
                    </button>
                  </>
                )}
                <div className="ml-auto flex items-center gap-2">
                  <div className="flex gap-1">
                    {steps.map((_, i) => (
                      <span key={i} className={`h-1.5 w-1.5 rounded-full ${i === index ? 'bg-primary' : 'bg-white/[0.12]'}`} />
                    ))}
                  </div>
                  <button onClick={next}
                    className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3.5 py-1.5 text-[11px] uppercase tracking-[0.22em] text-primary hover:bg-primary/20 transition">
                    {index === steps.length - 1 ? 'Finish' : 'Next'} <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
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

// Default dashboard tour — v4.1 Post-Beta: extended beyond ATS to cover the
// full Career OS journey. Broken targets (`resume-health-nav`, `job-match-nav`,
// `career-readiness-nav`) removed because those routes don't exist yet.
// Sidebar links referenced here are guaranteed to be present.
export const DASHBOARD_TOUR_STEPS = [
  { target: 'today-with-nova',   title: 'This is your day, briefed.', body: 'Every morning, I compose one focused action for you — based on your resume, ATS score, and career readiness.' },
  { target: 'resume-nav',        title: 'Resume — the foundation.',   body: 'Everything I recommend starts from your resume. Upload it once, iterate forever.' },
  { target: 'ats-nav',           title: 'ATS — the recruiter filter.', body: 'Every serious application passes through ATS. Run an analysis to see what your CV looks like to the machine.' },
  { target: 'jobs-nav',          title: 'Smart Job Search.',           body: 'Once your resume is sharp, find roles worth your time. I rank every match against your target role.' },
  { target: 'applications-nav',  title: 'Track every application.',    body: 'Log applications here so we can measure your funnel — response rate, interviews, offers. Momentum compounds.' },
  { target: 'interview-nav',     title: 'Interview Prep.',             body: 'Voice or text mock interviews — Nova asks role-relevant questions and scores your delivery.' },
  { target: 'roadmap-nav',       title: 'Your Career Roadmap.',        body: 'A personalised plan for the next 30, 60, 90 days — skills, certifications, milestones.' },
  { target: 'timeline-nav',      title: 'Success Timeline.',           body: 'Every win — resume upload, ATS improvement, interview, offer — becomes part of your story.' },
  { target: 'reports-nav',       title: 'Reports.',                    body: 'Downloadable ATS, Career Readiness, and Interview reports live here — recruiter-friendly PDFs, on demand.' },
  { target: 'nova-orb',          title: `Talk to me any time.`,        body: `I'm your Career Coach — the only AI on this platform. Tap the orb, ask anything, or use the mic for a natural conversation.` },
]
