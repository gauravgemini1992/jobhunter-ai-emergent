// SEO service — fetches or lazy-generates cached SEO pages.
// On cache MISS: generates via AI, persists to `seo_pages`, returns immediately.
// On cache HIT:  returns Mongo doc without AI call.
// Admin can force regenerate.
import { SeoPageMongoRepository } from '@/repositories/mongo/seo.mongo.repo'
import { generateForCategory } from './generator'
import { CATEGORIES, CATEGORY_META, findCompany, findCountry, isKnownRole, splitSalarySlug, slugify, unslugify, getRelatedPages, enumerateSeoUrls } from './taxonomy'

function isValidSlug(category, slug) {
  if (!CATEGORIES.includes(category)) return false
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) return false
  if (category === 'company') return !!findCompany(slug)
  if (category === 'salary') { const p = splitSalarySlug(slug); return !!(p && isKnownRole(p.roleSlug)) }
  return isKnownRole(slug)
}

class SeoService {
  repo = new SeoPageMongoRepository()

  async getOrGenerate(category, slug, { regenerate = false, timeoutMs = 20000 } = {}) {
    if (!isValidSlug(category, slug)) return { error: 'not_found', code: 404 }

    if (!regenerate) {
      const cached = await this.repo.findByKey(category, slug)
      if (cached && cached.content) {
        return { ...cached, cache: 'hit' }
      }
    }

    try {
      const content = await Promise.race([
        generateForCategory({ category, slug }),
        new Promise((_, r) => setTimeout(() => r(new Error('timeout')), timeoutMs)),
      ])
      const saved = await this.repo.upsertByKey(category, slug, {
        content,
        title: content.title,
        meta_description: content.meta_description,
        published: true,
        generatedAt: new Date().toISOString(),
      })
      return { ...saved, cache: 'miss' }
    } catch (e) {
      // Fallback stub so the page still renders — crawlers still get something indexable.
      const stub = this._fallbackStub(category, slug)
      const saved = await this.repo.upsertByKey(category, slug, {
        content: stub, title: stub.title, meta_description: stub.meta_description,
        published: true, generatedAt: new Date().toISOString(), fallback: true,
      })
      return { ...saved, cache: 'fallback', error: e.message }
    }
  }

  _fallbackStub(category, slug) {
    const meta = CATEGORY_META[category] || {}
    let label = unslugify(slug)
    if (category === 'salary') { const p = splitSalarySlug(slug); if (p) { const c = findCountry(p.country); label = `${unslugify(p.roleSlug)} in ${c?.label || p.country.toUpperCase()}` } }
    else if (category === 'company') { const co = findCompany(slug); if (co) label = co.name }
    const title = `${meta.label || 'Guide'}: ${label}`
    return {
      title, meta_description: `${meta.intro || ''} for ${label} — curated by Not Cooked Jobs.`,
      intro: 'This guide is being generated. Please refresh in a moment or use the AI Career Coach for an instant answer.',
      faqs: [], stub: true,
    }
  }

  async list(opts) { return this.repo.list(opts) }
  async count(filter) { return this.repo.count(filter) }
  async setPublished(category, slug, published) { return this.repo.setPublished(category, slug, published) }
  async remove(category, slug) { return this.repo.removeByKey(category, slug) }

  async related(category, slug) {
    const roleSlug = category === 'salary' ? splitSalarySlug(slug)?.roleSlug : slug
    const role = roleSlug ? unslugify(roleSlug) : ''
    return getRelatedPages({ category, slug: roleSlug, role })
  }

  // For sitemap
  urls(baseUrl) { return enumerateSeoUrls(baseUrl) }

  // Real per-page lastmod, keyed as "category::slug" for O(1) lookup by the
  // sitemap route. Never fabricates a date: a page with no matching row here
  // (a static marketing page, an unrendered/never-generated programmatic
  // page) gets no entry, and the caller must omit <lastmod> rather than
  // invent one. Fails soft (empty map) if Mongo is briefly unreachable —
  // the sitemap should still render without lastmod data rather than 500.
  async lastmodMap() {
    try {
      const rows = await this.repo.listLastmods()
      const map = new Map()
      for (const r of rows) if (r.lastmod) map.set(`${r.category}::${r.slug}`, r.lastmod)
      return map
    } catch (_) {
      return new Map()
    }
  }
}

export const seoService = new SeoService()
