// Proves the sitemap <lastmod> fix (this pass): categoryAndSlugForUrl()
// correctly identifies which URLs belong to a real, per-page-tracked
// programmatic SEO category, and correctly returns null for everything
// that does NOT have a real per-page date available (static marketing
// pages, content-array pages) — those must get no <lastmod> in the
// sitemap route, never a fabricated one. Pure, zero-@-imports beyond the
// taxonomy module itself (no Mongo, no network), matching the smoke-test
// pattern already used across the repo (gap-tiers.js, variant-eligibility.js).
import { categoryAndSlugForUrl, CATEGORIES } from '../services/seo/taxonomy.js'

let fails = 0
function check(cond, msg) { if (!cond) { console.error('FAIL:', msg); fails++ } else { console.log('ok:', msg) } }

// --- Real per-page-tracked categories: must extract category + slug ---
check(JSON.stringify(categoryAndSlugForUrl('https://notcookedjobs.com/resume-examples/product-manager')) === JSON.stringify({ category: 'resume-examples', slug: 'product-manager' }), 'resume-examples URL extracts category+slug')
check(JSON.stringify(categoryAndSlugForUrl('https://notcookedjobs.com/interview-questions/data-analyst')) === JSON.stringify({ category: 'interview-questions', slug: 'data-analyst' }), 'interview-questions URL extracts category+slug')
check(JSON.stringify(categoryAndSlugForUrl('https://notcookedjobs.com/career-roadmap/software-engineer')) === JSON.stringify({ category: 'career-roadmap', slug: 'software-engineer' }), 'career-roadmap URL extracts category+slug')
check(JSON.stringify(categoryAndSlugForUrl('https://notcookedjobs.com/salary/product-manager-in')) === JSON.stringify({ category: 'salary', slug: 'product-manager-in' }), 'salary URL (composite role-country slug) extracts category+slug')
check(JSON.stringify(categoryAndSlugForUrl('https://notcookedjobs.com/company/google')) === JSON.stringify({ category: 'company', slug: 'google' }), 'company URL extracts category+slug')
check(CATEGORIES.length === 5, 'exactly 5 known programmatic categories (matches taxonomy.js CATEGORIES)')

// --- Everything else: must return null, never a guessed category ---
check(categoryAndSlugForUrl('https://notcookedjobs.com/') === null, 'homepage has no category match (must get no lastmod, not a fake one)')
check(categoryAndSlugForUrl('https://notcookedjobs.com/pricing') === null, 'static marketing page has no category match')
check(categoryAndSlugForUrl('https://notcookedjobs.com/blog/some-article') === null, 'content-array page (blog) has no category match — not tracked in seo_pages')
check(categoryAndSlugForUrl('https://notcookedjobs.com/blueprints/become-a-pm') === null, 'content-array page (blueprints) has no category match')
check(categoryAndSlugForUrl('') === null, 'empty string does not crash, returns null')
check(categoryAndSlugForUrl(undefined) === null, 'undefined does not crash, returns null')
check(categoryAndSlugForUrl('https://notcookedjobs.com/resume-examples/') === null, 'category prefix with no slug does not falsely match')

console.log(fails ? `\n${fails} FAILURES` : '\nAll sitemap-lastmod checks passed.')
process.exit(fails ? 1 : 0)
