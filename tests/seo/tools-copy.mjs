#!/usr/bin/env node
// Nov 2026 — the public calculator pages (/tools and /tools/<slug>, and their FAQ markup for search engines) carried lines that
// could not be backed up: "the full engine considers 40+ signals" (the calculator has five inputs), "the median lift we see"
// (an invented statistic), "the deterministic rule set used by Not Cooked Jobs", a "checklist for the 72 hours before D-day" that the
// page does not have, "the eight signals recruiters rank most" over five questions, and recommendation links that pointed back at
// the same page; the press, demo and media-kit pages called the product "the world's first" (see section 5). They were rewritten in plain words that the page itself shows. This keeps them from coming back.
//
// Zero network calls. Run with: node tests/seo/tools-copy.mjs

import { readFileSync } from 'node:fs'
import { TOOLS, FORMULAS } from '../../content/tools.js'
import { ARTICLES } from '../../content/articles.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const textOf = (t) => [t.title, t.tagline, t.metaDescription, t.intro, ...(t.faqs || []).flatMap((f) => [f.q, f.a])].join('\n')
const hub = readFileSync(new URL('../../app/tools/page.jsx', import.meta.url), 'utf8')

// 1) Claims that cannot be backed up stay out of every tool and the hub page.
const BANNED = [
  [/40\+/i, 'a count of hidden signals ("40+")'],
  [/deterministic/i, 'the word "deterministic"'],
  [/median lift|we see\b|in our data|our users/i, 'a statistic about our own users'],
  [/rule-family|same rule/i, 'a claim that the calculator is the full engine'],
  [/promotion committees (actually )?score|committees actually/i, 'a claim about what committees do'],
  [/eight signals|six biggest/i, 'a signal count that does not match the questions'],
  [/72 hours|d-day/i, 'a checklist the page does not have'],
  [/predicts readiness|anxiety stops helping/i, 'an invented prediction'],
]
for (const t of TOOLS) {
  const text = textOf(t)
  for (const [re, what] of BANNED) assert(!re.test(text), `${t.slug}: no ${what}`)
}
for (const [re, what] of BANNED) assert(!re.test(hub), `tools hub page: no ${what}`)

// 2) The ATS and LinkedIn copy says "five", so it must stay five questions (change the copy together with the questions).
for (const slug of ['ats-score-calculator', 'linkedin-profile-score-calculator']) {
  const t = TOOLS.find((x) => x.slug === slug)
  assert(t && t.inputs.length === 5, `${slug}: five questions, as the copy says`)
  assert(/five/i.test(t.metaDescription), `${slug}: the description says five`)
}
const ats = TOOLS.find((x) => x.slug === 'ats-score-calculator')
assert(/not a (full )?(resume )?scan|estimate/i.test(ats.intro), 'the ATS calculator says it is an estimate, not a scan of the real resume')
assert(ats.faqs.some((f) => /no official pass mark/i.test(f.a)), 'the ATS calculator says there is no official pass mark')

// 3) Descriptions fit a search result line.
for (const t of TOOLS) assert(t.metaDescription.length >= 70 && t.metaDescription.length <= 165, `${t.slug}: description is ${t.metaDescription.length} characters (70 to 165)`)

// 4) Every recommendation link goes somewhere real, and never to the page it is on.
const slugs = new Set(ARTICLES.map((a) => a.slug))
const APP_ROUTES = new Set(['/ats', '/resume', '/interview', '/roadmap', '/dashboard', '/product-roadmap'])
const sample = {
  ats: { parseable: false, kwCoverage: 40, sections: false, metricDensity: 'low', recencyMatch: false },
  roi: { currentComp: 60000, targetLift: 20, cycles: '3', hoursInvested: 6 },
  health: { resume: 30, market: 1, growth: 0, network: 0 },
  salary: { baseComp: 60000, raise: 5, moveEvery: '3', moveLift: 20 },
  interview: { rehearsals: 1, storyBank: 1, technical: 20, sleepDebt: true },
  promotion: { scope: 30, impact: false, visibility: 20, sponsor: false },
  skill: { targetLevel: 'senior', weeklyHours: 2, domainDepth: 30, evidence: false },
  linkedin: { headline: false, about: 30, featured: false, experience: false, skills: false },
}
for (const t of TOOLS) {
  const out = FORMULAS[t.formulaKey](sample[t.formulaKey])
  for (const r of out.recommendations || []) {
    const blog = r.href.match(/^\/blog\/(.+)$/)
    const ok = blog ? slugs.has(blog[1]) : APP_ROUTES.has(r.href)
    assert(ok, `${t.slug}: "${r.label}" goes to a page that exists (${r.href})`)
    assert(r.href !== `/tools/${t.slug}`, `${t.slug}: "${r.label}" does not point back at the same calculator`)
  }
}

// 5) The same goes for the "world's first" line that used to sit on the press, demo and media-kit pages (and in the demo page's search description).
for (const page of ['app/press/page.jsx', 'app/demo/page.jsx', 'app/media-kit/page.jsx']) {
  const src = readFileSync(new URL(`../../${page}`, import.meta.url), 'utf8')
  assert(!/world.s first|number one|best in the world/i.test(src), `${page}: no "world's first" or similar superlative`)
}

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log('\nAll tools-copy assertions passed.')
