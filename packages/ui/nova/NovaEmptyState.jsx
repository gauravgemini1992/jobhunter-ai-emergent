'use client'
// v4.1.0 Phase 5 — Nova Smart Empty State.
// Every empty page becomes a teaching moment. Nova explains why the section
// matters, what happens next, and offers one primary CTA.

import Link from 'next/link'
import { Sparkles, ArrowRight } from 'lucide-react'
import { motion } from 'framer-motion'
import { nova } from '@/packages/config/nova.js'

export function NovaEmptyState({
  icon: Icon = Sparkles,
  title,
  why,
  whatNext,
  cta,
  tone = 'gold',
}) {
  const accent = tone === 'purple' ? 'text-secondary' : tone === 'emerald' ? 'text-emerald-300' : tone === 'cyan' ? 'text-cyan-300' : tone === 'gold' ? 'text-amber-300' : 'text-primary'
  const ring   = tone === 'purple' ? 'border-secondary/25 bg-secondary/10' : tone === 'emerald' ? 'border-emerald-300/25 bg-emerald-400/10' : tone === 'cyan' ? 'border-cyan-300/25 bg-cyan-400/10' : tone === 'gold' ? 'border-amber-300/25 bg-amber-400/10' : 'border-primary/25 bg-primary/10'

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}
      className="glass rounded-3xl p-8 md:p-10 max-w-2xl mx-auto text-center"
    >
      <div className={`mx-auto grid h-14 w-14 place-items-center rounded-2xl border ${ring}`}>
        <Icon className={`w-5 h-5 ${accent}`} />
      </div>
      <div className={`mt-4 text-[10px] uppercase tracking-[0.32em] ${accent}`}>{nova.name} says</div>
      <h3 className="mt-2 font-display text-2xl md:text-3xl leading-tight text-foreground/95">{title}</h3>
      {why && (
        <p className="mt-3 text-[14px] text-muted-foreground leading-relaxed max-w-xl mx-auto">{why}</p>
      )}
      {whatNext && (
        <div className="mt-4 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 text-left max-w-xl mx-auto">
          <div className="text-[10px] uppercase tracking-[0.22em] text-muted-foreground">What happens next</div>
          <div className="mt-1.5 text-[13px] text-foreground/85 leading-relaxed">{whatNext}</div>
        </div>
      )}
      {cta?.href && (
        <Link
          href={cta.href}
          className={`mt-6 inline-flex items-center gap-2 rounded-full border px-5 py-2.5 text-[12px] uppercase tracking-[0.22em] transition ${ring} ${accent} hover:brightness-125`}
        >
          {cta.label || 'Get started'} <ArrowRight className="w-3 h-3" />
        </Link>
      )}
    </motion.div>
  )
}

// Prebuilt presets — use these across the app for consistency.
export const NOVA_EMPTY_PRESETS = {
  no_resume: {
    title: 'Upload your resume to unlock everything.',
    why: 'Nova personalises every recommendation from your resume — ATS scoring, skill gaps, interview prep, and career readiness. Nothing works without it.',
    whatNext: 'Upload once, and Nova will run a full analysis (ATS score, health score, missing skills) in under 30 seconds.',
    cta: { label: 'Upload resume', href: '/resume' },
  },
  no_ats: {
    title: 'Run your first ATS analysis.',
    why: 'Recruiters filter with ATS before any human reads your CV. A single analysis reveals exactly which keywords and formatting choices are hurting your callback rate.',
    whatNext: 'Upload a job description (or use your target role) and Nova will score keyword match, formatting, skills alignment, and recruiter appeal.',
    cta: { label: 'Analyse ATS', href: '/ats' },
    tone: 'emerald',
  },
  no_interviews: {
    title: 'You have not practised yet — that changes today.',
    why: 'The delta between a resume that reads well and an interview that converts is muscle memory. Mock interviews cost nothing and compound fast.',
    whatNext: 'Nova picks a role-relevant panel of questions, scores your delivery, and shows exactly which answers to sharpen next.',
    cta: { label: 'Start mock interview', href: '/mock-interview' },
    tone: 'purple',
  },
  no_applications: {
    title: 'Log one application to start the loop.',
    why: 'Every offer starts as a logged application. Tracking builds momentum — you see the funnel, spot the leaks, and follow up before recruiters go cold.',
    whatNext: 'Add a job — Nova auto-links it to your resume + ATS run and reminds you to follow up at the right moment.',
    cta: { label: 'Add application', href: '/applications' },
    tone: 'cyan',
  },
  no_reports: {
    title: 'Your first report will live here.',
    why: 'Every ATS analysis, Studio session and interview review gets saved so you can compare across time. This is how you prove progress to yourself — and to recruiters when the moment comes.',
    whatNext: 'Run any Nova diagnostic — ATS, Studio, or an interview — and the report will appear here with full history.',
    cta: { label: 'Open Studio', href: '/studio' },
  },
  no_jobs: {
    title: 'Search once — Nova learns your taste.',
    why: 'Nova ranks every job against your resume, career profile, and target roles. The more you search and save, the sharper the match becomes.',
    whatNext: 'Try a search below. Save what interests you — Nova will surface similar roles proactively in your daily briefing.',
    cta: { label: 'Search jobs', href: '/jobs' },
    tone: 'cyan',
  },
  no_offers: {
    title: 'Your first offer will live here.',
    why: 'Once an application reaches the offer stage, log it here — Nova breaks down real compensation, scores how well it fits your goals, and preps your negotiation before you reply.',
    whatNext: 'Add an offer (or move an application to "Offer" in the Command Center) and Nova will analyse compensation, readiness, and negotiation angles automatically.',
    cta: { label: 'View applications', href: '/applications' },
    tone: 'gold',
  },
}
