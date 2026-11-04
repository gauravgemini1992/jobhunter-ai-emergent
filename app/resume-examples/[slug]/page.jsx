import { notFound } from 'next/navigation'
import { cache } from 'react'
import { seoService } from '@/services/seo/seo.service'
import { robotsForGeneratedPage } from '@/lib/seo-policy'
import { CATEGORY_META, ROLES, slugify, unslugify } from '@/services/seo/taxonomy'
import { Breadcrumbs, RelatedLinks, ReadingTime, LastUpdated, ShareButtons } from '@/packages/seo/Breadcrumbs'
import { ArticleJsonLd, FAQJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'

export const revalidate = 3600

// One lookup per request: generateMetadata and the page both ask, and a page that is still being written must not start two waits.
const fetchPage = cache(async (slug) => seoService.getOrGenerate('resume-examples', slug))

export async function generateMetadata({ params }) {
  const { slug } = await params
  const p = await fetchPage(slug)
  if (p?.error) return { title: 'Not Found' }
  const role = unslugify(slug)
  const base = process.env.NEXT_PUBLIC_BASE_URL || ''
  const url = `${base}/resume-examples/${slug}`
  return {
    title: p.title || `${role} Resume Example`,
    description: p.meta_description || `ATS-friendly ${role} resume example with keywords, bullet ideas and template structure.`,
    alternates: { canonical: url }, robots: robotsForGeneratedPage('resume-examples', p),
    openGraph: { title: p.title, description: p.meta_description, url, type: 'article', siteName: 'Not Cooked Jobs', images: ['/og-default.png'] },
    twitter: { card: 'summary_large_image', title: p.title, description: p.meta_description, images: ['/og-default.png'] },
  }
}

export default async function Page({ params }) {
  const { slug } = await params
  const p = await fetchPage(slug)
  if (p?.error === 'not_found') return notFound()
  const c = p.content || p
  const role = unslugify(slug)
  const related = await seoService.related('resume-examples', slug)
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      
      <ArticleJsonLd headline={c.title} description={c.meta_description} datePublished={p.createdAt || p.updatedAt} dateModified={p.updatedAt} />
      <FAQJsonLd faqs={c.faqs} />

      <main className="max-w-4xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Resume Examples', href: '/resume-examples' }, { label: role, href: `/resume-examples/${slug}` }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight leading-tight">{c.title}</h1>
        <div className="flex items-center gap-4 mt-3 mb-6">
          <ReadingTime text={c.intro + ' ' + (c.bullet_examples || []).join(' ')} />
          <LastUpdated iso={p.updatedAt || p.generatedAt} />
        </div>

        <p className="text-muted-foreground leading-relaxed">{c.intro}</p>

        {c.summary_example && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-2">Professional summary example</h2>
            <blockquote className="p-4 rounded-2xl bg-secondary/40 border border-border/40 text-sm leading-relaxed italic">“{c.summary_example}”</blockquote>
          </section>
        )}

        {c.key_skills?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Key skills</h2>
            <div className="flex flex-wrap gap-2">{c.key_skills.map((s, i) => <span key={i} className="text-xs px-3 py-1.5 rounded-full bg-purple-500/10 border border-purple-500/25 text-purple-300">{s}</span>)}</div>
          </section>
        )}

        {c.bullet_examples?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Impact bullet examples</h2>
            <ul className="space-y-2 text-sm">{c.bullet_examples.map((b, i) => <li key={i} className="pl-4 border-l-2 border-purple-500/40">{b}</li>)}</ul>
          </section>
        )}

        {c.ats_keywords?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">ATS keywords to include</h2>
            <div className="flex flex-wrap gap-2">{c.ats_keywords.map((k, i) => <span key={i} className="text-xs px-2.5 py-1 rounded-md bg-secondary/60 border border-border/40">{k}</span>)}</div>
          </section>
        )}

        {c.template_structure?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Template structure</h2>
            <ol className="space-y-1 text-sm list-decimal pl-6 text-muted-foreground">{c.template_structure.map((s, i) => <li key={i}>{s}</li>)}</ol>
          </section>
        )}

        {c.common_mistakes?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Common mistakes to avoid</h2>
            <ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.common_mistakes.map((m, i) => <li key={i}>{m}</li>)}</ul>
          </section>
        )}

        {c.faqs?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">FAQs</h2>
            <div className="space-y-4">{c.faqs.map((f, i) => (
              <div key={i} className="p-4 rounded-2xl border border-border/40 bg-secondary/30">
                <div className="font-medium text-sm mb-1">{f.q}</div>
                <div className="text-sm text-muted-foreground leading-relaxed">{f.a}</div>
              </div>
            ))}</div>
          </section>
        )}

        <ShareButtons url={`${process.env.NEXT_PUBLIC_BASE_URL || ''}/resume-examples/${slug}`} title={c.title} />
        <RelatedLinks items={related} />
      </main>
      <MarketingFooter />
    </div>
  )
}
