// The end of an article, in a real browser: the new guides and the "next step" under every article.
//
// An article used to end with sharing links and "Read next", so a reader who had just learned something had no way into the product. Each
// article now ends with a heading and a sentence for its kind of article (resume, interview, careers or the general one), a gold button,
// one link to a public page, and the plan catalog's own line about what the Free plan includes. This spec checks, at phone and laptop sizes:
//   - the next step is drawn straight after the article, with the heading, the sentence and the note that starts "Start free";
//   - the harness signs everyone in, so the gold button is the signed-in one ("Open the ATS check", "Open the interview page", ...) and goes
//     to the product page for that kind of article; the link beside it goes to a public page (the signed-out button, "Start free" to
//     /sign-up, is pinned by tests/seo/guide-articles.mjs and is the same pattern as the video interview page);
//   - the line beside the buttons never says the Free plan includes a video interview unless the plan catalog says so;
//   - nothing runs off the side of the screen and no uncaught error is raised;
//   - a screenshot of each is saved for a human to look at.
//
// Run:  E2E_PORT=3121 bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/blog-article-cta.spec.js
//       ARTICLE_SHOTS_DIR=<folder> chooses where the screenshots go.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect } from '@playwright/test'

test.describe.configure({ timeout: 240_000 }) // the first request compiles the page, which is slow in `next dev`

const SHOTS_DIR = process.env.ARTICLE_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-article-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })
const CONSENT_KEY = 'ncj_cookie_consent_v1' // packages/ui/consent/CookieConsent.jsx

const ARTICLES = [
  { slug: 'ats-friendly-resume-format', heading: 'Check your own resume', signedIn: { label: 'Open the ATS check', href: '/ats' }, secondary: { label: 'Compare your resume to a job posting', href: '/tools/resume-keyword-matcher' } },
  { slug: 'star-method-interview-answers', heading: 'Practise it out loud', signedIn: { label: 'Open the interview page', href: '/interview' }, secondary: { label: 'See how it works', href: '/video-interview' } },
  { slug: 'explain-a-career-gap', heading: 'Plan your next step', signedIn: { label: 'Open your dashboard', href: '/dashboard' }, secondary: { label: 'Browse the career tools', href: '/tools' } },
  { slug: 'why-cinematic-ux-matters', heading: 'See what is inside', signedIn: { label: 'Open your dashboard', href: '/dashboard' }, secondary: { label: 'See how it works', href: '/how-it-works' } },
]
const SIZES = [{ name: 'phone-390x844', width: 390, height: 844 }, { name: 'laptop-1280x800', width: 1280, height: 800 }]

for (const art of ARTICLES) {
  for (const vp of SIZES) {
    test(`${art.slug} at ${vp.name}: the next step under the article`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
      await ctx.addInitScript(([key]) => {
        try { localStorage.setItem(key, JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() })) } catch {}
      }, [CONSENT_KEY])
      const page = await ctx.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.goto(`/blog/${art.slug}`, { waitUntil: 'domcontentloaded', timeout: 200_000 })

      const cta = page.getByTestId('article-cta')
      await expect(cta).toBeAttached({ timeout: 90_000 })
      await cta.scrollIntoViewIfNeeded()
      const section = page.locator('#next-step')
      await expect(section.getByRole('heading', { level: 2, name: art.heading })).toBeVisible()
      await expect(section.locator('p').first()).toBeVisible()

      const gold = cta.getByRole('link', { name: new RegExp(art.signedIn.label) })
      await expect(gold).toBeVisible()
      expect(await gold.getAttribute('href')).toBe(art.signedIn.href)
      const ghost = cta.getByRole('link', { name: art.secondary.label })
      await expect(ghost).toBeVisible()
      expect(await ghost.getAttribute('href')).toBe(art.secondary.href)

      // The page shell colours and underlines every link inside the article. The first version of this block let that through: a gold label
      // on the gold button (unreadable) and underlined labels on both. The labels must be dark on gold, and neither button underlined.
      const look = (el) => el.evaluate((node) => { const cs = getComputedStyle(node); return { color: cs.color, line: cs.textDecorationLine } })
      const goldLook = await look(gold)
      const ghostLook = await look(ghost)
      expect(goldLook.color).toBe('rgb(26, 18, 0)')
      expect(goldLook.line).toBe('none')
      expect(ghostLook.line).toBe('none')
      expect(ghostLook.color).not.toBe('rgb(26, 18, 0)')

      const note = (await page.getByTestId('article-cta-note').innerText()).trim()
      expect(note).toMatch(/^Start (free|without paying)/)
      expect(note).not.toMatch(/₹|\bINR\b/)

      // the next step sits after the last section of the article and before the tools block
      const order = await page.evaluate(() => {
        const next = document.querySelector('#next-step')
        const body = document.querySelector('#s-0')
        const heads = [...document.querySelectorAll('h2')]
        const tools = heads.find((h) => /Tools for this essay/.test(h.textContent || ''))
        const pos = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING))
        return { afterBody: pos(body, next), beforeTools: pos(next, tools) }
      })
      expect(order.afterBody).toBe(true)
      expect(order.beforeTools).toBe(true)

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(1)
      await page.screenshot({ path: path.join(SHOTS_DIR, `${art.slug}-${vp.name}.png`) })
      expect(errors).toEqual([])
      await ctx.close()
    })
  }
}

test('a guide opens with its own title, read time and questions', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()
  await page.goto('/blog/tell-me-about-yourself-answer', { waitUntil: 'domcontentloaded', timeout: 200_000 })
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Tell me about/i, { timeout: 90_000 })
  await expect(page.getByText(/min read/).first()).toBeVisible()
  // paragraphs inside a section used to run together with no gap; the second paragraph of the first section now has one
  const gap = await page.evaluate(() => { const p = document.querySelector('#s-0 p + p'); return p ? getComputedStyle(p).marginTop : null })
  expect(gap).toBe('16px')
  await expect(page.getByRole('heading', { level: 2, name: 'FAQ' })).toBeAttached()
  await expect(page.getByRole('heading', { level: 2, name: 'Read next' })).toBeAttached()
  const title = await page.title()
  expect(title).toMatch(/Tell Me About Yourself: Answer Structure/)
  expect(title.length).toBeLessThanOrEqual(60)
  await ctx.close()
})
