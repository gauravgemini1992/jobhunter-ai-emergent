import { notFound } from 'next/navigation'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { getComparison, COMPARISONS } from '@/content/comparisons'
import Link from 'next/link'
import { RelatedLinks } from '@/packages/seo/RelatedLinks'
import { relatedInRing } from '@/packages/seo/related-ring'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

// Only the slugs that generateStaticParams lists exist. Any other address answers a real 404 page; before this, an unknown
// address answered 200 ("found") with a noindex tag, which search engines report as a soft 404.
export const dynamicParams = false
export function generateStaticParams() { return COMPARISONS.map(c => ({ slug: c.slug })) }

export async function generateMetadata({ params }) {
  const { slug } = await params
  const c = getComparison(slug); if (!c) return { title: 'Not found' }
  const og = `${BASE}/api/og?title=${encodeURIComponent(`Not Cooked Jobs vs. ${c.them}`)}&category=Comparison`
  return {
    title: { absolute: `Not Cooked Jobs vs. ${c.them} · Honest side-by-side` },
    description: c.metaDescription || c.summary,
    alternates: { canonical: `/vs/${c.slug}` },
    openGraph: { title: `Not Cooked Jobs vs. ${c.them}`, description: c.metaDescription || c.summary, url: `${BASE}/vs/${c.slug}`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: og, width: 1200, height: 630, alt: `Not Cooked Jobs vs. ${c.them}` }] },
    twitter: { card: 'summary_large_image', title: `Not Cooked Jobs vs. ${c.them}`, description: c.metaDescription || c.summary, images: [og] },
    keywords: [`notcookedjobs vs ${c.them.toLowerCase()}`, 'career os comparison', 'ai resume tool'],
  }
}

export default async function Page({ params }) {
  const { slug } = await params
  const c = getComparison(slug); if (!c) notFound()
  const related = relatedInRing(COMPARISONS, c.slug).map((x) => ({ href: `/vs/${x.slug}`, label: `Not Cooked Jobs vs. ${x.them}` }))
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Comparisons', href: '/vs' }, { label: `vs. ${c.them}`, href: `/vs/${c.slug}` }]} />
      <MarketingPageShell eyebrow="Comparison" title={`Not Cooked Jobs`} emphasis={`vs. ${c.them}.`} tone="gold" backHref="/vs" backLabel="All comparisons"
        subtitle={c.summary}>
        <div className="not-prose overflow-hidden rounded-3xl border border-white/[0.06] mt-4">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="bg-white/[0.03] text-[10px] uppercase tracking-[0.28em] text-primary">
                <th className="text-left px-4 py-3 border-b border-white/[0.06]">Dimension</th>
                <th className="text-left px-4 py-3 border-b border-white/[0.06]">{c.them}</th>
                <th className="text-left px-4 py-3 border-b border-white/[0.06]">Not Cooked Jobs</th>
              </tr>
            </thead>
            <tbody>
              {c.grid.map((row, i) => (
                <tr key={i} className={i % 2 === 0 ? 'bg-transparent' : 'bg-white/[0.02]'}>
                  <td className="px-4 py-3 border-b border-white/[0.05] text-muted-foreground uppercase text-[10px] tracking-[0.22em]">{row[0]}</td>
                  <td className="px-4 py-3 border-b border-white/[0.05] text-foreground/85">{row[1]}</td>
                  <td className="px-4 py-3 border-b border-white/[0.05] text-primary">{row[2]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h2>Our honest take</h2>
        <p>{c.verdict}</p>
        <h2>Try it</h2>
        <p><Link href="/demo">Live demo</Link> · <Link href="/pricing">Pricing</Link> · <Link href="/how-it-works">How the OS works</Link></p>
        <RelatedLinks heading="Other comparisons" items={related} />
      </MarketingPageShell>
    </>
  )
}
