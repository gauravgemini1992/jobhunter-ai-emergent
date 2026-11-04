#!/usr/bin/env node
// Nov 2026 — decision of 4 Nov: five groups of pages (salary, company, resume examples, interview questions, career roadmaps) are written by an
// AI model the first time someone opens them and carry estimated figures, so they are kept out of search results until a group has been read
// through by hand: a "noindex" tag, a "noindex" header, no sitemap entry. They stay open to every visitor. lib/seo-policy.js holds the rules;
// this test pins them, and checks them against the real list of sitemap addresses.
//
// Zero network calls. Run with: node tests/seo/seo-policy.mjs

import { enumerateSeoUrls } from '../../services/seo/taxonomy.js'
import {
  GENERATED_GROUPS, NEVER_LISTED_PATHS, indexableGroups, isGroupIndexable, groupOfPath, isPlaceholderPage,
  robotsForGeneratedPage, robotsForGroupIndex, robotsHeaderForPath, listedInSitemap,
} from '../../lib/seo-policy.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const CLOSED = {}
const SALARY_OPEN = { NCJ_SEO_INDEX_GROUPS: 'salary' }
const ALL_OPEN = { NCJ_SEO_INDEX_GROUPS: GENERATED_GROUPS.join(',') }

// --- 1. Which groups are open ---
assert(same(GENERATED_GROUPS, ['resume-examples', 'interview-questions', 'career-roadmap', 'salary', 'company']), 'the five generated groups are the ones named in the decision')
assert(same(indexableGroups(CLOSED), []), 'nothing set: every group is closed')
assert(same(indexableGroups({ NCJ_SEO_INDEX_GROUPS: '' }), []), 'an empty setting: every group is closed')
assert(same(indexableGroups({ NCJ_SEO_INDEX_GROUPS: '  ,  ' }), []), 'a setting with only spaces and commas: every group is closed')
assert(same(indexableGroups({ NCJ_SEO_INDEX_GROUPS: 'bogus, pricing,/salary' }), []), 'names that are not a generated group open nothing')
assert(same(indexableGroups({ NCJ_SEO_INDEX_GROUPS: ' Salary , COMPANY ,bogus' }).sort(), ['company', 'salary']), 'spaces and capitals are forgiven, unknown names ignored')
assert(isGroupIndexable('salary', SALARY_OPEN) && !isGroupIndexable('company', SALARY_OPEN), 'opening salary does not open company')
assert(GENERATED_GROUPS.every((g) => isGroupIndexable(g, ALL_OPEN)), 'all five can be opened')

// --- 2. Which group a path belongs to ---
const paths = {
  '/salary': 'salary', '/salary/data-analyst-in': 'salary', '/salary?x=1': 'salary', '/company/google#top': 'company',
  '/resume-examples/data-analyst': 'resume-examples', '/interview-questions': 'interview-questions', '/career-roadmap/x': 'career-roadmap',
  '/salaryx': null, '/': null, '': null, '/pricing': null, '/video-interview': null, '/blog/salary': null, '/companies': null,
}
for (const [p, g] of Object.entries(paths)) assert(groupOfPath(p) === g, `groupOfPath(${JSON.stringify(p)}) = ${g}`)

// --- 3. What counts as a placeholder ---
assert(!isPlaceholderPage(null) && !isPlaceholderPage(undefined), 'no page is not a placeholder')
assert(!isPlaceholderPage({ content: { title: 'x' }, fallback: false, cache: 'hit' }), 'a saved, finished page is not a placeholder')
assert(!isPlaceholderPage({ content: { title: 'x' }, cache: 'miss' }), 'a page that was just written is not a placeholder')
for (const [label, page] of Object.entries({
  'fallback flag': { fallback: true }, 'stub flag': { stub: true }, 'cache fallback': { cache: 'fallback' },
  'cache placeholder': { cache: 'placeholder' }, 'stub inside content': { content: { stub: true } },
})) assert(isPlaceholderPage(page), `placeholder: ${label}`)

// --- 4. The robots tag and header ---
const real = { content: { title: 'x' }, fallback: false }
const stub = { content: { stub: true }, fallback: true }
assert(same(robotsForGeneratedPage('salary', real, CLOSED), { index: false, follow: true }), 'closed group, real page: noindex, follow')
assert(robotsForGeneratedPage('salary', real, SALARY_OPEN) === undefined, 'open group, real page: no restriction')
assert(same(robotsForGeneratedPage('salary', stub, SALARY_OPEN), { index: false, follow: true }), 'open group, placeholder page: still noindex')
assert(same(robotsForGeneratedPage('company', real, SALARY_OPEN), { index: false, follow: true }), 'a different group that is still closed: noindex')
assert(same(robotsForGroupIndex('salary', CLOSED), { index: false, follow: true }) && robotsForGroupIndex('salary', SALARY_OPEN) === undefined, 'a group list page follows its group')
assert(robotsHeaderForPath('/salary/data-analyst-in', CLOSED) === 'noindex, follow', 'header: closed group page is noindex')
assert(robotsHeaderForPath('/salary', CLOSED) === 'noindex, follow', 'header: closed group list page is noindex')
assert(robotsHeaderForPath('/salary/data-analyst-in', SALARY_OPEN) === null, 'header: open group says nothing')
assert(robotsHeaderForPath('/pricing', CLOSED) === null && robotsHeaderForPath('/', CLOSED) === null, 'header: other pages say nothing')

// --- 5. Sitemap membership ---
const BASE = 'https://example.test'
for (const p of NEVER_LISTED_PATHS) assert(!listedInSitemap(`${BASE}${p}`, BASE, ALL_OPEN), `${p} is never listed, even with every group open`)
assert(!listedInSitemap(`${BASE}/search/`, BASE, ALL_OPEN), 'a trailing slash does not hide a never-listed page')
assert(listedInSitemap(`${BASE}/`, BASE, CLOSED) && listedInSitemap(`${BASE}/pricing`, BASE, CLOSED) && listedInSitemap(`${BASE}/video-interview`, BASE, CLOSED), 'home, pricing and video interview are listed')
assert(!listedInSitemap(`${BASE}/salary/data-analyst-in`, BASE, CLOSED) && listedInSitemap(`${BASE}/salary/data-analyst-in`, BASE, SALARY_OPEN), 'a salary page is listed only once salary is open')
assert(listedInSitemap('/pricing', '', CLOSED) && !listedInSitemap('/company/google', '', CLOSED), 'a bare path works too')

// --- 6. Against the real sitemap addresses ---
const all = enumerateSeoUrls(BASE).map((u) => u.loc)
const inGroup = (g) => all.filter((l) => groupOfPath(l.slice(BASE.length)) === g)
const never = all.filter((l) => NEVER_LISTED_PATHS.includes(l.slice(BASE.length).replace(/\/+$/, '') || '/'))
const listed = (env) => all.filter((l) => listedInSitemap(l, BASE, env))
const groupTotal = GENERATED_GROUPS.reduce((n, g) => n + inGroup(g).length, 0)
console.log(`   sitemap addresses: ${all.length} in total; per group: ${GENERATED_GROUPS.map((g) => `${g} ${inGroup(g).length}`).join(', ')}; never listed: ${never.length}`)
assert(all.length > 0 && groupTotal > 0 && never.length > 0, 'the real list has generated-group pages and never-listed pages in it')
assert(listed(CLOSED).length === all.length - groupTotal - never.length, 'everything closed: the sitemap loses exactly the generated groups and the never-listed pages')
assert(listed(CLOSED).every((l) => groupOfPath(l.slice(BASE.length)) === null), 'everything closed: no generated-group address is listed')
assert(listed(SALARY_OPEN).length === listed(CLOSED).length + inGroup('salary').length, 'salary open: the sitemap gains exactly the salary pages')
assert(inGroup('salary').every((l) => listed(SALARY_OPEN).includes(l)), 'salary open: every salary address is listed')
assert(inGroup('company').every((l) => !listed(SALARY_OPEN).includes(l)), 'salary open: company addresses still are not')
assert(listed(ALL_OPEN).length === all.length - never.length, 'everything open: only the never-listed pages are missing')
for (const p of ['/', '/pricing', '/terms', '/privacy', '/refund', '/shipping', '/contact', '/video-interview']) {
  assert(listed(CLOSED).includes(`${BASE}${p === '/' ? '/' : p}`), `${p} stays in the sitemap while the groups are closed`)
}

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nall seo-policy checks passed')
