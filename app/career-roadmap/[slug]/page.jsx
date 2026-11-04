import { notFound } from 'next/navigation'
import { cache } from 'react'
import { seoService } from '@/services/seo/seo.service'
import { robotsForGeneratedPage } from '@/lib/seo-policy'
import { unslugify } from '@/services/seo/taxonomy'
import { Breadcrumbs, RelatedLinks, ReadingTime, LastUpdated, ShareButtons } from '@/packages/seo/Breadcrumbs'
import { ArticleJsonLd, FAQJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'

export const revalidate = 3600

// One lookup per request: generateMetadata and the page both ask, and a page that is still being written must not start two waits.
const fetchPage = cache(async (slug) => seoService.getOrGenerate('career-roadmap', slug))

export async function generateMetadata({ params }) {
  const { slug } = await params; const p = await fetchPage(slug); if (p?.error) return { title: 'Not Found' }
  const role = unslugify(slug); const base = process.env.NEXT_PUBLIC_BASE_URL || ''; const url = `${base}/career-roadmap/${slug}`
  return { title: p.title || `${role} Career Roadmap`, description: p.meta_description, alternates: { canonical: url }, robots: robotsForGeneratedPage('career-roadmap', p), openGraph: { title: p.title, description: p.meta_description, url, type: 'article', siteName: 'Not Cooked Jobs', images: ['/og-default.png'] }, twitter: { card: 'summary_large_image', title: p.title, description: p.meta_description, images: ['/og-default.png'] } }
}

export default async function Page({ params }) {
  const { slug } = await params; const p = await fetchPage(slug); if (p?.error === 'not_found') return notFound()
  const c = p.content || p; const role = unslugify(slug); const related = await seoService.related('career-roadmap', slug)
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      
      <ArticleJsonLd headline={c.title} description={c.meta_description} datePublished={p.createdAt || p.updatedAt} dateModified={p.updatedAt} />
      <FAQJsonLd faqs={c.faqs} />
      <main className="max-w-4xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Career Roadmap', href: '/career-roadmap' }, { label: role, href: `/career-roadmap/${slug}` }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight leading-tight">{c.title}</h1>
        <div className="flex items-center gap-4 mt-3 mb-6"><ReadingTime text={c.intro} /><LastUpdated iso={p.updatedAt} /></div>
        <p className="text-muted-foreground leading-relaxed">{c.intro}</p>

        {c.stages?.length > 0 && (
          <section className="mt-8 space-y-4">
            <h2 className="text-xl font-semibold">Progression stages</h2>
            {c.stages.map((s, i) => (
              <div key={i} className="p-5 rounded-2xl bg-secondary/30 border border-border/40">
                <div className="flex items-center justify-between mb-3"><div className="text-lg font-semibold text-purple-300">{s.level}</div>{s.typical_salary_inr && <div className="text-xs text-emerald-300">{s.typical_salary_inr}</div>}</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                  <div><div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Skills</div><ul className="space-y-1 text-xs">{s.skills.map((x, ii) => <li key={ii}>• {x}</li>)}</ul></div>
                  <div><div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Tools</div><ul className="space-y-1 text-xs">{s.tools.map((x, ii) => <li key={ii}>• {x}</li>)}</ul></div>
                  <div><div className="text-[10px] uppercase tracking-wider text-muted-foreground mb-1">Outcomes</div><ul className="space-y-1 text-xs">{s.outcomes.map((x, ii) => <li key={ii}>• {x}</li>)}</ul></div>
                </div>
              </div>
            ))}
          </section>
        )}

        {c.certifications?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Certifications worth pursuing</h2>
            <div className="grid md:grid-cols-2 gap-3">{c.certifications.map((x, i) => (
              <div key={i} className="p-4 rounded-2xl bg-secondary/30 border border-border/40">
                <div className="font-medium text-sm">{x.name}</div>
                <div className="text-xs text-muted-foreground">{x.provider}</div>
                <div className="text-xs mt-1">{x.why}</div>
              </div>
            ))}</div>
          </section>
        )}

        {c.learning_resources?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Learning resources</h2>
            <div className="grid md:grid-cols-2 gap-3">{c.learning_resources.map((x, i) => (
              <div key={i} className="p-4 rounded-2xl bg-secondary/30 border border-border/40">
                <div className="text-xs text-purple-300 uppercase tracking-wider">{x.kind}</div>
                <div className="font-medium text-sm">{x.name}</div>
                <div className="text-xs text-muted-foreground">{x.why}</div>
              </div>
            ))}</div>
          </section>
        )}

        {c.tips?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Pro tips</h2><ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.tips.map((m, i) => <li key={i}>{m}</li>)}</ul></section>
        )}

        {c.faqs?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">FAQs</h2><div className="space-y-4">{c.faqs.map((f, i) => (
            <div key={i} className="p-4 rounded-2xl border border-border/40 bg-secondary/30">
              <div className="font-medium text-sm mb-1">{f.q}</div><div className="text-sm text-muted-foreground leading-relaxed">{f.a}</div>
            </div>))}</div></section>
        )}

        <ShareButtons url={`${process.env.NEXT_PUBLIC_BASE_URL || ''}/career-roadmap/${slug}`} title={c.title} />
        <RelatedLinks items={related} />
      </main>
      <MarketingFooter />
    </div>
  )
}
