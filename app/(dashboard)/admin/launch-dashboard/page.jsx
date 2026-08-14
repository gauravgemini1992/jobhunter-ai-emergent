'use client'
// Admin — Marketing Launch Dashboard. Read-only surface that aggregates marketing readiness.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { GlassCard } from '@/components/ds'
import { BookOpen, Calculator, Users, Trophy, Scale, GraduationCap, LineChart, Sparkles, Mail, Rocket } from 'lucide-react'

const COUNTERS = [
  { label: 'Blog articles',        source: '/api/marketing/counts?kind=articles' },
  { label: 'Career tools',         source: '/api/marketing/counts?kind=tools' },
  { label: 'Use case pages',       source: '/api/marketing/counts?kind=audiences' },
  { label: 'Success blueprints',   source: '/api/marketing/counts?kind=blueprints' },
  { label: 'Comparison pages',     source: '/api/marketing/counts?kind=comparisons' },
  { label: 'Academy programs',     source: '/api/marketing/counts?kind=courses' },
  { label: 'Waitlist signups',     source: '/api/admin/beta/waitlist/summary' },
]

export default function LaunchDashboardPage() {
  const [counts, setCounts] = useState({})
  useEffect(() => {
    (async () => {
      const next = {}
      for (const c of COUNTERS) { try { const r = await fetch(c.source); if (r.ok) next[c.label] = (await r.json()).count ?? '—' } catch (_) {} }
      setCounts(next)
    })()
  }, [])

  const CHECKLIST = [
    { text: 'Wave 1 — Brand + SEO foundation shipped',  done: true },
    { text: 'Wave 2 — Content & Growth Engine shipped',  done: true },
    { text: 'Sitemap includes all marketing routes',      done: true },
    { text: 'Dynamic OG image renderer live',             done: true },
    { text: 'RSS feed live',                              done: true },
    { text: 'Career Tools Hub live',                      done: true },
    { text: 'Blueprints + Use Cases + Comparisons live',  done: true },
    { text: 'Academy landings live',                      done: true },
    { text: 'Newsletter subscribe wired',                 done: true },
    { text: 'Analytics providers enabled',                done: false, note: 'Set env vars to enable' },
    { text: 'Founder photography captured',               done: false, note: 'Book shoot' },
    { text: 'Product Hunt kit final review',              done: false, note: 'See /marketing/launch-kit/' },
  ]

  const ASSETS = [
    { icon: BookOpen,    label: 'Blog',           href: '/blog' },
    { icon: Calculator,  label: 'Career Tools',   href: '/tools' },
    { icon: Users,       label: 'Use Cases',      href: '/for' },
    { icon: Trophy,      label: 'Blueprints',     href: '/blueprints' },
    { icon: Scale,       label: 'Comparisons',    href: '/vs' },
    { icon: GraduationCap, label: 'Academy',      href: '/academy' },
    { icon: Sparkles,    label: 'AI Resources',   href: '/ai-resources' },
    { icon: Mail,        label: 'Newsletter',     href: '/newsletter' },
  ]

  return (
    <div className="px-6 py-6">
      <div className="flex items-center gap-3 mb-6">
        <Rocket className="h-5 w-5 text-primary" />
        <div>
          <div className="font-display text-2xl">Launch Dashboard</div>
          <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Marketing readiness · live counts</div>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {COUNTERS.map(c => (
          <GlassCard key={c.label} className="p-5">
            <div className="text-[10px] uppercase tracking-[0.28em] text-muted-foreground">{c.label}</div>
            <div className="mt-2 font-display text-3xl text-gold-gradient">{counts[c.label] ?? '…'}</div>
          </GlassCard>
        ))}
      </div>
      <div className="mt-8 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <GlassCard className="p-6">
          <div className="text-[10px] uppercase tracking-[0.28em] text-primary">Launch checklist</div>
          <ul className="mt-4 space-y-2 text-[13px]">
            {CHECKLIST.map((it) => (
              <li key={it.text} className="flex items-start gap-2">
                <span className={`mt-0.5 h-4 w-4 rounded-full ${it.done ? 'bg-primary/50 border-primary/70' : 'border border-white/20 bg-white/[0.03]'}`}></span>
                <div><span className={it.done ? 'text-foreground/90' : 'text-muted-foreground'}>{it.text}</span>{it.note && <span className="text-muted-foreground/70"> — {it.note}</span>}</div>
              </li>
            ))}
          </ul>
        </GlassCard>
        <GlassCard className="p-6">
          <div className="text-[10px] uppercase tracking-[0.28em] text-primary">Marketing surfaces</div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {ASSETS.map((a) => (
              <Link key={a.href} href={a.href} className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-3 hover:border-primary/40 transition">
                <div className="grid h-9 w-9 place-items-center rounded-xl border border-primary/25 bg-primary/10"><a.icon className="h-4 w-4 text-primary" /></div>
                <div className="text-[12px] font-medium">{a.label}</div>
              </Link>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>
  )
}
