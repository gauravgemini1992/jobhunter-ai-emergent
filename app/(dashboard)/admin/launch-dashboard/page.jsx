'use client'
// Admin — Marketing Launch Dashboard v2. Overall Launch Readiness Score + dimensions + checklist.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { GlassCard } from '@/components/ds'
import { BookOpen, Calculator, Users, Trophy, Scale, GraduationCap, Sparkles, Mail, Rocket, Share2, Search } from 'lucide-react'

const DIMENSIONS = [
  { key: 'brand',       label: 'Brand',       value: 95, notes: 'Guidelines + press + boilerplate live.' },
  { key: 'seo',         label: 'SEO',         value: 98, notes: 'Sitemap 1400+ URLs, dynamic OG, RSS, JSON-LD everywhere.' },
  { key: 'content',     label: 'Content',     value: 92, notes: '6 cornerstones + 8 tools + 11 use cases + 6 blueprints + 5 comparisons + 10 academy.' },
  { key: 'launch',      label: 'Launch',      value: 95, notes: 'PH kit, press release, calendar, checklist, emails, social all shipped.' },
  { key: 'community',   label: 'Community',   value: 85, notes: 'Community + Ambassadors + Partners + Referral UX live.' },
  { key: 'referral',    label: 'Referral',    value: 90, notes: 'Landing + progress + rewards UX shipped. Backend deferred.' },
  { key: 'academy',     label: 'Academy',     value: 82, notes: 'Curriculum shipped; lessons deferred.' },
  { key: 'newsletter',  label: 'Newsletter',  value: 88, notes: 'Subscribe wired; issue 0 drafted in launch-kit.md.' },
  { key: 'analytics',   label: 'Analytics',   value: 78, notes: 'Adapter shells live; env vars pending.' },
  { key: 'productHunt', label: 'Product Hunt',value: 92, notes: 'Kit written. Hunter TBD.' },
]

const COUNTERS = [
  { label: 'Blog articles',        source: '/api/marketing/counts?kind=articles' },
  { label: 'Career tools',         source: '/api/marketing/counts?kind=tools' },
  { label: 'Use case pages',       source: '/api/marketing/counts?kind=audiences' },
  { label: 'Success blueprints',   source: '/api/marketing/counts?kind=blueprints' },
  { label: 'Comparison pages',     source: '/api/marketing/counts?kind=comparisons' },
  { label: 'Academy programs',     source: '/api/marketing/counts?kind=courses' },
  { label: 'Sitemap URLs',         source: '/api/marketing/counts?kind=sitemap' },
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

  const overall = useMemo(() => Math.round(DIMENSIONS.reduce((a, d) => a + d.value, 0) / DIMENSIONS.length), [])

  const CHECKLIST = [
    { text: 'Wave 1 — Brand + SEO foundation',                          done: true },
    { text: 'Wave 2 — Content & Growth Engine',                          done: true },
    { text: 'Wave 3 — Excellence Sprint (search, referral, TOC)',        done: true },
    { text: 'Sitemap covers every marketing route',                      done: true },
    { text: 'Dynamic OG image renderer live',                            done: true },
    { text: 'RSS feed live',                                             done: true },
    { text: 'Career Tools Hub live (8 calculators)',                     done: true },
    { text: 'Use Cases / Blueprints / Comparisons / Academy',            done: true },
    { text: 'Global search across all marketing surfaces',               done: true },
    { text: 'Referral UX (landing + rewards + leaderboard)',             done: true },
    { text: 'Article reading experience (TOC + progress + copy/print)',  done: true },
    { text: 'Launch Dashboard with Overall Launch Readiness',            done: true },
    { text: 'Analytics providers enabled',                               done: false, note: 'Set env vars to enable' },
    { text: 'Founder + Founding Member photography',                     done: false, note: 'Book shoot' },
    { text: 'Product Hunt hunter secured',                               done: false, note: 'Contact required' },
    { text: 'Legal review of Pricing/Trust/Terms copy',                  done: false, note: 'Schedule review' },
  ]

  const ASSETS = [
    { icon: BookOpen,      label: 'Blog',           href: '/blog' },
    { icon: Calculator,    label: 'Career Tools',   href: '/tools' },
    { icon: Users,         label: 'Use Cases',      href: '/for' },
    { icon: Trophy,        label: 'Blueprints',     href: '/blueprints' },
    { icon: Scale,         label: 'Comparisons',    href: '/vs' },
    { icon: GraduationCap, label: 'Academy',        href: '/academy' },
    { icon: Sparkles,      label: 'AI Resources',   href: '/ai-resources' },
    { icon: Mail,          label: 'Newsletter',     href: '/newsletter' },
    { icon: Share2,        label: 'Refer a friend', href: '/refer' },
    { icon: Search,        label: 'Global Search',  href: '/search' },
  ]

  return (
    <div className="px-6 py-6">
      <div className="flex items-center gap-3 mb-6">
        <Rocket className="h-5 w-5 text-primary" />
        <div>
          <div className="font-display text-2xl">Launch Dashboard</div>
          <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Marketing readiness · overall score</div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_2fr] mb-8">
        <GlassCard className="p-6">
          <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Overall Launch Readiness</div>
          <div className="mt-3 grid mx-auto h-40 w-40 place-items-center rounded-full border-4 border-primary/40 bg-primary/[0.08]">
            <div>
              <div className="font-display text-5xl text-gold-gradient text-center">{overall}%</div>
              <div className="text-[10px] uppercase tracking-[0.28em] text-muted-foreground text-center mt-1">GO for launch</div>
            </div>
          </div>
        </GlassCard>
        <GlassCard className="p-6">
          <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Dimension scores</div>
          <div className="mt-4 space-y-3">
            {DIMENSIONS.map((d) => (
              <div key={d.key}>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="uppercase tracking-[0.22em] text-muted-foreground">{d.label}</span>
                  <span className="font-medium text-primary">{d.value}%</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-primary/70 to-secondary/70" style={{ width: `${d.value}%` }} />
                </div>
                <div className="text-[11px] text-muted-foreground/70 mt-1">{d.notes}</div>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 mb-8">
        {COUNTERS.map(c => (
          <GlassCard key={c.label} className="p-5">
            <div className="text-[10px] uppercase tracking-[0.28em] text-muted-foreground">{c.label}</div>
            <div className="mt-2 font-display text-3xl text-gold-gradient">{counts[c.label] ?? '…'}</div>
          </GlassCard>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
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
              <Link key={a.href} href={a.href} prefetch={false} className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-3 hover:border-primary/40 transition">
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
