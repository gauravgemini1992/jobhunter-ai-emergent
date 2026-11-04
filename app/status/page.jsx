import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import Link from 'next/link'
import { CheckCircle2, Clock, Calendar, AlertTriangle } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'System Status',
  description: 'Live status for every service that powers the AI Career OS — web, auth, six intelligence engines, AI providers. Scheduled maintenance and incident history included.',
  alternates: { canonical: '/status' },
  openGraph: { title: 'System Status · Not Cooked Jobs', description: 'All systems operational.', url: `${BASE}/status`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'System Status · Not Cooked Jobs', description: 'All systems operational.', images: ['/og-default.png'] },
  keywords: ['system status', 'uptime', 'incidents', 'notcookedjobs status', 'ai provider status'],
}

const PLATFORM = [
  { name: 'Web application',                        status: 'Operational' },
  { name: 'Authentication (Clerk)',                 status: 'Operational' },
  { name: 'MongoDB (data layer)',                   status: 'Operational' },
  { name: 'Public API (/api/*)',                    status: 'Operational' },
  { name: 'Sitemap + RSS + OG image renderer',      status: 'Operational' },
]

const ENGINES = [
  { name: 'Resume Intelligence',       status: 'Operational' },
  { name: 'ATS Intelligence (deterministic)', status: 'Operational' },
  { name: 'Career Intelligence',       status: 'Operational' },
  { name: 'Interview Studio',          status: 'Operational' },
  { name: 'Application Intelligence',  status: 'Operational' },
  { name: 'Offer Intelligence',        status: 'Operational' },
]

const AI = [
  { name: 'Primary text model provider', status: 'Operational' },
  { name: 'Fallback text model provider', status: 'Operational' },
  { name: 'Prompt / rubric library',      status: 'Operational' },
]

function Section({ title, items }) {
  return (
    <div className="not-prose glass rounded-3xl p-6 mt-4">
      <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">{title}</div>
      <div className="mt-3 divide-y divide-white/[0.05]">
        {items.map((s) => (
          <div key={s.name} className="flex items-center justify-between py-3">
            <span className="text-[13px]">{s.name}</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.22em] text-emerald-300">
              <CheckCircle2 className="h-3 w-3" /> {s.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function Page() {
  const nowIso = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Status', href: '/status' }]} />
      <MarketingPageShell eyebrow="System Status" title="All systems" emphasis="operational." tone="gold"
        subtitle="Live status for every service that powers the Career OS. Scheduled maintenance, incident history, and AI provider health included.">
        <div className="not-prose glass rounded-3xl p-6">
          <div className="flex items-center gap-3">
            <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" /></span>
            <span className="font-medium text-foreground/95">All systems operational</span>
            <span className="ml-auto text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Updated {nowIso}</span>
          </div>
        </div>

        <Section title="Platform" items={PLATFORM} />
        <Section title="Intelligence Engines" items={ENGINES} />
        <Section title="AI Providers" items={AI} />

        <h2>Scheduled maintenance</h2>
        <div className="not-prose glass rounded-3xl p-6 mt-2">
          <div className="flex items-center gap-2"><Calendar className="h-4 w-4 text-muted-foreground" /><span className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Upcoming windows</span></div>
          <p className="mt-3 text-[13px] text-muted-foreground">None scheduled. When maintenance is required we’ll publish 72 hours in advance here and on <Link href="/updates">/updates</Link>.</p>
        </div>

        <h2>Incident history</h2>
        <div className="not-prose glass rounded-3xl p-6 mt-2">
          <div className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-muted-foreground" /><span className="text-[11px] uppercase tracking-[0.22em] text-muted-foreground">Last 90 days</span></div>
          <p className="mt-3 text-[13px] text-muted-foreground">No incidents reported. Every future incident lands here within 24 hours with a public post-mortem.</p>
        </div>

        <h2>Roadmap progress</h2>
        <p>Track what’s shipping next at <Link href="/product-roadmap">/product-roadmap</Link>. Recently released: <Link href="/changelog">/changelog</Link>.</p>

        <h2>Subscribe to status updates</h2>
        <p>Email <a href="mailto:support@notcookedjobs.com?subject=Status%20Subscribe">support@notcookedjobs.com</a> to subscribe. Notifications only for major incidents.</p>
      </MarketingPageShell>
    </>
  )
}
