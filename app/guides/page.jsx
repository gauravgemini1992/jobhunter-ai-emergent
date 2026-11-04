import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { listAll, CATEGORIES } from '@/content/articles'
import Link from 'next/link'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Guides · Long-form career playbooks',
  description: 'Long-form playbooks on resume craft, ATS mastery, interview rehearsal, offer negotiation, and career transitions — by the team building the Career OS.',
  alternates: { canonical: '/guides' },
  openGraph: { title: 'Guides · Not Cooked Jobs', description: 'Long-form career playbooks.', url: `${BASE}/guides`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Guides · Not Cooked Jobs', description: 'Long-form career playbooks.', images: ['/og-default.png'] },
  keywords: ['career guides', 'resume playbook', 'interview playbook', 'ats guide', 'career transition'],
}

export default function Page() {
  // Guides = articles marked with resume, interview, or careers category. Same content model as blog, different lens.
  const guides = listAll().filter(a => ['resume','interview','careers'].includes(a.category))
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Guides', href: '/guides' }]} />
      <MarketingPageShell eyebrow="Guides" title="Long-form" emphasis="career playbooks." tone="gold"
        subtitle="Deep, actionable playbooks — written by the team building the Career OS.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {guides.map((a) => (
            <Link key={a.slug} href={`/blog/${a.slug}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">{CATEGORIES[a.category]?.label || a.category}</div>
              <div className="mt-2 font-display text-xl leading-tight">{a.title}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{a.description}</p>
              <div className="mt-4 text-[11px] uppercase tracking-[0.22em] text-primary">{a.readMinutes} min read</div>
            </Link>
          ))}
        </div>
      </MarketingPageShell>
    </>
  )
}
