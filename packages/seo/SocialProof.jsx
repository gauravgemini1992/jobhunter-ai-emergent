// v4.1.0 — Trust & social-proof placeholders. Grow gracefully as the platform ships real proof.
'use client'
import { Building2, Award, Quote, Users, TrendingUp, Trophy } from 'lucide-react'

export function TrustLogoStrip({ logos, label = 'Trusted by teams at' }) {
  if (!logos?.length) {
    return (
      <div className="not-prose glass rounded-3xl p-6 mt-8">
        <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">{label}</div>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-[13px] text-muted-foreground">
          <Building2 className="h-4 w-4" />
          <span>The logos of our early members will appear here at public launch.</span>
        </div>
      </div>
    )
  }
  return (
    <div className="not-prose grid grid-cols-2 md:grid-cols-5 gap-6 items-center opacity-90">
      {logos.map((l) => (<div key={l.name} className="flex items-center justify-center">{l.mark || <span className="font-display text-lg text-muted-foreground">{l.name}</span>}</div>))}
    </div>
  )
}

export function TestimonialPlaceholder({ quote, name, role, verified = false }) {
  return (
    <div className="not-prose glass rounded-3xl p-6">
      <Quote className="h-5 w-5 text-primary" />
      <p className="mt-3 font-display text-xl leading-tight italic">“{quote || 'Early Member testimonials arrive at public launch.'}”</p>
      <div className="mt-4 flex items-center gap-3">
        <div className="h-10 w-10 rounded-full bg-gradient-to-br from-primary/40 to-secondary/40" aria-hidden />
        <div>
          <div className="text-[13px] font-medium">{name || 'Early Member'}</div>
          <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">{role || 'Early cohort'}</div>
        </div>
        {verified && (<span className="ml-auto text-[10px] uppercase tracking-[0.28em] text-primary">Verified</span>)}
      </div>
    </div>
  )
}

export function SocialProofStats({ items = [] }) {
  const DEFAULT = [
    { icon: Users,       label: 'Early Members',               value: 'Open',      hint: 'Early users shaping the roadmap.' },
    { icon: TrendingUp,  label: 'ATS score lift',              value: 'Soon',      hint: 'Shown once we have measured results.' },
    { icon: Trophy,      label: 'Interview readiness lift',    value: '↑',         hint: 'Rehearsal loops.' },
    { icon: Award,       label: 'Awards & press',              value: 'Coming',    hint: 'Placeholder until real.' },
  ]
  const list = items.length ? items : DEFAULT
  return (
    <div className="not-prose grid gap-4 md:grid-cols-4 mt-8">
      {list.map((s) => (
        <div key={s.label} className="glass rounded-3xl p-5">
          <div className="grid h-9 w-9 place-items-center rounded-xl border border-primary/25 bg-primary/10"><s.icon className="h-4 w-4 text-primary" /></div>
          <div className="mt-4 text-[10px] uppercase tracking-[0.28em] text-primary/80">{s.label}</div>
          <div className="mt-1 font-display text-2xl">{s.value}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">{s.hint}</div>
        </div>
      ))}
    </div>
  )
}
