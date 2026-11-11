// The first screen of the home page, in a real browser.
//
// The home page opens as a short film ("Hello. Let's build your future together."), which is lovely but leaves a first-time visitor
// without the one fact they need: what this is. The first screen now also says it in plain words, says what starting costs, and offers
// one button (the header button says the same thing in the same words). This spec checks, at phone, tablet, laptop and desktop sizes, that:
//   - the plain sentence and the "Start free" button are drawn, and both Start free buttons (header and first screen) go to /sign-up;
//   - the line beside the button is the plan catalog's own promise (it starts "Start free", and never says the Free plan includes a
//     video interview unless the catalog says so; tests/policy/policy-content.test.mjs pins the catalog side);
//   - for a visitor who has already answered the cookie question, the first-screen button sits inside the first screen at the sizes in
//     MUST_FIT, so nobody has to scroll to find it (the sizes in ALSO_SHOWN are reported, not enforced);
//   - nothing runs off the side of the screen and no uncaught error is raised;
//   - a screenshot of each size is saved for a human to look at: "-first-visit" is what a brand-new visitor sees (cookie notice over the
//     bottom of the screen), "-returning" is the same page after the cookie question has been answered.
//
// Run:  E2E_PORT=3120 bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/home-hero.spec.js
//       HOME_SHOTS_DIR=<folder> chooses where the screenshots go.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect } from '@playwright/test'

test.describe.configure({ timeout: 240_000 }) // the first request compiles the page, which is slow in `next dev`

const SHOTS_DIR = process.env.HOME_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-home-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })

const CONSENT_KEY = 'ncj_cookie_consent_v1' // packages/ui/consent/CookieConsent.jsx

// Sizes where the first-screen button must be on the first screen (cookie question already answered).
const MUST_FIT = [
  { name: 'phone-390x844', width: 390, height: 844 },
  { name: 'laptop-1280x800', width: 1280, height: 800 },
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'desktop-1920x1080', width: 1920, height: 1080 },
]
// Sizes that are only measured and shown, because they are tighter (small phones, short laptop screens) or a different shape.
const ALSO_SHOWN = [
  { name: 'small-phone-360x740', width: 360, height: 740 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
  { name: 'laptop-1366x768', width: 1366, height: 768 },
  { name: 'laptop-1024x768', width: 1024, height: 768 },
]

async function openHome(browser, vp, { answeredCookies }) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
  if (answeredCookies) {
    await ctx.addInitScript(([key]) => {
      try { localStorage.setItem(key, JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() })) } catch {}
    }, [CONSENT_KEY])
  }
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 200_000 })
  await expect(page.getByTestId('home-plain-intro')).toBeAttached({ timeout: 60_000 })
  await page.waitForTimeout(6000) // let the opening film and the entrance animation finish
  return { ctx, page, errors }
}

for (const group of [{ title: 'must fit', sizes: MUST_FIT, enforce: true }, { title: 'also shown', sizes: ALSO_SHOWN, enforce: false }]) {
  for (const vp of group.sizes) {
    test(`home first screen at ${vp.name} (${group.title})`, async ({ browser }) => {
      // 1. what a brand-new visitor sees, cookie notice included (picture only)
      {
        const first = await openHome(browser, vp, { answeredCookies: false })
        await first.page.screenshot({ path: path.join(SHOTS_DIR, `home-${vp.name}-first-visit.png`) })
        await first.ctx.close()
      }

      // 2. the same page once the cookie question has been answered (measured)
      const { ctx, page, errors } = await openHome(browser, vp, { answeredCookies: true })

      const intro = page.getByTestId('home-plain-intro')
      await expect(intro).toContainText('live AI interviewer')
      await expect(intro).toContainText('ATS-style score')
      await expect(intro).toContainText('track every application')

      const cta = page.getByTestId('home-hero-start-free')
      await expect(cta).toHaveAttribute('href', '/sign-up')
      await expect(cta).toContainText('Start free')

      const headerCta = page.locator('header a[href="/sign-up"]').first()
      await expect(headerCta).toContainText('Start free')
      await expect(headerCta).toBeVisible()

      const promise = page.getByTestId('home-hero-promise')
      await expect(promise).toBeAttached()
      const promiseText = (await promise.textContent()) || ''
      expect(promiseText).toMatch(/^Start (free|without paying)/)
      expect(promiseText).not.toMatch(/free forever|unlimited|best|number one/i)

      await expect(cta).toBeVisible()
      const box = await cta.boundingBox()
      expect(box, 'the Start free button has a box').not.toBeNull()
      const bottom = Math.round(box.y + box.height)
      const h1Size = await page.evaluate(() => getComputedStyle(document.querySelector('h1')).fontSize)
      test.info().annotations.push({ type: 'first-screen', description: `${vp.name}: button bottom edge ${bottom}px of ${vp.height}px, headline ${h1Size}` })
      console.log(`[first-screen] ${vp.name}: button bottom edge ${bottom}px of ${vp.height}px, headline ${h1Size}`)
      if (group.enforce) {
        expect(bottom, `the button's bottom edge (${bottom}px) is inside the first screen (${vp.height}px)`).toBeLessThanOrEqual(vp.height)
      }

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1)

      await page.screenshot({ path: path.join(SHOTS_DIR, `home-${vp.name}-returning.png`) })
      expect(errors, 'no uncaught errors').toEqual([])
      await ctx.close()
    })
  }
}
