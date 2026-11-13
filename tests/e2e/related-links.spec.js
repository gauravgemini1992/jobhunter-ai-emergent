// The "other pages like this one" lists at the foot of the use-case, comparison, academy, blueprint and tool pages, in a real browser
// (drawn by packages/seo/RelatedLinks.jsx; which pages go in a list is decided by packages/seo/related-ring.js; the rule itself is pinned by
// tests/seo/related-links.mjs, so this spec looks at what a visitor and a crawler actually get).
//
// What this checks, for one page of each kind plus the keyword matcher:
//   - the page keeps its own sections (the list is added after them, nothing is replaced);
//   - the list has its heading and the expected number of links, the first one is the next page of the group in the hub's order, none
//     points at the page itself, none appears twice, and each one answers a real page (200, HTML) with its own heading;
//   - at laptop and phone size nothing runs off the side of the screen, every link sits inside the screen and is tall enough to tap;
//   - following the first link lands on that page, which has a list of its own that does not contain itself;
//   - no uncaught error is raised; a screenshot of each list is saved for a human to look at.
//
// Run:  E2E_PORT=3141 bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/related-links.spec.js
//       RELATED_SHOTS_DIR=<folder> chooses where the screenshots go.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect } from '@playwright/test'

test.describe.configure({ timeout: 240_000 }) // the first request of each page type compiles it, which is slow in `next dev`

const SHOTS_DIR = process.env.RELATED_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-related-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })
const CONSENT_KEY = 'ncj_cookie_consent_v1' // packages/ui/consent/CookieConsent.jsx
const PHONE = { name: 'phone-390x844', width: 390, height: 844 }
const LAPTOP = { name: 'laptop-1280x800', width: 1280, height: 800 }

// `first` is the next page of the group in the order its hub shows (the registry order in content/*.js); `last` is only for the calculators,
// which end with the keyword matcher (a page of its own, not one of the eight calculators).
const PAGES = [
  { path: '/for/students', heading: 'Other use cases', count: 5, first: '/for/fresh-graduates', kept: 'Read next' },
  { path: '/vs/linkedin', heading: 'Other comparisons', count: 4, first: '/vs/indeed', kept: 'Our honest take' },
  { path: '/academy/resume-masterclass', heading: 'Other programs', count: 5, first: '/academy/ats-academy', kept: 'Curriculum' },
  { path: '/blueprints/land-your-first-job', heading: 'Other blueprints', count: 5, first: '/blueprints/earn-your-first-promotion', kept: 'The steps' },
  { path: '/tools/ats-score-calculator', heading: 'More tools', count: 6, first: '/tools/resume-roi-calculator', last: '/tools/resume-keyword-matcher', kept: 'FAQ' },
  { path: '/tools/resume-keyword-matcher', heading: 'More tools', count: 8, first: '/tools/ats-score-calculator', kept: 'Read next' },
]

async function open(browser, vp, url) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
  await ctx.addInitScript(([key]) => {
    try { localStorage.setItem(key, JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() })) } catch {}
  }, [CONSENT_KEY])
  // The pages need no backend here: answer the visitor beacon and any other /api call with an empty reply instead of letting it reach a server.
  await ctx.route('**/api/**', (route) => route.fulfill({ status: 204, body: '' }))
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 200_000 })
  return { ctx, page, errors }
}

// A request sent on a connection the development server has just closed fails with ECONNRESET before any answer comes back (the server log
// shows it answered the page 200). Ask again, up to three times, for that kind of failure only: a wrong status is never retried.
async function getPage(page, url) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await page.request.get(url) } catch (e) {
      if (attempt >= 3 || !/ECONNRESET|socket hang up/i.test(String(e))) throw e
      await page.waitForTimeout(500)
    }
  }
}
const shotName = (p, vp) => `related-${p.path.split('/').filter(Boolean).join('-')}-${vp.name}.png`

for (const p of PAGES) {
  test(`${p.path}: keeps its sections and ends with a list of real, different pages (laptop)`, async ({ browser }) => {
    const { ctx, page, errors } = await open(browser, LAPTOP, p.path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 120_000 })
    await expect(page.getByRole('heading', { name: p.kept, exact: true })).toBeVisible()
    const head = page.getByRole('heading', { level: 2, name: p.heading, exact: true })
    await expect(head).toHaveCount(1)
    const list = page.getByTestId('related-links')
    await expect(list).toHaveCount(1)
    const links = list.locator('a')
    await expect(links).toHaveCount(p.count)

    // the list comes after the page's own sections, not before them
    const order = await page.evaluate(([kept, heading]) => {
      const hs = [...document.querySelectorAll('h2')]
      return { kept: hs.findIndex((h) => h.textContent.trim() === kept), heading: hs.findIndex((h) => h.textContent.trim() === heading) }
    }, [p.kept, p.heading])
    expect(order.kept).toBeGreaterThanOrEqual(0)
    expect(order.heading).toBeGreaterThan(order.kept)

    const hrefs = await links.evaluateAll((as) => as.map((a) => a.getAttribute('href')))
    expect(hrefs[0]).toBe(p.first)
    if (p.last) expect(hrefs[hrefs.length - 1]).toBe(p.last)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    expect(hrefs).not.toContain(p.path)
    for (const h of hrefs) expect(h).toMatch(/^\/(for|vs|academy|blueprints|tools)\/[a-z0-9-]+$/)
    const texts = (await links.allInnerTexts()).map((t) => t.trim())
    expect(texts.every((t) => t.length > 3)).toBe(true)
    expect(new Set(texts).size).toBe(texts.length)

    // every address answers a real page of its own
    for (const h of hrefs) {
      const res = await getPage(page, h)
      expect(res.status(), h).toBe(200)
      expect(res.headers()['content-type'] || '', h).toMatch(/text\/html/)
      expect(await res.text(), h).toMatch(/<h1[\s>]/)
    }

    await list.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOTS_DIR, shotName(p, LAPTOP)) })
    expect(errors).toEqual([])
    await ctx.close()
  })

  test(`${p.path}: the list fits the screen and every link is easy to tap (phone)`, async ({ browser }) => {
    const { ctx, page, errors } = await open(browser, PHONE, p.path)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 120_000 })
    const list = page.getByTestId('related-links')
    await expect(list.locator('a')).toHaveCount(p.count)
    await list.scrollIntoViewIfNeeded()

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    const boxes = await list.locator('a').evaluateAll((as) => as.map((a) => { const r = a.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height, text: a.textContent.trim() } }))
    for (const b of boxes) {
      expect(b.left, b.text).toBeGreaterThanOrEqual(0)
      expect(b.right, b.text).toBeLessThanOrEqual(PHONE.width)
      expect(b.height, b.text).toBeGreaterThanOrEqual(16) // a line of text; the rows are list items, so the whole row is a clear target
    }
    await page.screenshot({ path: path.join(SHOTS_DIR, shotName(p, PHONE)) })
    expect(errors).toEqual([])
    await ctx.close()
  })
}

test('following the first link lands on that page, which has a list of its own', async ({ browser }) => {
  for (const p of PAGES.slice(0, 5)) {
    const { ctx, page, errors } = await open(browser, LAPTOP, p.path)
    const first = page.getByTestId('related-links').locator('a').first()
    await expect(first).toBeVisible({ timeout: 120_000 })
    expect(await first.getAttribute('href')).toBe(p.first)
    await first.scrollIntoViewIfNeeded()
    await Promise.all([page.waitForURL((u) => u.pathname === p.first, { timeout: 120_000 }), first.click()])
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 120_000 })
    const list = page.getByTestId('related-links')
    await expect(list).toHaveCount(1)
    const hrefs = await list.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))
    expect(hrefs.length).toBeGreaterThanOrEqual(4)
    expect(hrefs).not.toContain(p.first)
    expect(errors).toEqual([])
    await ctx.close()
  }
})
