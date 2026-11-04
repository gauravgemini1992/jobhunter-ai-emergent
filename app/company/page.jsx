import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { COMPANIES } from '@/services/seo/taxonomy'
import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { robotsForGroupIndex } from '@/lib/seo-policy'

// Drawn on every request: whether search engines may list this group is a setting on the web service (lib/seo-policy.js), not a build-time choice.
export const dynamic = 'force-dynamic'

// Rounded DOWN to the nearest 10 so the headline count is always true even as
// the registry grows or shrinks -- prevents the metadata/body-copy drift this
// page previously had ("200+" in metadata vs. a stale "90+" in the body while
// the real registry held 98, then 266, entries). Never round up.
const COMPANY_COUNT_FLOOR = Math.floor(COMPANIES.length / 10) * 10

export function generateMetadata() {
  return { title: `${COMPANY_COUNT_FLOOR}+ Company Career Guides`, description: 'Deep career guides for Google, Microsoft, Amazon, Meta, Adobe, Salesforce, Accenture, Deloitte, TCS, Infosys, Wipro and more.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/company` }, robots: robotsForGroupIndex('company') }
}

export default function Index() {
  const byIndustry = {}
  for (const c of COMPANIES) { (byIndustry[c.industry] = byIndustry[c.industry] || []).push(c) }
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      <main className="max-w-6xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Companies', href: '/company' }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Company Career Guides</h1>
        <p className="text-muted-foreground mt-3 max-w-2xl">Hiring trends, interview process, salaries, resume tips and popular roles for {COMPANY_COUNT_FLOOR}+ top companies globally.</p>
        {Object.entries(byIndustry).map(([industry, list]) => (
          <section key={industry} className="mt-8">
            <h2 className="text-lg font-semibold mb-3">{industry}</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {list.map(co => (
                <Link key={co.slug} href={`/company/${co.slug}`} className="group p-4 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 hover:bg-purple-500/5 transition flex items-center gap-3">
                  {co.logo && <img src={co.logo} alt={`${co.name} logo`} width={32} height={32} loading="lazy" className="w-8 h-8 rounded-lg bg-white/5 object-contain" />}
                  <div className="min-w-0 flex-1"><div className="text-sm font-medium truncate group-hover:text-purple-300">{co.name}</div><div className="text-[10px] text-muted-foreground truncate">{co.hq}</div></div>
                  <ArrowRight className="w-3.5 h-3.5 text-muted-foreground group-hover:text-purple-400" />
                </Link>
              ))}
            </div>
          </section>
        ))}
      </main>
      <MarketingFooter />
    </div>
  )
}
