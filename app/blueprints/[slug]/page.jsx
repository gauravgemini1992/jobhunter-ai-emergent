import { notFound } from 'next/navigation'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { getBlueprint, BLUEPRINTS } from '@/content/blueprints'
import Link from 'next/link'
import { fitTitle } from '@/packages/seo/title'
import { RelatedLinks } from '@/packages/seo/RelatedLinks'
import { relatedInRing } from '@/packages/seo/related-ring'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

// Only the slugs that generateStaticParams lists exist. Any other address answers a real 404 page; before this, an unknown
// address answered 200 ("found") with a noindex tag, which search engines report as a soft 404.
export const dynamicParams = false
export function generateStaticParams() { return BLUEPRINTS.map(b => ({ slug: b.slug })) }

export async function generateMetadata({ params }) {
  const { slug } = await params
  const b = getBlueprint(slug); if (!b) return { title: 'Not found' }
  const og = `${BASE}/api/og?title=${encodeURIComponent(b.title)}&category=Blueprint&tone=${b.tone}`
  return {
    title: fitTitle(b.title, 'Blueprint'),
    description: b.promise,
    alternates: { canonical: `/blueprints/${b.slug}` },
    openGraph: { title: b.title, description: b.promise, url: `${BASE}/blueprints/${b.slug}`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: og, width: 1200, height: 630, alt: b.title }] },
    twitter: { card: 'summary_large_image', title: b.title, description: b.promise, images: [og] },
  }
}

export default async function Page({ params }) {
  const { slug } = await params
  const b = getBlueprint(slug); if (!b) notFound()
  const related = relatedInRing(BLUEPRINTS, b.slug).map((x) => ({ href: `/blueprints/${x.slug}`, label: x.title }))
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Blueprints', href: '/blueprints' }, { label: b.title, href: `/blueprints/${b.slug}` }]} />
      <MarketingPageShell eyebrow="Blueprint" title={b.title} emphasis={b.promise} tone={b.tone} backHref="/blueprints" backLabel="All blueprints"
        subtitle="A blueprint is a step-by-step transformation — tracked in your Career OS memory.">
        <h2>Who this is for</h2>
        <ul>{b.for.map(p => (<li key={p}>{p}</li>))}</ul>
        <h2>The steps</h2>
        <ol>{b.steps.map((s, i) => (<li key={i}>{s}</li>))}</ol>
        <h2>Start today</h2>
        <p>Take the <Link href="/demo">live demo</Link>, then <Link href="/sign-up">start free</Link>. The blueprint activates the moment you sign in.</p>
        <RelatedLinks heading="Other blueprints" items={related} />
      </MarketingPageShell>
    </>
  )
}
