// SEO service — fetches or lazy-generates cached SEO pages.
// On cache MISS: generates via AI, persists to `seo_pages`, returns immediately.
// On cache HIT:  returns Mongo doc without AI call.
// Admin can force regenerate.
//
// Nov 2026 — placeholder pages. Until this release a page whose AI call took longer than the 20-second wait was saved as a placeholder
// ("This guide is being generated...") marked as published, the finished AI answer was thrown away, and the placeholder was served for
// ever. In a sample of 499 live pages 97% of the interview-question pages were placeholders (the longest answers, so the ones that most
// often ran past 20 seconds). Now:
//   - a visitor still waits at most `timeoutMs` for a page that has to be written, but the AI call is NOT abandoned: when it finishes
//     the real page is saved, and the next visit gets it;
//   - a placeholder is shown to that visitor only and is never saved;
//   - a placeholder saved by an older release is tried again on the next visit (and then at most every RETRY_AFTER_FAILURE_MS);
//   - only a few pages are written at once, so a crawler walking the library cannot start hundreds of AI calls together.
import { SeoPageMongoRepository } from '@/repositories/mongo/seo.mongo.repo'
import { generateForCategory } from './generator'
import { CATEGORIES, CATEGORY_META, findCompany, findCountry, isKnownRole, splitSalarySlug, slugify, unslugify, getRelatedPages, enumerateSeoUrls } from './taxonomy'
import { isPlaceholderPage } from '@/lib/seo-policy'

export const MAX_PARALLEL_GENERATIONS = 3
export const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000
const LASTMOD_CACHE_MS = 10 * 60 * 1000

// A real page has an introduction of some length and at least one question with its answer (all five writers ask the AI for both: an
// introduction of 180 to 300 words and six questions). An answer that comes back as `{}`, or with only a title, is not a page: saved, it
// would be served as a finished page for ever, and on a forced regenerate it would replace a good page. It is refused before it is saved,
// so the visitor sees the usual placeholder and the page is tried again after RETRY_AFTER_FAILURE_MS.
export const MIN_INTRO_CHARS = 100
export function hasUsableContent(content) {
  if (!content || typeof content !== 'object') return false
  const intro = typeof content.intro === 'string' ? content.intro.trim() : ''
  const faqs = Array.isArray(content.faqs) ? content.faqs.filter((f) => f && String(f.q || '').trim() && String(f.a || '').trim()) : []
  return intro.length >= MIN_INTRO_CHARS && faqs.length >= 1
}

function isValidSlug(category, slug) {
  if (!CATEGORIES.includes(category)) return false
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) return false
  if (category === 'company') return !!findCompany(slug)
  if (category === 'salary') { const p = splitSalarySlug(slug); return !!(p && isKnownRole(p.roleSlug)) }
  return isKnownRole(slug)
}

export class SeoService {
  // `repo` and `generate` can be replaced (the tests pass fakes); the live service uses the Mongo repository and the real generator.
  constructor({ repo, generate, now } = {}) {
    this.repo = repo || new SeoPageMongoRepository()
    this.generate = generate || generateForCategory
    this.now = now || (() => Date.now())
    this.inflight = new Map()     // "category::slug" -> promise of the saved page, while the AI is still writing it
    this.failedAt = new Map()     // "category::slug" -> when the last attempt failed
    this._lastmods = null         // { at, map }
  }

  async getOrGenerate(category, slug, { regenerate = false, timeoutMs = 20000 } = {}) {
    if (!isValidSlug(category, slug)) return { error: 'not_found', code: 404 }
    const key = `${category}::${slug}`

    if (!regenerate) {
      const cached = await this.repo.findByKey(category, slug)
      if (cached && cached.content) {
        if (!isPlaceholderPage(cached)) return { ...cached, cache: 'hit' }
        // A placeholder saved by an older release: look again for the real page, but not on every visit after a failed try.
        if (this._failedRecently(key)) return { ...cached, cache: 'placeholder' }
      } else if (this._failedRecently(key) && !this.inflight.has(key)) {
        return this._placeholder(category, slug, 'recent_failure')
      }
    }

    try {
      // Another visitor's call may have saved the page after the read above (its in-flight entry is cleared a moment after the save).
      // Look once more before paying for a second AI call. (Two visitors cannot both start a call: _write looks for a call in flight and
      // starts one without awaiting in between, so the second visitor joins the first.)
      if (!regenerate && !this.inflight.has(key)) {
        const again = await this.repo.findByKey(category, slug)
        if (again && again.content && !isPlaceholderPage(again)) return { ...again, cache: 'hit' }
      }
      const saved = await this._write(category, slug, key, timeoutMs)
      return { ...saved, cache: 'miss' }
    } catch (e) {
      // Too busy is not a failure of this page, so it does not start the waiting period.
      if (e.message !== 'busy') this.failedAt.set(key, this.now())
      return this._placeholder(category, slug, e.message)
    }
  }

  _failedRecently(key) {
    const at = this.failedAt.get(key)
    return !!at && this.now() - at < RETRY_AFTER_FAILURE_MS
  }

  // Start (or join) the AI call for one page and wait up to `timeoutMs` for it. If the wait ends first the call keeps running and saves the
  // page when it finishes.
  _write(category, slug, key, timeoutMs) {
    let run = this.inflight.get(key)
    if (!run) {
      if (this.inflight.size >= MAX_PARALLEL_GENERATIONS) return Promise.reject(new Error('busy'))
      run = Promise.resolve()
        .then(() => this.generate({ category, slug }))
        .then(async (content) => {
          if (!hasUsableContent(content)) throw new Error('empty_content')
          const saved = await this.repo.upsertByKey(category, slug, {
            content, title: content.title, meta_description: content.meta_description,
            published: true, fallback: false, generatedAt: new Date(this.now()).toISOString(),
          })
          this.failedAt.delete(key)
          return saved
        })
        .finally(() => { this.inflight.delete(key) })
      this.inflight.set(key, run)
    }
    let timer
    const waitedOut = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs) })
    return Promise.race([run, waitedOut]).finally(() => clearTimeout(timer))
  }

  // What a visitor sees while the real page is not ready. Never saved, and the page marks itself "noindex".
  // The reason is kept in `reason`, not `error`: the pages read `error` as "this page does not exist" (404).
  _placeholder(category, slug, reason) {
    const stub = this._fallbackStub(category, slug)
    return { category, slug, content: stub, title: stub.title, meta_description: stub.meta_description, published: false, fallback: true, cache: 'fallback', reason }
  }

  _fallbackStub(category, slug) {
    const meta = CATEGORY_META[category] || {}
    let label = unslugify(slug)
    if (category === 'salary') { const p = splitSalarySlug(slug); if (p) { const c = findCountry(p.country); label = `${unslugify(p.roleSlug)} in ${c?.label || p.country.toUpperCase()}` } }
    else if (category === 'company') { const co = findCompany(slug); if (co) label = co.name }
    const title = `${meta.label || 'Guide'}: ${label}`
    return {
      title, meta_description: `${meta.intro || ''} for ${label} — curated by Not Cooked Jobs.`,
      intro: 'This guide is being written and should be ready in about a minute. Please refresh the page shortly, or ask the AI Career Coach for an instant answer.',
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
  // A placeholder row is left out: its date is the date of a failed attempt, not of a page.
  // The answer is kept for ten minutes so a crawler fetching the sitemap repeatedly does not rescan the collection each time.
  async lastmodMap() {
    if (this._lastmods && this.now() - this._lastmods.at < LASTMOD_CACHE_MS) return this._lastmods.map
    try {
      const rows = await this.repo.listLastmods()
      const map = new Map()
      for (const r of rows) if (r.lastmod && !r.placeholder) map.set(`${r.category}::${r.slug}`, r.lastmod)
      this._lastmods = { at: this.now(), map }
      return map
    } catch (_) {
      return new Map()
    }
  }
}

export const seoService = new SeoService()
