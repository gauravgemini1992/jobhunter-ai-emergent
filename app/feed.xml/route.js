// RSS feed built from the same content registry that powers /blog.
import { NextResponse } from 'next/server'
import { listAll, CATEGORIES } from '@/content/articles'

export const runtime = 'nodejs'
export const revalidate = 3600

function xmlEscape(s = '') { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;') }

export async function GET() {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || 'https://www.notcookedjobs.com').replace(/\/$/, '')
  const articles = listAll()
  const items = articles.map(a => `  <item>
    <title>${xmlEscape(a.title)}</title>
    <link>${base}/blog/${a.slug}</link>
    <guid isPermaLink="true">${base}/blog/${a.slug}</guid>
    <pubDate>${new Date(a.publishedAt).toUTCString()}</pubDate>
    <description>${xmlEscape(a.description)}</description>
    <category>${xmlEscape(CATEGORIES[a.category]?.label || a.category)}</category>
    <author>hello@notcookedjobs.com (${xmlEscape(a.author || 'Not Cooked Jobs')})</author>
  </item>`).join('\n')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>Not Cooked Jobs — Blog</title>
  <link>${base}/blog</link>
  <atom:link href="${base}/feed.xml" rel="self" type="application/rss+xml" />
  <description>Notes on careers, AI, and craft — from the team building the Career OS.</description>
  <language>en</language>
  <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${items}
</channel>
</rss>`
  return new NextResponse(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } })
}
