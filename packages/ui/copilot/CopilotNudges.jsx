'use client'
// v3.9.0 — Proactive AI Copilot Nudge Rail. Uses existing hero-brief signals.
// No memory. Just contextual, actionable prompts computed each visit.
import { useMemo } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { useCareerHealth } from '@/packages/ui/os/CareerHealth'
import { Sparkles, FileText, Shield, MessageSquare, Send, Trophy, GraduationCap, ArrowRight, X } from 'lucide-react'
import { useState } from 'react'

const DISMISS_KEY = 'ncj_nudge_dismiss_v1'

function computeNudges({ data }) {
  if (!data) return []
  const b = data.brief || {}
  const m = data.momentum || {}
  const r = data.readiness || {}
  const now = Date.now()
  const daysSinceResume = b.days_since_resume_update ?? b.stale_resume_days
  const nudges = []

  if (daysSinceResume && daysSinceResume >= 21) {
    nudges.push({ id: 'resume-stale', icon: FileText, tone: 'gold', title: 'Your resume is getting stale',
      body: `It’s been ${daysSinceResume} days since your last resume update. One quick edit and I’ll re-score everything.`,
      href: '/resume', cta: 'Refresh resume' })
  }
  if ((r.resume_ready || 0) >= 80 && (r.interview_ready || 0) < 70) {
    nudges.push({ id: 'ats-to-interview', icon: MessageSquare, tone: 'purple', title: 'ATS is strong. Time to rehearse.',
      body: `Your ATS readiness is at ${r.resume_ready}. Your Interview readiness sits at ${r.interview_ready || 0}. Twenty minutes now moves the needle.`,
      href: '/interview', cta: 'Start mock' })
  }
  // Step 7 (Application Tracking): `follow_ups_due` used to be read here
  // but nothing ever populated it (services/intelligence/career-
  // intelligence.service.js's dailyBrief() now sets it as a real,
  // deterministic count from remindersService.due() — see that file).
  // Kept the `?.length` fallback for a possible future array shape, but
  // the real value today is a plain number.
  const followupsDue = typeof b.follow_ups_due === 'number' ? b.follow_ups_due : (b.follow_ups_due?.length || b.follow_ups?.length || 0)
  if (followupsDue > 0) {
    nudges.push({ id: 'followups', icon: Send, tone: 'cyan', title: `${followupsDue} follow-up${followupsDue > 1 ? 's' : ''} due`,
      body: 'Applications go cold fast. A short, warm note reopens the conversation.',
      href: '/applications', cta: 'Open pipeline' })
  }
  // Step 7 — an application sitting in an active stage with no movement
  // for a while is easy to lose track of. Same deterministic source
  // (dailyBrief()'s stalled_applications, backed by
  // applicationAnalyticsService.stalledApplications()).
  const stalledCount = b.stalled_applications || 0
  if (stalledCount > 0) {
    nudges.push({ id: 'stalled', icon: Send, tone: 'purple', title: `${stalledCount} application${stalledCount > 1 ? 's' : ''} gone quiet`,
      body: "No status change in a while on these. Worth a nudge, or an honest write-off so your pipeline reflects reality.",
      href: '/applications', cta: 'Review pipeline' })
  }
  // v3.1.8 Offer Intelligence — was a dead condition (nothing ever set
  // b.offer_received/offers_pending — see momentum.service.js's
  // computeHeroBrief(), which now derives both from the real `offers`
  // collection) linking to /applications as a stand-in since /offers never
  // existed (BUG-UAT-09). Now backed by real data and a real destination.
  if (b.offer_received || (b.offers_pending && b.offers_pending > 0)) {
    nudges.push({ id: 'offer', icon: Trophy, tone: 'gold', title: 'You have an offer to review',
      body: 'Compensation breakdown, readiness score and negotiation guidance are ready whenever you are.',
      href: '/offers', cta: 'Review offer' })
  }
  if (b.milestone_hit) {
    const label = typeof b.milestone_hit === 'string' ? b.milestone_hit : (b.milestone_hit.name || 'milestone unlocked')
    nudges.push({ id: `ms-${label}`, icon: Sparkles, tone: 'gold', title: `Milestone unlocked — ${label}`,
      body: 'Small wins compound. Take a screenshot for the founder story.',
      href: '/achievements', cta: 'See milestones' })
  }
  if (b.learning_recommendation) {
    const rec = typeof b.learning_recommendation === 'string' ? b.learning_recommendation : (b.learning_recommendation.text || b.learning_recommendation.suggestion)
    if (rec) nudges.push({ id: 'learn', icon: GraduationCap, tone: 'purple', title: 'Learning suggestion',
      body: rec, href: '/coach', cta: 'Ask coach' })
  }
  return nudges.slice(0, 3)
}

export function CopilotNudges() {
  const { data } = useCareerHealth()
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === 'undefined') return {}
    try { return JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}') } catch { return {} }
  })

  const nudges = useMemo(() => computeNudges({ data }).filter(n => !dismissed[n.id]), [data, dismissed])

  const dismiss = (id) => {
    const next = { ...dismissed, [id]: Date.now() }
    setDismissed(next)
    try { localStorage.setItem(DISMISS_KEY, JSON.stringify(next)) } catch {}
  }

  if (!nudges.length) return null

  return (
    <div className="mb-8">
      <div className="mb-3 flex items-center gap-2 text-[10px] uppercase tracking-[0.32em] text-primary/80">
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-70 animate-ping" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
        </span>
        Copilot suggestions
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <AnimatePresence>
          {nudges.map((n) => {
            const ring = n.tone === 'purple' ? 'border-secondary/25 bg-secondary/10' : n.tone === 'cyan' ? 'border-cyan-300/25 bg-cyan-300/10' : 'border-primary/25 bg-primary/10'
            const accent = n.tone === 'purple' ? 'text-secondary' : n.tone === 'cyan' ? 'text-cyan-300' : 'text-primary'
            return (
              <motion.div key={n.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 12 }} className="glass rounded-3xl p-5 relative overflow-hidden">
                <button onClick={() => dismiss(n.id)} className="absolute top-3 right-3 text-muted-foreground hover:text-foreground" aria-label="Dismiss"><X className="h-3.5 w-3.5" /></button>
                <div className="flex items-start gap-3">
                  <div className={`grid h-10 w-10 place-items-center rounded-2xl border ${ring}`}><n.icon className={`h-4 w-4 ${accent}`} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-[15px] leading-tight text-foreground/95">{n.title}</div>
                    <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">{n.body}</p>
                    <Link href={n.href} className={`mt-3 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] ${accent} hover:opacity-80`}>{n.cta} <ArrowRight className="h-3 w-3" /></Link>
                  </div>
                </div>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </div>
  )
}
