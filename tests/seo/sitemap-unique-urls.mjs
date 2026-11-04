#!/usr/bin/env node
// Nov 2026 — the live sitemap.xml listed https://www.notcookedjobs.com/company twice (once in the static page list, once as the
// landing page of the "company" category). Search engines tolerate it, but a clean sitemap is the first thing Search Console and
// Bing Webmaster Tools check, so enumerateSeoUrls() now returns each address once, keeping the higher priority.
//
// Zero network calls. Run with: node tests/seo/sitemap-unique-urls.mjs

import { enumerateSeoUrls, CATEGORIES, COMPANIES } from '../../services/seo/taxonomy.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const BASE = 'https://example.test'
const urls = enumerateSeoUrls(BASE)
const locs = urls.map(u => u.loc)

// 1) No address appears twice.
const counts = new Map()
for (const l of locs) counts.set(l, (counts.get(l) || 0) + 1)
const repeated = [...counts].filter(([, n]) => n > 1).map(([l]) => l)
assert(repeated.length === 0, `every sitemap address appears once (repeated: ${repeated.join(', ') || 'none'})`)

// 2) The one that used to repeat is still there, once, and keeps the higher of its two priorities (category landing page, 0.8).
const company = urls.filter(u => u.loc === `${BASE}/company`)
assert(company.length === 1, '/company is listed exactly once')
assert(company[0]?.priority === 0.8, '/company keeps the higher priority (0.8) of its two former entries')

// 3) Nothing was lost: every category landing page, every company page and the static pages are all still present.
for (const c of CATEGORIES) assert(counts.has(`${BASE}/${c}`), `category landing page /${c} is listed`)
assert(COMPANIES.every(co => counts.has(`${BASE}/company/${co.slug}`)), `all ${COMPANIES.length} company pages are listed`)
for (const p of ['/', '/pricing', '/terms', '/privacy', '/refund', '/shipping', '/contact', '/video-interview']) {
  assert(counts.has(`${BASE}${p}`), `${p} is listed`)
}

// 4) The home page stays first and keeps the top priority.
assert(urls[0]?.loc === `${BASE}/` && urls[0]?.priority === 1.0, 'the home page is still the first entry, priority 1.0')

// 5) Same call with no base URL (how the code path is used when NEXT_PUBLIC_BASE_URL is empty) also has no repeats.
const bare = enumerateSeoUrls('').map(u => u.loc)
assert(new Set(bare).size === bare.length, 'no repeated address without a base URL either')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll sitemap-unique-urls assertions passed.')
