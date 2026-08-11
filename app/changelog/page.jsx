import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { Package, Sparkles } from 'lucide-react'

export const metadata = { title: 'Changelog — Not Cooked Jobs', description: 'Every release, feature and fix that shipped to Not Cooked Jobs.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/changelog` } }

const RELEASES = [
  { version: '3.0.1-rc1.1', date: '2026-06-15', tag: 'Release Candidate', changes: [
    { type: 'fixed',   title: 'Timezone-aware greeting', body: 'Dashboard hero now says Good morning / afternoon / evening based on your browser\u2019s local time instead of the server\u2019s UTC clock.' },
    { type: 'changed', title: 'Simplified greeting periods', body: 'Three periods only: morning (05:00\u201312:00), afternoon (12:00\u201317:00), evening (all other hours). Proper capitalization enforced.' },
  ]},
  { version: '3.0.0-seo', date: '2026-06-15', tag: 'Public Beta', changes: [
    { type: 'added', title: 'Programmatic SEO framework', body: '5 dynamic categories (resume examples, interview questions, career roadmap, salary, company) with lazy AI generation and permanent caching.' },
    { type: 'added', title: 'sitemap.xml + robots.txt',   body: 'Dynamic sitemap enumerates 900+ URLs. Search engines can now index everything.' },
    { type: 'added', title: 'JSON-LD structured data',    body: 'Organization, Website, Article, FAQ, Breadcrumb and Occupation schemas on every SEO page.' },
    { type: 'added', title: 'Public product roadmap',     body: 'Live roadmap at /product-roadmap powered by admin CMS.' },
    { type: 'added', title: 'Trust pages',                body: 'Contact, Help, Privacy, Terms, Refund policy.' },
  ]},
  { version: '2.4.0-analytics', date: '2026-06-11', tag: 'Phase 1', changes: [
    { type: 'added', title: 'Notification system',    body: 'Real event-driven notifications for resume, ATS, interview and roadmap events.' },
    { type: 'added', title: 'Visitor analytics',      body: 'Server-side beacon + admin dashboard with pageviews, uniques, devices, browsers, referrers.' },
    { type: 'added', title: 'Analytics providers',    body: 'GA4, Microsoft Clarity, Sentry and Google Search Console wired via env vars.' },
    { type: 'added', title: '6 new job providers',    body: 'Remotive, The Muse, USAJobs, Jobicy, Reed, Jooble — via provider registry pattern.' },
    { type: 'added', title: 'Deep-link job search',   body: 'Continue on LinkedIn, Naukri, Indeed, Monster, Foundit, Glassdoor.' },
  ]},
  { version: '2.3.0-brand', date: '2026-06-08', tag: 'Rebrand', changes: [
    { type: 'changed', title: 'Brand hierarchy', body: 'Not Cooked Jobs (Company) · JobHunter AI (Engine) · Career OS (Product).' },
    { type: 'added',   title: 'Admin Ops Center', body: '11 admin pages: Overview, Errors, AI Usage, Feedback, Performance, Users, Payments, Providers, System, Logs, Settings.' },
  ]},
  { version: '2.2.0-career-os', date: '2026-06-01', tag: 'Career OS', changes: [
    { type: 'added', title: 'Semantic ATS Intelligence', body: 'Embedding-powered role equivalency + skill diff.' },
    { type: 'added', title: 'Interview Intelligence',    body: 'AI-generated behavioral + technical interview sessions with STAR evaluation.' },
    { type: 'added', title: 'Career Roadmap Engine',     body: 'Personalized progression roadmap based on your resume and target role.' },
    { type: 'added', title: 'AI Mission Control',        body: 'Daily career brief with matching jobs, skill gaps and interview tips.' },
  ]},
]

const TAG_COLORS = { added: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30', changed: 'text-purple-300 bg-purple-500/10 border-purple-500/30', fixed: 'text-sky-300 bg-sky-500/10 border-sky-500/30', removed: 'text-red-300 bg-red-500/10 border-red-500/30' }

export default function Page() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader /><OrganizationJsonLd />
      <main className="max-w-3xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Changelog', href: '/changelog' }]} />
        <div className="flex items-center gap-3 mb-3"><Package className="w-6 h-6 text-purple-400" /><h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Changelog</h1></div>
        <p className="text-muted-foreground">Every release since day one. In reverse chronological order.</p>
        <div className="mt-10 space-y-10">
          {RELEASES.map(r => (
            <section key={r.version}>
              <div className="flex items-center gap-3 mb-4 pb-3 border-b border-border/30">
                <div className="text-2xl font-semibold tracking-tight">v{r.version}</div>
                {r.tag && <span className="text-xs px-2.5 py-1 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30 inline-flex items-center gap-1.5"><Sparkles className="w-3 h-3" />{r.tag}</span>}
                <div className="text-xs text-muted-foreground ml-auto">{r.date}</div>
              </div>
              <div className="space-y-3">{r.changes.map((c, i) => (
                <div key={i} className="flex items-start gap-3">
                  <span className={`text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-md border shrink-0 mt-0.5 ${TAG_COLORS[c.type] || TAG_COLORS.added}`}>{c.type}</span>
                  <div><div className="font-medium text-sm">{c.title}</div><div className="text-sm text-muted-foreground">{c.body}</div></div>
                </div>
              ))}</div>
            </section>
          ))}
        </div>
      </main>
      <MarketingFooter />
    </div>
  )
}
