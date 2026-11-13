import { notFound } from 'next/navigation'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { getAudience, AUDIENCES } from '@/content/audiences'
import Link from 'next/link'
import { fitTitle } from '@/packages/seo/title'
import { RelatedLinks } from '@/packages/seo/RelatedLinks'
import { relatedInRing } from '@/packages/seo/related-ring'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

// Only the slugs that generateStaticParams lists exist. Any other address answers a real 404 page; before this, an unknown
// address answered 200 ("found") with a noindex tag, which search engines report as a soft 404.
export const dynamicParams = false
export function generateStaticParams() { return AUDIENCES.map(a => ({ slug: a.slug })) }

export async function generateMetadata({ params }) {
  const { slug } = await params
  const a = getAudience(slug); if (!a) return { title: 'Not found' }
  const desc = a.metaDescription || a.lead
  const og = `${BASE}/api/og?title=${encodeURIComponent(a.title)}&category=${encodeURIComponent('Use Case')}&tone=${a.tone}`
  return {
    title: fitTitle(a.title, 'The AI Career OS'),
    description: desc,
    alternates: { canonical: `/for/${a.slug}` },
    openGraph: { title: a.title, description: desc, url: `${BASE}/for/${a.slug}`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: og, width: 1200, height: 630, alt: a.title }] },
    twitter: { card: 'summary_large_image', title: a.title, description: desc, images: [og] },
    keywords: [a.title.toLowerCase(), 'career os', 'ai career'],
  }
}

export default async function Page({ params }) {
  const { slug } = await params
  const a = getAudience(slug); if (!a) notFound()
  const related = relatedInRing(AUDIENCES, a.slug).map((x) => ({ href: `/for/${x.slug}`, label: x.title }))
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'For every path', href: '/for' }, { label: a.title, href: `/for/${a.slug}` }]} />
      <MarketingPageShell eyebrow="Use Case" title={a.title} emphasis={a.lead} tone={a.tone} backHref="/for" backLabel="All use cases"
        subtitle="The engines don’t change. The tuning does. Here’s how the Career OS meets you where you are.">
        <h2>Where it hurts today</h2>
        <ul>{a.pain.map((p) => (<li key={p}>{p}</li>))}</ul>
        <h2>What the OS gives you</h2>
        <ul>{a.value.map((v) => (<li key={v}>{v}</li>))}</ul>
        <h2>Start now</h2>
        <p>Try the <Link href="/demo">live demo</Link> — no signup, no card. If it fits, <Link href="/sign-up">start free</Link>.</p>
        <h2>Read next</h2>
        <p><Link href="/how-it-works">How the OS works</Link> · <Link href="/tools">Career Tools Hub</Link> · <Link href="/blog">Blog</Link></p>
        <RelatedLinks heading="Other use cases" items={related} />
      </MarketingPageShell>
    </>
  )
}
