import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import Link from 'next/link'
import { CheckCircle2, AlertTriangle } from 'lucide-react'
import { getDb } from '@/repositories/mongo/mongo.client'
import { checkSite } from '@/lib/site-status'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

// Checked when the page is opened (and shared for 30 seconds, see lib/site-status.js), so this page cannot say "operational"
// while the database is down. It used to be fixed text.
export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'System Status',
  description: 'Whether the Not Cooked Jobs website and its database are answering right now, and how to reach us when something is wrong.',
  alternates: { canonical: '/status' },
  openGraph: { title: 'System Status · Not Cooked Jobs', description: 'Whether the website and its database are answering right now.', url: `${BASE}/status`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'System Status · Not Cooked Jobs', description: 'Whether the website and its database are answering right now.', images: ['/og-default.png'] },
  keywords: ['system status', 'notcookedjobs status'],
}

async function pingDatabase() {
  const db = await getDb()
  await db.command({ ping: 1 })
}

function Row({ name, note, ok }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <span className="text-[13px]">{name}<span className="block text-[11px] text-muted-foreground">{note}</span></span>
      {ok ? (
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.22em] text-emerald-300">
          <CheckCircle2 className="h-3 w-3" /> Answering
        </span>
      ) : (
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.22em] text-amber-300">
          <AlertTriangle className="h-3 w-3" /> Not answering
        </span>
      )}
    </div>
  )
}

export default async function Page() {
  const site = await checkSite({ ping: pingDatabase })
  const databaseOk = site.database === 'operational'
  const checkedAt = site.checked_at.slice(0, 16).replace('T', ' ') + ' UTC'
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Status', href: '/status' }]} />
      <MarketingPageShell eyebrow="System Status" title="System" emphasis="status." tone="gold"
        subtitle="A check made when you opened this page: is the website answering, and is its database?">
        <div className="not-prose glass rounded-3xl p-6">
          <div className="flex items-center gap-3">
            <span className="relative flex h-2 w-2">
              {databaseOk && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${databaseOk ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            </span>
            <span className="font-medium text-foreground/95">{databaseOk ? 'The website and its database are answering' : 'The website is answering, but its database is not'}</span>
            <span className="ml-auto text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Checked {checkedAt}</span>
          </div>
          {!databaseOk && (
            <p className="mt-3 text-[13px] text-muted-foreground">Sign-in, job search and your saved work may fail until the database is back. If you were in the middle of something, email <a href="mailto:support@notcookedjobs.com?subject=Site%20down">support@notcookedjobs.com</a> and tell us what you were doing.</p>
          )}
        </div>

        <div className="not-prose glass rounded-3xl p-6 mt-4">
          <div className="text-[10px] uppercase tracking-[0.32em] text-primary/80">Checked each time you open this page</div>
          <div className="mt-3 divide-y divide-white/[0.05]">
            <Row name="Website" note="This page was just served by it." ok />
            <Row name="Database" note="Answers a test request within two seconds." ok={databaseOk} />
          </div>
        </div>

        <h2>What is not checked here</h2>
        <p>We do not run a separate monitor for sign-in, the AI providers or the individual tools (resume, interview, job search and the rest). If one of them fails, the tool that uses it shows an error message on your screen. If something does not work, email <a href="mailto:support@notcookedjobs.com?subject=Something%20is%20not%20working">support@notcookedjobs.com</a>; the support hours are on <Link href="/contact">Contact</Link>.</p>

        <h2>Planned maintenance</h2>
        <p>If we plan work that takes the site offline, we will announce it on <Link href="/updates">/updates</Link> before it starts.</p>

        <h2>Past incidents</h2>
        <p>We do not keep a public incident history yet. If a problem affected you and you want to know what happened, email <a href="mailto:support@notcookedjobs.com?subject=Incident%20question">support@notcookedjobs.com</a>.</p>

        <h2>Roadmap progress</h2>
        <p>Track what’s shipping next at <Link href="/product-roadmap">/product-roadmap</Link>. Recently released: <Link href="/changelog">/changelog</Link>.</p>

        <h2>Subscribe to status updates</h2>
        <p>Email <a href="mailto:support@notcookedjobs.com?subject=Status%20Subscribe">support@notcookedjobs.com</a> to subscribe. Notifications only for major incidents.</p>
      </MarketingPageShell>
    </>
  )
}
