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
const fetchPage = cache(async (slug) => seoService.getOrGenerate('interview-questions', slug))

export async function generateMetadata({ params }) {
  const { slug } = await params
  const p = await fetchPage(slug); if (p?.error) return { title: 'Not Found' }
  const role = unslugify(slug)
  const base = process.env.NEXT_PUBLIC_BASE_URL || ''
  const url = `${base}/interview-questions/${slug}`
  return {
    title: p.title || `${role} Interview Questions & Answers`,
    description: p.meta_description,
    alternates: { canonical: url }, robots: robotsForGeneratedPage('interview-questions', p),
    openGraph: { title: p.title, description: p.meta_description, url, type: 'article', siteName: 'Not Cooked Jobs', images: ['/og-default.png'] },
    twitter: { card: 'summary_large_image', title: p.title, description: p.meta_description, images: ['/og-default.png'] },
  }
}

export default async function Page({ params }) {
  const { slug } = await params
  const p = await fetchPage(slug); if (p?.error === 'not_found') return notFound()
  const c = p.content || p; const role = unslugify(slug)
  const related = await seoService.related('interview-questions', slug)
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      
      <ArticleJsonLd headline={c.title} description={c.meta_description} datePublished={p.createdAt || p.updatedAt} dateModified={p.updatedAt} />
      <FAQJsonLd faqs={c.faqs} />
      <main className="max-w-4xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Interview Questions', href: '/interview-questions' }, { label: role, href: `/interview-questions/${slug}` }]} />
        <h1 className="text-3xl md:text-4xl font-semibold tracking-tight leading-tight">{c.title}</h1>
        <div className="flex items-center gap-4 mt-3 mb-6">
          <ReadingTime text={c.intro + ' ' + [...(c.behavioral_questions||[]),...(c.technical_questions||[])].map(x => x.sample_answer).join(' ')} />
          <LastUpdated iso={p.updatedAt} />
        </div>
        <p className="text-muted-foreground leading-relaxed">{c.intro}</p>

        {c.process_stages?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Interview process</h2>
            <div className="space-y-3">{c.process_stages.map((s, i) => (
              <div key={i} className="p-4 rounded-2xl bg-secondary/30 border border-border/40">
                <div className="text-sm font-semibold text-purple-300">{s.stage}</div>
                <div className="text-sm text-muted-foreground mt-1">{s.detail}</div>
              </div>
            ))}</div>
          </section>
        )}

        {['behavioral_questions','technical_questions','case_or_role_specific'].map((k, gi) => (
          (c[k]||[]).length > 0 && (
            <section key={k} className="mt-8">
              <h2 className="text-xl font-semibold mb-3 capitalize">{k.replace(/_/g,' ')}</h2>
              <div className="space-y-4">{c[k].map((q, i) => (
                <details key={i} className="group p-4 rounded-2xl bg-secondary/30 border border-border/40 open:bg-secondary/50">
                  <summary className="cursor-pointer font-medium text-sm">Q{i+1}. {q.q}</summary>
                  {q.expected && <div className="text-[11px] uppercase tracking-wider text-purple-300 mt-3 mb-1">What a great answer includes</div>}
                  {q.expected && <div className="text-sm text-muted-foreground">{q.expected}</div>}
                  <div className="text-[11px] uppercase tracking-wider text-emerald-300 mt-3 mb-1">Sample answer</div>
                  <div className="text-sm leading-relaxed">{q.sample_answer}</div>
                  {q.tip && <div className="mt-2 text-xs text-amber-300">💡 {q.tip}</div>}
                </details>
              ))}</div>
            </section>
          )
        ))}

        {c.deal_breakers?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Deal breakers</h2>
            <ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.deal_breakers.map((m, i) => <li key={i}>{m}</li>)}</ul>
          </section>
        )}

        {c.tips?.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xl font-semibold mb-3">Preparation tips</h2>
            <ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.tips.map((m, i) => <li key={i}>{m}</li>)}</ul>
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

        <ShareButtons url={`${process.env.NEXT_PUBLIC_BASE_URL || ''}/interview-questions/${slug}`} title={c.title} />
        <RelatedLinks items={related} />
      </main>
      <MarketingFooter />
    </div>
  )
}
