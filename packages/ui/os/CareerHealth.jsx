'use client'
// v3.6.0 — Unified Career Health System.
// Central heartbeat of the OS. Consumes /api/hero-brief (existing backend).
// Three variants for consistent display across every room:
//   - <CareerHealthOrb />       hero-scale ring with breakdown
//   - <CareerHealthChip />      compact pill for Topbar / RoomHeader / Sidebar
//   - <CareerHealthTrend />     tiny sparkline strip
// No new backend, no new engines. Provider = SWR-like fetch with soft cache.

import { useEffect, useState, createContext, useContext } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { Heart, Flame, TrendingUp, Trophy, Sparkles, ArrowRight } from 'lucide-react'

const HealthCtx = createContext(null)

// Session-scoped in-memory cache so every room fetches once.
let _cache = { data: null, at: 0 }
const FRESH_MS = 60_000

async function fetchHealth() {
  if (_cache.data && Date.now() - _cache.at < FRESH_MS) return _cache.data
  try {
    const r = await fetch('/api/hero-brief', { cache: 'no-store' })
    if (!r.ok) throw new Error('hero-brief failed')
    const d = await r.json()
    _cache = { data: d, at: Date.now() }
    return d
  } catch (_) {
    return null
  }
}

export function CareerHealthProvider({ children }) {
  const [data, setData] = useState(_cache.data)
  const [loading, setLoading] = useState(!_cache.data)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const d = await fetchHealth()
      if (!alive) return
      setData(d); setLoading(false)
    })()
    return () => { alive = false }
  }, [])

  return <HealthCtx.Provider value={{ data, loading, refresh: async () => {
    _cache = { data: null, at: 0 }
    const d = await fetchHealth()
    setData(d)
  } }}>{children}</HealthCtx.Provider>
}

export function useCareerHealth() {
  const ctx = useContext(HealthCtx)
  return ctx || { data: null, loading: true, refresh: () => {} }
}

// Derived helper.
function healthLevel(v) {
  if (v == null) return { label: 'Composing…', tone: 'gold', hint: 'AI is assessing signals' }
  if (v >= 85) return { label: 'Excellent',   tone: 'gold',   hint: 'Above 85 — you’re in top form' }
  if (v >= 70) return { label: 'Strong',      tone: 'gold',   hint: 'Momentum on your side' }
  if (v >= 55) return { label: 'On track',    tone: 'purple', hint: 'Steady progress — keep going' }
  if (v >= 40) return { label: 'Improving',   tone: 'purple', hint: 'A few targeted wins away from strong' }
  return { label: 'Needs focus', tone: 'gold', hint: 'Let the AI compose your next best move' }
}

/* ------------------------------- Chip -------------------------------- */
export function CareerHealthChip({ className = '', hideOnEmpty = false }) {
  const { data, loading } = useCareerHealth()
  const v = data?.momentum?.career_health
  if (loading && !data) {
    return (
      <span className={`inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-2.5 py-1 text-[10px] uppercase tracking-[0.22em] text-muted-foreground ${className}`}>
        <Heart className="h-3 w-3 text-primary/50 animate-pulse" /> Composing…
      </span>
    )
  }
  if (v == null && hideOnEmpty) return null
  const l = healthLevel(v)
  return (
    <Link href="/dashboard" className={`group inline-flex items-center gap-2 rounded-full glass border-primary/25 px-2.5 py-1 hover:border-primary/50 transition ${className}`} title={`Career Health · ${l.label}`}>
      <Heart className="h-3 w-3 text-primary" />
      <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Career Health</span>
      <span className="font-display text-[13px] tabular-nums text-gold-gradient leading-none">{v ?? '—'}</span>
    </Link>
  )
}

/* ------------------------------- Orb --------------------------------- */
export function CareerHealthOrb({ size = 160, breakdown = true }) {
  const { data, loading } = useCareerHealth()
  const v = data?.momentum?.career_health ?? 0
  const trend = data?.momentum?.momentum_trend || 'steady'
  const streak = data?.momentum?.streak_days || 0
  const r = data?.readiness || {}
  const level = healthLevel(v)
  const stroke = 10
  const rad = (size - stroke) / 2
  const c = 2 * Math.PI * rad
  const dash = (v / 100) * c

  return (
    <div className="relative overflow-hidden rounded-3xl glass p-6">
      <div className="absolute -top-14 -right-14 h-48 w-48 rounded-full opacity-60"
           style={{ background: 'radial-gradient(closest-side, rgba(245,201,123,0.25), transparent 70%)' }} />
      <div className="relative flex items-center gap-6">
        <div className="relative flex-shrink-0" style={{ width: size, height: size }}>
          <svg width={size} height={size} className="-rotate-90">
            <defs>
              <linearGradient id="health-g" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0%" stopColor="#FFE4A8" />
                <stop offset="55%" stopColor="#F5C97B" />
                <stop offset="100%" stopColor="#A88BFA" />
              </linearGradient>
            </defs>
            <circle cx={size/2} cy={size/2} r={rad} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={stroke} />
            <motion.circle cx={size/2} cy={size/2} r={rad} fill="none"
              stroke="url(#health-g)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c}
              initial={{ strokeDashoffset: c }}
              animate={{ strokeDashoffset: c - dash }}
              transition={{ duration: 1.6, ease: 'easeOut' }}
              style={{ filter: 'drop-shadow(0 0 10px rgba(245,201,123,0.55))' }}
            />
          </svg>
          <div className="absolute inset-0 grid place-items-center">
            <div className="text-center">
              <div className="font-display text-4xl text-gold-gradient tabular-nums">{loading ? '—' : v}<span className="text-lg text-primary/70">%</span></div>
              <div className="mt-0.5 text-[9px] uppercase tracking-[0.28em] text-primary/70">Health</div>
            </div>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">Career Health</div>
          <div className="mt-2 font-display text-2xl leading-tight text-foreground/95">{level.label}</div>
          <div className="mt-1 text-[12px] text-muted-foreground">{level.hint}</div>
          <div className="mt-4 flex flex-wrap gap-2">
            {streak > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full glass border-primary/25 px-3 py-1 text-[11px]">
                <Flame className="h-3 w-3 text-primary" /> {streak}-day streak
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full glass border-secondary/25 px-3 py-1 text-[11px]">
              <TrendingUp className="h-3 w-3 text-secondary" /> Momentum {trend}
            </span>
          </div>
        </div>
      </div>
      {breakdown && (
        <div className="mt-6 grid grid-cols-2 gap-2 md:grid-cols-4">
          {[
            { l: 'Resume',    v: r.resume_ready,    c: '#F5C97B' },
            { l: 'Interview', v: r.interview_ready, c: '#A88BFA' },
            { l: 'Recruiter', v: r.recruiter_ready, c: '#4CC9F0' },
            { l: 'Offer',     v: r.offer_ready,     c: '#7CD9A5' },
          ].map((x) => (
            <div key={x.l} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-2">
              <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{x.l}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-display text-xl tabular-nums text-foreground/95">{x.v ?? '—'}</span>
                <div className="h-1 flex-1 rounded-full bg-white/[0.05] overflow-hidden">
                  <div className="h-full rounded-full transition-all" style={{ width: `${x.v || 0}%`, background: x.c }} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// Tiny inline strip — mount in RoomHeader (context provides value).
export function CareerHealthStrip({ label = 'Career Health' }) {
  const { data } = useCareerHealth()
  const v = data?.momentum?.career_health
  if (v == null) return null
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/[0.06] px-2.5 py-1">
      <Heart className="h-3 w-3 text-primary" />
      <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">{label}</span>
      <span className="font-display text-[13px] tabular-nums text-gold-gradient leading-none">{v}</span>
    </div>
  )
}
