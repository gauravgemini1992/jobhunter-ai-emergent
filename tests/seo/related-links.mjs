#!/usr/bin/env node
// Nov 2026 — every use-case (/for), comparison (/vs), academy, blueprint and tool page was linked from its hub page and from nowhere else, so a
// search engine that had found a hub had exactly one weak path to each page under it, and Search Console kept the pages as "Discovered,
// currently not indexed" or "URL is unknown". Each of those pages now ends with a short list of the next few pages of its own group
// (packages/seo/related-ring.js decides which, packages/seo/RelatedLinks.jsx draws them), and the keyword matcher and the calculators link
// to each other.
//
// This pins the rule (never the page itself, never a repeat, goes round the end of the list, every page ends up linked from the same
// number of others), checks it against the five real registries and the real sitemap list, and checks that the six page files are wired
// to it, so a link can neither point at a page that does not exist nor quietly disappear from one template.
//
// Zero network calls. Run with: yarn test:related-links

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { relatedInRing, RELATED_DEFAULT_MAX } from '../../packages/seo/related-ring.js'
import { AUDIENCES } from '../../content/audiences.js'
import { COMPARISONS } from '../../content/comparisons.js'
import { COURSES } from '../../content/courses.js'
import { BLUEPRINTS } from '../../content/blueprints.js'
import { listTools } from '../../content/tools.js'
import { KEYWORD_MATCHER } from '../../content/keyword-matcher.js'
import { enumerateSeoUrls } from '../../services/seo/taxonomy.js'
import { listedInSitemap } from '../../lib/seo-policy.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const slugsOf = (list) => list.map((x) => x.slug)
const mk = (...slugs) => slugs.map((slug) => ({ slug, title: slug.toUpperCase() }))
const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8')

// --- 1. The rule on small made-up lists ---
const seven = mk('a', 'b', 'c', 'd', 'e', 'f', 'g')
const before = JSON.stringify(seven)
assert(RELATED_DEFAULT_MAX === 5, 'a page lists five others unless told otherwise')
assert(same(slugsOf(relatedInRing(seven, 'c', 3)), ['d', 'e', 'f']), 'the next pages in the list, in the hub order')
assert(same(slugsOf(relatedInRing(seven, 'f', 3)), ['g', 'a', 'b']), 'goes round the end of the list instead of stopping')
assert(same(slugsOf(relatedInRing(seven, 'g', 2)), ['a', 'b']), 'the last page continues from the first')
assert(same(slugsOf(relatedInRing(seven, 'a')), ['b', 'c', 'd', 'e', 'f']), 'no count given: five')
assert(same(slugsOf(relatedInRing(seven, 'a', 99)), ['b', 'c', 'd', 'e', 'f', 'g']), 'asking for more than exist gives every other page once, never the page itself')
assert(same(relatedInRing(seven, 'a', 0), []) && same(relatedInRing(seven, 'a', -3), []) && same(relatedInRing(seven, 'a', NaN), []), 'zero, negative or not-a-number asks for nothing')
assert(same(slugsOf(relatedInRing(seven, 'a', '2')), ['b', 'c']) && same(slugsOf(relatedInRing(seven, 'a', 2.9)), ['b', 'c']), 'a count written as text or with decimals is read as a whole number')
assert(same(relatedInRing(seven, 'zzz'), []), 'a slug that is not in the list gets nothing (a made-up address cannot show links)')
assert(same(relatedInRing(mk('a'), 'a'), []) && same(relatedInRing([], 'a'), []), 'a group of one (or none) has nothing to link to')
assert([undefined, null, 'abc', 42, {}].every((bad) => same(relatedInRing(bad, 'a'), [])), 'anything that is not a list gets nothing, without an error')
const messy = [null, { slug: 'a' }, { slug: 'a', dup: true }, {}, { slug: 7 }, { slug: 'b' }, undefined, { slug: 'c' }]
assert(same(slugsOf(relatedInRing(messy, 'a', 5)), ['b', 'c']), 'blank entries, entries without a text slug and a repeated slug are skipped; the page itself never comes back')
assert(relatedInRing(seven, 'b', 2).every((x, i) => x === seven[2 + i]), 'the entries returned are the very entries of the list (nothing is rebuilt or renamed)')
assert(JSON.stringify(seven) === before, 'the list given is left unchanged')

// --- 2. The five real registries ---
const GROUPS = [
  { dir: 'for', name: 'use cases', list: AUDIENCES, href: (x) => `/for/${x.slug}`, label: 'Other use cases', listExpr: 'AUDIENCES' },
  { dir: 'vs', name: 'comparisons', list: COMPARISONS, href: (x) => `/vs/${x.slug}`, label: 'Other comparisons', listExpr: 'COMPARISONS' },
  { dir: 'academy', name: 'academy programs', list: COURSES, href: (x) => `/academy/${x.slug}`, label: 'Other programs', listExpr: 'COURSES' },
  { dir: 'blueprints', name: 'blueprints', list: BLUEPRINTS, href: (x) => `/blueprints/${x.slug}`, label: 'Other blueprints', listExpr: 'BLUEPRINTS' },
  { dir: 'tools', name: 'tools', list: listTools(), href: (x) => `/tools/${x.slug}`, label: 'More tools', listExpr: 'listTools()' },
]

const BASE = 'https://example.test'
// The sitemap code loads the content files with require() (the build supplies one); give it one, the way tests/seo/search-snippets.mjs does.
globalThis.require = createRequire(import.meta.url)
const listed = new Set(enumerateSeoUrls(BASE).filter((u) => listedInSitemap(u.loc, BASE)).map((u) => u.loc))
// If this Node cannot load those files with require(), the list comes back without them; then the sitemap code itself is checked instead.
const sitemapLoaded = [...listed].some((loc) => loc.startsWith(`${BASE}/blog/`))
const taxSrc = read('services/seo/taxonomy.js')
const summary = []

for (const g of GROUPS) {
  const slugs = slugsOf(g.list)
  assert(slugs.length >= 2 && new Set(slugs).size === slugs.length, `${g.name}: ${slugs.length} pages, each address once`)
  const expected = Math.min(RELATED_DEFAULT_MAX, slugs.length - 1)
  const inbound = new Map(slugs.map((s) => [s, 0]))
  let selfLinks = 0, repeats = 0, outside = 0, wrongCount = 0, notListed = []
  for (const page of g.list) {
    const related = relatedInRing(g.list, page.slug)
    if (related.length !== expected) wrongCount++
    const seen = new Set()
    for (const x of related) {
      if (x.slug === page.slug) selfLinks++
      if (seen.has(x.slug)) repeats++
      seen.add(x.slug)
      if (!inbound.has(x.slug)) outside++
      else inbound.set(x.slug, inbound.get(x.slug) + 1)
      if (sitemapLoaded && !listed.has(`${BASE}${g.href(x)}`)) notListed.push(g.href(x))
    }
  }
  assert(wrongCount === 0, `${g.name}: every page lists ${expected} others`)
  assert(selfLinks === 0, `${g.name}: no page lists itself`)
  assert(repeats === 0, `${g.name}: no page lists another one twice`)
  assert(outside === 0, `${g.name}: every listed page is a page of the same group`)
  assert([...inbound.values()].every((n) => n === expected), `${g.name}: every page is listed by exactly ${expected} others (none is left with one link)`)
  if (sitemapLoaded) {
    assert(notListed.length === 0, `${g.name}: every listed address is in the sitemap list (${notListed.slice(0, 3).join(', ') || 'none missing'})`)
  } else {
    assert(new RegExp(`require\\('\\.\\./\\.\\./content/[a-z-]+\\.js'\\)[\\s\\S]{0,200}push\\(\`/${g.dir}/\\$\\{`).test(taxSrc), `${g.name}: the sitemap code lists every page of the group (checked in its source; this Node could not load the lists)`)
  }
  summary.push(`${g.name}: ${slugs.length} pages x ${expected} links`)
}

// The keyword matcher is its own page (not in the tool list): it must be a real, listed address and the calculators link to it.
const matcherHref = `/tools/${KEYWORD_MATCHER.slug}`
if (sitemapLoaded) assert(listed.has(`${BASE}${matcherHref}`), `the keyword matcher (${matcherHref}) is in the sitemap list`)
else assert(taxSrc.includes('push(`/tools/${KEYWORD_MATCHER.slug}`'), `the keyword matcher (${matcherHref}) is in the sitemap code (checked in its source)`)
console.log(sitemapLoaded ? `(sitemap list loaded: ${listed.size} addresses)` : '(sitemap list could not be loaded with require(): checked the sitemap source instead)')
assert(!listTools().some((t) => t.slug === KEYWORD_MATCHER.slug), 'the keyword matcher is not one of the calculators, so each calculator page adds it by hand')

// --- 3. The page files are wired to it ---
for (const g of GROUPS) {
  const src = read(`app/${g.dir}/[slug]/page.jsx`)
  const at = `/${g.dir}/[slug]`
  assert(src.includes("import { RelatedLinks } from '@/packages/seo/RelatedLinks'"), `${at}: imports the list component`)
  assert(src.includes("import { relatedInRing } from '@/packages/seo/related-ring'"), `${at}: imports the rule`)
  assert(src.includes(`relatedInRing(${g.listExpr}`), `${at}: asks the rule for the pages of its own group (${g.listExpr})`)
  assert(src.includes('`/' + g.dir + '/${x.slug}`'), `${at}: each address is built as /${g.dir}/<slug>`)
  assert(src.includes(`<RelatedLinks heading="${g.label}" items={related} />`), `${at}: draws the list under "${g.label}"`)
  assert((src.match(/<RelatedLinks /g) || []).length === 1, `${at}: draws it once`)
}
const toolSrc = read('app/tools/[slug]/page.jsx')
assert(toolSrc.includes("import { KEYWORD_MATCHER } from '@/content/keyword-matcher'") && toolSrc.includes('`/tools/${KEYWORD_MATCHER.slug}`'), '/tools/[slug]: every calculator also links to the keyword matcher')
const matcherSrc = read('app/tools/resume-keyword-matcher/page.jsx')
assert(matcherSrc.includes('<RelatedLinks heading="More tools"') && matcherSrc.includes('listTools().map('), '/tools/resume-keyword-matcher: links to every calculator')
assert((matcherSrc.match(/<RelatedLinks /g) || []).length === 1, '/tools/resume-keyword-matcher: draws the list once')

// --- 4. The list component stays a plain server component ---
const comp = read('packages/seo/RelatedLinks.jsx')
assert(!/['"]use client['"]/.test(comp) && !/\buse(State|Effect|Ref|Memo|Callback)\b/.test(comp), 'the list is a server component: no script is sent for it')
assert(/if \(!Array\.isArray\(items\) \|\| items\.length === 0\) return null/.test(comp), 'an empty list draws nothing (no heading with no links under it)')
assert(comp.includes("import Link from 'next/link'") && comp.includes('<Link href={item.href}>{item.label}</Link>'), 'the entries are ordinary links')

console.log(`\n${summary.join(' | ')}`)
if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log('\nAll related-links assertions passed.')
