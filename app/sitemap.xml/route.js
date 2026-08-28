// Dynamic sitemap.xml — enumerates every static + programmatic SEO URL.
import { NextResponse } from 'next/server'
import { seoService } from '@/services/seo/seo.service'

export const runtime = 'nodejs'
export const revalidate = 3600 // regenerate hourly

export async function GET() {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '')
  const urls = seoService.urls(base)
  const now = new Date().toISOString()
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${now}</lastmod>
    <changefreq>${u.changefreq || 'weekly'}</changefreq>
    <priority>${(u.priority ?? 0.7).toFixed(1)}</priority>
  </url>`).join('\n')}
</urlset>`
  return new NextResponse(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } })
}
