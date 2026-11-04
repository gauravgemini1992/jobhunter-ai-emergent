import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { COMPARISONS } from '@/content/comparisons'
import { Scale, ArrowRight } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: { absolute: 'Not Cooked Jobs vs. Everyone Else · Honest Comparisons' },
  description: 'Honest, factual comparisons between Not Cooked Jobs and other career tools — LinkedIn, Indeed, Naukri, Resume.io, Kickresume. Complements, not enemies.',
  alternates: { canonical: '/vs' },
  openGraph: { title: 'Comparisons · Not Cooked Jobs', description: 'Honest side-by-sides.', url: `${BASE}/vs`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Comparisons · Not Cooked Jobs', description: 'Honest side-by-sides.', images: ['/og-default.png'] },
  keywords: ['notcookedjobs vs linkedin', 'notcookedjobs vs indeed', 'career os comparison', 'ai resume comparison'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Comparisons', href: '/vs' }]} />
      <MarketingPageShell eyebrow="Comparisons" title="Honest" emphasis="side-by-sides." tone="gold"
        subtitle="We won’t trash-talk the tools you already know. Here’s what Not Cooked Jobs does differently, factually.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {COMPARISONS.map((c) => (
            <Link key={c.slug} href={`/vs/${c.slug}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10"><Scale className="h-5 w-5 text-primary" /></div>
              <div className="mt-5 font-display text-xl leading-tight">Not Cooked Jobs vs. {c.them}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{c.summary}</p>
              <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Read <ArrowRight className="h-3 w-3" /></div>
            </Link>
          ))}
        </div>
      </MarketingPageShell>
    </>
  )
}
