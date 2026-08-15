'use client'
// v4.1 Phase 7 — Branded Nova Loader.
//
// Replaces generic spinners with a Nova-voiced loading experience.
// Rotates through context-appropriate copy every ~2.4s so long operations
// feel deliberate instead of stuck.
//
// Usage:
//   <NovaLoader context="resume" />
//   <NovaLoader lines={['Reading your resume…', 'Cross-checking role…']} />
//   <NovaLoader compact />         // one-line, inline

import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import { Sparkles } from 'lucide-react'
import { nova } from '@/packages/config/nova.js'

const PRESETS = {
  resume:     [`${nova.name} is reading your resume…`, 'Extracting experience & impact…', 'Mapping to your target role…'],
  ats:        [`${nova.name} is running your ATS analysis…`, 'Scoring keywords, format & recruiter appeal…', 'Compiling your report…'],
  studio:     [`${nova.name} is opening the Career Studio…`, 'Loading your last diagnostics…', 'Warming up 15 analysers…'],
  interview:  [`${nova.name} is preparing your interview…`, 'Selecting role-relevant questions…', 'Setting up your panel…'],
  briefing:   [`${nova.name} is composing today’s briefing…`, 'Blending your progress with market signals…', 'Almost ready…'],
  readiness:  [`${nova.name} is calculating your Career Readiness…`, 'Combining resume, ATS & interview signals…'],
  match:      [`${nova.name} is scoring the match…`, 'Comparing your resume with the job description…'],
  reports:    [`${nova.name} is compiling your reports…`, 'Fetching your history…'],
  jobs:       [`${nova.name} is ranking today’s jobs for you…`, 'Filtering by your target role & skills…'],
  generic:    [`${nova.name} is working…`, 'Just a moment…'],
}

export function NovaLoader({
  context = 'generic',
  lines,
  compact = false,
  className = '',
}) {
  const seq = Array.isArray(lines) && lines.length ? lines : (PRESETS[context] || PRESETS.generic)
  const [i, setI] = useState(0)

  useEffect(() => {
    if (seq.length <= 1) return
    const id = setInterval(() => setI((v) => (v + 1) % seq.length), 2400)
    return () => clearInterval(id)
  }, [seq])

  if (compact) {
    return (
      <div role="status" aria-live="polite" className={`inline-flex items-center gap-2 text-[13px] text-muted-foreground ${className}`}>
        <NovaOrbSpinner size={16} />
        <span className="font-sans-brand">{seq[i]}</span>
      </div>
    )
  }

  return (
    <div
      role="status" aria-live="polite"
      className={`glass rounded-3xl px-6 py-8 md:px-8 md:py-10 flex items-center gap-4 ${className}`}
    >
      <NovaOrbSpinner size={44} />
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">{nova.name}</div>
        <motion.div
          key={seq[i]}
          initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.35 }}
          className="mt-1 font-display text-lg md:text-xl text-foreground/95"
        >
          {seq[i]}
        </motion.div>
      </div>
    </div>
  )
}

export function NovaOrbSpinner({ size = 24 }) {
  return (
    <span
      className="relative inline-flex"
      style={{ width: size, height: size }}
      aria-hidden
    >
      <span
        className="absolute inset-0 rounded-full bg-primary/30 blur-md animate-pulse"
      />
      <span
        className="relative grid place-items-center rounded-full border border-primary/40 bg-black/40 text-primary"
        style={{ width: size, height: size }}
      >
        <Sparkles style={{ width: size * 0.5, height: size * 0.5 }} />
      </span>
      {/* Orbit ring */}
      <span
        className="absolute inset-0 rounded-full border border-primary/25"
        style={{ animation: 'nova-orbit 1.4s linear infinite' }}
      />
      <style jsx>{`
        @keyframes nova-orbit {
          from { transform: rotate(0deg); }
          to   { transform: rotate(360deg); }
        }
      `}</style>
    </span>
  )
}

// Full-screen page loader — use in Suspense fallbacks or route transitions.
export function NovaFullPageLoader({ context = 'generic' }) {
  return (
    <div className="min-h-[60vh] grid place-items-center px-6">
      <NovaLoader context={context} />
    </div>
  )
}
