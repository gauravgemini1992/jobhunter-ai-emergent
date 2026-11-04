import { notFound } from 'next/navigation'
import { cache } from 'react'
import { seoService } from '@/services/seo/seo.service'
import { robotsForGeneratedPage, isGroupIndexable, isPlaceholderPage } from '@/lib/seo-policy'
import { unslugify, splitSalarySlug, findCountry } from '@/services/seo/taxonomy'
import { Breadcrumbs, RelatedLinks, ReadingTime, LastUpdated, ShareButtons } from '@/packages/seo/Breadcrumbs'
import { ArticleJsonLd, FAQJsonLd, OrganizationJsonLd, OccupationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'

export const revalidate = 3600

// One lookup per request: generateMetadata and the page both ask, and a page that is still being written must not start two waits.
const fetchPage = cache(async (slug) => seoService.getOrGenerate('salary', slug))

export async function generateMetadata({ params }) {
  const { slug } = await params; const p = await fetchPage(slug); if (p?.error) return { title: 'Not Found' }
  const parts = splitSalarySlug(slug); const role = unslugify(parts?.roleSlug || ''); const c = findCountry(parts?.country || '')
  const base = process.env.NEXT_PUBLIC_BASE_URL || ''; const url = `${base}/salary/${slug}`
  return { title: p.title || `${role} Salary in ${c?.label || 'India'}`, description: p.meta_description, alternates: { canonical: url }, robots: robotsForGeneratedPage('salary', p), openGraph: { title: p.title, description: p.meta_description, url, type: 'article', siteName: 'Not Cooked Jobs', images: ['/og-default.png'] }, twitter: { card: 'summary_large_image', title: p.title, description: p.meta_description, images: ['/og-default.png'] } }
}

export default async function Page({ params }) {
  const { slug } = await params; const p = await fetchPage(slug); if (p?.error === 'not_found') return notFound()
  const c = p.content || p; const parts = splitSalarySlug(slug); const role = unslugify(parts?.roleSlug || ''); const country = findCountry(parts?.country || '')
  const related = await seoService.related('salary', slug)
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      <ArticleJsonLd headline={c.title} description={c.meta_description} datePublished={p.createdAt || p.updatedAt} dateModified={p.updatedAt} />
      <FAQJsonLd faqs={c.faqs} />
      {/* The salary figures here are AI estimates: they go into structured data only once the salary group has been opened for search and the page is a finished one. */}
      {isGroupIndexable('salary') && !isPlaceholderPage(p) && <OccupationJsonLd role={role} salary={{ currency: country?.currency, median: c.ranges?.[1]?.median, low: c.ranges?.[0]?.low, high: c.ranges?.[3]?.high }} />}
      <main className="max-w-4xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Salary Guides', href: '/salary' }, { label: `${role} · ${country?.label || ''}`, href: `/salary/${slug}` }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight leading-tight">{c.title}</h1>
        <div className="flex items-center gap-4 mt-3 mb-6"><ReadingTime text={c.intro} /><LastUpdated iso={p.updatedAt} /></div>
        <p className="text-muted-foreground leading-relaxed">{c.intro}</p>

        {c.ranges?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Salary by experience</h2>
            <div className="overflow-x-auto rounded-2xl border border-border/40"><table className="w-full text-sm">
              <thead className="bg-secondary/50"><tr><th className="text-left p-3">Level</th><th className="text-right p-3">Low</th><th className="text-right p-3">Median</th><th className="text-right p-3">High</th></tr></thead>
              <tbody>{c.ranges.map((r, i) => <tr key={i} className="border-t border-border/30"><td className="p-3 font-medium">{r.level}</td><td className="p-3 text-right">{r.low}</td><td className="p-3 text-right text-purple-300 font-semibold">{r.median}</td><td className="p-3 text-right">{r.high}</td></tr>)}</tbody>
            </table></div>
          </section>
        )}

        {c.by_company_tier?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">By company tier</h2><div className="grid md:grid-cols-2 gap-3">{c.by_company_tier.map((t, i) => (
            <div key={i} className="p-4 rounded-2xl bg-secondary/30 border border-border/40"><div className="font-semibold text-sm">{t.tier}</div><div className="text-xl text-purple-300 font-semibold mt-1">{t.median}</div><div className="text-xs text-muted-foreground mt-1">{t.note}</div></div>
          ))}</div></section>
        )}

        {c.factors_that_boost_pay?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Factors that boost pay</h2><ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.factors_that_boost_pay.map((m, i) => <li key={i}>{m}</li>)}</ul></section>
        )}

        {c.negotiation_tips?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Negotiation tips</h2><ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.negotiation_tips.map((m, i) => <li key={i}>{m}</li>)}</ul></section>
        )}

        {c.faqs?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">FAQs</h2><div className="space-y-4">{c.faqs.map((f, i) => (
            <div key={i} className="p-4 rounded-2xl border border-border/40 bg-secondary/30"><div className="font-medium text-sm mb-1">{f.q}</div><div className="text-sm text-muted-foreground leading-relaxed">{f.a}</div></div>
          ))}</div></section>
        )}

        <ShareButtons url={`${process.env.NEXT_PUBLIC_BASE_URL || ''}/salary/${slug}`} title={c.title} />
        <RelatedLinks items={related} />
      </main>
      <MarketingFooter />
    </div>
  )
}
