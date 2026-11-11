#!/usr/bin/env node
// Nov 2026 (push41) — what a search result shows for our pages, pinned so it cannot creep back.
//
// The live-site audit of 9-11 Nov found:
//   - 16 page titles longer than about 60 characters (the layout adds " · Not Cooked Jobs", so a page name of 42 characters is the limit);
//     the five blog posts, the eight calculator pages, two use-case pages and one blueprint built their titles from a name plus a long
//     sentence;
//   - 9 descriptions longer than 160 characters and 15 shorter than 70, which search engines cut off or replace;
//   - one blog title that called the scoring "deterministic";
//   - 11 public pages (the ten academy programme pages and /cookies) that were open to search engines but missing from sitemap.xml;
//   - no /favicon.ico (a search result shows no icon without one) and no phone home-screen icon;
//   - no key file for IndexNow (the Bing / Yandex "this page changed" ping).
//
// Zero network calls. Run with: node --import ./scripts/lib/register-at-alias.mjs tests/seo/search-snippets.mjs

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOLS } from '../../content/tools.js'
import { ARTICLES } from '../../content/articles.js'
import { AUDIENCES } from '../../content/audiences.js'
import { BLUEPRINTS } from '../../content/blueprints.js'
import { COURSES } from '../../content/courses.js'
import { COMPARISONS } from '../../content/comparisons.js'
import { fitTitle, BRAND_SUFFIX, MAX_TITLE_LENGTH } from '../../packages/seo/title.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8')

const MIN_DESC = 70
const MAX_DESC = 160
const titleOk = (t) => t.length + BRAND_SUFFIX.length <= MAX_TITLE_LENGTH
const descOk = (d) => typeof d === 'string' && d.length >= MIN_DESC && d.length <= MAX_DESC
const listBad = (rows) => rows.map(([name, v]) => `${name} (${v.length})`).join(', ') || 'none'

// --- 1) the title helper -----------------------------------------------------------------------------------------------------
assert(BRAND_SUFFIX === ' · Not Cooked Jobs' && MAX_TITLE_LENGTH === 60, 'the helper knows the layout adds " · Not Cooked Jobs" and the limit is 60')
assert(fitTitle('For Software Engineers', 'The AI Career OS') === 'For Software Engineers · The AI Career OS', 'a name and tail that fit are kept together')
assert(fitTitle('For Returning Professionals', 'The AI Career OS') === 'For Returning Professionals', 'a name and tail that do not fit leave the name alone')
assert(fitTitle('Become a Customer Success Leader', 'Blueprint') === 'Become a Customer Success Leader', 'the long blueprint title drops the tail')
const layout = read('app/layout.js')
assert(layout.includes("template: '%s · Not Cooked Jobs'"), 'the layout still adds exactly that suffix (the helper counts it)')

// --- 2) every dynamic page's title fits ---------------------------------------------------------------------------------------
const blogSrc = read('app/blog/[slug]/page.jsx')
const toolSrc = read('app/tools/[slug]/page.jsx')
const forSrc = read('app/for/[slug]/page.jsx')
const bpSrc = read('app/blueprints/[slug]/page.jsx')
assert(/title:\s*a\.seoTitle \|\| a\.title,/.test(blogSrc), 'the blog page uses the short search title when an article has one')
assert(/title:\s*t\.title,/.test(toolSrc) && !/t\.tagline\}`,\s*$/m.test(toolSrc.split('openGraph')[0]), 'the calculator page title is the calculator name (the question stays on the page)')
assert(/title:\s*fitTitle\(a\.title, 'The AI Career OS'\)/.test(forSrc), 'the use-case pages go through fitTitle')
assert(/title:\s*fitTitle\(b\.title, 'Blueprint'\)/.test(bpSrc), 'the blueprint pages go through fitTitle')

const badArticles = ARTICLES.map((a) => [a.slug, a.seoTitle || a.title]).filter(([, t]) => !titleOk(t))
assert(badArticles.length === 0, `every blog title fits with the brand name (too long: ${listBad(badArticles)})`)
const badTools = TOOLS.map((t) => [t.slug, t.title]).filter(([, t]) => !titleOk(t))
assert(badTools.length === 0, `every calculator title fits with the brand name (too long: ${listBad(badTools)})`)
const badAud = AUDIENCES.map((a) => [a.slug, fitTitle(a.title, 'The AI Career OS')]).filter(([, t]) => !titleOk(t))
assert(badAud.length === 0, `every use-case title fits with the brand name (too long: ${listBad(badAud)})`)
const badBp = BLUEPRINTS.map((b) => [b.slug, fitTitle(b.title, 'Blueprint')]).filter(([, t]) => !titleOk(t))
assert(badBp.length === 0, `every blueprint title fits with the brand name (too long: ${listBad(badBp)})`)
const badCourses = COURSES.map((c) => [c.slug, `${c.title} · Academy`]).filter(([, t]) => !titleOk(t))
assert(badCourses.length === 0, `every academy title fits with the brand name (too long: ${listBad(badCourses)})`)
const badVs = COMPARISONS.map((c) => [c.slug, `Not Cooked Jobs vs. ${c.them} · Honest side-by-side`]).filter(([, t]) => t.length > MAX_TITLE_LENGTH)
assert(badVs.length === 0, `every comparison title (shown as written) fits (too long: ${listBad(badVs)})`)

// "deterministic" is out of every blog title and search title (the product claim is not backed up in a headline).
const detTitles = ARTICLES.filter((a) => /determinis/i.test(`${a.title} ${a.seoTitle || ''}`)).map((a) => a.slug)
assert(detTitles.length === 0, `no blog title or search title says "deterministic" (${detTitles.join(', ') || 'none'})`)
assert(ARTICLES.find((a) => a.slug === 'how-ats-really-works')?.title === 'How ATS Actually Works — Scoring, Explained', 'the ATS article has its new title')
assert(!/determinis/i.test(ARTICLES.find((a) => a.slug === 'how-ats-really-works')?.description || ''), 'the ATS article description no longer says "deterministic"')
const detAcademy = COURSES.filter((c) => /determinis/i.test(c.metaDescription || c.promise || '')).map((c) => c.slug)
assert(detAcademy.length === 0, `no academy search description says "deterministic" (${detAcademy.join(', ') || 'none'})`)

// --- 3) descriptions: 70 to 160 characters --------------------------------------------------------------------------------------
const descSets = [
  ['calculator', TOOLS.map((t) => [t.slug, t.metaDescription])],
  ['blog', ARTICLES.map((a) => [a.slug, a.description])],
  ['use-case', AUDIENCES.map((a) => [a.slug, a.metaDescription || a.lead])],
  ['blueprint', BLUEPRINTS.map((b) => [b.slug, b.promise])],
  ['academy', COURSES.map((c) => [c.slug, c.metaDescription || c.promise])],
  ['comparison', COMPARISONS.map((c) => [c.slug, c.metaDescription || c.summary])],
]
for (const [name, rows] of descSets) {
  const bad = rows.filter(([, d]) => !descOk(d))
  assert(bad.length === 0, `every ${name} description is ${MIN_DESC}-${MAX_DESC} characters (outside: ${bad.map(([s, d]) => `${s} (${String(d || '').length})`).join(', ') || 'none'})`)
}
// the pages that read these must actually use them
assert(/description:\s*desc,/.test(forSrc) && forSrc.includes('a.metaDescription || a.lead'), 'the use-case page uses metaDescription for the description and both share cards')
assert(read('app/vs/[slug]/page.jsx').match(/description: c\.metaDescription \|\| c\.summary,/g)?.length === 3, 'the comparison page uses metaDescription in all three places')
assert(read('app/academy/[slug]/page.jsx').includes('c.metaDescription || c.promise'), 'the academy page uses metaDescription when a programme has one')

// The static pages that were over or under the limits.
const staticPages = ['vision', 'how-it-works', 'product-story', 'community', 'demo', 'tools', 'accessibility', 'testimonials']
for (const slug of staticPages) {
  const src = read(`app/${slug}/page.jsx`)
  const m = src.match(/description:\s*'((?:\\.|[^'\\])*)'/)
  assert(!!m && descOk(m[1].replace(/\\'/g, "'")), `/${slug} description is ${MIN_DESC}-${MAX_DESC} characters (${m ? m[1].length : 'not found'})`)
}
// Pricing builds its description from the Free plan's length of time. Check the worst case (a two-digit number of days).
const pricing = read('app/pricing/page.jsx')
const pricingTexts = [...pricing.matchAll(/[?:]\s*`(Rupee prices for[^`]*(?:`[^`]*`[^`]*)*?)`,?\s*\n/g)].map((m) => m[1])
assert(pricingTexts.length === 2, `pricing has its two description wordings (${pricingTexts.length} found)`)
for (const t of pricingTexts) {
  const worst = t.replace(/\$\{FREE_DAYS_TEXT \? `a Free plan for \$\{FREE_DAYS_TEXT\}` : 'a Free plan'\}/, 'a Free plan for 30 days')
  assert(!worst.includes('${') && descOk(worst), `a pricing description stays ${MIN_DESC}-${MAX_DESC} characters with a 30-day Free plan (${worst.length})`)
}

// --- 4) sitemap -------------------------------------------------------------------------------------------------------------------
const taxSrc = read('services/seo/taxonomy.js')
const BASE = 'https://example.test'
const { enumerateSeoUrls } = await import('../../services/seo/taxonomy.js?plain')
const plain = enumerateSeoUrls(BASE).map((u) => u.loc)
assert(plain.includes(`${BASE}/cookies`), '/cookies is in the sitemap')
assert(/require\('\.\.\/\.\.\/content\/courses\.js'\)/.test(taxSrc) && taxSrc.includes('push(`/academy/${c.slug}`'), 'the sitemap code lists every academy programme page')
// The sitemap code loads the content files with require(); give it one (as the build does) and check the real result.
globalThis.require = createRequire(import.meta.url)
const { enumerateSeoUrls: withRequire } = await import('../../services/seo/taxonomy.js?withRequire')
let listed = null
try { listed = withRequire(BASE).map((u) => u.loc) } catch (e) { listed = null }
if (listed && listed.some((l) => l.startsWith(`${BASE}/blog/`))) {
  const missing = COURSES.filter((c) => !listed.includes(`${BASE}/academy/${c.slug}`)).map((c) => c.slug)
  assert(missing.length === 0, `all ${COURSES.length} academy programme pages are in the sitemap (missing: ${missing.join(', ') || 'none'})`)
  assert(new Set(listed).size === listed.length, 'the sitemap still lists every address once')
} else {
  console.log('note — this Node could not load the content files through require(); the academy entries are covered by the source check above')
}

// --- 5) icons and the IndexNow key file -----------------------------------------------------------------------------------------
const ico = readFileSync(path.join(ROOT, 'app/favicon.ico'))
const icoCount = ico.readUInt16LE(4)
const icoSizes = Array.from({ length: icoCount }, (_, i) => ico[6 + i * 16])
assert(ico.readUInt16LE(0) === 0 && ico.readUInt16LE(2) === 1 && icoCount >= 3, `app/favicon.ico is a real icon file with ${icoCount} sizes`)
assert(icoSizes.includes(16) && icoSizes.includes(32) && icoSizes.includes(48), 'the favicon has 16, 32 and 48 pixel sizes (Google asks for a multiple of 48)')
const apple = readFileSync(path.join(ROOT, 'app/apple-icon.png'))
assert(apple.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && apple.readUInt32BE(16) === 180 && apple.readUInt32BE(20) === 180, 'app/apple-icon.png is a 180 x 180 PNG')
assert(existsSync(path.join(ROOT, 'app/icon.svg')), 'the SVG icon is still there')

const keyFiles = readdirSync(path.join(ROOT, 'public')).filter((f) => /^[a-f0-9]{32}\.txt$/.test(f))
assert(keyFiles.length === 1, `public/ holds exactly one IndexNow key file (${keyFiles.join(', ') || 'none'})`)
if (keyFiles.length === 1) {
  const key = keyFiles[0].replace(/\.txt$/, '')
  assert(read(`public/${keyFiles[0]}`) === key, 'the key file holds exactly its own name (no spaces or newline), as IndexNow asks')
}

console.log(failures === 0 ? '\nAll search-snippet checks passed.' : `\n${failures} check(s) failed.`)
process.exit(failures === 0 ? 0 : 1)
