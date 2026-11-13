import { notFound } from 'next/navigation'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { getTool, listTools } from '@/content/tools'
import { InteractiveCalculator } from '@/packages/tools/InteractiveCalculator'
import { KEYWORD_MATCHER } from '@/content/keyword-matcher'
import { RelatedLinks } from '@/packages/seo/RelatedLinks'
import { relatedInRing } from '@/packages/seo/related-ring'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

// Only the slugs that generateStaticParams lists exist. Any other address answers a real 404 page; before this, an unknown
// address answered 200 ("found") with a noindex tag, which search engines report as a soft 404.
export const dynamicParams = false
export function generateStaticParams() {
  return listTools().map(t => ({ slug: t.slug }))
}

export async function generateMetadata({ params }) {
  const { slug } = await params
  const t = getTool(slug)
  if (!t) return { title: 'Not found' }
  const url = `${BASE}/tools/${t.slug}`
  const og = `${BASE}/api/og?title=${encodeURIComponent(t.title)}&category=${encodeURIComponent(t.category)}&tone=${t.tone}`
  return {
    title: t.title,
    description: t.metaDescription,
    alternates: { canonical: `/tools/${t.slug}` },
    openGraph: { title: t.title, description: t.metaDescription, url, siteName: 'Not Cooked Jobs', type: 'website',
      images: [{ url: og, width: 1200, height: 630, alt: t.title }] },
    twitter: { card: 'summary_large_image', title: t.title, description: t.metaDescription, images: [og] },
    keywords: [t.title.toLowerCase(), t.category.toLowerCase(), 'career calculator', 'notcookedjobs tools'],
  }
}

export default async function ToolPage({ params }) {
  const { slug } = await params
  const t = getTool(slug); if (!t) notFound()
  const config = { inputs: t.inputs, formulaKey: t.formulaKey }
  const related = [
    ...relatedInRing(listTools(), t.slug).map((x) => ({ href: `/tools/${x.slug}`, label: x.title })),
    { href: `/tools/${KEYWORD_MATCHER.slug}`, label: KEYWORD_MATCHER.title },
  ]
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Tools', href: '/tools' }, { label: t.title, href: `/tools/${t.slug}` }]} />
      <FAQJsonLd faqs={t.faqs || []} />
      <MarketingPageShell eyebrow={`${t.category} · Tool`} title={t.title} emphasis={t.tagline} tone={t.tone} backHref="/tools" backLabel="All tools"
        subtitle={t.intro}>
        <InteractiveCalculator config={config} />
        {t.faqs?.length > 0 && (
          <section>
            <h2>FAQ</h2>
            <ul>{t.faqs.map((f) => (<li key={f.q}><strong>{f.q}</strong> {f.a}</li>))}</ul>
          </section>
        )}
        <section>
          <RelatedLinks heading="More tools" items={related} />
        </section>
      </MarketingPageShell>
    </>
  )
}
