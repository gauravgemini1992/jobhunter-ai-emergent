import Link from 'next/link'
import { notFound } from 'next/navigation'
import { MarketingPageShell } from '@/packages/seo/MarketingPageShell'
import { BreadcrumbJsonLd, OrganizationJsonLd, ArticleJsonLd, FAQJsonLd } from '@/packages/seo/JsonLd'
import { getBySlug, listAll, listRelated, CATEGORIES } from '@/content/articles'
import { nextStepFor } from '@/content/article-next-step'
import { Clock, Share2 } from 'lucide-react'
import { ReadingProgressBar, ArticleToolbar, StickyTOC } from '@/packages/reading/ReadingExperience'
import { ArticleCta } from './ArticleCta'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com'

// Only the slugs that generateStaticParams lists exist. Any other address answers a real 404 page; before this, an unknown
// address answered 200 ("found") with a noindex tag, which search engines report as a soft 404.
export const dynamicParams = false
export function generateStaticParams() {
  return listAll().map(a => ({ slug: a.slug }))
}

export async function generateMetadata({ params }) {
  const { slug } = await params
  const a = getBySlug(slug)
  if (!a) return { title: 'Not found' }
  const url = `${BASE}/blog/${a.slug}`
  const ogImage = `${BASE}/api/og?title=${encodeURIComponent(a.title)}&category=${encodeURIComponent(CATEGORIES[a.category]?.label || a.category)}`
  return {
    title: a.seoTitle || a.title,
    description: a.description,
    alternates: { canonical: `/blog/${a.slug}` },
    openGraph: { title: a.title, description: a.description, url, siteName: 'Not Cooked Jobs', type: 'article',
      publishedTime: a.publishedAt, modifiedTime: a.updatedAt, authors: [a.author || 'Not Cooked Jobs'], tags: a.tags,
      images: [{ url: ogImage, width: 1200, height: 630, alt: a.title }] },
    twitter: { card: 'summary_large_image', title: a.title, description: a.description, images: [ogImage] },
    keywords: a.tags,
  }
}

export default async function BlogArticlePage({ params }) {
  const { slug } = await params
  const a = getBySlug(slug)
  if (!a) notFound()
  const related = listRelated(slug)
  const catLabel = CATEGORIES[a.category]?.label || a.category
  const url = `${BASE}/blog/${a.slug}`
  const step = nextStepFor(a.category)

  return (
    <>
      <ReadingProgressBar />
      <StickyTOC sections={(a.sections || []).map(s => s.h2)} />
      <OrganizationJsonLd />
      <BreadcrumbJsonLd items={[{ label: 'Home', href: '/' }, { label: 'Blog', href: '/blog' }, { label: a.title, href: `/blog/${a.slug}` }]} />
      <ArticleJsonLd headline={a.title} description={a.description} datePublished={a.publishedAt} dateModified={a.updatedAt}
        image={`${BASE}/api/og?title=${encodeURIComponent(a.title)}`} author={a.author || 'Not Cooked Jobs'} />
      <FAQJsonLd faqs={a.faqs || []} />

      <MarketingPageShell eyebrow={a.hero?.eyebrow || catLabel} title={a.hero?.title || a.title} emphasis={a.hero?.emphasis} tone={a.hero?.tone || (CATEGORIES[a.category]?.color) || 'gold'}
        subtitle={a.description} backHref="/blog" backLabel="All essays">
        <div className="not-prose flex flex-wrap items-center gap-3 text-[11px] uppercase tracking-[0.24em] text-muted-foreground mb-4">
          <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> {a.readMinutes} min read</span>
          <span className="opacity-40">·</span>
          <span>Published {a.publishedAt}</span>
          {a.updatedAt && a.updatedAt !== a.publishedAt && (<><span className="opacity-40">·</span><span>Updated {a.updatedAt}</span></>)}
        </div>

        {(a.sections || []).map((s, i) => (
          <section key={i} id={`s-${i}`} className="scroll-mt-24 [&_p+p]:mt-4">
            <h2>{s.h2}</h2>
            {(s.body || []).map((p, j) => (<p key={j}>{p}</p>))}
          </section>
        ))}

        <section id="next-step" className="scroll-mt-24">
          <h2>{step.heading}</h2>
          <p>{step.text}</p>
          <ArticleCta step={step} className="mt-4" />
        </section>

        <section>
          <h2>Tools for this essay</h2>
          <ArticleToolbar url={url} title={a.title} />
        </section>

        {a.faqs?.length > 0 && (
          <section>
            <h2>FAQ</h2>
            <ul>
              {a.faqs.map((f) => (<li key={f.q}><strong>{f.q}</strong> {f.a}</li>))}
            </ul>
          </section>
        )}

        <section>
          <h2>Share this essay</h2>
          <div className="not-prose flex flex-wrap gap-2">
            <a href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`} target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition"><Share2 className="inline h-3 w-3 mr-1" />LinkedIn</a>
            <a href={`https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(a.title)}`} target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition">X</a>
            <a href={`https://www.threads.net/intent/post?text=${encodeURIComponent(a.title + ' ' + url)}`} target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition">Threads</a>
            <a href={`https://api.whatsapp.com/send?text=${encodeURIComponent(a.title + ' ' + url)}`} target="_blank" rel="noopener noreferrer" className="text-[11px] uppercase tracking-[0.22em] rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 hover:border-primary/40 transition">WhatsApp</a>
          </div>
        </section>

        {related.length > 0 && (
          <section>
            <h2>Read next</h2>
            <div className="not-prose grid gap-3 md:grid-cols-2 mt-2">
              {related.map((r) => (
                <Link key={r.slug} href={`/blog/${r.slug}`} className="glass rounded-2xl p-4 hover:border-primary/40 transition">
                  <div className="text-[10px] uppercase tracking-[0.28em] text-primary/80">{CATEGORIES[r.category]?.label || r.category}</div>
                  <div className="mt-2 font-display text-lg leading-tight">{r.title}</div>
                </Link>
              ))}
            </div>
          </section>
        )}
      </MarketingPageShell>
    </>
  )
}
