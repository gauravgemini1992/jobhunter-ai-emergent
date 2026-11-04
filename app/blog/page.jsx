import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { listAll, CATEGORIES } from '@/content/articles'
import { BlogSearch } from './BlogSearch'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

export const metadata = {
  title: 'Blog · Careers, AI & Craft',
  description: 'Cinematic essays on careers, AI, resume craft, interview practice, and building the Career OS. Founder-written. No fluff.',
  alternates: { canonical: '/blog', types: { 'application/rss+xml': `${BASE}/feed.xml` } },
  openGraph: { title: 'Not Cooked Jobs Blog', description: 'Careers, AI, and craft. Founder-written.', url: `${BASE}/blog`, siteName: 'Not Cooked Jobs', type: 'website', images: ['/og-default.png'] },
  twitter: { card: 'summary_large_image', title: 'Not Cooked Jobs Blog', description: 'Careers, AI, and craft.', images: ['/og-default.png'] },
  keywords: ['career blog', 'ai career blog', 'resume tips', 'interview blog', 'notcookedjobs blog'],
}

export default function BlogIndexPage() {
  const articles = listAll()
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Blog', href: '/blog' }]} />
      <MarketingPageShell eyebrow="Blog" title="Notes on careers," emphasis="AI, and craft." tone="purple"
        subtitle="Founder-written essays on the Career OS. New pieces monthly. Subscribe to The Career Signal for the shortlist every Sunday.">
        <BlogSearch articles={articles.map(a => ({ slug: a.slug, title: a.title, description: a.description, tags: a.tags, category: a.category, publishedAt: a.publishedAt, readMinutes: a.readMinutes }))} categories={CATEGORIES} />
        <div className="not-prose mt-10 border-t border-white/[0.05] pt-8 flex flex-wrap items-center justify-between gap-4">
          <div className="text-[12px] uppercase tracking-[0.22em] text-muted-foreground">Follow the signal</div>
          <div className="flex flex-wrap items-center gap-3">
            <Link href="/newsletter" className="text-[12px] uppercase tracking-[0.22em] rounded-full border border-primary/35 bg-primary/10 text-primary px-3 py-1.5">Subscribe</Link>
            <Link href={`${BASE}/feed.xml`} className="text-[12px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.03] text-foreground/80 px-3 py-1.5">RSS</Link>
          </div>
        </div>
      </MarketingPageShell>
    </>
  )
}
