import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { ROLES, slugify } from '@/services/seo/taxonomy'
import { Breadcrumbs } from '@/packages/seo/Breadcrumbs'
import { OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { robotsForGroupIndex } from '@/lib/seo-policy'

// Drawn on every request: whether search engines may list this group is a setting on the web service (lib/seo-policy.js), not a build-time choice.
export const dynamic = 'force-dynamic'

export function generateMetadata() {
  return {
    title: 'Interview Questions for 100+ Roles',
    description: 'Behavioral, technical and case interview questions with sample STAR answers. Curated for Product, Engineering, Data, Sales, Design and more.',
    alternates: { canonical: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/interview-questions` },
    robots: robotsForGroupIndex('interview-questions'),
  }
}

export default function Index() {
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      
      <main className="max-w-6xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Interview Questions', href: '/interview-questions' }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight">Interview Questions Library</h1>
        <p className="text-muted-foreground mt-3 max-w-2xl">Real behavioral, technical and case questions with STAR-format sample answers, tips and deal-breakers.</p>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 mt-8">
          {ROLES.map(role => (
            <Link key={role} href={`/interview-questions/${slugify(role)}`} className="group p-4 rounded-2xl bg-secondary/40 border border-border/40 hover:border-purple-500/60 hover:bg-purple-500/5 transition">
              <div className="text-sm font-medium group-hover:text-purple-300">{role}</div>
              <div className="flex items-center gap-1 text-[10px] text-muted-foreground mt-1 group-hover:text-purple-400">View questions <ArrowRight className="w-3 h-3" /></div>
            </Link>
          ))}
        </div>
      </main>
      <MarketingFooter />
    </div>
  )
}
