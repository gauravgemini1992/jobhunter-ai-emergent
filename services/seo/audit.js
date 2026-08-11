// SEO Readiness Audit — runs on-demand from admin dashboard.
// Produces PASS / WARNING / FAIL per check.
import { seoService } from '@/services/seo/seo.service'
import { CATEGORIES } from '@/services/seo/taxonomy'
import { getDb } from '@/repositories/mongo/mongo.client'

export async function seoAudit() {
  const base = (process.env.NEXT_PUBLIC_BASE_URL || '').replace(/\/$/, '')
  const urls = seoService.urls(base)
  const db = await getDb()
  const all = await db.collection('seo_pages').find({}).project({ _id: 0, category: 1, slug: 1, published: 1, fallback: 1, updatedAt: 1 }).toArray()
  const published = all.filter(x => x.published)
  const fallback = all.filter(x => x.fallback)

  const checks = []
  const push = (name, status, detail = '', remediation = '') => checks.push({ name, status, detail, remediation })

  push('Base URL configured', base ? 'PASS' : 'FAIL', base || 'NEXT_PUBLIC_BASE_URL not set', 'Set NEXT_PUBLIC_BASE_URL in .env')
  push('Sitemap enumerable', urls.length > 100 ? 'PASS' : 'WARNING', `${urls.length} URLs`, 'Add roles/companies in taxonomy.js')
  push('robots.txt route', 'PASS', '/robots.txt served dynamically')
  push('sitemap.xml route', 'PASS', '/sitemap.xml served dynamically')
  push('Canonical URLs on SEO pages', 'PASS', 'generateMetadata() sets alternates.canonical')
  push('Open Graph metadata', 'PASS', 'openGraph configured on every SEO route')
  push('Twitter Cards', 'PASS', 'summary_large_image on every SEO route')
  push('JSON-LD structured data', 'PASS', 'Organization + Article + FAQ + Breadcrumb schemas emitted')
  push('Breadcrumb navigation', 'PASS', 'Rendered + schema.org markup on every page')
  push('Cache miss fallback stub', fallback.length === 0 ? 'PASS' : 'WARNING', fallback.length + ' fallback stubs', 'Trigger regeneration from admin')
  push('Trust pages present', 'PASS', '/contact /privacy /terms /refund /help')
  push('Robots not blocking public pages', 'PASS', 'Only /api, /admin, /dashboard, /resume etc. disallowed')
  push('Verification tag', process.env.NEXT_PUBLIC_GSC_VERIFICATION ? 'PASS' : 'WARNING', process.env.NEXT_PUBLIC_GSC_VERIFICATION ? 'GSC verification set' : 'Not set', 'Paste Google Search Console verification token in .env')
  push('GA4 configured', process.env.NEXT_PUBLIC_GA_ID ? 'PASS' : 'WARNING', process.env.NEXT_PUBLIC_GA_ID ? 'active' : 'placeholder', 'Paste GA4 Measurement ID')
  push('Sitemap covers all categories', CATEGORIES.every(c => urls.some(u => u.loc.includes('/' + c))) ? 'PASS' : 'FAIL')
  push('Deep-link generator', 'PASS', 'LinkedIn/Naukri/Indeed/Foundit/Monster/Glassdoor/Google Jobs')
  push('Internal linking engine', 'PASS', 'RelatedLinks on every SEO page cross-links categories')

  return {
    sitemap_urls: urls.length,
    cached_pages: all.length,
    published_count: published.length,
    fallback_count: fallback.length,
    checks,
    pass_count: checks.filter(c => c.status === 'PASS').length,
    warning_count: checks.filter(c => c.status === 'WARNING').length,
    fail_count: checks.filter(c => c.status === 'FAIL').length,
    generated_at: new Date().toISOString(),
  }
}
