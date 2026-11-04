import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { AUDIENCES } from '@/content/audiences'
import { Users, ArrowRight } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'For Every Career Path',
  description: 'The AI Career OS, tuned for every path — students, engineers, PMs, sales, marketing, career switchers, remote professionals, returning professionals, and more.',
  alternates: { canonical: '/for' },
  openGraph: { title: 'Use Cases · Not Cooked Jobs', description: 'The Career OS — tuned for your path.', url: `${BASE}/for`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Use Cases · Not Cooked Jobs', description: 'The Career OS — tuned for your path.', images: ['/og-default.png'] },
  keywords: ['career use cases', 'career os for students', 'career os for engineers', 'career os for pms'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'For every path', href: '/for' }]} />
      <MarketingPageShell eyebrow="Use Cases" title="Every career." emphasis="One OS." tone="gold"
        subtitle="The Career OS adapts to your path — the engines are the same, the tuning is different.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {AUDIENCES.map((a) => (
            <Link key={a.slug} href={`/for/${a.slug}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                <Users className="h-5 w-5 text-primary" />
              </div>
              <div className="mt-5 font-display text-xl leading-tight">{a.title}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{a.lead}</p>
              <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Explore <ArrowRight className="h-3 w-3" /></div>
            </Link>
          ))}
        </div>
      </MarketingPageShell>
    </>
  )
}
