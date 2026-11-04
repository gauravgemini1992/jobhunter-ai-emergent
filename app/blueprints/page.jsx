import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { BLUEPRINTS } from '@/content/blueprints'
import { Trophy, ArrowRight } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Success Blueprints',
  description: 'Aspirational, step-by-step blueprints for career transformations — land your first job, earn your first promotion, become an AI engineer, move into leadership.',
  alternates: { canonical: '/blueprints' },
  openGraph: { title: 'Success Blueprints · Not Cooked Jobs', description: 'Transformation, not job hunting.', url: `${BASE}/blueprints`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Success Blueprints · Not Cooked Jobs', description: 'Transformation, not job hunting.', images: ['/og-default.png'] },
  keywords: ['career blueprint', 'success blueprint', 'career transformation', 'promotion playbook'],
}

export default function Page() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Blueprints', href: '/blueprints' }]} />
      <MarketingPageShell eyebrow="Success Blueprints" title="Transformation." emphasis="Not just a job." tone="purple"
        subtitle="A blueprint is a specific transformation — mapped step-by-step, powered by the Career OS.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {BLUEPRINTS.map((b) => (
            <Link key={b.slug} href={`/blueprints/${b.slug}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                <Trophy className="h-5 w-5 text-primary" />
              </div>
              <div className="mt-5 font-display text-xl leading-tight">{b.title}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{b.promise}</p>
              <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Open <ArrowRight className="h-3 w-3" /></div>
            </Link>
          ))}
        </div>
      </MarketingPageShell>
    </>
  )
}
