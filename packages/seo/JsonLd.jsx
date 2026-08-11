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
  const base = process.env.NEXT_PUBLIC_BASE_URL || 'https://notcookedjobs.com'
  return (
    <Json data={{
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Not Cooked Jobs',
      alternateName: ['JobHunter AI', 'Career OS'],
      url: base,
      logo: `${base}/icon.png`,
      description: 'The AI Career Operating System — resume, ATS, jobs, interviews, coaching, roadmap.',
      sameAs: [
        'https://twitter.com/notcookedjobs',
        'https://www.linkedin.com/company/notcookedjobs',
      ],
    }} />
  )
}

export function WebsiteJsonLd() {
  const base = process.env.NEXT_PUBLIC_BASE_URL || 'https://notcookedjobs.com'
  return (
    <Json data={{
      '@context': 'https://schema.org', '@type': 'WebSite',
      name: 'Not Cooked Jobs', url: base,
      potentialAction: {
        '@type': 'SearchAction',
        target: `${base}/jobs?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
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
      publisher: { '@type': 'Organization', name: 'Not Cooked Jobs', logo: { '@type': 'ImageObject', url: `${process.env.NEXT_PUBLIC_BASE_URL || ''}/icon.png` } },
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
