import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { ROLES, COUNTRIES, slugify } from '@/services/seo/taxonomy'
import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { robotsForGroupIndex } from '@/lib/seo-policy'

// Drawn on every request: whether search engines may list this group is a setting on the web service (lib/seo-policy.js), not a build-time choice.
export const dynamic = 'force-dynamic'

export function generateMetadata() {
  return { title: 'Salary Guides by Role and Country (2026)', description: 'Detailed salary ranges by role and country for 2026 with company tier breakdown and negotiation tips.', alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/salary` }, robots: robotsForGroupIndex('salary') }
}

export default function Index() {
  const popular = ROLES.slice(0, 24)
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      <main className="max-w-6xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Salary Guides', href: '/salary' }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Salary Guides</h1>
        <p className="text-muted-foreground mt-3 max-w-2xl">Latest 2026 salary ranges across 8 countries. Pick a popular role, or explore the full library.</p>
        <div className="space-y-8 mt-8">
          {popular.map(role => (
            <div key={role}>
              <h2 className="text-lg font-semibold mb-2">{role}</h2>
              <div className="flex flex-wrap gap-2">{COUNTRIES.map(c => (
                <Link key={c.code} href={`/salary/${slugify(role)}-${c.code}`} className="text-xs px-3 py-1.5 rounded-xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 hover:bg-purple-500/5 transition inline-flex items-center gap-1">
                  {c.label} <ArrowRight className="w-3 h-3" />
                </Link>
              ))}</div>
            </div>
          ))}
        </div>
      </main>
      <MarketingFooter />
    </div>
  )
}
