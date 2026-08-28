'use client'
// v4.1 Phase 7 — Trust & Transparency — Recommendation Source Badge.
//
// Every Nova recommendation should tell the user WHY — which data source
// backed the suggestion. This badge is threaded from the recommendation.engine
// through RecommendationCard onto every rendered recommendation.
//
// Source taxonomy:
//   resume    — based on the user's resume
//   ats       — based on an ATS analysis result
//   interview — based on interview session history
//   jd        — based on a submitted job description
//   career    — based on the composite Career Readiness signal
//   activity  — based on application / login activity
//   skills    — based on skill-gap analysis
//   profile   — based on the user's Career Profile / preferences

import { FileText, Shield, Mic, ClipboardList, Rocket, Activity, GraduationCap, User, HelpCircle } from 'lucide-react'

const META = {
  resume:    { label: 'your resume',           icon: FileText,       tone: 'border-primary/25 bg-primary/10 text-primary' },
  ats:       { label: 'your ATS analysis',     icon: Shield,         tone: 'border-emerald-300/25 bg-emerald-400/10 text-emerald-300' },
  interview: { label: 'your interview history', icon: Mic,           tone: 'border-secondary/25 bg-secondary/10 text-secondary' },
  jd:        { label: 'the job description',   icon: ClipboardList,  tone: 'border-cyan-300/25 bg-cyan-400/10 text-cyan-300' },
  career:    { label: 'career readiness',      icon: Rocket,         tone: 'border-primary/25 bg-primary/10 text-primary' },
  activity:  { label: 'your recent activity',  icon: Activity,       tone: 'border-white/[0.12] bg-white/[0.03] text-foreground/85' },
  skills:    { label: 'skill-gap analysis',    icon: GraduationCap,  tone: 'border-secondary/25 bg-secondary/10 text-secondary' },
  profile:   { label: 'your Career Profile',   icon: User,           tone: 'border-white/[0.12] bg-white/[0.03] text-foreground/85' },
}

export function RecommendationSource({ sources = [], className = '' }) {
  const list = Array.isArray(sources) ? sources.filter(Boolean).slice(0, 3) : []
  if (!list.length) return null
  return (
    <div className={`flex items-center gap-1.5 flex-wrap ${className}`}>
      <span className="text-[9px] uppercase tracking-[0.22em] text-muted-foreground/80">Based on</span>
      {list.map((src, i) => {
        const m = META[src] || { label: src, icon: HelpCircle, tone: 'border-white/[0.12] bg-white/[0.03] text-foreground/85' }
        const Icon = m.icon
        return (
          <span
            key={i}
            className={`inline-flex items-center gap-1 text-[9.5px] uppercase tracking-[0.18em] rounded-full border px-2 py-0.5 ${m.tone}`}
            title={`Recommendation grounded in ${m.label}`}
          >
            <Icon className="w-2.5 h-2.5" /> {m.label}
          </span>
        )
      })}
    </div>
  )
}

export const RECOMMENDATION_SOURCE_LABELS = Object.fromEntries(Object.entries(META).map(([k, v]) => [k, v.label]))
