import { notFound } from 'next/navigation'
import { cache } from 'react'
import { seoService } from '@/services/seo/seo.service'
import { robotsForGeneratedPage } from '@/lib/seo-policy'
import { findCompany, COMPANIES } from '@/services/seo/taxonomy'
import { Breadcrumbs, RelatedLinks, ReadingTime, LastUpdated, ShareButtons } from '@/packages/seo/Breadcrumbs'
import { ArticleJsonLd, FAQJsonLd, OrganizationJsonLd } from '@/packages/seo/JsonLd'
import { MarketingHeader, MarketingFooter } from '@/packages/seo/MarketingLayout'
import { CompanyMatchCard } from '@/packages/ui/company/CompanyMatchCard'
import { AIFeedback } from '@/packages/ui/feedback/AIFeedback'

export const revalidate = 3600

// One lookup per request: generateMetadata and the page both ask, and a page that is still being written must not start two waits.
const fetchPage = cache(async (slug) => seoService.getOrGenerate('company', slug))

export async function generateMetadata({ params }) {
  const { slug } = await params; const p = await fetchPage(slug); if (p?.error) return { title: 'Not Found' }
  const co = findCompany(slug); const base = process.env.NEXT_PUBLIC_BASE_URL || ''; const url = `${base}/company/${slug}`
  return { title: p.title || `${co?.name} Careers`, description: p.meta_description, alternates: { canonical: url }, robots: robotsForGeneratedPage('company', p), openGraph: { title: p.title, description: p.meta_description, url, type: 'article', siteName: 'Not Cooked Jobs', images: co?.logo ? [{ url: co.logo, width: 200, height: 200 }] : ['/og-default.png'] }, twitter: { card: 'summary_large_image', title: p.title, description: p.meta_description, images: ['/og-default.png'] } }
}

export default async function Page({ params }) {
  const { slug } = await params; const p = await fetchPage(slug); if (p?.error === 'not_found') return notFound()
  const c = p.content || p; const co = findCompany(slug); const related = await seoService.related('company', slug)
  return (
    <div className="min-h-screen grid-bg">
      <MarketingHeader />
      <ArticleJsonLd headline={c.title} description={c.meta_description} datePublished={p.createdAt || p.updatedAt} dateModified={p.updatedAt} image={co?.logo} />
      <FAQJsonLd faqs={c.faqs} />
      <main className="max-w-4xl mx-auto px-6 md:px-10 py-10">
        <Breadcrumbs items={[{ label: 'Companies', href: '/company' }, { label: co?.name || slug, href: `/company/${slug}` }]} />
        <div className="flex items-center gap-4 mb-4">
          {co?.logo && <img src={co.logo} alt={`${co.name} logo`} className="w-16 h-16 rounded-2xl bg-white/5 p-2 object-contain" />}
          <div>
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight leading-tight">{c.title}</h1>
            <div className="text-xs text-muted-foreground mt-1">{co?.hq} · {co?.industry}</div>
          </div>
        </div>
        <div className="flex items-center gap-4 mt-3 mb-6"><ReadingTime text={c.intro} /><LastUpdated iso={p.updatedAt} /><span className="text-[10px] px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300 border border-purple-500/30">AI-generated · verify before decisions</span></div>
        <p className="text-muted-foreground leading-relaxed">{c.intro}</p>

        <div className="mt-6"><CompanyMatchCard companySlug={slug} companyName={co?.name || slug} /></div>

        {c.hiring_trends?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Hiring trends</h2><ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.hiring_trends.map((m, i) => <li key={i}>{m}</li>)}</ul></section>
        )}

        {c.popular_roles?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Popular roles at {co?.name}</h2><div className="flex flex-wrap gap-2">{c.popular_roles.map((r, i) => <span key={i} className="text-xs px-3 py-1.5 rounded-full bg-purple-500/10 border border-purple-500/25 text-purple-300">{r}</span>)}</div></section>
        )}

        {c.tech_stack?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Typical tech stack</h2><div className="flex flex-wrap gap-2">{c.tech_stack.map((t, i) => <span key={i} className="text-xs px-2.5 py-1 rounded-md bg-secondary/60 border border-border/40">{t}</span>)}</div></section>
        )}

        {c.interview_process?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Interview process</h2><div className="space-y-3">{c.interview_process.map((s, i) => (
            <div key={i} className="p-4 rounded-2xl bg-secondary/30 border border-border/40"><div className="text-sm font-semibold text-purple-300">{i+1}. {s.stage}</div><div className="text-sm text-muted-foreground mt-1">{s.detail}</div></div>
          ))}</div></section>
        )}

        {c.salary_snapshot?.mid && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Salary snapshot</h2>
            <div className="grid md:grid-cols-4 gap-3">
              <div className="p-4 rounded-2xl bg-secondary/30 border border-border/40"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Junior</div><div className="text-lg text-purple-300 font-semibold mt-1">{c.salary_snapshot.junior}</div></div>
              <div className="p-4 rounded-2xl bg-secondary/30 border border-border/40"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Mid</div><div className="text-lg text-purple-300 font-semibold mt-1">{c.salary_snapshot.mid}</div></div>
              <div className="p-4 rounded-2xl bg-secondary/30 border border-border/40"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Senior</div><div className="text-lg text-purple-300 font-semibold mt-1">{c.salary_snapshot.senior}</div></div>
              <div className="p-4 rounded-2xl bg-secondary/30 border border-border/40"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">Principal</div><div className="text-lg text-purple-300 font-semibold mt-1">{c.salary_snapshot.principal}</div></div>
            </div>
            {c.salary_snapshot.note && <div className="text-xs text-muted-foreground mt-2">{c.salary_snapshot.note}</div>}
          </section>
        )}

        {c.resume_tips?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Resume tips for {co?.name}</h2><ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.resume_tips.map((m, i) => <li key={i}>{m}</li>)}</ul></section>
        )}

        {c.interview_tips?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">Interview tips</h2><ul className="space-y-2 text-sm text-muted-foreground list-disc pl-6">{c.interview_tips.map((m, i) => <li key={i}>{m}</li>)}</ul></section>
        )}

        {c.faqs?.length > 0 && (
          <section className="mt-8"><h2 className="text-xl font-semibold mb-3">FAQs</h2><div className="space-y-4">{c.faqs.map((f, i) => (
            <div key={i} className="p-4 rounded-2xl border border-border/40 bg-secondary/30"><div className="font-medium text-sm mb-1">{f.q}</div><div className="text-sm text-muted-foreground leading-relaxed">{f.a}</div></div>
          ))}</div></section>
        )}

        <ShareButtons url={`${process.env.NEXT_PUBLIC_BASE_URL || ''}/company/${slug}`} title={c.title} />
        <div className="mt-4 flex justify-end"><AIFeedback feature="company_guide" responseId={`${slug}:${p.updatedAt}`} /></div>
        <RelatedLinks items={related} />
      </main>
      <MarketingFooter />
    </div>
  )
}
