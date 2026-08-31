import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

export async function GET() {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '')
  //
  // ROBOTS RULES
  // ------------
  // Google uses "longest match wins" for path prefixes, so `Allow` directives
  // with a MORE SPECIFIC prefix always override a broader `Disallow`. That's how
  // we let public SEO pages (/resume-examples/*, /interview-questions/*, etc.)
  // remain crawlable while still blocking the authenticated dashboard
  // (/resume, /interview, /roadmap, etc.).
  //
  // Every dashboard path is also disallowed with an explicit trailing-slash form
  // (`/resume/`) alongside the bare form so both are covered without a
  // prefix collision.
  //
  const body = [
    'User-agent: *',
    'Allow: /',
    '',
    '# Public SEO pages — explicitly allowed (override the broader dashboard disallows below)',
    'Allow: /resume-examples/',
    'Allow: /interview-questions/',
    'Allow: /career-roadmap/',
    'Allow: /company/',
    'Allow: /salary/',
    '',
    '# Authenticated dashboard — not crawlable',
    'Disallow: /api/',
    'Disallow: /admin',
    'Disallow: /admin/',
    'Disallow: /dashboard',
    'Disallow: /dashboard/',
    'Disallow: /resume',
    'Disallow: /resume/',
    'Disallow: /ats',
    'Disallow: /ats/',
    'Disallow: /jobs',
    'Disallow: /jobs/',
    'Disallow: /applications',
    'Disallow: /applications/',
    'Disallow: /coach',
    'Disallow: /coach/',
    'Disallow: /interview',
    'Disallow: /interview/',
    'Disallow: /roadmap',
    'Disallow: /roadmap/',
    'Disallow: /timeline',
    'Disallow: /timeline/',
    'Disallow: /achievements',
    'Disallow: /achievements/',
    'Disallow: /reports',
    'Disallow: /reports/',
    'Disallow: /analytics',
    'Disallow: /analytics/',
    'Disallow: /settings',
    'Disallow: /settings/',
    '',
    '# Internal tools — no public search intent',
    'Disallow: /mic-test',
    'Disallow: /design-system',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n')
  return new NextResponse(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, s-maxage=86400' } })
}
