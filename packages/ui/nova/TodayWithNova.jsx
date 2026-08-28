'use client'
// v4.1.0 Phase 5 — Today with Nova.
// The default dashboard hero. Composes the daily briefing + primary/secondary
// recommendations + quick actions into a single premium widget.
//
// Contract:
//   GET /api/nova/briefing        → { briefing, context_summary }
//   GET /api/nova/recommendations → { items, hero: { primary, secondary } }
//
// This runs alongside the existing DashboardHero. Users see Nova first, then
// the deeper Command Center below — an intentional narrative arc.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { Sparkles, RefreshCw, ArrowRight, Loader2, Target, Zap } from 'lucide-react'
import { nova } from '@/packages/config/nova.js'
import { RecommendationCard, RecommendationCardCompact } from './RecommendationCard.jsx'
import { NovaLoader } from './NovaLoader.jsx'
import { NovaEmptyState, NOVA_EMPTY_PRESETS } from './NovaEmptyState.jsx'

function greeting() {
  if (typeof window === 'undefined') return 'Welcome'
  const h = new Date().getHours()
  if (h < 5) return 'Working late'
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

async function trackEvent(event, meta = {}) {
  try {
    await fetch('/api/nova/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event, meta }),
    })
  } catch {}
}

function ProgressStat({ label, value, unit = '%', accent = 'text-primary' }) {
  const display = value == null ? '—' : `${value}${unit}`
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 sm:px-4 py-2.5 sm:py-3">
      <div className="text-[9px] sm:text-[10px] uppercase tracking-[0.18em] sm:tracking-[0.22em] text-muted-foreground leading-tight">{label}</div>
      <div className={`mt-1 font-display text-xl sm:text-2xl tabular-nums ${accent}`}>{display}</div>
    </div>
  )
}

export function TodayWithNova({ firstName }) {
  const [briefing, setBriefing] = useState(null)
  const [recs, setRecs] = useState({ items: [], hero: { primary: null, secondary: [] } })
  const [ctx, setCtx] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const [b, r, c] = await Promise.all([
        fetch('/api/nova/briefing',        { cache: 'no-store' }).then((r) => r.ok ? r.json() : null),
        fetch('/api/nova/recommendations', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null),
        fetch('/api/nova/context',         { cache: 'no-store' }).then((r) => r.ok ? r.json() : null),
      ])
      setBriefing(b?.briefing || null)
      setRecs({ items: r?.items || [], hero: r?.hero || { primary: null, secondary: [] } })
      setCtx(c?.context || null)
      await trackEvent('nova_briefing_view', { cached: b?.briefing?.cached })
    } finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  async function refresh() {
    setRefreshing(true)
    try {
      const b = await fetch('/api/nova/briefing/refresh', { method: 'POST' }).then((r) => r.ok ? r.json() : null)
      setBriefing(b?.briefing || briefing)
      await trackEvent('nova_briefing_refresh')
    } finally { setRefreshing(false) }
  }

  if (loading) {
    return (
      <div className="mb-8">
        <NovaLoader context="briefing" />
      </div>
    )
  }

  // Say so clearly, and give the user the action needed — never a blank
  // screen, never an invented score. Which gap we surface depends on what's
  // actually missing, most-blocking-first.
  if (!briefing && !recs.hero.primary) {
    const noResume = !ctx?.resume
    const noProfile = !ctx?.profile?.target_role
    const preset = noResume
      ? NOVA_EMPTY_PRESETS.no_resume
      : noProfile
        ? {
            title: 'Tell Nova what you’re targeting.',
            why: 'Nova personalises every recommendation — readiness scores, resume gaps, interview prep — around your target role and level. Nothing has been captured yet.',
            whatNext: 'Add your target role, seniority, and industry to your career profile and Nova will tailor the whole dashboard to it.',
            cta: { label: 'Set up career profile', href: '/settings?tab=career-profile' },
          }
        : {
            title: 'Nova needs one more signal to build your briefing.',
            why: 'You have a resume and a career profile on file, but not enough activity yet — an ATS run, an application, or a mock interview — for Nova to compute a real readiness picture.',
            whatNext: 'Run an ATS check or log an application. Nova will generate your first personalised briefing right after.',
            cta: { label: 'Run ATS check', href: '/ats' },
            tone: 'emerald',
          }
    return (
      <div className="mb-8">
        <NovaEmptyState {...preset} />
      </div>
    )
  }

  const primary = recs.hero.primary
  const secondary = recs.hero.secondary || []
  const readiness = ctx?.readiness || {}
  const resumeScore = readiness.resume_ready ?? ctx?.resume?.health_score ?? null
  const atsScore    = ctx?.ats?.score ?? null
  const interview   = readiness.interview ?? null
  const career      = readiness.career ?? null

  return (
    <motion.section
      data-nova-tour="today-with-nova"
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}
      className="relative rounded-3xl overflow-hidden mb-8"
    >
      <div className="absolute inset-0"
           style={{ background: 'radial-gradient(1200px 400px at 20% 0%, rgba(245,201,123,0.14), transparent 60%), radial-gradient(900px 300px at 90% 100%, rgba(168,139,250,0.14), transparent 60%)' }} />
      <div className="relative glass rounded-3xl p-4 sm:p-6 md:p-8">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 sm:gap-4 mb-5">
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="absolute inset-0 rounded-full bg-primary/30 blur-xl animate-pulse" />
              <div className="relative grid h-10 w-10 place-items-center rounded-full border border-primary/40 bg-black/30">
                <Sparkles className="w-4 h-4 text-primary" />
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Today with {nova.name}</div>
              <div className="mt-1 font-display text-xl md:text-2xl leading-tight text-foreground/95">
                {greeting()}{firstName ? `, ${firstName}` : ''}.
              </div>
            </div>
          </div>
          <button
            type="button" onClick={refresh} disabled={refreshing}
            className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-primary transition disabled:opacity-40"
            aria-label="Refresh briefing"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Refreshing' : 'Refresh'}
          </button>
        </div>

        {/* Today's Focus */}
        {briefing?.today_focus && (
          <div className="mb-6">
            <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mb-2">Today’s focus</div>
            <p className="font-display text-[22px] md:text-[26px] leading-snug text-foreground/95">
              <span className="text-gold-gradient">{briefing.today_focus}</span>
            </p>
            {briefing.career_readiness_summary && (
              <p className="mt-2 text-[13px] text-muted-foreground leading-relaxed max-w-3xl">
                {briefing.career_readiness_summary}
              </p>
            )}
          </div>
        )}

        {/* Career direction — only rendered once real profile data exists */}
        {ctx?.profile?.target_role && (
          <div className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
            <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Career direction</span>
            <span className="text-[13px] text-foreground/90">
              Targeting <span className="text-primary">{ctx.profile.target_role}</span>
              {ctx.profile.seniority ? ` · ${ctx.profile.seniority} level` : ''}
              {ctx.profile.industries?.length ? ` · ${ctx.profile.industries.slice(0, 2).join(', ')}` : ''}
            </span>
            <Link
              href="/settings?tab=career-profile"
              className="ml-auto text-[11px] uppercase tracking-[0.2em] text-muted-foreground hover:text-primary transition"
            >
              Edit
            </Link>
          </div>
        )}

        {/* Progress bar */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3 mb-6">
          <ProgressStat label="Career Readiness" value={career}    accent="text-gold-gradient" />
          <ProgressStat label="Resume"           value={resumeScore} accent="text-primary" />
          <ProgressStat label="ATS score"        value={atsScore} unit="" accent="text-emerald-300" />
          <ProgressStat label="Interview ready"  value={interview} accent="text-secondary" />
        </div>

        {/* Primary recommendation */}
        {primary && (
          <div className="mb-4">
            <div className="text-[10px] uppercase tracking-[0.22em] text-primary/80 mb-2 inline-flex items-center gap-1.5">
              <Target className="w-3 h-3" /> Your next best move
            </div>
            <RecommendationCard rec={primary} size="lg" onDismiss={() => load()} />
          </div>
        )}

        {/* Secondary recs */}
        {secondary.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2 mb-2">
            {secondary.map((r) => (
              <RecommendationCardCompact key={r.id} rec={r} />
            ))}
          </div>
        )}

        {/* Quick actions */}
        <div className="mt-6 pt-5 border-t border-white/[0.06] flex flex-wrap gap-2">
          <span className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground mr-1 self-center">Quick actions</span>
          {[
            { label: 'Improve resume',     href: '/resume',         icon: Zap },
            { label: 'Run ATS',            href: '/ats',            icon: Zap },
            { label: 'Practice interview', href: '/interview',      icon: Zap },
            { label: 'Career timeline',    href: '/timeline',       icon: Zap },
          ].map((q) => (
            <Link
              key={q.href} href={q.href}
              onClick={() => trackEvent('nova_quick_action', { href: q.href })}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.02] px-3.5 py-1.5 text-[11px] uppercase tracking-[0.22em] hover:border-primary/40 hover:bg-primary/10 hover:text-primary transition"
            >
              <q.icon className="w-3 h-3" /> {q.label}
            </Link>
          ))}
          <Link
            href="/dashboard"
            className="ml-auto inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-muted-foreground hover:text-primary transition"
          >
            Full command center <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
      </div>
    </motion.section>
  )
}
