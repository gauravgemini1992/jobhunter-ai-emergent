#!/usr/bin/env node
// Nov 2026 — the nine practical guides (content/articles-guides.js), the "next step" under every article, and the scoring wording on the
// public pages. What this pins:
//   - the guides are well formed, reach the blog list, link only to articles that exist, and say no more than the product does (no price
//     or number of days typed into them, no job promises, no "deterministic", no emoji, no user counts, the AI interviewer called an AI
//     interviewer and described as practice);
//   - every article page ends with a way into the product that reads the plan catalog (freePlanPromise) instead of typing a promise, and
//     every link in it goes to a page that exists;
//   - the public pages no longer call the ATS score "deterministic" or say every point traces to a rule (the score is weighted checks plus,
//     with a job description, an AI meaning-match: the wording the How it works page already uses), and the ATS article lost its made-up
//     "82-94" figure;
//   - llms.txt lists the guides.
//
// Zero network calls. Run with: node tests/seo/guide-articles.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ARTICLES, CATEGORIES, getBySlug, listRelated } from '../../content/articles.js'
import { GUIDE_ARTICLES } from '../../content/articles-guides.js'
import { TOOLS } from '../../content/tools.js'
import { nextStepFor, NEXT_STEP_CATEGORIES, DEFAULT_NEXT_STEP } from '../../content/article-next-step.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}

const textOf = (a) => [a.title, a.description, ...(a.sections || []).flatMap((s) => [s.h2, ...(s.body || [])]),
  ...(a.faqs || []).flatMap((f) => [f.q, f.a]), a.social?.linkedin, a.social?.x, a.social?.threads,
  a.newsletter?.subject, a.newsletter?.preheader, a.newsletter?.hook].filter(Boolean).join('\n')
const wordCount = (a) => textOf(a).split(/\s+/).filter(Boolean).length

// --- 1) the guides ------------------------------------------------------------------------------------------------------------
const EXPECTED = [
  'tell-me-about-yourself-answer', 'star-method-interview-answers', 'ats-friendly-resume-format', 'job-description-keywords-for-resume',
  'video-interview-preparation-checklist', 'salary-expectations-interview-answer', 'why-are-you-leaving-your-job-answer',
  'explain-a-career-gap', 'interview-follow-up-email',
  // 12 Nov second batch
  'strengths-and-weaknesses-interview-answer', 'why-should-we-hire-you-answer', 'where-do-you-see-yourself-in-five-years',
  'fresher-resume-format', 'resignation-letter-and-notice-period', 'questions-to-ask-the-interviewer',
]
assert(GUIDE_ARTICLES.length === EXPECTED.length && EXPECTED.every((s) => GUIDE_ARTICLES.some((g) => g.slug === s)), `the fifteen guides are all there (${GUIDE_ARTICLES.length})`)
assert(EXPECTED.every((s) => getBySlug(s)), 'every guide is in ARTICLES, so the blog, the sitemap and the feed read it')
const slugs = ARTICLES.map((a) => a.slug)
assert(new Set(slugs).size === slugs.length, `every article slug is unique (${slugs.length} articles)`)

const DATE = /^\d{4}-\d{2}-\d{2}$/
const BANNED = [
  [/determinis/i, '"deterministic"'],
  [/free forever/i, '"free forever"'],
  [/world.s first|number one|#1\b/i, 'a "number one" claim'],
  [/guarantee[sd]? (you |a |an |the )*(job|interview|offer|hire|place)/i, 'a job promise'],
  [/\b\d[\d,]*\+? (users|members|candidates|job ?seekers)\b/i, 'a user count'],
  [/40\+ signals/i, '"40+ signals"'],
  [/₹|\bINR\b|\bRs\.? ?\d|free for \d|Trial Pass|per month|a month\b/i, 'a typed price, trial or plan detail'],
  [/\p{Extended_Pictographic}/u, 'an emoji'],
  [/JobHunter|TBD|TODO|24\/7|twitter\.com|linkedin\.com/i, 'a word the policy test forbids'],
]
for (const g of GUIDE_ARTICLES) {
  const t = textOf(g)
  assert(g.title && g.seoTitle && g.seoTitle.length <= 42, `${g.slug}: has a title and a search title of 42 characters or fewer (${(g.seoTitle || '').length})`)
  assert(typeof g.description === 'string' && g.description.length >= 70 && g.description.length <= 160, `${g.slug}: description is 70 to 160 characters (${(g.description || '').length})`)
  assert(!!CATEGORIES[g.category], `${g.slug}: category "${g.category}" exists`)
  assert(DATE.test(g.publishedAt) && DATE.test(g.updatedAt) && Array.isArray(g.tags) && g.tags.length >= 3, `${g.slug}: has dates and at least three tags`)
  assert(Number.isInteger(g.readMinutes) && g.readMinutes >= 3 && g.readMinutes <= 12, `${g.slug}: read time is a believable number (${g.readMinutes})`)
  const words = wordCount(g)
  assert(words >= 450 && words <= 1300, `${g.slug}: ${words} words, long enough to help and short enough to read`)
  assert((g.sections || []).length >= 4 && new Set(g.sections.map((s) => s.h2)).size === g.sections.length, `${g.slug}: at least four sections with their own headings`)
  assert((g.faqs || []).length >= 2 && g.faqs.every((f) => f.q && f.a), `${g.slug}: at least two questions with answers`)
  assert((g.related || []).length >= 2 && listRelated(g.slug).length === g.related.length, `${g.slug}: links to at least two articles and every one exists`)
  assert(!!(g.social?.linkedin && g.social?.x && g.social?.threads && g.newsletter?.subject && g.newsletter?.preheader && g.newsletter?.hook), `${g.slug}: has its social text and newsletter hook`)
  for (const [re, label] of BANNED) assert(!re.test(t), `${g.slug}: does not carry ${label}`)
  if (/Not Cooked Jobs/.test(t) && /video interview/i.test(t)) {
    assert(/live AI interviewer/.test(t) && /does not promise a job/.test(t), `${g.slug}: describes the video interview as practice with an AI interviewer that does not promise a job`)
  }
}
// every related link in every article goes somewhere real
const missing = ARTICLES.flatMap((a) => (a.related || []).filter((r) => !getBySlug(r)).map((r) => `${a.slug} -> ${r}`))
assert(missing.length === 0, `no article links to one that does not exist (${missing.join(', ') || 'none'})`)

// --- 2) the "next step" under every article ----------------------------------------------------------------------------------
const toolSlugs = new Set(TOOLS.map((t) => t.slug))
const exists = (href) => {
  const clean = href.split('#')[0].replace(/^\//, '')
  if (/^tools\/[^/]+$/.test(clean)) return toolSlugs.has(clean.split('/')[1]) || fs.existsSync(path.join(ROOT, 'app/tools', clean.split('/')[1], 'page.jsx')) // a calculator, or a tool with a page of its own
  return ['app', 'app/(dashboard)', 'app/(auth)'].some((base) => fs.existsSync(path.join(ROOT, base, clean, 'page.jsx')))
}
const stepFor = [...new Set(ARTICLES.map((a) => a.category)), 'unknown-category'].map((c) => [c, nextStepFor(c)])
for (const [c, st] of stepFor) {
  assert(!!(st.heading && st.text && st.signedIn?.href && st.signedIn?.label && st.secondary?.href && st.secondary?.label), `next step for "${c}": has a heading, a sentence and two links`)
  assert(exists(st.signedIn.href) && exists(st.secondary.href), `next step for "${c}": both links go to a page that exists (${st.signedIn.href}, ${st.secondary.href})`)
  const t = `${st.heading} ${st.text} ${st.signedIn.label} ${st.secondary.label}`
  for (const [re, label] of BANNED) assert(!re.test(t), `next step for "${c}": does not carry ${label}`)
  assert(!/\b(real|human) interviewer/i.test(t), `next step for "${c}": does not call the AI interviewer a person`)
}
assert(NEXT_STEP_CATEGORIES.includes('resume') && NEXT_STEP_CATEGORIES.includes('interview') && NEXT_STEP_CATEGORIES.includes('careers'), 'resume, interview and careers articles each have their own next step')
assert(nextStepFor('ai') === DEFAULT_NEXT_STEP && nextStepFor('hiring') === DEFAULT_NEXT_STEP && nextStepFor(undefined) === DEFAULT_NEXT_STEP, 'a category without its own next step gets the general one')

const page = read('app/blog/[slug]/page.jsx')
const cta = read('app/blog/[slug]/ArticleCta.jsx')
assert(/nextStepFor\(a\.category\)/.test(page) && /<ArticleCta step=\{step\}/.test(page) && /<h2>\{step\.heading\}<\/h2>/.test(page), 'the article page shows the next step for the article\'s category')
assert(page.indexOf('<ArticleCta') > page.indexOf('(a.sections || []).map') && page.indexOf('<ArticleCta') < page.indexOf('Tools for this essay'), 'the next step comes straight after the article, before the tools, FAQ and share links')
assert(/freePlanPromise\(\)/.test(cta) && /href="\/sign-up"/.test(cta) && /SignedOut/.test(cta) && /SignedIn/.test(cta), 'the buttons read freePlanPromise(), start a free account for a signed-out reader and open the product for a signed-in one')
assert(!/₹|\bINR\b|\b\d+ days?\b|Trial Pass/i.test(cta + read('content/article-next-step.js').replace(/\/\/.*$/gm, '')), 'no price or number of days is typed into the buttons or the next-step copy')
// The page shell underlines and colours every link in the article; the buttons must carry inline styles so a dark label stays dark on gold.
assert(/color:\s*'#1A1200',\s*textDecoration:\s*'none'/.test(cta) && /style=\{GOLD_STYLE\}/.test(cta) && /style=\{GHOST_STYLE\}/.test(cta), 'the buttons carry inline styles that keep the label dark on the gold button and remove the shell\'s link underline')

// --- 3) the scoring wording on the public pages ------------------------------------------------------------------------------
const PUBLIC = [
  'content/articles.js', 'content/comparisons.js', 'content/blueprints.js', 'content/audiences.js', 'content/courses.js',
  'app/press/page.jsx', 'app/product-story/page.jsx', 'app/ai-resources/page.jsx', 'app/mission/page.jsx', 'app/about/page.jsx',
  'app/why/page.jsx', 'app/demo/DemoClient.jsx', 'app/trust/ai-transparency/page.jsx', 'app/trust/how-ai-works/page.jsx',
  'app/trust/responsible-ai/page.jsx', 'app/faq/page.jsx', 'app/changelog/page.jsx', 'app/design-system/page.jsx',
  'app/(auth)/sign-up/[[...sign-up]]/page.jsx', 'public/llms.txt',
  // the first-login tour and the Cmd/Ctrl+K search hints describe the ATS score to every new member, so they follow the same wording
  'packages/ui/onboarding/BootSequence.jsx', 'packages/ui/copilot/Spotlight.jsx',
]
for (const f of PUBLIC) {
  const src = read(f)
  assert(!/determinis/i.test(src), `${f}: does not call anything "deterministic"`)
  assert(!/traces? (back )?to a rule|traceable to a rule|rule set, not an? (AI )?guess|every point is explainable/i.test(src), `${f}: does not say every point traces to a rule`)
}
for (const f of ['app/trust/ai-transparency/page.jsx', 'app/trust/how-ai-works/page.jsx', 'app/faq/page.jsx']) {
  assert(/weighted checks/.test(read(f)) && /AI meaning-match/.test(read(f)), `${f}: says the ATS score is weighted checks plus an AI meaning-match with a job description`)
}
const ats = getBySlug('how-ats-really-works')
assert(!/82\s*[–-]\s*94|slot machine|Most ATS .{0,20}(guesses|checkers are)/i.test(textOf(ats)), 'the ATS article has no made-up "82-94" figure and no jab at other checkers')
assert(/no official pass mark/i.test(textOf(ats)), 'the ATS article says there is no official pass mark')
assert(ats.updatedAt === '2026-11-11', 'the ATS article shows that it was updated')

// --- 4) llms.txt -----------------------------------------------------------------------------------------------------------
const llms = read('public/llms.txt')
const unlisted = [...EXPECTED, 'how-ats-really-works'].filter((s) => !llms.includes(`https://www.notcookedjobs.com/blog/${s}`))
assert(unlisted.length === 0, `llms.txt lists every guide (missing: ${unlisted.join(', ') || 'none'})`)

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log('\nAll guide-article assertions passed.')
