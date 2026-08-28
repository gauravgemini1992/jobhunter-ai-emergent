'use client'
// v3.3.0 — Cinematic Career OS Room primitives
// Every workspace is a "Room" — same design language, distinct atmosphere.
// Composition: <Room tone="resume"><RoomHeader ... /> <children /></Room>

import { motion } from 'framer-motion'
import { useState, useEffect } from 'react'

// Room atmosphere tokens — each workspace gets a distinct backdrop
// while keeping the same navigation/glass/type system.
export const ROOM_TONES = {
  dashboard:    { accent: '#F5C97B', chapter: 'gold',   glow1: 'rgba(245,201,123,0.18)', glow2: 'rgba(168,139,250,0.14)' },
  resume:       { accent: '#F5C97B', chapter: 'gold',   glow1: 'rgba(245,201,123,0.20)', glow2: 'rgba(255,228,168,0.10)' },
  ats:          { accent: '#7CD9A5', chapter: 'gold',   glow1: 'rgba(124,217,165,0.18)', glow2: 'rgba(245,201,123,0.10)' },
  career:       { accent: '#A88BFA', chapter: 'purple', glow1: 'rgba(168,139,250,0.20)', glow2: 'rgba(76,201,240,0.10)' },
  roadmap:      { accent: '#A88BFA', chapter: 'purple', glow1: 'rgba(168,139,250,0.22)', glow2: 'rgba(245,201,123,0.10)' },
  interview:    { accent: '#A88BFA', chapter: 'purple', glow1: 'rgba(168,139,250,0.24)', glow2: 'rgba(233,221,255,0.08)' },
  applications: { accent: '#4CC9F0', chapter: 'cyan',   glow1: 'rgba(76,201,240,0.20)',  glow2: 'rgba(168,139,250,0.10)' },
  offers:       { accent: '#F5C97B', chapter: 'gold',   glow1: 'rgba(245,201,123,0.24)', glow2: 'rgba(124,217,165,0.10)' },
  jobs:         { accent: '#F5C97B', chapter: 'gold',   glow1: 'rgba(245,201,123,0.16)', glow2: 'rgba(76,201,240,0.10)' },
  companies:    { accent: '#4CC9F0', chapter: 'cyan',   glow1: 'rgba(76,201,240,0.16)',  glow2: 'rgba(168,139,250,0.10)' },
  settings:     { accent: '#F5C97B', chapter: 'gold',   glow1: 'rgba(245,201,123,0.12)', glow2: 'rgba(168,139,250,0.08)' },
  analytics:    { accent: '#4CC9F0', chapter: 'cyan',   glow1: 'rgba(76,201,240,0.18)',  glow2: 'rgba(245,201,123,0.10)' },
  admin:        { accent: '#F87171', chapter: 'gold',   glow1: 'rgba(248,113,113,0.14)', glow2: 'rgba(168,139,250,0.10)' },
}

// Wraps a workspace with its atmospheric backdrop.
export function Room({ tone = 'dashboard', className = '', children }) {
  const t = ROOM_TONES[tone] || ROOM_TONES.dashboard
  return (
    <div className={`relative -mx-6 -my-8 lg:-mx-10 min-h-[calc(100vh-72px)] overflow-hidden ${className}`}>
      {/* Room-specific ambient backdrop */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0" style={{ background: `radial-gradient(50% 60% at 20% 0%, ${t.glow1} 0%, transparent 60%), radial-gradient(40% 50% at 90% 20%, ${t.glow2} 0%, transparent 60%)` }} />
        <div className="absolute inset-0 opacity-[0.035]"
             style={{ backgroundImage: `radial-gradient(circle, ${t.accent} 1px, transparent 1px)`, backgroundSize: '48px 48px' }} />
      </div>
      <div className="relative z-10 px-4 sm:px-6 py-6 md:py-8 lg:px-10 max-w-[1500px] w-full mx-auto">
        {children}
      </div>
    </div>
  )
}

// Chapter marker — same design as landing page for continuity.
export function Chapter({ n, title, tone = 'gold' }) {
  const cls = tone === 'purple' ? 'text-secondary/85' : tone === 'cyan' ? 'text-cyan-200/85' : 'text-primary/85'
  const line = tone === 'purple' ? 'bg-secondary/50' : tone === 'cyan' ? 'bg-cyan-300/50' : 'bg-primary/50'
  return (
    <div className={`inline-flex items-center gap-3 text-[10px] uppercase tracking-[0.34em] ${cls}`}>
      <span className="tabular-nums font-medium">{n}</span>
      <span className={`h-px w-9 ${line}`} />
      <span>{title}</span>
    </div>
  )
}

// AI narrator bubble — typed text, pulsing dot.
function useTyped(text, speed = 24, startDelay = 0) {
  const [out, setOut] = useState('')
  useEffect(() => {
    if (!text) return setOut('')
    setOut('')
    const start = setTimeout(() => {
      let i = 0
      const t = setInterval(() => { i += 1; setOut(text.slice(0, i)); if (i >= text.length) clearInterval(t) }, speed)
      return () => clearInterval(t)
    }, startDelay)
    return () => clearTimeout(start)
  }, [text, speed, startDelay])
  return out
}

export function Narrator({ text, tone = 'gold', delay = 0.3 }) {
  const typed = useTyped(text, 22, delay * 1000)
  const dot = tone === 'purple' ? 'bg-secondary' : tone === 'cyan' ? 'bg-cyan-400' : 'bg-primary'
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay }}
      className="inline-flex items-center gap-2.5 rounded-full glass border-primary/25 px-3.5 py-1.5"
    >
      <span className="relative flex h-1.5 w-1.5 flex-shrink-0">
        <span className={`absolute inline-flex h-full w-full rounded-full ${dot} opacity-70 animate-ping`} />
        <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${dot}`} />
      </span>
      <span className="font-sans-brand text-[12.5px] leading-none tracking-[0.01em] text-foreground/85">
        {typed}<span className="opacity-40">{typed.length < text.length ? '▎' : ''}</span>
      </span>
    </motion.div>
  )
}

// Room hero — chapter + serif headline + narrator + optional kpi/actions.
// Give the same lyrical opening on every workspace, but with distinct language.
export function RoomHeader({
  chapterN,
  chapterTitle,
  title,
  emphasis,
  narrator,
  tone = 'gold',
  actions,
  kpis, // [{label, value, hint}]
}) {
  return (
    <motion.header
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7 }}
      className="mb-10"
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <Chapter n={chapterN} title={chapterTitle} tone={tone} />
          <h1 className="mt-5 font-display text-4xl leading-[1.02] tracking-tight md:text-5xl lg:text-6xl">
            {title}{' '}
            {emphasis && (
              <span className={tone === 'purple' ? 'italic text-purple-gradient' : tone === 'cyan' ? 'italic text-cyan-300' : 'italic text-gold-gradient'}>
                {emphasis}
              </span>
            )}
          </h1>
          {narrator && (
            <div className="mt-6">
              <Narrator text={narrator} tone={tone} delay={0.5} />
            </div>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {Array.isArray(kpis) && kpis.length > 0 && (
        <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
          {kpis.map((k, i) => (
            <motion.div
              key={k.label + i}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 + i * 0.06 }}
              className="glass rounded-2xl px-4 py-3.5 relative overflow-hidden"
            >
              <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{k.label}</div>
              <div className="mt-1 flex items-baseline gap-1.5 font-display text-3xl text-foreground/95 tabular-nums">
                {k.value}
                {k.suffix && <span className="text-sm font-sans-brand text-muted-foreground">{k.suffix}</span>}
              </div>
              {k.hint && <div className="mt-0.5 text-[11px] text-muted-foreground truncate">{k.hint}</div>}
            </motion.div>
          ))}
        </div>
      )}
    </motion.header>
  )
}

// Elegant panel that inherits room accent — wraps content sections.
export function Panel({ title, subtitle, right, tone = 'gold', className = '', children }) {
  return (
    <section className={`glass rounded-3xl p-6 ${className}`}>
      {(title || right) && (
        <div className="mb-5 flex items-center justify-between gap-3">
          <div>
            {title && <div className="font-display text-xl leading-tight text-foreground/95">{title}</div>}
            {subtitle && <div className="mt-0.5 text-[12px] text-muted-foreground">{subtitle}</div>}
          </div>
          {right}
        </div>
      )}
      {children}
    </section>
  )
}

// Score ring — shared across ATS / Interview / Career-health
export function ScoreRing({ value = 0, label, size = 80, thickness = 8, color = '#F5C97B' }) {
  const clamped = Math.max(0, Math.min(100, value))
  const r = (size - thickness) / 2
  const c = 2 * Math.PI * r
  const dash = (clamped / 100) * c
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={thickness} />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={color} strokeWidth={thickness} strokeLinecap="round" strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c - dash }}
          transition={{ duration: 1.2, ease: 'easeOut' }}
          style={{ filter: `drop-shadow(0 0 8px ${color}88)` }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <div className="text-center">
          <div className="font-display text-2xl tabular-nums text-foreground/95">{clamped}</div>
          {label && <div className="mt-0.5 text-[9px] uppercase tracking-[0.22em] text-muted-foreground">{label}</div>}
        </div>
      </div>
    </div>
  )
}
