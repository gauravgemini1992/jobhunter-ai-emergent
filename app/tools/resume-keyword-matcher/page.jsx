import Link from 'next/link'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { KeywordMatcher } from '@/packages/tools/KeywordMatcher'
import { KEYWORD_MATCHER } from '@/content/keyword-matcher'
import { RelatedLinks } from '@/packages/seo/RelatedLinks'
import { listTools } from '@/content/tools'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'
const URL_PATH = `/tools/${KEYWORD_MATCHER.slug}`
const OG_IMAGE = `${BASE}/api/og?title=${encodeURIComponent(KEYWORD_MATCHER.title)}&category=${encodeURIComponent(KEYWORD_MATCHER.category)}&tone=${KEYWORD_MATCHER.tone}`

export const metadata = {
  title: KEYWORD_MATCHER.title,
  description: KEYWORD_MATCHER.metaDescription,
  alternates: { canonical: URL_PATH },
  openGraph: {
    title: KEYWORD_MATCHER.title, description: KEYWORD_MATCHER.metaDescription, url: `${BASE}${URL_PATH}`, siteName: 'Not Cooked Jobs', type: 'website',
    images: [{ url: OG_IMAGE, width: 1200, height: 630, alt: KEYWORD_MATCHER.title }],
  },
  twitter: { card: 'summary_large_image', title: KEYWORD_MATCHER.title, description: KEYWORD_MATCHER.metaDescription, images: [OG_IMAGE] },
  keywords: KEYWORD_MATCHER.keywords,
}

export default function ResumeKeywordMatcherPage() {
  return (
    <>
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Tools', href: '/tools' }, { label: KEYWORD_MATCHER.title, href: URL_PATH }]} />
      <FAQJsonLd faqs={KEYWORD_MATCHER.faqs} />
      <MarketingPageShell eyebrow={`${KEYWORD_MATCHER.category} · Tool`} title={KEYWORD_MATCHER.title} emphasis={KEYWORD_MATCHER.tagline} tone={KEYWORD_MATCHER.tone}
        backHref="/tools" backLabel="All tools" subtitle={KEYWORD_MATCHER.intro}>
        <KeywordMatcher />

        <section>
          <h2>How to use it</h2>
          <ol>
            {KEYWORD_MATCHER.steps.map((s) => (<li key={s}>{s}</li>))}
          </ol>
        </section>

        <section>
          <h2>What it does not do</h2>
          <p>{KEYWORD_MATCHER.limits}</p>
        </section>

        <section>
          <h2>FAQ</h2>
          <ul>{KEYWORD_MATCHER.faqs.map((f) => (<li key={f.q}><strong>{f.q}</strong> {f.a}</li>))}</ul>
        </section>

        <section>
          <h2>Read next</h2>
          <ul>
            {KEYWORD_MATCHER.readNext.map((r) => (<li key={r.href}><Link href={r.href}>{r.label}</Link>: {r.text}</li>))}
          </ul>
        </section>

        <section>
          <RelatedLinks heading="More tools" items={listTools().map((x) => ({ href: `/tools/${x.slug}`, label: x.title }))} />
        </section>
      </MarketingPageShell>
    </>
  )
}
