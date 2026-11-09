import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { listTools } from '@/content/tools'
import { Calculator, ArrowRight } from 'lucide-react'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Career Tools Hub · Free calculators',
  description: 'Free calculators and career tools by Not Cooked Jobs — ATS score, resume ROI, career health, salary growth, interview readiness, promotion readiness, skill gap, LinkedIn profile score.',
  alternates: { canonical: '/tools' },
  openGraph: { title: 'Career Tools Hub · Not Cooked Jobs', description: 'Eight free calculators for your career, each with a formula you can read.', url: `${BASE}/tools`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Career Tools Hub · Not Cooked Jobs', images: ['/og-default.png'] },
  keywords: ['career tools', 'ats score', 'resume calculator', 'salary calculator', 'interview readiness', 'promotion readiness', 'linkedin score'],
}

export default function ToolsHubPage() {
  const tools = listTools()
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Tools', href: '/tools' }]} />
      <MarketingPageShell eyebrow="Career Tools Hub" title="Eight tools." emphasis="One growth engine." tone="gold"
        subtitle="Free and explainable. Every tool uses a simple points formula and shows how each answer moves the result.">
        <div className="not-prose grid gap-4 md:grid-cols-2 mt-4">
          {tools.map((t) => (
            <Link key={t.slug} href={`/tools/${t.slug}`} className="group glass rounded-3xl p-6 hover:border-primary/40 transition">
              <div className="grid h-11 w-11 place-items-center rounded-2xl border border-primary/25 bg-primary/10">
                <Calculator className="h-5 w-5 text-primary" />
              </div>
              <div className="mt-5 flex items-center gap-2 text-[10px] uppercase tracking-[0.28em] text-primary/80">{t.category}</div>
              <div className="mt-2 font-display text-xl leading-tight">{t.title}</div>
              <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{t.tagline}</p>
              <div className="mt-4 inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.22em] text-primary group-hover:opacity-80">Open <ArrowRight className="h-3 w-3" /></div>
            </Link>
          ))}
        </div>
      </MarketingPageShell>
    </>
  )
}
