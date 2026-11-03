// JSON-LD helper components. All render inline <script type="application/ld+json">.
// These are server components — the schema is emitted in initial HTML for crawlers.

function Json({ data }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  )
}

export function OrganizationJsonLd() {
  const base = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'
  return (
    <Json data={{
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Not Cooked Jobs',
      alternateName: ['Career OS'],
      url: base,
      // ROUND 7 FIX: no icon.png has ever existed in this repo (only
      // app/icon.svg, which Next.js's app-router icon convention already
      // serves as the site favicon) -- this logo URL 404'd on both the
      // preview and production, confirmed live. Google's structured-data
      // guidelines accept SVG for Organization.logo; point at the file
      // that actually exists.
      logo: `${base}/icon.svg`,
      description: 'An AI career toolkit for job seekers: live AI video interview practice, resume and ATS checks, job search and application tracking.',
      sameAs: [
        'https://twitter.com/notcookedjobs',
        'https://www.linkedin.com/company/notcookedjobs',
      ],
    }} />
  )
}

export function WebsiteJsonLd() {
  const base = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'
  // ROUND 6 SEO FIX: this previously declared a SearchAction pointing at
  // `${base}/jobs?q=...` — but /jobs is the authenticated, signed-in-only
  // job search dashboard, disallowed in robots.txt and unreachable by
  // Googlebot. Advertising a Sitelinks Search Box action that targets a
  // page Google can't actually crawl or execute a query against is worse
  // than not declaring one — dropped until there's a genuinely public
  // search entry point to point it at.
  return (
    <Json data={{
      '@context': 'https://schema.org', '@type': 'WebSite',
      name: 'Not Cooked Jobs', url: base,
    }} />
  )
}

export function BreadcrumbJsonLd({ items = [] }) {
  if (!items?.length) return null
  const base = process.env.NEXT_PUBLIC_BASE_URL || ''
  return (
    <Json data={{
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: items.map((it, i) => ({
        '@type': 'ListItem', position: i + 1,
        name: it.label, item: it.href?.startsWith('http') ? it.href : `${base}${it.href}`,
      })),
    }} />
  )
}

export function FAQJsonLd({ faqs = [] }) {
  const list = (faqs || []).filter(f => f?.q && f?.a)
  if (!list.length) return null
  return (
    <Json data={{
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: list.map(f => ({
        '@type': 'Question', name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    }} />
  )
}

export function ArticleJsonLd({ headline, description, datePublished, dateModified, image, author = 'Not Cooked Jobs' }) {
  return (
    <Json data={{
      '@context': 'https://schema.org', '@type': 'Article',
      headline, description, datePublished, dateModified: dateModified || datePublished,
      image: image ? [image] : undefined,
      author: { '@type': 'Organization', name: author },
      // ROUND 7 FIX: same nonexistent-icon.png bug as OrganizationJsonLd
      // above, plus this one had no fallback base URL at all -- with
      // NEXT_PUBLIC_BASE_URL unset it would emit a bare "/icon.png" with no
      // protocol/host, which schema.org's ImageObject.url requires to be
      // absolute.
      publisher: { '@type': 'Organization', name: 'Not Cooked Jobs', logo: { '@type': 'ImageObject', url: `${process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'}/icon.svg` } },
    }} />
  )
}

export function OccupationJsonLd({ role, salary }) {
  return (
    <Json data={{
      '@context': 'https://schema.org', '@type': 'Occupation',
      name: role,
      description: `Career information and resources for ${role}.`,
      estimatedSalary: salary ? [{
        '@type': 'MonetaryAmountDistribution',
        name: 'base',
        currency: salary.currency || 'INR',
        median: salary.median, percentile10: salary.low, percentile90: salary.high,
      }] : undefined,
    }} />
  )
}
