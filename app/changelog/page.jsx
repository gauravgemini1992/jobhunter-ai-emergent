import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import Link from 'next/link'
import { Rocket, Wrench, Sparkles, ArrowRight } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Changelog · Recent releases',
  description: 'Recent releases, recently fixed bugs, and what\'s coming soon for the AI Career Operating System.',
  alternates: { canonical: '/changelog', types: { 'application/rss+xml': `${BASE}/feed.xml` } },
  openGraph: { title: 'Changelog · Not Cooked Jobs', description: 'Recent releases and coming-soon features.', url: `${BASE}/changelog`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Changelog · Not Cooked Jobs', description: 'Recent releases and coming-soon features.', images: ['/og-default.png'] },
  keywords: ['changelog', 'release notes', 'recent bug fixes', 'coming soon', 'notcookedjobs updates'],
}

const RELEASES = [
  { version: 'v4.1.0', date: '2026-08-14', title: 'Final Marketing Excellence Sprint', highlights: [
    'Global search across every marketing surface (/search)',
    'Referral experience with rewards and Founding Cohort leaderboard (/refer)',
    'Article reading experience: sticky TOC, progress bar, copy-link, print',
    'Launch Dashboard v2 with Overall Launch Readiness score',
    'Trust & social-proof placeholder components',
  ] },
  { version: 'v4.0.0', date: '2026-08-14', title: 'Marketing Content & Growth Engine', highlights: [
    'MDX-approach content registry powering /blog, /guides, /knowledge, /ai-resources',
    'Career Tools Hub (8 deterministic calculators)',
    '11 Use Case pages, 6 Success Blueprints, 5 factual Comparison pages',
    'Not Cooked Jobs Academy — 10 program landings',
    'Dynamic OG image renderer + RSS feed',
    'Analytics adapter shells for 8 providers (off by default)',
  ] },
  { version: 'v3.4.0', date: '2026-08-14', title: 'Brand + SEO Foundation', highlights: [
    '11 new brand pages: /mission, /vision, /how-it-works, /product-story, /brand, /press, /case-studies, /newsletter, /community, /partners, /ambassadors',
    'Sitemap expanded to 1,412 URLs',
    'JSON-LD (Organization, BreadcrumbList, FAQPage) everywhere',
  ] },
  { version: 'v3.1.9', date: '2026-08-14', title: 'Final Product Release Candidate', highlights: [
    'Backend architecture frozen',
    'All 42 backend tests green',
    'Cinematic 10-scene interactive homepage',
    'Beta Demo Mode + Boot Sequence onboarding',
    'Career Health System unified scoring UI',
    'Executive AI Daily Briefing + Spotlight Search + Beta Ops Dashboard',
  ] },
]

const RECENT_FIXES = [
  '/roadmap route collision with dashboard private view resolved',
  'Server/Client boundary bug in `not-found.jsx` fixed (`use client` moved to line 1)',
  'Dynamic OG image endpoint gradient fix (Satori-compatible background)',
  'InteractiveCalculator RSC boundary fix: config now passes formulaKey (string) instead of formula (function)',
]

const COMING_SOON = [
  { title: 'Long-term career coaching agent', status: 'Q2–Q3 post-Beta' },
  { title: 'Recruiter marketplace (opt-in)', status: 'Q3 post-Beta' },
  { title: 'Team plans + Enterprise (SSO)',  status: 'Q3–Q4 post-Beta' },
  { title: 'Public API + integrations',       status: 'Q4 post-Beta' },
]

export default function ChangelogPage() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Changelog', href: '/changelog' }]} />
      <MarketingPageShell eyebrow="Changelog" title="What shipped." emphasis="What\u2019s next." tone="gold"
        subtitle="Every material release is recorded here. Recently fixed bugs surface at the bottom. What\u2019s coming next lives on the public roadmap.">
        <div className="not-prose space-y-6 mt-4">
          {RELEASES.map((r) => (
            <div key={r.version} className="glass rounded-3xl p-6">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="grid h-9 w-9 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><Rocket className="h-4 w-4 text-primary" /></div>
                <div>
                  <div className="font-display text-xl leading-tight">{r.title}</div>
                  <div className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">{r.version} · {r.date}</div>
                </div>
              </div>
              <ul className="mt-4 space-y-1.5 text-[13.5px] text-foreground/85 list-disc pl-5">
                {r.highlights.map((h) => (<li key={h}>{h}</li>))}
              </ul>
            </div>
          ))}
        </div>

        <h2>Recently fixed</h2>
        <div className="not-prose glass rounded-3xl p-6 mt-2">
          <div className="flex items-center gap-2"><Wrench className="h-4 w-4 text-primary" /><span className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Last 7 days</span></div>
          <ul className="mt-3 space-y-1.5 text-[13px] text-foreground/85 list-disc pl-5">
            {RECENT_FIXES.map((f) => (<li key={f}>{f}</li>))}
          </ul>
        </div>

        <h2>Coming soon</h2>
        <div className="not-prose grid gap-3 md:grid-cols-2 mt-2">
          {COMING_SOON.map((c) => (
            <div key={c.title} className="glass rounded-2xl p-5">
              <div className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-primary" /><span className="text-[10px] uppercase tracking-[0.28em] text-primary/80">{c.status}</span></div>
              <div className="mt-2 font-display text-lg leading-tight">{c.title}</div>
            </div>
          ))}
        </div>

        <h2>Follow along</h2>
        <p><Link href="/product-roadmap">Public roadmap</Link> · <Link href="/updates">Updates</Link> · <Link href="/newsletter">The Career Signal</Link> · <Link href={`${BASE}/feed.xml`}>RSS</Link>.</p>

        <div className="not-prose mt-6"><Link href="/product-roadmap" className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] rounded-full border border-primary/40 bg-primary/10 text-primary px-4 py-2">See the roadmap <ArrowRight className="h-3 w-3" /></Link></div>
      </MarketingPageShell>
    </>
  )
}
