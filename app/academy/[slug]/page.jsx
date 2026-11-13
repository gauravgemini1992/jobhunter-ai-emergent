import { notFound } from 'next/navigation'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { getCourse, COURSES } from '@/content/courses'
import Link from 'next/link'
import { RelatedLinks } from '@/packages/seo/RelatedLinks'
import { relatedInRing } from '@/packages/seo/related-ring'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

// Only the slugs that generateStaticParams lists exist. Any other address answers a real 404 page; before this, an unknown
// address answered 200 ("found") with a noindex tag, which search engines report as a soft 404.
export const dynamicParams = false
export function generateStaticParams() { return COURSES.map(c => ({ slug: c.slug })) }

export async function generateMetadata({ params }) {
  const { slug } = await params
  const c = getCourse(slug); if (!c) return { title: 'Not found' }
  const desc = c.metaDescription || c.promise
  const og = `${BASE}/api/og?title=${encodeURIComponent(c.title)}&category=Academy&tone=${c.tone}`
  return {
    title: `${c.title} · Academy`,
    description: desc,
    alternates: { canonical: `/academy/${c.slug}` },
    openGraph: { title: c.title, description: desc, url: `${BASE}/academy/${c.slug}`, siteName: 'Not Cooked Jobs', type: 'website', images: [{ url: og, width: 1200, height: 630, alt: c.title }] },
    twitter: { card: 'summary_large_image', title: c.title, description: desc, images: [og] },
    keywords: [c.title.toLowerCase(), 'career course', 'career academy'],
  }
}

export default async function Page({ params }) {
  const { slug } = await params
  const c = getCourse(slug); if (!c) notFound()
  const related = relatedInRing(COURSES, c.slug).map((x) => ({ href: `/academy/${x.slug}`, label: x.title }))
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Academy', href: '/academy' }, { label: c.title, href: `/academy/${c.slug}` }]} />
      <MarketingPageShell eyebrow={`Academy · ${c.duration} · ${c.level}`} title={c.title} emphasis={c.promise} tone={c.tone} backHref="/academy" backLabel="All programs"
        subtitle="Cohorts open later. Early Members get first invitations, priority seats, and free access to the pilot cohort.">
        <h2>Curriculum</h2>
        <ol>{c.modules.map((m) => (<li key={m}>{m}</li>))}</ol>
        <h2>What ships with every program</h2>
        <ul>
          <li>Working Career OS memory — every artefact tracked automatically.</li>
          <li>Cohort community + weekly office hours with the founders.</li>
          <li>A shipped portfolio artefact by the end of the program.</li>
        </ul>
        <h2>Join the pilot cohort</h2>
        <p><Link href="/waitlist">Join the Academy waitlist</Link> · <Link href="/pricing">Early Member</Link> gets priority seats.</p>
        <RelatedLinks heading="Other programs" items={related} />
      </MarketingPageShell>
    </>
  )
}
