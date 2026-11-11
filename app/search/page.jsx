import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { GlobalSearch } from '@/packages/search/GlobalSearch'
import { ARTICLES, CATEGORIES } from '@/content/articles'
import { TOOLS } from '@/content/tools'
import { KEYWORD_MATCHER } from '@/content/keyword-matcher'
import { AUDIENCES } from '@/content/audiences'
import { BLUEPRINTS } from '@/content/blueprints'
import { COMPARISONS } from '@/content/comparisons'
import { COURSES } from '@/content/courses'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Search everything',
  description: 'Search across every essay, tool, use case, blueprint, comparison, and Academy program on Not Cooked Jobs.',
  alternates: { canonical: '/search' },
  openGraph: { title: 'Search · Not Cooked Jobs', description: 'One search, every marketing surface.', url: `${BASE}/search`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Search · Not Cooked Jobs', description: 'One search, every marketing surface.', images: ['/og-default.png'] },
  robots: { index: false, follow: true },
}

const STATIC_PAGES = [
  ['Mission','/mission','Every career deserves an OS.'],
  ['Vision','/vision','A companion your career grows with.'],
  ['How It Works','/how-it-works','Six engines. One shared memory.'],
  ['Product Story','/product-story','From resume tool to Career OS.'],
  ['Brand Guidelines','/brand','Voice, colour, type, logo rules.'],
  ['Press','/press','Boilerplate, releases, media contact.'],
  ['Case Studies','/case-studies','A preview of Early Member case studies.'],
  ['Newsletter — The Career Signal','/newsletter','Founder-written weekly.'],
  ['Community','/community','Early Members, Ambassadors, roadmap votes.'],
  ['Partners','/partners','Distribution, integration, co-marketing.'],
  ['Ambassadors','/ambassadors','The Founding Ten.'],
  ['AI Resource Center','/ai-resources','How we use AI, responsibly.'],
  ['Knowledge Hub','/knowledge','Everything the OS knows.'],
  ['Refer a friend','/refer','Skip the queue with three invites.'],
]

export default function SearchPage() {
  const items = [
    ...ARTICLES.map(a => ({ kind: 'blog',       kindLabel: CATEGORIES[a.category]?.label || 'Blog',        title: a.title,                  description: a.description, tags: a.tags, href: `/blog/${a.slug}` })),
    ...TOOLS.map(t   => ({ kind: 'tool',       kindLabel: `${t.category} · Tool`,                            title: t.title,                  description: t.tagline,      tags: [],      href: `/tools/${t.slug}` })),
    { kind: 'tool', kindLabel: `${KEYWORD_MATCHER.category} · Tool`, title: KEYWORD_MATCHER.title, description: KEYWORD_MATCHER.tagline, tags: KEYWORD_MATCHER.keywords, href: `/tools/${KEYWORD_MATCHER.slug}` },
    ...AUDIENCES.map(a => ({ kind: 'use',       kindLabel: 'Use case',                                       title: a.title,                  description: a.lead,         tags: [],      href: `/for/${a.slug}` })),
    ...BLUEPRINTS.map(b => ({ kind: 'blueprint', kindLabel: 'Blueprint',                                     title: b.title,                  description: b.promise,      tags: [],      href: `/blueprints/${b.slug}` })),
    ...COMPARISONS.map(c => ({ kind: 'comparison', kindLabel: 'Comparison',                                  title: `Not Cooked Jobs vs. ${c.them}`, description: c.summary, tags: [], href: `/vs/${c.slug}` })),
    ...COURSES.map(c => ({ kind: 'academy',    kindLabel: `Academy · ${c.duration}`,                          title: c.title,                  description: c.promise,      tags: [],      href: `/academy/${c.slug}` })),
    ...STATIC_PAGES.map(([t, h, d]) => ({ kind: 'page', kindLabel: 'Page', title: t, description: d, tags: [], href: h })),
  ]
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Search', href: '/search' }]} />
      <MarketingPageShell eyebrow="Search" title="One search." emphasis="Every surface." tone="gold"
        subtitle="Blog, tools, use cases, blueprints, comparisons, Academy — all in one search.">
        <GlobalSearch items={items} />
      </MarketingPageShell>
    </>
  )
}
