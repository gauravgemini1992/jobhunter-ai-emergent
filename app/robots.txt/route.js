import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

export async function GET() {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '')
  const body = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /dashboard',
    'Disallow: /resume',
    'Disallow: /ats',
    'Disallow: /jobs',
    'Disallow: /applications',
    'Disallow: /coach',
    'Disallow: /interview',
    'Disallow: /roadmap',
    'Disallow: /timeline',
    'Disallow: /achievements',
    'Disallow: /reports',
    'Disallow: /analytics',
    'Disallow: /settings',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n')
  return new NextResponse(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, s-maxage=86400' } })
}
