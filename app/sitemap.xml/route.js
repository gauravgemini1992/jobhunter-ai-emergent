// Dynamic sitemap.xml — enumerates every static + programmatic SEO URL.
//
// <lastmod> fix (this pass): every URL used to get the exact same
// `new Date().toISOString()` computed at request time, regardless of
// whether that page's content had ever actually changed — a real, live bug
// (confirmed against production during this session's migration-readiness
// audit). Real per-page timestamps exist for every generated programmatic
// SEO page (resume-examples/interview-questions/career-roadmap/salary/
// company) — they're already stored as `updatedAt` on each `seo_pages` doc
// whenever it's generated or regenerated (see repositories/mongo/
// seo.mongo.repo.js). For any URL with no such record (static marketing
// pages, content-array pages that don't live in seo_pages, or a
// programmatic page that's never actually been rendered/cached yet),
// <lastmod> is omitted entirely rather than filled with an invented date —
// omitting it is valid per the sitemap protocol, and Google explicitly
// ignores lastmod it doesn't trust anyway, but silently fabricating one
// contradicts the accuracy this file exists to provide.
import { NextResponse } from 'next/server'
import { seoService } from '@/services/seo/seo.service'
import { categoryAndSlugForUrl } from '@/services/seo/taxonomy'

export const runtime = 'nodejs'
export const revalidate = 3600 // regenerate hourly

export async function GET() {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '')
  const urls = seoService.urls(base)
  const lastmods = await seoService.lastmodMap()

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => {
    const found = categoryAndSlugForUrl(u.loc)
    const lastmod = found ? lastmods.get(`${found.category}::${found.slug}`) : null
    return `  <url>
    <loc>${u.loc}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}
    <changefreq>${u.changefreq || 'weekly'}</changefreq>
    <priority>${(u.priority ?? 0.7).toFixed(1)}</priority>
  </url>`
  }).join('\n')}
</urlset>`
  return new NextResponse(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } })
}
