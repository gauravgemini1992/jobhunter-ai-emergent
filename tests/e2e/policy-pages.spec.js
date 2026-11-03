// The public policy pages and the Pricing page, in a real browser.
//
// The Terms, Privacy, Cancellation and Refund, Shipping and Delivery, Contact and Pricing pages are what a payment provider
// and a customer read before they pay. tests/policy/policy-content.test.mjs checks their TEXT without a browser (prices against
// the plan catalog, links, forbidden claims). This spec checks the pages as they are DRAWN and what they DO:
//
//   - every page answers 200, has one h1, a title, a canonical link and valid structured data, and raises no uncaught error;
//   - nothing runs off the side of the screen at desktop (1280px), tablet (768px) or phone (390px) width, and the text of a
//     policy keeps a readable line length on a wide screen;
//   - every "On this page" link and every in-page link points at something that exists, every body link answers, and every
//     address that looks like ours is ours;
//   - the long tables turn into stacked cards on a phone;
//   - the Pricing page shows what the plan catalog says (names, prices, limits, the Free plan's real AI-action count, the
//     yearly-versus-monthly notes, the video interviews and the extra one) and the right payment state;
//   - the quick questions inside each plan card open and close with a slide, one at a time in a card, with the mouse and the
//     keyboard, and still work (and are still readable) without JavaScript or with "reduce motion" on;
//   - clicking a paid plan asks the checkout API for THAT plan code. The checkout API and the Razorpay script are answered by
//     test doubles here, so nothing in this spec talks to Razorpay, and no payment can start;
//   - a full-page screenshot of every page at both widths is saved for a human to look at.
//
// Run:      npm run test:e2e:policy-pages          (the harness starts a throwaway copy of the app with Clerk stubbed)
//           E2E_PORT=3110 chooses the port, POLICY_SHOTS_DIR=<folder> chooses where the screenshots go.
// Payments: the Pricing page offers checkout only when NEXT_PUBLIC_RAZORPAY_KEY_ID is set where the server runs. Run the spec
//           twice. Without the variable every paid plan must say "Payments opening soon". With any value set, for example
//             NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_E2E_PLACEHOLDER_NOT_A_KEY
//           (a placeholder, not a key; it is only read to flip the page) the paid plans must show checkout buttons. The spec
//           reads the same variable the harness gave the server, and expects the matching state.
//
// The harness stubs Clerk as "signed in", so the signed-out wording ("Start free", "Sign up to choose") is not drawn here; the
// content test checks that PlanCta.jsx links to /sign-up.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { SEED_PLANS, VOICE_PACK, accessDays, formatInr, planLimits, UNLIMITED, billingMode } from '../../services/entitlements/plan.catalog.js'
import { BUSINESS } from '../../packages/seo/business.js'

test.describe.configure({ timeout: 240_000 }) // the first request to each page compiles it, which is slow in `next dev`

const SHOTS_DIR = process.env.POLICY_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-policy-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })

const PAYMENTS_ON = Boolean((process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim())
// How the paid plans are sold decides what the pages say about renewals: the spec reads the same variable the harness gave the server.
const PASSES = billingMode() === 'passes'
// The Free plan works for a few days after sign-up when the catalog gives it a time window. "2 days", or "1 day".
const FREE_DAYS = SEED_PLANS.filter((p) => !p.price_paise).map((p) => accessDays(p)).find(Boolean) || 0
const FREE_WINDOWED = FREE_DAYS > 0
const daysText = (n) => `${n} ${n === 1 ? 'day' : 'days'}`

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
]

// `title` is what the browser tab says before the site name is added.
const POLICY_PAGES = [
  { path: '/terms', slug: 'terms', title: 'Terms of Service' },
  { path: '/privacy', slug: 'privacy', title: 'Privacy Policy' },
  { path: '/refund', slug: 'refund', title: 'Cancellation and Refund Policy' },
  { path: '/shipping', slug: 'shipping', title: 'Shipping and Delivery Policy' },
  { path: '/cookies', slug: 'cookies', title: 'Cookie Policy' },
  { path: '/contact', slug: 'contact', title: 'Contact us' },
]
const PRICING_PAGE = { path: '/pricing', slug: 'pricing', title: 'Pricing' }

// Console noise that comes from the test setup (no database, no analytics, no network) and says nothing about these pages.
const IGNORABLE_CONSOLE = /Failed to load resource|net::ERR_|the server responded with a status of|favicon|googletagmanager|clarity\.ms|sentry/i
// Words that must never be drawn on a public page.
const FORBIDDEN_TEXT = /\bundefined\b|\[object Object\]|\bNaN\b|\bnull\b|Founding|Free during Beta|JobHunter|lorem ipsum|\bTBD\b/i

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------

async function open(page, url) {
  const problems = []
  page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (!IGNORABLE_CONSOLE.test(text)) problems.push(`console.error: ${text.slice(0, 300)}`)
  })
  const response = await page.goto(url, { waitUntil: 'load', timeout: 200_000 })
  await page.locator('h1').first().waitFor({ state: 'visible', timeout: 60_000 })
  return { response, problems }
}

// The first visit shows the cookie banner. Answer it the privacy-friendly way, as a visitor would, so it does not sit on top of
// the page in the screenshots.
async function rejectCookies(page) {
  const reject = page.getByRole('button', { name: 'Reject', exact: true })
  try {
    await reject.click({ timeout: 10_000 })
    await expect(reject).toBeHidden()
  } catch {
    // The banner did not show: nothing to answer.
  }
}

async function settle(page) {
  await page.evaluate(() => document.fonts && document.fonts.ready)
  await page.waitForTimeout(400)
}

async function shot(page, name) {
  await settle(page)
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

// Anything that reaches past the edge of the screen, other than the comparison table, which scrolls on purpose.
//
// Two things are checked. First, the page itself must never scroll sideways (scrollWidth against clientWidth): that is what a visitor
// on a phone would notice. Second, every box that sticks out is listed, with one allowance: a shape that is only decoration (no text,
// no link, no picture inside) and that sits inside a box which cuts it off before the screen edge. Glows, rings and circles are drawn
// larger than their box on purpose; nobody can see the part that is cut off and it cannot make the page wider. Text, links and
// pictures get no such allowance: if one of those is cut off at the screen edge, that is a real fault.
async function overflowing(page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const found = []
    const sideways = document.documentElement.scrollWidth
    if (sideways > width + 1) found.push(`page: scrolls sideways (the page is ${sideways}px wide on a ${width}px screen)`)
    const outside = (box) => box.right > width + 1 || box.left < -1
    const CONTENT = 'a, button, input, select, textarea, img, picture, video, canvas, iframe'
    const isDecoration = (el) => !(el.textContent || '').trim() && !el.matches(CONTENT) && !el.querySelector(CONTENT)
    const cutOffInsideScreen = (el) => {
      for (let parent = el.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
        if (/^(hidden|clip|auto|scroll)$/.test(getComputedStyle(parent).overflowX) && !outside(parent.getBoundingClientRect())) return true
      }
      return false
    }
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[role="region"][tabindex="0"]') || el.closest('.sr-only') || el.classList.contains('sr-only')) continue
      if (el.closest('nextjs-portal')) continue
      // a row built to scroll sideways inside the screen (the section pills on a phone): what is scrolled out of view is not overflow
      const scrollRow = el.closest('[data-scroll-row]')
      if (scrollRow && !outside(scrollRow.getBoundingClientRect())) continue
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (outside(box)) {
        if (isDecoration(el) && cutOffInsideScreen(el)) continue
        const where = el.closest('header') ? 'header' : el.closest('footer') ? 'footer' : 'page'
        const name = typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''
        found.push(`${where}: <${el.tagName.toLowerCase()} class="${name.slice(0, 60)}"> left=${Math.round(box.left)} right=${Math.round(box.right)} "${(el.textContent || '').trim().slice(0, 40)}"`)
      }
      if (found.length >= 8) break
    }
    return found
  })
}

// `next dev` compiles a page the first time it is asked for, and for that one visit it sends a loading screen that only JavaScript
// swaps for the real page. In production the pages are built ahead of time, so a visitor without JavaScript never meets that screen.
// The tests without JavaScript therefore ask for the page once, the way a search engine would, before they look at it.
async function warm(context, baseURL, route) {
  const response = await context.request.get(new URL(route, baseURL).toString(), { timeout: 200_000 })
  expect(response.status(), `${route}: the warm-up request`).toBe(200)
  await response.body()
}

// The same reason, for the whole spec: the first visit to a page costs 15 to 25 seconds of compiling in `next dev` on a small machine,
// and the page's scripts arrive late. Without this the first test on each page measured a half-built page and failed, then passed on
// a second go. Ask for every page the spec visits once, before the first test; a page that fails to answer here is reported by its
// own tests.
test.beforeAll(async () => {
  test.setTimeout(900_000)
  const base = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000'
  for (const route of ['/', '/terms', '/privacy', '/refund', '/shipping', '/cookies', '/contact', '/pricing']) {
    try {
      const response = await fetch(new URL(route, base), { signal: AbortSignal.timeout(200_000) })
      await response.arrayBuffer()
    } catch {
      // nothing to do here: the tests that need this page will say what went wrong
    }
  }
})

// Checks every page has to pass. The checks are "soft": a failure is recorded and the next check still runs, so one run shows
// everything that is wrong with a page.
async function checkCommon(page, spec, vp, response, problems) {
  const where = `${spec.path} @ ${vp.name}`
  expect.soft(response && response.status(), `${where}: HTTP status`).toBe(200)
  await expect.soft(page, `${where}: tab title`).toHaveTitle(`${spec.title} · ${BUSINESS.brand}`)
  await expect.soft(page.locator('h1'), `${where}: exactly one h1`).toHaveCount(1)

  const canonical = (await page.locator('link[rel="canonical"]').first().getAttribute('href')) || ''
  expect.soft(canonical.endsWith(spec.path), `${where}: canonical link ends with ${spec.path} (got "${canonical}")`).toBe(true)

  // structured data: every block is valid JSON and the page has a breadcrumb
  const blocks = await page.$$eval('script[type="application/ld+json"]', (nodes) => nodes.map((n) => n.textContent || ''))
  const docs = []
  blocks.forEach((text, i) => {
    try { docs.push(JSON.parse(text)) } catch (error) { expect.soft(false, `${where}: JSON-LD block ${i} is valid JSON (${error.message})`).toBe(true) }
  })
  const nodes = docs.flatMap((d) => (Array.isArray(d['@graph']) ? d['@graph'] : [d]))
  expect.soft(nodes.some((n) => n['@type'] === 'BreadcrumbList'), `${where}: has BreadcrumbList structured data`).toBe(true)

  // nothing runs off the side of the screen
  const offenders = await overflowing(page)
  expect.soft(offenders, `${where}: nothing reaches past the screen edge`).toEqual([])

  // every in-page link points at something
  const missing = await page.evaluate(() => [...document.querySelectorAll('a[href^="#"]')]
    .map((a) => a.getAttribute('href').slice(1)).filter((id) => id && !document.getElementById(id)))
  expect.soft(missing, `${where}: every #anchor link has a target`).toEqual([])

  // every address that looks like ours is ours
  const mails = await page.$$eval('a[href^="mailto:"]', (links) => links.map((a) => a.getAttribute('href')))
  const ours = new Set(Object.values(BUSINESS.emails).map((address) => `mailto:${address}`))
  expect.soft(mails.filter((m) => !ours.has(m)), `${where}: every mailto link is one of our addresses`).toEqual([])
  expect.soft(mails.length, `${where}: shows at least one email address`).toBeGreaterThan(0)

  // nothing broken or old is drawn
  const text = await page.locator('body').innerText()
  const bad = text.match(FORBIDDEN_TEXT)
  expect.soft(bad && bad[0], `${where}: no placeholder, broken or old-brand text on the page`).toBeFalsy()

  // A detail about the operator that we do not have yet (see packages/seo/business.js) is left out, never drawn as an empty label.
  // Both checks go quiet by themselves once the detail is filled in.
  const emptyLabels = await page.$$eval('li', (items) => items.map((li) => (li.innerText || '').trim()).filter((t) => /^[A-Za-z][A-Za-z ]{0,30}:$/.test(t)))
  expect.soft(emptyLabels, `${where}: no list item is just a label without its value`).toEqual([])
  const notKnown = []
  if (!BUSINESS.operator.legalName) notKnown.push(['Legal name', /Legal name\s*:/i])
  if (!BUSINESS.operator.addressLines || BUSINESS.operator.addressLines.length === 0) notKnown.push(['Address', /(^|\n)\s*Address\s*:/i])
  if (!BUSINESS.operator.phone) notKnown.push(['Phone', /(^|\n)\s*Phone\s*:/i])
  if (!BUSINESS.grievanceOfficer.name) notKnown.push(['Grievance Officer name', /(^|\n)\s*Name\s*:/])
  for (const [what, pattern] of notKnown) {
    expect.soft(pattern.test(text), `${where}: "${what}" is not known yet, so the page does not draw a line for it`).toBe(false)
  }

  // the footer carries the pages a customer looks for before paying
  for (const href of ['/terms', '/privacy', '/refund', '/shipping', '/contact', '/pricing']) {
    await expect.soft(page.locator(`footer a[href="${href}"]`).first(), `${where}: footer links to ${href}`).toBeAttached()
  }
  // and the way back into the cookie choices, as easy to find as the banner that asked
  await expect.soft(page.locator('footer').getByTestId('cookie-settings-link'), `${where}: the footer has a "Cookie settings" button`).toBeAttached()

  // the links in the body of the page answer (once per page; the same at every width)
  if (vp.name === 'desktop') {
    const hrefs = await page.$$eval('main a[href], article a[href]', (links) => links.map((a) => a.getAttribute('href')))
    const routes = [...new Set(hrefs.filter((h) => h.startsWith('/') && !h.startsWith('//')).map((h) => h.split('#')[0]).filter(Boolean))]
    for (const route of routes) {
      const answer = await page.request.get(route, { maxRedirects: 0, timeout: 200_000 })
      expect.soft(answer.status() < 400, `${where}: the link ${route} answers (got ${answer.status()})`).toBe(true)
    }
  }

  expect.soft(problems, `${where}: no uncaught error and no console error`).toEqual([])
}

// ---------------------------------------------------------------------------------------------------------------------
// The five policy pages, at both widths
// ---------------------------------------------------------------------------------------------------------------------

for (const vp of VIEWPORTS) {
  test.describe(`policy pages @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    for (const spec of POLICY_PAGES) {
      test(`${spec.path} is drawn correctly`, async ({ page }) => {
        const { response, problems } = await open(page, spec.path)
        await rejectCookies(page)
        const where = `${spec.path} @ ${vp.name}`

        await checkCommon(page, spec, vp, response, problems)

        await expect.soft(page.getByText(`Last updated · ${BUSINESS.policy.updated}`), `${where}: shows the last-updated line`).toBeVisible()

        if (spec.slug !== 'contact') {
          // contents list: every entry leads to a section that has a heading
          const toc = page.getByRole('navigation', { name: 'On this page' })
          await expect.soft(toc, `${where}: has an "On this page" list`).toBeVisible()
          const ids = (await toc.locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href').slice(1))))
          expect.soft(ids.length, `${where}: the contents list has at least 4 entries`).toBeGreaterThanOrEqual(4)
          for (const id of ids) {
            await expect.soft(page.locator(`section#${id} h2`), `${where}: #${id} is a section with a heading`).toHaveCount(1)
          }
          await expect.soft(page.getByRole('complementary', { name: 'Questions about this page' }), `${where}: has the questions box`).toBeVisible()
        }

        // the small cards under the heading ("at a glance"): three or four, each leading to a section
        if (spec.slug !== 'contact') {
          const glance = page.getByRole('list', { name: 'Key points' })
          await expect.soft(glance, `${where}: has the "at a glance" cards`).toBeVisible()
          const n = await glance.locator('> li').count()
          expect.soft(n >= 3 && n <= 4, `${where}: three or four glance cards (got ${n})`).toBe(true)
        }
        if (spec.slug === 'cookies') {
          await expect.soft(page.getByRole('complementary', { name: 'Your cookie choices' }), `${where}: shows the visitor's own cookie choices`).toBeVisible()
        }

        // links to the other policies, never to itself
        const others = page.getByRole('navigation', { name: 'Other policies' })
        await expect.soft(others, `${where}: has the links to the other policies`).toBeVisible()
        await expect.soft(others.locator(`a[href="${spec.path}"]`), `${where}: the other-policies list leaves out this page`).toHaveCount(0)

        // tables: a real table from tablet width up, stacked cards on a phone (no sideways scrolling either way)
        const tables = page.locator('article table')
        if (await tables.count()) {
          const head = tables.first().locator('thead')
          if (vp.width >= 768) await expect.soft(head, `${where}: the table header row is visible`).toBeVisible()
          else await expect.soft(head, `${where}: the table header row is hidden (rows are stacked cards)`).toBeHidden()
        }

        // the text keeps a readable line length, however wide the screen is. The limit is written in characters (ch), so it is measured
        // once the page font has loaded: before that the fallback font is wider and the same limit comes out a few pixels larger.
        await settle(page)
        const widest = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('article section p')].map((p) => Math.round(p.getBoundingClientRect().width))))
        expect.soft(widest > 0 && widest <= 780, `${where}: the widest paragraph is ${widest}px, which should be 780px or less`).toBe(true)

        await shot(page, `${spec.slug}-${vp.name}`)
      })
    }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Page-specific content that only a browser can confirm
// ---------------------------------------------------------------------------------------------------------------------

test.describe('policy pages: content as drawn (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('/terms lists every plan with the catalog price', async ({ page }) => {
    await open(page, '/terms')
    const plans = page.locator('#plans-and-payments')
    await expect.soft(plans.locator('table')).toHaveCount(1)
    for (const plan of SEED_PLANS) {
      await expect.soft(plans, `terms: lists ${plan.name}`).toContainText(plan.name)
      if (plan.price_paise) await expect.soft(plans, `terms: ${plan.name} shows ${formatInr(plan.price_paise)}`).toContainText(formatInr(plan.price_paise))
    }
    await expect.soft(page.locator('#grievance-officer'), 'terms: has the Grievance Officer').toContainText(BUSINESS.grievanceOfficer.email)
  })

  test('/privacy names every service provider and the Grievance Officer', async ({ page }) => {
    await open(page, '/privacy')
    for (const name of ['Clerk', 'MongoDB Atlas', 'Render', 'OpenAI', 'Google Gemini', 'Simli', 'Razorpay', 'Resend', 'Sentry', 'Google Analytics 4', 'Microsoft Clarity']) {
      await expect.soft(page.locator('#service-providers'), `privacy: lists ${name}`).toContainText(name)
    }
    await expect.soft(page.locator('#grievance-officer'), 'privacy: has the Grievance Officer').toContainText(BUSINESS.grievanceOfficer.email)
    await expect.soft(page.locator('#audio-video'), 'privacy: explains the audio and video recordings').toBeAttached()
  })

  test('/refund states the windows and links the Shipping page', async ({ page }) => {
    await open(page, '/refund')
    await expect.soft(page.locator('#at-a-glance table'), 'refund: has the at-a-glance table').toHaveCount(1)
    await expect.soft(page.locator('#voice-pack'), 'refund: states the extra video interview price').toContainText(formatInr(VOICE_PACK.price_paise))
    await expect.soft(page.locator('#trial-pass'), 'refund: covers the Trial Pass').toContainText(formatInr(SEED_PLANS.find((p) => p.code === 'trial_pass').price_paise))
    await expect.soft(page.locator('#first-payment'), 'refund: states the refund window').toContainText(`${BUSINESS.policy.refundWindowWorkingDays} working days`)
    await expect.soft(page.locator('#how-to-ask'), 'refund: tells people where to write').toContainText(BUSINESS.emails.billing)
  })

  test('/shipping says what is delivered, how fast, and what to do if it is late', async ({ page }) => {
    await open(page, '/shipping')
    await expect.soft(page.locator('#digital-service'), 'shipping: says nothing is shipped').toBeAttached()
    await expect.soft(page.locator('#not-active'), 'shipping: states the activation check time').toContainText(`${BUSINESS.policy.activationCheckMinutes} minutes`)
    await expect.soft(page.locator('#not-active a[href="/refund#duplicate-or-wrong-charge"]'), 'shipping: links to the refund rule').toBeAttached()
  })

  test('/contact has a card for each address and a working FAQ', async ({ page }) => {
    await open(page, '/contact')
    const cards = page.getByRole('list', { name: 'Contact channels' }).locator('> li')
    await expect.soft(cards, 'contact: nine channels').toHaveCount(9)
    const hrefs = await cards.locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    expect.soft(new Set(hrefs).size, 'contact: nine different addresses').toBe(9)
    for (const key of ['support', 'billing', 'privacy', 'grievance', 'security']) {
      expect.soft(hrefs, `contact: has a card for ${key}`).toContain(`mailto:${BUSINESS.emails[key]}`)
    }
    await expect.soft(page.locator('#faq h3'), 'contact: at least five FAQ questions').not.toHaveCount(0)
    expect.soft(await page.locator('#faq h3').count(), 'contact: at least five FAQ questions').toBeGreaterThanOrEqual(5)
    await expect.soft(page.getByText(BUSINESS.policy.supportHours).first(), 'contact: shows the support hours').toBeVisible()
  })

  test('the footer "Cookie settings" button reopens the choices, and a choice can be taken back', async ({ page }) => {
    await open(page, '/refund')
    const saved = () => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('ncj_cookie_consent_v1') || 'null') } catch { return null } })
    const settings = page.locator('footer').getByTestId('cookie-settings-link')
    const dialog = page.getByRole('dialog', { name: 'Cookie preferences' })
    const essential = dialog.getByRole('checkbox', { name: /^Essential/ })
    const analytics = dialog.getByRole('checkbox', { name: /^Analytics/ })
    const marketing = dialog.getByRole('checkbox', { name: /^Marketing/ })

    // First visit: the banner asks. Accept everything, as a visitor who agrees would.
    await page.getByRole('button', { name: /Accept all/ }).click()
    await expect.poll(saved, { message: 'accepting everything is remembered' }).toMatchObject({ essential: true, analytics: true, marketing: true })

    // The footer button shows the same choices again, with what was saved ticked. Essential cannot be switched off.
    await settings.click()
    await expect(dialog, 'the footer button opens "Cookie preferences"').toBeVisible()
    await expect.soft(essential, 'essential is on').toBeChecked()
    await expect.soft(essential, 'essential cannot be switched off').toBeDisabled()
    await expect.soft(analytics, 'analytics shows what was saved').toBeChecked()
    await expect.soft(marketing, 'marketing shows what was saved').toBeChecked()

    // Cancel changes nothing, and opening the box again starts from what was saved, not from the cancelled change.
    await analytics.uncheck()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    expect((await saved()).analytics, 'Cancel keeps the saved choice').toBe(true)
    await settings.click()
    await expect(analytics, 'the box starts again from the saved choice').toBeChecked()

    // Taking analytics back is saved at once, and the page starts again so that nothing already running keeps running.
    await page.evaluate(() => { window.__before_reload = true })
    await analytics.uncheck()
    await Promise.all([page.waitForEvent('load'), dialog.getByRole('button', { name: 'Save preferences' }).click()])
    await page.locator('h1').first().waitFor({ state: 'visible', timeout: 60_000 })
    expect(await page.evaluate(() => window.__before_reload === undefined), 'the page started again without analytics').toBe(true)
    expect(await saved(), 'the new choice is saved, the other one is kept').toMatchObject({ essential: true, analytics: false, marketing: true })
    await expect(page.getByRole('button', { name: 'Reject', exact: true }), 'a saved choice is not asked for again').toHaveCount(0)

    // And it can be changed again whenever the visitor likes.
    await settings.click()
    await expect(analytics, 'analytics now shows as off').not.toBeChecked()
    await expect(marketing, 'marketing is still on').toBeChecked()
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// What the pages DO when someone reads them
// ---------------------------------------------------------------------------------------------------------------------

test.describe('policy pages: they react to the reader (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('/terms: a glance card leads to its section, the contents list follows the reader, the reading bar fills and "back to top" works', async ({ page }) => {
    await open(page, '/terms')
    await rejectCookies(page)

    // a glance card leads to its section, which lands just under the header
    const cards = page.getByRole('list', { name: 'Key points' }).locator('> li a')
    const target = await cards.nth(1).getAttribute('href')
    await cards.nth(1).click()
    await expect.poll(() => page.evaluate(() => window.location.hash), { message: 'the address names the section' }).toBe(target)
    await expect.poll(() => page.locator(`section${target}`).evaluate((el) => Math.round(el.getBoundingClientRect().top)), { message: 'the section sits under the header, not behind it' }).toBeGreaterThan(55)
    await expect.poll(() => page.locator(`section${target}`).evaluate((el) => Math.round(el.getBoundingClientRect().top)), { message: 'the section is near the top of the screen' }).toBeLessThan(300)

    // the contents list lights the section on screen (or the one right after it, when the section is short)
    const toc = page.getByRole('navigation', { name: 'On this page' })
    const ids = await toc.locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href').slice(1)))
    for (const id of [ids[2], ids[Math.floor(ids.length / 2)]]) {
      await page.evaluate((x) => { document.getElementById(x).scrollIntoView({ block: 'start' }) }, id)
      await expect.poll(async () => {
        const lit = await toc.locator('a[aria-current="location"]').first().getAttribute('href')
        const at = ids.indexOf((lit || '').slice(1))
        return at - ids.indexOf(id)
      }, { message: `the list lights #${id} (or the next one) while it is on screen` }).toBeGreaterThanOrEqual(0)
    }

    // the reading bar is empty at the top and full at the end; "back to top" shows once the reader is far down and takes them back
    const bar = page.getByTestId('reading-bar')
    const filled = () => bar.evaluate((el) => Number((el.style.transform.match(/scaleX\(([\d.]+)\)/) || [])[1] || 0))
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(filled, { message: 'the reading bar is empty at the top' }).toBeLessThan(0.05)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(filled, { message: 'the reading bar is full at the end' }).toBeGreaterThan(0.95)
    const back = page.getByRole('button', { name: 'Back to top' })
    await expect(back, 'back to top shows once the reader is far down').toBeVisible()
    await back.click()
    await expect.poll(() => page.evaluate(() => window.scrollY), { message: 'back to top returns to the top' }).toBeLessThan(5)
    await expect(back, 'back to top is gone again at the top').toHaveCount(0)
  })

  test('/contact: the desk status shows, the copy button copies the address, and the questions open and close', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await open(page, '/contact')
    await rejectCookies(page)

    await expect.soft(page.getByText(/desk hours/i).first(), 'contact: says whether we are inside our desk hours').toBeVisible()

    const copy = page.getByRole('button', { name: `Copy the address ${BUSINESS.emails.support}` }).first()
    await copy.click()
    await expect.soft(copy, 'contact: the button says it copied').toContainText('Copied')
    expect(await page.evaluate(() => navigator.clipboard.readText()), 'contact: the address is on the clipboard').toBe(BUSINESS.emails.support)

    const items = page.locator('#faq details')
    const n = await items.count()
    expect.soft(n, 'contact: at least five questions').toBeGreaterThanOrEqual(5)
    await expect.soft(page.locator('#faq details[open]'), 'contact: every question starts closed').toHaveCount(0)
    await expect.soft(items.first().locator('summary h3'), 'contact: the question itself is always visible').toBeVisible()
    await items.first().locator('summary').click()
    await expect.soft(items.first(), 'contact: a click opens a question').toHaveAttribute('open', '')
    await page.getByRole('button', { name: 'Open all' }).click()
    await expect.soft(page.locator('#faq details[open]'), 'contact: "Open all" opens every question').toHaveCount(n)
    await page.getByRole('button', { name: 'Close all' }).click()
    await expect.soft(page.locator('#faq details[open]'), 'contact: "Close all" closes every question').toHaveCount(0)
    await shot(page, 'contact-top-desktop-interactive')
  })

  test('/cookies shows the visitor\'s own choices and opens the same choices box', async ({ page }) => {
    await open(page, '/cookies')
    const card = page.getByRole('complementary', { name: 'Your cookie choices' })
    const analytics = card.getByRole('listitem').filter({ hasText: 'Analytics' })
    await expect.soft(analytics, 'cookies: before a choice is made, analytics says "Not chosen"').toContainText('Not chosen')
    await page.getByRole('button', { name: /Accept all/ }).click()
    await expect.soft(analytics, 'cookies: after accepting, the card shows analytics as on').toContainText(/\bOn\b/)
    await card.getByTestId('cookie-choices-open').click()
    await expect(page.getByRole('dialog', { name: 'Cookie preferences' }), 'cookies: the card opens the same choices box as the footer').toBeVisible()
  })
})

test.describe('policy pages: on a phone', () => {
  test.use({ viewport: { width: VIEWPORTS[2].width, height: VIEWPORTS[2].height } })

  test('/privacy: the contents list folds up behind a button and still leads to a section', async ({ page }) => {
    await open(page, '/privacy')
    await rejectCookies(page)
    const toc = page.getByRole('navigation', { name: 'On this page' })
    const button = toc.getByRole('button')
    const list = toc.locator('ol')
    await expect(button, 'privacy: the list starts folded').toHaveAttribute('aria-expanded', 'false')
    await expect.soft(list, 'privacy: the folded list is hidden').toBeHidden()
    await button.click()
    await expect(list, 'privacy: the button opens the list').toBeVisible()
    const link = list.locator('a').nth(2)
    const id = (await link.getAttribute('href')).slice(1)
    await link.click()
    await expect.soft(list, 'privacy: choosing a section folds the list again').toBeHidden()
    await expect.poll(() => page.locator(`#${id}`).evaluate((el) => Math.round(el.getBoundingClientRect().top)), { message: `privacy: #${id} is near the top of the screen` }).toBeLessThan(300)
  })

  test('/contact: the nine channels are one card each, and the copy buttons fit the screen', async ({ page }) => {
    await open(page, '/contact')
    await rejectCookies(page)
    const cards = page.getByRole('list', { name: 'Contact channels' }).locator('> li')
    await expect.soft(cards, 'contact: nine channels').toHaveCount(9)
    expect.soft(await overflowing(page), 'contact: nothing reaches past the screen edge').toEqual([])
  })
})

// The footer at the bottom of every public page, the home page included, at desktop and phone width.
for (const vp of VIEWPORTS.filter((v) => v.name !== 'tablet')) {
  test.describe(`site footer @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    // The home page is a film with no site chrome. A visitor, and a payment provider's reviewer, must still be able to reach the
    // pages a customer looks for before paying from the very first page, with no sign-in and without guessing a web address.
    test('the home page ends with a footer that says what the product is and leads to the policy pages and the cookie choices', async ({ page }) => {
      const where = `/ @ ${vp.name}`
      const { response } = await open(page, '/')
      expect.soft(response && response.status(), `${where}: HTTP status`).toBe(200)
      await rejectCookies(page)

      const footer = page.locator('footer')
      await expect(footer, `${where}: exactly one footer`).toHaveCount(1)
      await footer.scrollIntoViewIfNeeded()

      // what the product is, in words, above the links
      await expect.soft(footer.getByRole('heading', { name: 'What is Not Cooked Jobs?' }), `${where}: the footer says what the product is`).toBeVisible()
      await expect.soft(footer.getByRole('list', { name: 'What Not Cooked Jobs does' }).locator('> li'), `${where}: four things it does`).toHaveCount(4)
      await expect.soft(footer.getByRole('list', { name: 'What you can count on' }).locator('> li'), `${where}: four promises`).toHaveCount(4)
      // the call to action (Clerk is stubbed as signed in, so it leads to the dashboard)
      await expect.soft(footer.getByRole('link', { name: /Open your dashboard/ }), `${where}: the call to action leads to the dashboard`).toHaveAttribute('href', '/dashboard')
      await expect.soft(footer.getByRole('link', { name: 'See plans and pricing' }), `${where}: and to the plans`).toHaveAttribute('href', '/pricing')
      // the support address, with a copy button, and the reply time from business.js
      await expect.soft(footer.locator(`a[href="mailto:${BUSINESS.emails.support}"]`), `${where}: shows the support address`).toBeVisible()
      await expect.soft(footer, `${where}: states the reply time from business.js`).toContainText(`${BUSINESS.policy.supportReplyWorkingDays} working days`)

      // the pages a customer looks for before paying: always on screen in the bottom bar, whatever the width
      const legal = footer.getByRole('navigation', { name: 'Legal and support' })
      const wanted = [['Pricing', '/pricing'], ['Terms', '/terms'], ['Privacy', '/privacy'], ['Refunds', '/refund'], ['Delivery', '/shipping'], ['Contact', '/contact'], ['Cookies', '/cookies']]
      for (const [label, href] of wanted) {
        const link = legal.getByRole('link', { name: label, exact: true })
        await expect.soft(link, `${where}: the footer shows the "${label}" link`).toBeVisible()
        await expect.soft(link, `${where}: "${label}" leads to ${href}`).toHaveAttribute('href', href)
      }
      const settings = legal.getByTestId('cookie-settings-link')
      await expect.soft(settings, `${where}: the footer shows the "Cookie settings" button`).toBeVisible()

      // nothing in the footer is cut off at the side of the screen
      const outside = await footer.locator('a, button').evaluateAll((items) => items
        .map((el) => ({ text: (el.textContent || '').trim(), box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.left < -1 || box.right > document.documentElement.clientWidth + 1))
        .map(({ text }) => text))
      expect.soft(outside, `${where}: every footer link is inside the screen`).toEqual([])
      expect.soft(await overflowing(page), `${where}: nothing in the page reaches past the screen edge`).toEqual([])

      // a picture of the whole footer for a human to look at
      await footer.scrollIntoViewIfNeeded()
      await settle(page)
      await footer.screenshot({ path: path.join(SHOTS_DIR, `footer-${vp.name}.png`) })
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await page.waitForTimeout(3000)
      await page.screenshot({ path: path.join(SHOTS_DIR, `home-bottom-${vp.name}.png`) })

      // the links answer
      for (const [, href] of wanted) {
        const answer = await page.request.get(href, { maxRedirects: 0, timeout: 200_000 })
        expect.soft(answer.status() < 400, `${where}: ${href} answers (got ${answer.status()})`).toBe(true)
      }

      // and the cookie choices open from here, the same box as on every other page
      await settings.click()
      await expect(page.getByRole('dialog', { name: 'Cookie preferences' }), `${where}: the footer button opens "Cookie preferences"`).toBeVisible()
    })

    test('the link columns are open on a wide screen and fold up behind their headings on a phone', async ({ page }) => {
      const where = `/terms footer @ ${vp.name}`
      await open(page, '/terms')
      await rejectCookies(page)
      const map = page.locator('footer').getByRole('navigation', { name: 'Site map' })
      await map.scrollIntoViewIfNeeded()
      const lists = map.locator('ul')
      await expect(lists, `${where}: six link columns`).toHaveCount(6)
      if (vp.width >= 768) {
        for (let i = 0; i < 6; i += 1) await expect.soft(lists.nth(i), `${where}: column ${i + 1} is open`).toBeVisible()
        await expect.soft(map.getByRole('button'), `${where}: nothing to fold on a wide screen`).toHaveCount(0)
      } else {
        const buttons = map.getByRole('button')
        await expect(buttons, `${where}: one heading button per column`).toHaveCount(6)
        for (let i = 0; i < 6; i += 1) {
          await expect.soft(buttons.nth(i), `${where}: column ${i + 1} starts folded`).toHaveAttribute('aria-expanded', 'false')
          await expect.soft(lists.nth(i), `${where}: column ${i + 1} list is hidden`).toBeHidden()
        }
        const legal = buttons.filter({ hasText: 'Legal' })
        await legal.click()
        await expect.soft(legal, `${where}: the Legal heading opens its column`).toHaveAttribute('aria-expanded', 'true')
        await expect.soft(map.getByRole('link', { name: 'Terms of Service' }), `${where}: and shows its links`).toBeVisible()
        await legal.click()
        await expect.soft(map.getByRole('link', { name: 'Terms of Service' }), `${where}: and folds again`).toBeHidden()
      }
      // the legal bar needs no opening
      await expect.soft(page.locator('footer').getByRole('navigation', { name: 'Legal and support' }).getByRole('link', { name: 'Terms', exact: true }), `${where}: the legal bar is always open`).toBeVisible()
      expect.soft(await overflowing(page), `${where}: nothing reaches past the screen edge`).toEqual([])
    })
  })
}

test('a visitor without JavaScript, or a search engine, still sees every footer link', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: VIEWPORTS[2].width, height: VIEWPORTS[2].height }, baseURL })
  try {
    await warm(context, baseURL, '/terms')
    const page = await context.newPage()
    await page.goto('/terms', { waitUntil: 'load', timeout: 200_000 })
    const links = page.locator('footer nav[aria-label="Site map"] a')
    expect.soft(await links.count(), 'footer without JavaScript: the link columns are in the page').toBeGreaterThan(40)
    for (const href of ['/terms', '/privacy', '/refund', '/shipping', '/cookies', '/contact', '/pricing']) {
      await expect.soft(page.locator(`footer a[href="${href}"]`).first(), `footer without JavaScript: links to ${href}`).toBeVisible()
    }
    await expect.soft(page.locator('footer nav[aria-label="Site map"] ul').first(), 'footer without JavaScript: the first column is open').toBeVisible()
  } finally {
    await context.close()
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The Pricing page
// ---------------------------------------------------------------------------------------------------------------------

// The AI actions a plan really lets you use: the pool, unless every pooled tool has a small limit of its own (Free).
function usableAiActions(plan) {
  const pooled = Object.values(plan.entitlements).filter((e) => e.enabled && e.fair_usage)
  if (pooled.some((e) => e.unlimited)) return plan.fair_usage_monthly
  return Math.min(plan.fair_usage_monthly, pooled.reduce((total, e) => total + e.quota, 0))
}

const has = (plan, ...codes) => codes.every((code) => plan.entitlements[code] && plan.entitlements[code].enabled)
const planNamed = (code) => SEED_PLANS.find((p) => p.code === code)

// What a yearly plan's card says about its monthly limits next to its monthly twin, worked out here from the catalog (not read from
// app/pricing/plan-text.js). Four cases: every limit the same; every one of the three limits lower; only some lower (the note names
// them and says the others are the same); or a mix that goes both ways. It returns the start of the sentence, so the test does not depend
// on how the twin's numbers are spelled out after it.
function monthlyLimitsNote(plan, twin) {
  const mine = planLimits(plan)
  const theirs = planLimits(twin)
  const lines = [
    { mine: usableAiActions(plan), theirs: usableAiActions(twin), plural: 'AI actions' },
    { mine: mine.textInterviews, theirs: theirs.textInterviews, plural: 'text interviews' },
    { mine: mine.voiceInterviews, theirs: theirs.voiceInterviews, plural: 'video interviews' },
  ]
  const orInfinity = (n) => (n === UNLIMITED ? Infinity : n)
  const differing = lines.filter((line) => line.mine !== line.theirs)
  const names = differing.map((line) => line.plural)
  const joined = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  if (!differing.length) return { text: `Same monthly limits as ${twin.name}.`, kind: 'same' }
  if (differing.every((line) => orInfinity(line.mine) < orInfinity(line.theirs))) {
    if (differing.length === lines.length) return { text: `Lower monthly limits than ${twin.name}`, kind: 'lower' }
    return { text: `Fewer ${joined} a month than ${twin.name}`, kind: 'fewer', others: 'The other monthly limits are the same.' }
  }
  return { text: `The monthly limits differ from ${twin.name}`, kind: 'differ' }
}

for (const vp of VIEWPORTS) {
  test.describe(`pricing page @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('is drawn correctly', async ({ page }) => {
      const { response, problems } = await open(page, PRICING_PAGE.path)
      await rejectCookies(page)
      const where = `/pricing @ ${vp.name}`

      await checkCommon(page, PRICING_PAGE, vp, response, problems)

      // every section the other pages link to
      for (const id of ['plans', 'video-interview', 'extra-voice-interview', 'compare', 'faq']) await expect.soft(page.locator(`#${id}`), `${where}: #${id} exists`).toBeAttached()

      // the payment state, whichever way this run was started. The notice is the page's own status message; the interviewer screen on this page
      // has a hidden status message of its own (it says who is asking while a recording plays), so the notice is found by what it says.
      const notice = page.getByRole('status').filter({ hasText: 'Payments are opening soon' })
      const buttons = page.locator('article[data-plan]:not([data-plan="free"]) button, #extra-voice-interview button')
      const paidCount = SEED_PLANS.filter((p) => p.price_paise > 0).length + 1 // the paid plans and the extra video interview
      await expect.soft(buttons, `${where}: one button per paid item`).toHaveCount(paidCount)
      if (PAYMENTS_ON) {
        await expect.soft(notice, `${where}: no "payments opening soon" notice when a key is set`).toHaveCount(0)
        for (const plan of SEED_PLANS.filter((p) => p.price_paise > 0)) {
          await expect.soft(page.locator(`article[data-plan="${plan.code}"]`).getByRole('button', { name: `Choose ${plan.name}` }), `${where}: ${plan.name} offers checkout`).toBeEnabled()
        }
        await expect.soft(page.locator('#extra-voice-interview').getByRole('button', { name: `Buy for ${formatInr(VOICE_PACK.price_paise)}` }), `${where}: the extra video interview offers checkout`).toBeEnabled()
      } else {
        await expect.soft(notice, `${where}: says payments are opening soon, once`).toHaveCount(1)
        await expect.soft(notice, `${where}: and that the Free plan is available now`).toContainText('The Free plan is available now')
        for (let i = 0; i < paidCount; i += 1) {
          await expect.soft(buttons.nth(i), `${where}: paid button ${i + 1} is disabled`).toBeDisabled()
          await expect.soft(buttons.nth(i), `${where}: paid button ${i + 1} says why`).toHaveText('Payments opening soon')
        }
      }
      // every plan's button is as wide as the card's text column, whichever kind of button it is
      for (const plan of SEED_PLANS) {
        const card = page.locator(`article[data-plan="${plan.code}"]`)
        const cardBox = await card.boundingBox()
        const buttonBox = await card.locator('button, a').last().boundingBox()
        expect.soft(Math.abs(buttonBox.width - (cardBox.width - 48)) <= 2, `${where}: the ${plan.name} button fills the card (${Math.round(buttonBox.width)}px in a ${Math.round(cardBox.width)}px card)`).toBe(true)
      }

      // the Free plan never needs a payment (Clerk is stubbed as signed in, so it offers the dashboard)
      await expect.soft(page.locator('article[data-plan="free"]').getByRole('link', { name: 'Open your dashboard' }), `${where}: Free leads to the dashboard`).toHaveAttribute('href', '/dashboard')

      if (vp.name === 'tablet') {
        const lefts = await page.locator('article[data-plan]').evaluateAll((cards) => cards.map((c) => Math.round(c.getBoundingClientRect().left)))
        expect.soft(new Set(lefts).size, `${where}: the cards are in two columns`).toBe(2)
      }
      if (vp.name === 'phone') {
        // one column of cards, each as wide as the screen allows
        const boxes = await page.locator('article[data-plan]').evaluateAll((cards) => cards.map((c) => { const b = c.getBoundingClientRect(); return { left: Math.round(b.left), width: Math.round(b.width) } }))
        expect.soft(new Set(boxes.map((b) => b.left)).size, `${where}: the cards are in one column`).toBe(1)
        expect.soft(boxes.every((b) => b.width >= vp.width - 48), `${where}: the cards use the screen width (${JSON.stringify(boxes[0])})`).toBe(true)
      }

      // the comparison table scrolls inside its own box; the first column stays in view while it does
      const region = page.getByRole('region', { name: /Comparison of all plans/ })
      await expect.soft(region, `${where}: the comparison table is in a scrollable, focusable region`).toHaveAttribute('tabindex', '0')
      const scrolls = await region.evaluate((el) => el.scrollWidth > el.clientWidth)
      if (vp.width < 900) expect.soft(scrolls, `${where}: the table scrolls sideways inside its box`).toBe(true)
      if (scrolls) {
        const label = region.locator('tbody tr').first().locator('th')
        const before = await label.boundingBox()
        await region.evaluate((el) => { el.scrollLeft = 260 })
        const after = await label.boundingBox()
        expect.soft(Math.abs(after.x - before.x) < 2, `${where}: the first column stays in place while the table scrolls`).toBe(true)
        await region.evaluate((el) => { el.scrollLeft = 0 })
      }

      await shot(page, `pricing-${vp.name}-${PAYMENTS_ON ? 'checkout' : 'soon'}`)
    })
  })
}

test.describe('pricing page: what it says (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('every plan card shows what the plan catalog says', async ({ page }) => {
    await open(page, '/pricing')
    await expect.soft(page.locator('article[data-plan]'), 'one card per plan').toHaveCount(SEED_PLANS.length)

    for (const plan of SEED_PLANS) {
      const card = page.locator(`article[data-plan="${plan.code}"]`)
      const l = planLimits(plan)
      const usable = usableAiActions(plan)
      const lines = (await card.locator('ul[aria-label^="What "] li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
      const say = (re, label) => expect.soft(lines.some((t) => re.test(t)), `${plan.name}: ${label} (lines: ${JSON.stringify(lines)})`).toBe(true)

      await expect.soft(card.getByRole('heading', { level: 3, name: plan.name, exact: true }), `${plan.name}: heading`).toBeVisible()
      await expect.soft(card, `${plan.name}: shows its price`).toContainText(formatInr(plan.price_paise))

      say(new RegExp(`^${usable} AI actions`), `${usable} AI actions`)
      say(l.textInterviews === 0 ? /^No text interviews/ : new RegExp(`^${l.textInterviews} text interviews?\\b`), `${l.textInterviews} text interviews`)
      say(l.voiceInterviews === 0 ? /^No video interviews/ : new RegExp(`^${l.voiceInterviews} video interviews?\\b`), `${l.voiceInterviews} video interviews`)
      say(l.jobSearches === UNLIMITED ? /^Unlimited job searches/ : new RegExp(`^${l.jobSearches} job searches`), `${l.jobSearches} job searches`)
      say(l.pdfExports === UNLIMITED ? /^Unlimited PDF exports/ : l.pdfExports === 0 ? /^No PDF exports/ : new RegExp(`^${l.pdfExports} PDF exports`), `${l.pdfExports} PDF exports`)
      say(has(plan, 'resume_rewrite') ? /^Resume rewrite$/ : /^Resume rewrite not included$/, 'resume rewrite')
      say(has(plan, 'cover_letter_generation') ? /^Cover letters$/ : /^Cover letters not included$/, 'cover letters')
      say(has(plan, 'linkedin_analysis') ? /^LinkedIn profile review$/ : /^LinkedIn profile review not included$/, 'LinkedIn review')
      say(has(plan, 'career_coach') ? /^Career coach$/ : /^Career coach not included$/, 'career coach')
      say(has(plan, 'interview_preparation', 'skill_gap_analysis') ? /^Interview preparation and skill-gap analysis$/ : /^Interview preparation and skill-gap analysis not included$/, 'interview preparation')

      // the plan is not shown as bigger than it is
      if (usable !== plan.fair_usage_monthly) {
        await expect.soft(card, `${plan.name}: does not headline the pool of ${plan.fair_usage_monthly}`).not.toContainText(`${plan.fair_usage_monthly} AI actions`)
      }

      // how it is paid for
      if (!plan.price_paise) await expect.soft(card).toContainText('No payment needed')
      else if (plan.trial || PASSES) await expect.soft(card, `${plan.name}: says it does not renew`).toContainText(/Does not renew/)
      else await expect.soft(card, `${plan.name}: says it renews until cancelled`).toContainText('Renews automatically until you cancel')
      if (plan.price_paise && !plan.trial) {
        if (PASSES) await expect.soft(card, `${plan.name}: never says "/ month" or "/ year" when nothing renews`).not.toContainText(/\/ (month|year)/)
        else await expect.soft(card, `${plan.name}: shows the billing period`).toContainText(plan.duration_days === 365 ? '/ year' : '/ month')
      }

      // yearly plans: the monthly equivalent sits under the price. The saving and the honest comparison with the monthly twin are the
      // answer to the first quick question in the card (the answer is in the page even while the question is closed).
      if (plan.duration_days === 365) {
        const twin = planNamed(plan.code.replace(/_yearly$/, '_monthly'))
        await expect.soft(card, `${plan.name}: monthly equivalent`).toContainText(`About ${formatInr(plan.price_paise / 12)} a month`)
        const compare = card.locator(`details#tq-${plan.code}-yearly`)
        await expect.soft(compare.locator('summary'), `${plan.name}: the first question compares it with ${twin.name}`).toContainText(`How does it compare with ${twin.name}?`)
        await expect.soft(compare, `${plan.name}: saving against twelve monthly payments`).toContainText(`Costs ${formatInr(twin.price_paise * 12 - plan.price_paise)} less than twelve ${twin.name} payments.`)
        const note = monthlyLimitsNote(plan, twin)
        await expect.soft(compare, `${plan.name}: compares its limits with ${twin.name} (${note.kind})`).toContainText(note.text)
        if (note.others) await expect.soft(compare, `${plan.name}: and says the other limits are the same`).toContainText(note.others)
        // it never claims the same limits when one is lower
        if (note.kind !== 'same') await expect.soft(compare, `${plan.name}: does not say "Same monthly limits" when they differ`).not.toContainText('Same monthly limits')
      } else {
        await expect.soft(card.locator(`details#tq-${plan.code}-yearly`), `${plan.name}: a plan that is not yearly has no comparison question`).toHaveCount(0)
      }
    }

    // the Free plan's real numbers, spelled out: the AI actions it really allows and, when it works for a few days, for how long
    const free = planNamed('free')
    const freeCard = page.locator('article[data-plan="free"]')
    await expect.soft(freeCard, 'Free: the AI actions it really allows').toContainText(`${usableAiActions(free)} AI actions${FREE_WINDOWED ? '' : ' a month'}`)
    if (FREE_WINDOWED) {
      await expect.soft(freeCard, 'Free: says how long it works').toContainText(`${daysText(FREE_DAYS)} of access`)
      await expect.soft(freeCard, 'Free: does not promise a monthly allowance').not.toContainText(/AI actions a month/)
    }

    // the extra video interview
    const voice = page.locator('#extra-voice-interview')
    await expect.soft(voice, 'extra video interview: name').toContainText(VOICE_PACK.name)
    await expect.soft(voice, 'extra video interview: price').toContainText(formatInr(VOICE_PACK.price_paise))
    await expect.soft(voice, 'extra video interview: one-time').toContainText('does not renew')
    await expect.soft(voice, 'extra video interview: not transferable').toContainText('cannot be transferred')

    // the tax line, word for word as in the FAQ
    await expect.soft(page.locator('main'), 'the tax line').toContainText('Prices are in Indian rupees and include applicable taxes, if any.')
  })

  test('the comparison table agrees with the catalog', async ({ page }) => {
    await open(page, '/pricing')
    const region = page.getByRole('region', { name: /Comparison of all plans/ })
    const headers = (await region.locator('thead th').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
    const column = (plan) => headers.findIndex((h) => h.startsWith(plan.name))
    for (const plan of SEED_PLANS) {
      expect.soft(column(plan), `table: has a column for ${plan.name}`).toBeGreaterThan(0)
      expect.soft(headers[column(plan)] || '', `table: ${plan.name} column shows its price`).toContain(formatInr(plan.price_paise))
    }
    const row = (label) => region.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: label, exact: true }) })
    for (const plan of SEED_PLANS) {
      const l = planLimits(plan)
      const cell = (label) => row(label).locator('td').nth(column(plan) - 1)
      await expect.soft(cell('AI actions'), `table: ${plan.name} AI actions`).toContainText(String(usableAiActions(plan)))
      if (l.textInterviews === 0) await expect.soft(cell('Text interviews'), `table: ${plan.name} has no text interviews`).toContainText('Not included')
      else await expect.soft(cell('Text interviews'), `table: ${plan.name} text interviews`).toContainText(String(l.textInterviews))
      if (l.pdfExports === 0) await expect.soft(cell('PDF exports'), `table: ${plan.name} has no PDF exports`).toContainText('Not included')
      await expect.soft(cell('Resume rewrite'), `table: ${plan.name} resume rewrite`).toContainText(has(plan, 'resume_rewrite') ? 'Within AI actions' : 'Not included')
      if (l.voiceInterviews === 0) await expect.soft(cell('Video interviews'), `table: ${plan.name} has no video interviews`).toContainText('Not included')
      else await expect.soft(cell('Video interviews'), `table: ${plan.name} video interviews`).toContainText(String(l.voiceInterviews))
      await expect.soft(cell('Resume builder, job tracker and analytics dashboard'), `table: ${plan.name} builder, tracker, analytics`).toContainText('Unlimited')
      await expect.soft(cell('Career coach'), `table: ${plan.name} career coach`).toContainText(has(plan, 'career_coach') ? 'Within AI actions' : 'Not included')
    }
    expect.soft(await region.locator('tbody tr').count(), 'table: at least ten rows').toBeGreaterThanOrEqual(10)
    // the video interview is what the product is built around, so its row comes straight after how you pay
    await expect.soft(region.locator('tbody tr').nth(1).locator('th'), 'table: the video interview row is the first row after "How you pay"').toHaveText('Video interviews')
    // a plan with a time window says it, in the cells that carry a number
    if (FREE_WINDOWED) {
      const free = planNamed('free')
      await expect.soft(row('AI actions').locator('td').nth(column(free) - 1), 'table: the Free plan counts its AI actions over its days').toContainText(`during the ${daysText(FREE_DAYS)}`)
    }
  })

  test('structured data and the FAQ match the catalog', async ({ page }) => {
    await open(page, '/pricing')
    const blocks = await page.$$eval('script[type="application/ld+json"]', (nodes) => nodes.map((n) => JSON.parse(n.textContent || 'null')))
    const nodes = blocks.flatMap((d) => (d && Array.isArray(d['@graph']) ? d['@graph'] : [d]))

    const products = nodes.filter((n) => n && n['@type'] === 'Product')
    expect.soft(products.length, 'structured data: one Product per plan, plus the extra video interview').toBe(SEED_PLANS.length + 1)
    for (const plan of [...SEED_PLANS, VOICE_PACK]) {
      const product = products.find((p) => p.name.endsWith(plan.name))
      expect.soft(!!product, `structured data: has a Product for ${plan.name}`).toBe(true)
      if (!product) continue
      expect.soft(product.offers.price, `structured data: ${plan.name} price`).toBe((plan.price_paise / 100).toFixed(2))
      expect.soft(product.offers.priceCurrency, `structured data: ${plan.name} currency`).toBe('INR')
    }

    const faq = nodes.find((n) => n && n['@type'] === 'FAQPage')
    expect.soft(!!faq, 'structured data: has FAQPage').toBe(true)
    if (faq) {
      expect.soft(faq.mainEntity.length, 'structured data: at least ten questions').toBeGreaterThanOrEqual(10)
      expect.soft(faq.mainEntity.every((q) => q.name.endsWith('?') && q.acceptedAnswer.text.length > 15), 'structured data: every entry is a question with an answer').toBe(true)
      // the visible FAQ has the same questions
      const shown = await page.locator('#faq h3').allInnerTexts()
      expect.soft(shown.length, 'the page shows every question that the structured data lists').toBe(faq.mainEntity.length)
    }
    await expect.soft(page.locator('#what-is-an-ai-action'), 'the AI-action answer is on the page').toBeAttached()
    await expect.soft(page.locator('#faq'), 'the payment methods are explained').toContainText('Razorpay')
  })

  test('a paid plan asks the checkout API for that plan, and nothing else happens', async ({ page }) => {
    test.skip(!PAYMENTS_ON, 'Checkout buttons are drawn only when NEXT_PUBLIC_RAZORPAY_KEY_ID is set; run again with a placeholder value to cover this.')

    const asked = []
    // Test doubles. The Razorpay script is an empty file and the checkout API answers "no gateway key", so the button shows
    // its "Payments open soon" note and never opens a payment window.
    await page.route('https://checkout.razorpay.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* test double */' }))
    await page.route('**/api/payments/checkout', async (route) => {
      asked.push(route.request().postDataJSON())
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ kind: 'order', key_id: null }) })
    })
    await open(page, '/pricing')
    await rejectCookies(page)

    const wanted = []
    for (const plan of SEED_PLANS.filter((p) => p.price_paise > 0)) {
      const card = page.locator(`article[data-plan="${plan.code}"]`)
      await card.getByRole('button', { name: `Choose ${plan.name}` }).click()
      await expect.soft(card.getByTestId('checkout-notice'), `${plan.name}: the button says payments are not open yet`).toContainText('Payments open soon')
      wanted.push(plan.code)
    }
    const voice = page.locator('#extra-voice-interview')
    await voice.getByRole('button', { name: `Buy for ${formatInr(VOICE_PACK.price_paise)}` }).click()
    await expect.soft(voice.getByTestId('checkout-notice'), 'extra video interview: the button says payments are not open yet').toContainText('Payments open soon')
    wanted.push(VOICE_PACK.code)

    expect(asked.map((body) => body.planCode), 'each click asked for exactly the plan it belongs to').toEqual(wanted)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The Pricing page reacts to the reader
// ---------------------------------------------------------------------------------------------------------------------

// "Which plan fits me?" (app/pricing/PlanFinder.jsx): two rows of answers, and the suggestion that appears under them.
// When the Free plan works for a few days, the helper has a first answer for it ("Just a quick look"): the Free plan is suggested for that
// answer and for none of the others.
const QUICK_ANSWER = 'Just a quick look'
const DURATION_ANSWERS = [...(FREE_WINDOWED ? [QUICK_ANSWER] : []), 'About a week', 'A month or two', 'Most of a year']
const NEED_ANSWERS = ['Check my resume', 'Improve my resume', 'Practise text interviews', 'Practise video interviews', 'Career coach and LinkedIn review']
const finderOf = (page) => page.getByRole('group', { name: /Not sure which plan/ })
const answerLabel = (finder, text) => finder.locator('label', { hasText: text }).first()

// The site header is 60px tall and the section bar sits under it, so a section that was jumped to must start below about 100px,
// and near the top of the screen rather than somewhere in the middle.
const LANDS_FROM = 100
const LANDS_TO = 260
const lands = (top) => top !== null && top >= LANDS_FROM && top <= LANDS_TO

// Where the top edge of an element ends up once a smooth scroll has stopped, in pixels from the top of the screen.
//
// A smooth scroll starts a moment after the click, so two equal readings are not enough (the element can sit still at its old place
// before the scroll begins). The reading counts when the element is inside the wanted band and has stopped there. If it never gets
// there, the last reading is returned after a few seconds and the test says where the element was.
async function settledTop(page, locator, { from = LANDS_FROM, to = LANDS_TO, timeout = 7_000 } = {}) {
  const until = Date.now() + timeout
  let last = null
  while (Date.now() < until) {
    const box = await locator.boundingBox()
    const y = box ? Math.round(box.y) : null
    if (y !== null && y >= from && y <= to && y === last) return y
    last = y
    await page.waitForTimeout(120)
  }
  return last
}

test.describe('pricing page: it reacts to the reader (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('"Which plan fits me?" suggests a plan, marks its card, takes the reader there and can start again', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const finder = finderOf(page)
    const marked = page.locator('article[data-pick]')
    const trial = planNamed('trial_pass')

    await expect(finder, 'the helper is on the page').toBeVisible()
    await expect(finder, 'before any answer it says what to do').toContainText('Pick one answer in each row')
    await expect(marked, 'before any answer no plan is marked').toHaveCount(0)
    const sizes = () => page.locator('article[data-plan]').evaluateAll((cards) => cards.map((c) => { const b = c.getBoundingClientRect(); return `${Math.round(b.width)}x${Math.round(b.height)}` }))
    const before = await sizes()

    // one answer is not enough
    await answerLabel(finder, 'About a week').click()
    await expect(finder.getByRole('radio', { name: /About a week/ }), 'the answer is chosen').toBeChecked()
    await expect(finder, 'one answer is not enough').toContainText('Pick one answer in each row')
    await expect(marked, 'one answer marks no plan').toHaveCount(0)

    // both answers: the Trial Pass, named, priced and marked
    await answerLabel(finder, 'Improve my resume').click()
    await expect(finder).toContainText('Where we would start')
    await expect(finder).toContainText(trial.name)
    await expect(finder).toContainText(formatInr(trial.price_paise))
    await expect(marked, 'exactly one plan is marked').toHaveCount(1)
    await expect(marked).toHaveAttribute('data-plan', 'trial_pass')
    await expect(marked.locator('.pick-badge'), 'the marked plan carries the "Our suggestion" tag').toBeVisible()
    await expect(marked.locator('.pick-badge')).toContainText('Our suggestion')
    await expect(page.locator('article[data-plan="free"] .pick-badge'), 'a plan that is not suggested carries no tag').toBeHidden()
    expect.soft(await sizes(), 'marking a plan moves or resizes no card').toEqual(before)
    // the suggestion is not announced as a status message: the payments notice is the only one the page itself has (the interviewer screen's
    // hidden status message, which says who is asking while a recording plays, is not the helper's), and the helper holds none
    await expect.soft(page.locator('[role="status"]:not([data-testid="stage-status"])'), 'the helper adds no status message').toHaveCount(PAYMENTS_ON ? 0 : 1)
    await expect.soft(finder.getByRole('status'), 'and none is inside the helper itself').toHaveCount(0)
    await shot(page, 'pricing-finder-desktop')

    // "See ... below" takes the reader to the card, under the header and the section bar
    await finder.getByRole('button', { name: `See ${trial.name} below` }).click()
    const top = await settledTop(page, page.locator('article[data-plan="trial_pass"]'))
    expect.soft(lands(top), `the plan card lands under the header and the section bar (top edge at ${top}px)`).toBe(true)
    await expect.soft(page, 'the address names the card').toHaveURL(/#plan-card-trial_pass$/)

    // start again
    await finder.getByRole('button', { name: 'Start again' }).click()
    await expect(finder, 'start again clears the suggestion').toContainText('Pick one answer in each row')
    await expect(marked, 'start again clears the mark').toHaveCount(0)
    await expect(finder.getByRole('radio', { name: /About a week/ })).not.toBeChecked()
    await expect(finder.getByRole('radio', { name: /Improve my resume/ })).not.toBeChecked()
  })

  test('a video interview comes with the suggestion, and one extra interview is added only to a plan that has none', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const finder = finderOf(page)
    const marked = page.locator('article[data-pick]')

    // What the helper must say about the extra video interview for the plan it marked: nothing when the plan has one, else its price and the total.
    const expectExtra = async (where) => {
      const plan = planNamed(await marked.getAttribute('data-plan'))
      if (planLimits(plan).voiceInterviews !== 0) {
        await expect(finder, `${where}: ${plan.name} has a video interview, so none is added`).not.toContainText('extra video interview')
      } else {
        await expect(finder, `${where}: says what the extra video interview costs`).toContainText(`Plus ${formatInr(VOICE_PACK.price_paise)} for 1 extra video interview`)
        await expect(finder, `${where}: says what it comes to in all`).toContainText(`${formatInr(plan.price_paise + VOICE_PACK.price_paise)} in all`)
      }
      return plan
    }

    // a week of video interviews: the Trial Pass, which names the video interview it includes
    await answerLabel(finder, 'About a week').click()
    await answerLabel(finder, 'Practise video interviews').click()
    await expect(marked, 'a week of video interviews: the Trial Pass').toHaveAttribute('data-plan', 'trial_pass')
    const trial = await expectExtra('a week of video interviews')
    if (planLimits(trial).voiceInterviews !== 0) {
      await expect(finder, 'the suggestion names the video interview that comes with the plan').toContainText(`${planLimits(trial).voiceInterviews} video interview`)
    }

    // a month: Basic Monthly
    await answerLabel(finder, 'A month or two').click()
    await expect(marked, 'a month of video interviews: Basic Monthly').toHaveAttribute('data-plan', 'basic_monthly')
    await expectExtra('a month of video interviews')

    // a quick look when the Free plan has no video interview: the shortest plan that has one, and the helper says why it is not the Free plan
    if (FREE_WINDOWED) {
      await answerLabel(finder, QUICK_ANSWER).click()
      await expect(marked, 'a quick look at video interviews: the Trial Pass').toHaveAttribute('data-plan', 'trial_pass')
      await expect(finder, 'says why it is not the Free plan').toContainText('The Free plan does not have everything above')
      await expectExtra('a quick look at video interviews')
    }
  })

  test('a yearly suggestion says what it saves and how its monthly limits compare, and the Free plan says there is nothing to pay', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const finder = finderOf(page)
    const marked = page.locator('article[data-pick]')

    await answerLabel(finder, 'Most of a year').click()
    await answerLabel(finder, 'Career coach and LinkedIn review').click()
    const yearly = planNamed('premium_yearly')
    const twin = planNamed('premium_monthly')
    await expect(marked, 'a year with the coach: Premium Yearly').toHaveAttribute('data-plan', 'premium_yearly')
    await expect(finder, 'says what it saves').toContainText(`Costs ${formatInr(twin.price_paise * 12 - yearly.price_paise)} less than twelve ${twin.name} payments.`)
    const note = monthlyLimitsNote(yearly, twin)
    await expect(finder, `says how its monthly limits compare (${note.kind})`).toContainText(note.text)
    if (note.kind !== 'same') await expect(finder, 'and never says the limits are the same when they are not').not.toContainText('Same monthly limits')

    // checking a resume needs nothing a free account lacks
    const free = planNamed('free')
    if (FREE_WINDOWED) {
      // the Free plan works for a few days: that suits a quick look, and the suggestion says what happens when the days end
      await answerLabel(finder, QUICK_ANSWER).click()
      await answerLabel(finder, 'Check my resume').click()
      await expect(marked, 'a quick look at a resume: the Free plan').toHaveAttribute('data-plan', 'free')
      await expect(finder, 'the Free plan costs nothing').toContainText('Nothing to pay')
      await expect(finder, 'it says how long the tools work, and that they then lock').toContainText(`The tools work for ${daysText(FREE_DAYS)} from sign-up, then they lock.`)
      await expect(finder.getByRole('button', { name: `See ${free.name} below` })).toBeVisible()
      // for a month the Free plan is not enough: a paid plan, with a note that one quick check costs nothing
      await answerLabel(finder, 'A month or two').click()
      await expect(marked, 'a month of resume checks: Basic Monthly').toHaveAttribute('data-plan', 'basic_monthly')
      await expect(finder, 'it points out that one quick check costs nothing').toContainText(`If one quick check is all you want, the Free plan works for ${daysText(FREE_DAYS)} at no cost.`)
    } else {
      await answerLabel(finder, 'A month or two').click()
      await answerLabel(finder, 'Check my resume').click()
      await expect(marked, 'checking a resume: the Free plan').toHaveAttribute('data-plan', 'free')
      await expect(finder, 'the Free plan costs nothing').toContainText('Nothing to pay')
      await expect(finder.getByRole('button', { name: `See ${free.name} below` })).toBeVisible()
    }
  })

  test('every pair of answers leads to one real plan, and only that plan\'s card is marked', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const finder = finderOf(page)
    const marked = page.locator('article[data-pick]')
    const seen = new Set()
    for (const duration of DURATION_ANSWERS) {
      await answerLabel(finder, duration).click()
      for (const need of NEED_ANSWERS) {
        const where = `${duration} + ${need}`
        await answerLabel(finder, need).click()
        await expect(marked, `${where}: exactly one plan is marked`).toHaveCount(1)
        const plan = planNamed(await marked.getAttribute('data-plan'))
        expect.soft(!!plan, `${where}: the marked card is a plan of the catalog`).toBe(true)
        if (!plan) continue
        seen.add(plan.code)
        await expect.soft(finder.getByRole('button', { name: `See ${plan.name} below` }), `${where}: the suggestion names the marked plan`).toBeVisible()
        await expect.soft(finder, `${where}: shows the plan's price`).toContainText(plan.price_paise ? formatInr(plan.price_paise) : 'Free')
        const words = await finder.innerText()
        expect.soft(words.match(FORBIDDEN_TEXT), `${where}: no placeholder or broken text`).toBeFalsy()
        // a Free plan that works for a few days is suggested for a quick look and for nothing longer
        if (plan.code === 'free' && FREE_WINDOWED) expect.soft(duration, `${where}: the Free plan is only suggested for a quick look`).toBe(QUICK_ANSWER)
        // what the answer asks for must be in the plan (a video answer may be met by one extra video interview)
        const l = planLimits(plan)
        if (NEED_ANSWERS.indexOf(need) >= 1) expect.soft(has(plan, 'resume_rewrite', 'cover_letter_generation') && l.pdfExports !== 0, `${where}: ${plan.name} has the resume tools`).toBe(true)
        if (NEED_ANSWERS.indexOf(need) >= 2) expect.soft(l.textInterviews !== 0, `${where}: ${plan.name} has text interviews`).toBe(true)
        if (NEED_ANSWERS.indexOf(need) >= 3) expect.soft(l.voiceInterviews !== 0 || /extra video interview/.test(words), `${where}: ${plan.name} has a video interview, or one is added`).toBe(true)
        if (NEED_ANSWERS.indexOf(need) >= 4) expect.soft(has(plan, 'career_coach', 'linkedin_analysis'), `${where}: ${plan.name} has the coach and the LinkedIn review`).toBe(true)
      }
    }
    expect.soft(seen.size, `the ${DURATION_ANSWERS.length * NEED_ANSWERS.length} pairs of answers reach at least four different plans (reached ${[...seen].join(', ')})`).toBeGreaterThanOrEqual(4)
  })

  test('the section bar stays under the header, jumps to a section and lights the one being read', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const bar = page.getByRole('navigation', { name: 'Sections on this page' })
    await expect(bar.getByRole('link'), 'four sections to jump to').toHaveCount(4)
    const lit = bar.locator('a[aria-current="location"]')
    const filled = () => page.getByTestId('reading-bar').evaluate((el) => Number((el.style.transform.match(/scaleX\(([\d.]+)\)/) || [])[1] || 0))

    for (const [label, id] of [['Compare', 'compare'], ['Questions', 'faq'], ['Video interviews', 'video-interview'], ['Plans', 'plans']]) {
      await bar.getByRole('link', { name: label }).click()
      const top = await settledTop(page, page.locator(`#${id}`))
      expect.soft(lands(top), `${label}: the section lands under the header and the bar (top edge at ${top}px)`).toBe(true)
      await expect.soft(lit, `${label}: exactly one pill is lit`).toHaveCount(1)
      await expect.soft(bar.getByRole('link', { name: label }), `${label}: and it is this one`).toHaveAttribute('aria-current', 'location')
      const box = await bar.boundingBox()
      expect.soft(box !== null && box.y >= 56 && box.y <= 110, `${label}: the bar stays under the header (top edge at ${box && Math.round(box.y)}px)`).toBe(true)
      await expect.soft(page, `${label}: the address names the section`).toHaveURL(new RegExp(`#${id}$`))
    }
    // the reading bar at the top of the screen follows the page
    await bar.getByRole('link', { name: 'Questions' }).click()
    await settledTop(page, page.locator('#faq'))
    await expect.poll(filled, { message: 'the reading bar is well filled down at the questions' }).toBeGreaterThan(0.4)
  })

  test('pointing at a plan in the comparison table lights its whole column and nothing else', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const region = page.getByRole('region', { name: /Comparison of all plans/ })
    await region.scrollIntoViewIfNeeded()
    const clear = 'rgba(0, 0, 0, 0)'
    const background = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor)
    const rows = region.locator('tbody tr')
    const third = rows.nth(2).locator('td[data-col="3"]')
    const second = rows.nth(2).locator('td[data-col="2"]')

    await page.mouse.move(2, 2)
    expect.soft(await background(third), 'at rest no column is lit').toBe(clear)
    await expect.soft(region, 'at rest nothing is chosen').not.toHaveAttribute('data-hot', /.+/)

    await region.locator('thead th[data-col="3"]').hover()
    await expect(region, 'pointing at a heading chooses its column').toHaveAttribute('data-hot', '3')
    await expect.poll(() => background(third), { message: 'the cells of that column light up' }).not.toBe(clear)
    expect.soft(await background(second), 'the next column stays as it was').toBe(clear)
    const lastRow = rows.last().locator('td[data-col="3"]')
    await expect.poll(() => background(lastRow), { message: 'the whole column is lit, down to the last row' }).not.toBe(clear)

    // pointing at a cell further along moves the light with the pointer
    await rows.nth(1).locator('td[data-col="5"]').hover()
    await expect(region, 'the light follows the pointer').toHaveAttribute('data-hot', '5')

    await shot(page, 'pricing-compare-hover-desktop')
    await page.mouse.move(2, 2)
    await expect(region, 'moving away puts the light out').not.toHaveAttribute('data-hot', /.+/)
  })

  test('the questions open and close, "see what counts" opens its answer, and Open all and Close all work', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const faq = page.locator('#faq')
    const items = faq.locator('details')
    const total = await items.count()
    expect(total, 'at least ten questions').toBeGreaterThanOrEqual(10)
    await expect.soft(faq.locator('details[open]'), 'every question starts closed').toHaveCount(0)
    await expect.soft(faq.locator('summary h3').first(), 'the question itself is always on screen').toBeVisible()

    await items.first().locator('summary').click()
    await expect.soft(items.first(), 'a click opens a question').toHaveAttribute('open', '')
    await items.first().locator('summary').click()
    await expect.soft(items.first(), 'a second click closes it').not.toHaveAttribute('open', '')

    // the note under the plans points at the answer to "what is an AI action", and opens it
    await page.getByRole('link', { name: 'see what counts' }).click()
    await expect.soft(page.locator('details#what-is-an-ai-action'), '"see what counts" opens its answer').toHaveAttribute('open', '')
    const top = await settledTop(page, page.locator('details#what-is-an-ai-action'), { from: 56 })
    expect.soft(top !== null && top >= 56 && top <= 260, `the answer is on screen under the header (top edge at ${top}px)`).toBe(true)

    await faq.getByRole('button', { name: 'Open all' }).click()
    await expect.soft(faq.locator('details[open]'), '"Open all" opens every question').toHaveCount(total)
    await faq.scrollIntoViewIfNeeded()
    await shot(page, 'pricing-faq-open-desktop')
    await faq.getByRole('button', { name: 'Close all' }).click()
    await expect.soft(faq.locator('details[open]'), '"Close all" closes every question').toHaveCount(0)
  })

  test('an address that names a question opens that question', async ({ page }) => {
    await open(page, '/pricing#refunds')
    const refunds = page.locator('details#refunds')
    await expect(refunds, 'the question named in the address is open').toHaveAttribute('open', '')
    await expect.soft(page.locator('#faq details[open]'), 'and only that one').toHaveCount(1)
    const top = await settledTop(page, refunds, { from: 56 })
    expect.soft(top !== null && top >= 56 && top <= 260, `the question is on screen under the header (top edge at ${top}px)`).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The quick questions inside the plan cards (app/pricing/TileQuestions.jsx, the slide is TileMotion in packages/seo/PageChrome.jsx)
// ---------------------------------------------------------------------------------------------------------------------

// The slide is added by the page's scripts, which in `next dev` start a moment after the page has loaded. React puts its mark on a
// page element when it takes the element over, and the effect that listens for clicks runs just after that.
async function scriptsReady(page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('details.tq')
    return Boolean(el) && Object.keys(el).some((key) => key.startsWith('__reactFiber'))
  }, null, { timeout: 60_000 })
  await page.waitForTimeout(200)
}

// Clicks a question the way a visitor does, then writes down, frame by frame, how the question and its answer look. The click and the
// readings both happen inside the page, so a slow test runner cannot make the slide look faster or slower than it was.
// `watch` lists other questions to write down too (the ones that should close when this one opens).
async function clickAndWatch(page, id, { watch = [], ms = 900 } = {}) {
  return page.evaluate(async ({ id, watch, ms }) => {
    // The room the answer takes inside its question: the question's own height without its heading line and its border. (The height of
    // the answer's box is not used: the browser still reports a natural height for the box of an answer that is closed.)
    const read = (el) => {
      const panel = el.querySelector('.tq-panel')
      const frame = el.ownerDocument.defaultView.getComputedStyle(el)
      const edges = ['borderTopWidth', 'borderBottomWidth', 'paddingTop', 'paddingBottom'].reduce((sum, key) => sum + (parseFloat(frame[key]) || 0), 0)
      const room = el.getBoundingClientRect().height - el.querySelector('summary').getBoundingClientRect().height - edges
      return {
        state: el.dataset.state || '',
        open: el.open,
        height: Math.max(0, Math.round(room)),
        opacity: Number(getComputedStyle(panel).opacity),
        arrow: getComputedStyle(el.querySelector('.tq-chev')).transform,
      }
    }
    const question = document.getElementById(id)
    const others = watch.map((other) => document.getElementById(other))
    const frames = []
    const start = performance.now()
    question.querySelector('summary').click()
    while (performance.now() - start < ms) {
      frames.push({ at: Math.round(performance.now() - start), ...read(question), others: others.map(read) })
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    return frames
  }, { id, watch, ms })
}

// Clicks a question the way a visitor does and looks at the slide that the click starts. The slide is a Web Animation, so instead of
// hoping that a slow test machine draws enough frames to catch it half way, this reads it as it starts, stops it at its middle, reads the
// page there, and lets it finish. `watch` lists other questions to read too (the ones that should close when this one opens).
async function slideOf(page, id, { at = 0.5, watch = [] } = {}) {
  return page.evaluate(async ({ id, at, watch }) => {
    // The room the answer takes inside its question: the question's own height without its heading line and its border. (The height of
    // the answer's box is not used: the browser still reports a natural height for the box of an answer that is closed.)
    const roomOf = (el) => {
      const frame = getComputedStyle(el)
      const edges = ['borderTopWidth', 'borderBottomWidth', 'paddingTop', 'paddingBottom'].reduce((sum, key) => sum + (parseFloat(frame[key]) || 0), 0)
      return Math.max(0, Math.round(el.getBoundingClientRect().height - el.querySelector('summary').getBoundingClientRect().height - edges))
    }
    const read = (el) => {
      const panel = el.querySelector('.tq-panel')
      const animation = panel.getAnimations()[0]
      const keys = animation ? animation.effect.getKeyframes() : []
      return {
        state: el.dataset.state || '',
        open: el.open,
        room: roomOf(el),
        opacity: Number(getComputedStyle(panel).opacity),
        arrow: getComputedStyle(el.querySelector('.tq-chev')).transform,
        animations: panel.getAnimations().length,
        from: keys[0] ? parseFloat(keys[0].height) : null,
        to: keys[1] ? parseFloat(keys[1].height) : null,
        fromOpacity: keys[0] ? Number(keys[0].opacity) : null,
        toOpacity: keys[1] ? Number(keys[1].opacity) : null,
        duration: animation ? animation.effect.getTiming().duration : null,
      }
    }
    const settled = (els) => els.every((el) => (el.dataset.state || '') === '' || el.dataset.state === 'open')
    const question = document.getElementById(id)
    const all = [question, ...watch.map((other) => document.getElementById(other))]
    const start = { question: read(question), others: all.slice(1).map(read) }
    question.querySelector('summary').click()
    const started = { question: read(question), others: all.slice(1).map(read) }
    // stop every slide at the wanted point and look at the page there
    const slides = all.flatMap((el) => el.querySelector('.tq-panel').getAnimations())
    for (const animation of slides) { animation.pause(); animation.currentTime = animation.effect.getTiming().duration * at }
    const middle = { question: read(question), others: all.slice(1).map(read) }
    // let them run to the end and wait for the page to settle (the slides report that they are finished a moment later)
    for (const animation of slides) animation.finish()
    for (let i = 0; i < 100 && !settled(all); i += 1) await new Promise((resolve) => setTimeout(resolve, 50))
    await new Promise((resolve) => setTimeout(resolve, 700)) // the arrow turns by a CSS transition of its own
    const end = { question: read(question), others: all.slice(1).map(read) }
    return { start, started, middle, end }
  }, { id, at, watch })
}

// What a panel must not be left with once it has stopped moving: an animation that holds its height, or a height written into the page.
const leftovers = (page, id) => page.evaluate((target) => {
  const panel = document.getElementById(target).querySelector('.tq-panel')
  return { animations: panel.getAnimations().length, style: panel.getAttribute('style') }
}, id)

test.describe('pricing page: the quick questions inside the plan cards (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('every plan card has its quick questions: closed to begin with, with the answers already in the page', async ({ page }) => {
    const { problems } = await open(page, '/pricing')
    await rejectCookies(page)
    for (const plan of SEED_PLANS) {
      const card = page.locator(`article[data-plan="${plan.code}"]`)
      const group = card.getByRole('group', { name: `Quick answers about ${plan.name}` })
      await expect.soft(group, `${plan.name}: has its quick answers`).toBeVisible()
      const questions = group.locator('details.tq')
      const n = await questions.count()
      // up to four: the video interview question comes first on every card (tests/e2e/video-interview.spec.js checks it), and the yearly cards add a comparison
      expect.soft(n >= 1 && n <= 4, `${plan.name}: one to four questions (found ${n})`).toBe(true)
      await expect.soft(group.locator('details.tq[open]'), `${plan.name}: every question starts closed`).toHaveCount(0)
      const groups = await questions.evaluateAll((els) => els.map((el) => el.getAttribute('data-group')))
      expect.soft(groups.every((g) => g === plan.code), `${plan.name}: its questions share one group (${JSON.stringify(groups)})`).toBe(true)
      for (let i = 0; i < n; i += 1) {
        const q = questions.nth(i)
        const label = `${plan.name} / question ${i + 1}`
        await expect.soft(q.locator('summary'), `${label}: the question is on screen`).toBeVisible()
        await expect.soft(q.locator('.tq-panel'), `${label}: the answer is hidden while the question is closed`).toBeHidden()
        const answer = ((await q.locator('.tq-answer').textContent()) || '').trim()
        expect.soft(answer.length > 40, `${label}: the answer is in the page even while closed (${answer.length} characters)`).toBe(true)
        expect.soft(answer.match(FORBIDDEN_TEXT), `${label}: no placeholder or broken text in the answer`).toBeFalsy()
        const asked = ((await q.locator('summary').innerText()) || '').trim()
        expect.soft(asked.endsWith('?'), `${label}: "${asked}" is a question`).toBe(true)
      }
    }
    // a question is a button inside a card, not a heading in the outline of the page
    await expect.soft(page.locator('article[data-plan] details.tq :is(h1, h2, h3, h4, h5, h6)'), 'a card question is not a heading').toHaveCount(0)
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('the questions people ask first are on the cards, and each opens to an answer that matches the catalog', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const trial = planNamed('trial_pass')
    const free = planNamed('free')
    const ask = async (code, key, question) => {
      const q = page.locator(`details#tq-${code}-${key}`)
      await expect.soft(q.locator('summary'), `${code}: asks "${question}"`).toHaveText(question)
      await q.locator('summary').click()
      await expect(q, `${code}: "${question}" opens`).toHaveAttribute('data-state', 'open')
      const answer = q.locator('.tq-answer')
      await expect.soft(answer, `${code}: the answer of "${question}" can be read`).toBeVisible()
      return answer
    }

    // What is the Trial Pass?
    const what = await ask('trial_pass', 'what', 'What is the Trial Pass?')
    await expect.soft(what, 'the Trial Pass answer gives the price').toContainText(formatInr(trial.price_paise))
    await expect.soft(what, 'the Trial Pass answer gives the length').toContainText(`${trial.duration_days} days`)
    await expect.soft(what, 'the Trial Pass answer names its video interview').toContainText(`${planLimits(trial).voiceInterviews} video interview`)
    const trialRenew = await ask('trial_pass', 'renew', 'Does the Trial Pass renew automatically?')
    await expect.soft(trialRenew, 'the Trial Pass does not renew, in either way of selling').toContainText(/^\s*No\./)

    // What does the Free plan include?
    const includes = await ask('free', 'includes', 'What does the Free plan include?')
    await expect.soft(includes, 'the Free answer gives the AI actions it really allows').toContainText(`${usableAiActions(free)} AI actions`)
    await expect.soft(includes, 'the Free answer names the Trial Pass as the next step').toContainText(trial.name)
    if (FREE_WINDOWED) {
      await expect.soft(includes, 'the Free answer says how long it works').toContainText(daysText(FREE_DAYS))
      const after = await ask('free', 'after', `What happens after the ${daysText(FREE_DAYS)}?`)
      await expect.soft(after, 'the tools lock, and saved work stays').toContainText(/lock/)
      await expect.soft(after, 'saved work stays').toContainText(/still sign in/)
    }

    // Do the plans renew automatically?
    for (const plan of SEED_PLANS.filter((p) => p.price_paise > 0 && !p.trial)) {
      const renew = await ask(plan.code, 'renew', 'Does this plan renew automatically?')
      await expect.soft(renew, `${plan.name}: the renewal answer says what really happens`).toContainText(PASSES ? /^\s*No\./ : /^\s*Yes\./)
      if (!PASSES) await expect.soft(renew, `${plan.name}: and how to cancel`).toContainText('Cancel renewal')
      else await expect.soft(renew, `${plan.name}: nothing to cancel`).toContainText('nothing to cancel')
    }
  })

  test('a question opens with a slide and a turning arrow, another question of the card closes the first, and a second click closes it', async ({ page }) => {
    const { problems } = await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const renew = 'tq-basic_monthly-renew'
    const refund = 'tq-basic_monthly-refund'
    await page.locator(`#${renew}`).scrollIntoViewIfNeeded()

    // 1. opening: the answer grows from nothing to its full height and fades in, and the arrow turns
    const opening = await slideOf(page, renew)
    const a = opening.started.question
    expect.soft(a.state, 'the click starts the slide at once').toBe('opening')
    expect.soft(a.open, 'the question counts as open while it slides, so the answer is drawn').toBe(true)
    expect.soft(a.animations, 'one slide is running').toBe(1)
    expect.soft(a.from, 'the answer starts from nothing').toBe(0)
    expect.soft(a.to > 40, `and grows to its full height (${a.to}px)`).toBe(true)
    expect.soft(a.fromOpacity === 0 && a.toOpacity === 1, 'while it fades in').toBe(true)
    expect.soft(a.duration >= 200 && a.duration <= 1000, `in a moment (${a.duration}ms)`).toBe(true)
    const half = opening.middle.question
    expect.soft(half.room > 2 && half.room < a.to - 2, `half way through the answer is part open (${half.room}px of ${a.to}px)`).toBe(true)
    expect.soft(half.opacity > 0 && half.opacity < 1, `and part faded in (${half.opacity})`).toBe(true)
    expect.soft(opening.end.question.open && opening.end.question.state === 'open', 'when the slide is over the question is open').toBe(true)
    expect.soft(Math.abs(opening.end.question.room - a.to) <= 2, `with the full answer showing (${opening.end.question.room}px)`).toBe(true)
    expect.soft(opening.end.question.arrow !== opening.start.question.arrow, `the arrow has turned (${opening.start.question.arrow} -> ${opening.end.question.arrow})`).toBe(true)
    await expect.soft(page.locator(`#${renew} .tq-answer`), 'the answer can be read').toBeVisible()
    await shot(page, 'pricing-question-open-desktop')

    // 2. a second question in the same card: the first slides shut while the second slides open
    const swap = await slideOf(page, refund, { watch: [renew] })
    const closing = swap.started.others[0]
    expect.soft(closing.state, 'the question that was open starts to close at once').toBe('closing')
    expect.soft(closing.from > 40 && closing.to === 0, `from its full height to nothing (${closing.from}px to ${closing.to}px)`).toBe(true)
    expect.soft(swap.started.question.state, 'and the one that was clicked starts to open').toBe('opening')
    expect.soft(swap.middle.others[0].room > 2 && swap.middle.others[0].room < closing.from - 2, `half way, the first answer is part shut (${swap.middle.others[0].room}px of ${closing.from}px)`).toBe(true)
    expect.soft(swap.end.others[0].open || swap.end.others[0].state !== '', 'at the end the first question is closed').toBe(false)
    expect.soft(swap.end.question.open && swap.end.question.state === 'open', 'and the second is open').toBe(true)
    await expect.soft(page.locator(`#${renew}`).locator('xpath=ancestor::article').locator('details.tq[open]'), 'the card has one open question, not two').toHaveCount(1)

    // 3. a click on the open question closes it, a little faster than it opened
    const shutting = await slideOf(page, refund)
    const s = shutting.started.question
    expect.soft(s.state, 'a click on an open question starts to close it').toBe('closing')
    expect.soft(s.from > 40 && s.to === 0 && s.fromOpacity === 1 && s.toOpacity === 0, 'the answer shrinks to nothing and fades out').toBe(true)
    expect.soft(s.duration <= a.duration, `closing is not slower than opening (${s.duration}ms against ${a.duration}ms)`).toBe(true)
    expect.soft(shutting.middle.question.room > 2 && shutting.middle.question.room < s.from - 2, `half way, the answer is part shut (${shutting.middle.question.room}px of ${s.from}px)`).toBe(true)
    expect.soft(shutting.end.question.open || shutting.end.question.state !== '', 'at the end it is closed').toBe(false)
    expect.soft(shutting.end.question.room, 'and takes no room').toBe(0)

    // 4. nothing is left behind by the slide
    for (const id of [renew, refund]) expect.soft(await leftovers(page, id), `${id}: no animation or height is left on the answer`).toEqual({ animations: 0, style: null })
    expect.soft(problems, 'no uncaught error and no console error while the questions move').toEqual([])
  })

  test('a click while a question is still moving turns it round from where it is', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const id = 'tq-premium_monthly-renew'
    await page.locator(`#${id}`).scrollIntoViewIfNeeded()
    const turn = await page.evaluate(async (target) => {
      const q = document.getElementById(target)
      const panel = q.querySelector('.tq-panel')
      const summary = q.querySelector('summary')
      const room = () => {
        const frame = getComputedStyle(q)
        const edges = ['borderTopWidth', 'borderBottomWidth', 'paddingTop', 'paddingBottom'].reduce((sum, key) => sum + (parseFloat(frame[key]) || 0), 0)
        return Math.max(0, Math.round(q.getBoundingClientRect().height - summary.getBoundingClientRect().height - edges))
      }
      summary.click() // starts to open
      const first = panel.getAnimations()[0]
      first.pause()
      first.currentTime = first.effect.getTiming().duration * 0.4 // part way
      const part = { room: room(), opacity: Number(getComputedStyle(panel).opacity), state: q.dataset.state || '' }
      summary.click() // the second click, while it is part open
      const second = panel.getAnimations()[0]
      const keys = second ? second.effect.getKeyframes() : []
      const after = {
        state: q.dataset.state || '',
        animations: panel.getAnimations().length,
        from: parseFloat(keys[0] && keys[0].height),
        to: parseFloat(keys[1] && keys[1].height),
        fromOpacity: Number(keys[0] && keys[0].opacity),
        firstIs: first.playState,
      }
      if (second) second.finish()
      for (let i = 0; i < 100 && (q.dataset.state || '') !== ''; i += 1) await new Promise((resolve) => setTimeout(resolve, 50))
      return { part, after, end: { open: q.open, state: q.dataset.state || '', room: room() } }
    }, id)
    expect.soft(turn.part.state, 'the question was still opening').toBe('opening')
    expect.soft(turn.part.room > 2, `and the answer was part open (${turn.part.room}px)`).toBe(true)
    expect.soft(turn.after.state, 'the second click turns it round and it starts to close').toBe('closing')
    expect.soft(turn.after.animations, 'one slide is running, not two on top of each other').toBe(1)
    expect.soft(turn.after.firstIs, 'the first slide was stopped').toBe('idle')
    expect.soft(Math.abs(turn.after.from - turn.part.room) <= 2, `it closes from where it was (${turn.part.room}px, then from ${turn.after.from}px), not from the top or the bottom`).toBe(true)
    expect.soft(turn.after.to, 'and goes down to nothing').toBe(0)
    expect.soft(Math.abs(turn.after.fromOpacity - turn.part.opacity) <= 0.05, `with the fade picked up where it was (${turn.part.opacity}, then ${turn.after.fromOpacity})`).toBe(true)
    expect.soft(turn.end.open === false && turn.end.state === '' && turn.end.room === 0, `at rest the question is closed (${JSON.stringify(turn.end)})`).toBe(true)
    expect.soft(await leftovers(page, id), 'nothing is left on the answer').toEqual({ animations: 0, style: null })
  })

  test('questions in different cards do not close each other', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const a = page.locator('details#tq-basic_monthly-renew')
    const b = page.locator('details#tq-premium_monthly-renew')
    const c = page.locator('details#tq-premium_monthly-refund')
    await a.scrollIntoViewIfNeeded()
    await a.locator('summary').click()
    await expect(a).toHaveAttribute('data-state', 'open')
    await b.locator('summary').click()
    await expect(b).toHaveAttribute('data-state', 'open')
    await expect.soft(a, 'opening a question in another card leaves this one open').toHaveAttribute('open', '')
    await c.locator('summary').click()
    await expect(c).toHaveAttribute('data-state', 'open')
    await expect(b, 'a second question in the same card closes the first').not.toHaveAttribute('open', '')
    await expect.soft(a, 'and the other card still has its question open').toHaveAttribute('open', '')
    await shot(page, 'pricing-questions-open-two-cards-desktop')
  })

  test('the keyboard works: Enter opens a question, Space closes it, and the focus stays on it', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const q = page.locator('details#tq-trial_pass-what')
    const summary = q.locator('summary')
    await summary.focus()
    await expect(summary, 'a question can be reached with the keyboard').toBeFocused()
    await page.keyboard.press('Enter')
    await expect(q, 'Enter opens it').toHaveAttribute('data-state', 'open')
    await expect(summary, 'the focus stays on the question').toBeFocused()
    await page.keyboard.press('Space')
    await expect(q, 'Space closes it').not.toHaveAttribute('open', '')
    await expect(summary, 'the focus is still on the question').toBeFocused()
    // Tab moves on to the next question of the card
    await page.keyboard.press('Tab')
    await expect(page.locator('details#tq-trial_pass-renew > summary'), 'Tab moves to the next question').toBeFocused()
  })

  test('an answer that opens near the bottom of the screen is brought into view', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const q = page.locator('details#tq-premium_monthly-refund')
    // put the question just above the bottom edge, where its answer would open below the screen
    await q.evaluate((el) => {
      const top = el.getBoundingClientRect().top + window.scrollY
      window.scrollTo(0, top - (window.innerHeight - 110))
    })
    await page.waitForTimeout(200)
    const start = await q.locator('summary').boundingBox()
    expect.soft(start !== null && start.y > 700, `the question starts near the bottom edge (top at ${start && Math.round(start.y)}px)`).toBe(true)
    await q.locator('summary').click()
    await expect(q).toHaveAttribute('data-state', 'open')
    await expect.poll(async () => {
      const box = await q.boundingBox()
      return box ? Math.round(box.y + box.height) : 99999
    }, { message: 'the whole answer comes up into view', timeout: 5_000 }).toBeLessThanOrEqual(VIEWPORTS[0].height - 8)
    const after = await q.locator('summary').boundingBox()
    expect.soft(after !== null && after.y >= 60, `and the question itself does not go under the header (top at ${after && Math.round(after.y)}px)`).toBe(true)
  })

  test('a link in an answer opens the matching question further down the page', async ({ page }) => {
    const { problems } = await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const tile = page.locator('details#tq-basic_monthly-refund')
    await tile.locator('summary').click()
    await expect(tile).toHaveAttribute('data-state', 'open')
    const refunds = page.locator('details#refunds')
    await expect(refunds, 'the question in the list below starts closed').not.toHaveAttribute('open', '')
    await tile.getByRole('link', { name: 'full answer' }).click()
    await expect(refunds, 'the link opens the question it points to').toHaveAttribute('open', '')
    await expect(page, 'the address names the question').toHaveURL(/\/pricing#refunds$/)
    const top = await settledTop(page, refunds, { from: 56 })
    expect.soft(top !== null && top >= 56 && top <= 260, `the question is on screen under the header (top edge at ${top}px)`).toBe(true)
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })
})

test.describe('pricing page: the quick questions with "reduce motion" on', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('a question opens and closes at once, with no slide, and the page does not scroll by itself', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { problems } = await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    expect(await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches), 'the page sees that the visitor asked for less motion').toBe(true)
    const id = 'tq-basic_monthly-renew'
    await page.locator(`#${id}`).scrollIntoViewIfNeeded()
    const scrolledFrom = await page.evaluate(() => window.scrollY)
    const opened = await clickAndWatch(page, id, { ms: 500 })
    expect.soft(opened.every((f) => f.state !== 'opening'), 'no slide: the question is never half open').toBe(true)
    expect.soft(opened[0].open && opened[0].state === 'open', 'it is open straight away').toBe(true)
    expect.soft(opened[0].height, 'with its full answer').toBeGreaterThan(40)
    expect.soft(new Set(opened.map((f) => f.height)).size, 'the answer keeps one height all along').toBe(1)
    const closed = await clickAndWatch(page, id, { ms: 500 })
    expect.soft(closed.every((f) => f.state === '' && f.open === false && f.height === 0), 'a second click closes it at once').toBe(true)
    expect.soft(Math.abs((await page.evaluate(() => window.scrollY)) - scrolledFrom) < 2, 'the page stays where it was').toBe(true)
    expect.soft(await leftovers(page, id), 'nothing is left on the answer').toEqual({ animations: 0, style: null })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })
})

test.describe('pricing page: on a phone', () => {
  test.use({ viewport: { width: VIEWPORTS[2].width, height: VIEWPORTS[2].height } })

  test('the quick questions are easy to tap, their answers stay inside the card and nothing runs off the side', async ({ page }) => {
    const { problems } = await open(page, '/pricing')
    await rejectCookies(page)
    await scriptsReady(page)
    const summaries = page.locator('article[data-plan] details.tq > summary')
    const heights = await summaries.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
    expect.soft(heights.length > 0 && Math.min(...heights) >= 40, `every question is at least 40px tall (the smallest is ${Math.min(...heights)}px)`).toBe(true)
    expect.soft(await overflowing(page), 'with every question closed nothing runs off the side').toEqual([])

    // the longest answers, one after the other
    for (const id of ['tq-free-includes', 'tq-trial_pass-what', 'tq-premium_yearly-yearly']) {
      const q = page.locator(`details#${id}`)
      await q.locator('summary').click()
      await expect(q, `${id}: opens`).toHaveAttribute('data-state', 'open')
      const answer = await q.locator('.tq-answer').boundingBox()
      const card = await q.locator('xpath=ancestor::article').boundingBox()
      expect.soft(answer !== null && card !== null && answer.x >= card.x && answer.x + answer.width <= card.x + card.width + 1, `${id}: the answer stays inside its card`).toBe(true)
      expect.soft(await overflowing(page), `${id}: nothing runs off the side while it is open`).toEqual([])
    }
    await shot(page, 'pricing-questions-open-phone')
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('the helper works with a thumb, the suggestion fits the screen and nothing runs off the side', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const finder = finderOf(page)

    // every answer is a comfortable thing to tap
    const heights = await finder.locator('label').evaluateAll((labels) => labels.map((l) => Math.round(l.getBoundingClientRect().height)))
    expect.soft(Math.min(...heights) >= 40, `every answer is at least 40px tall (the smallest is ${Math.min(...heights)}px)`).toBe(true)

    await answerLabel(finder, 'A month or two').click()
    await answerLabel(finder, 'Practise text interviews').click()
    await expect(finder).toContainText('Where we would start')
    expect.soft(await overflowing(page), 'the helper and its suggestion fit the screen').toEqual([])
    await shot(page, 'pricing-finder-phone')

    await finder.getByRole('button', { name: /^See .+ below$/ }).click()
    const code = await page.locator('article[data-pick]').getAttribute('data-plan')
    const top = await settledTop(page, page.locator(`article[data-plan="${code}"]`))
    expect.soft(lands(top), `the plan card lands under the header and the section bar (top edge at ${top}px)`).toBe(true)
  })

  test('the section bar and the comparison table fit the screen, and the table scrolls inside its own box', async ({ page }) => {
    await open(page, '/pricing')
    await rejectCookies(page)
    const bar = page.getByRole('navigation', { name: 'Sections on this page' })
    const box = await bar.boundingBox()
    // one row of pills, not two: while the bar is stuck to the top of the screen it must not cost a fifth of it
    expect.soft(box !== null && box.height <= 48, `the section bar is one row (${box && Math.round(box.height)}px tall)`).toBe(true)
    // the pills that do not fit are reached by moving the row sideways, and the page itself does not move sideways
    expect.soft(await bar.evaluate((el) => el.scrollWidth > el.clientWidth), 'the pills that do not fit scroll inside their own row').toBe(true)
    // the header button keeps its words on one line (it used to break "Open OS" and "Get started" into two lines on a phone)
    const cta = page.locator('header').getByRole('link', { name: /Open OS|Get started/ }).first()
    const ctaBox = await cta.boundingBox()
    expect.soft(ctaBox !== null && ctaBox.height <= 42, `the header button is one line (${ctaBox && Math.round(ctaBox.height)}px tall)`).toBe(true)
    await bar.getByRole('link', { name: 'Compare' }).click()
    const top = await settledTop(page, page.locator('#compare'))
    expect.soft(lands(top), `the table section lands under the header and the bar (top edge at ${top}px)`).toBe(true)
    // the row follows the reader: the lit pill is fully inside the row once the page has settled
    await expect.poll(async () => {
      const lit = await bar.locator('[aria-current="location"]').first().boundingBox()
      const row = await bar.boundingBox()
      return lit !== null && row !== null && lit.x >= row.x - 1 && lit.x + lit.width <= row.x + row.width + 1
    }, { message: 'the lit pill is inside the row', timeout: 6000 }).toBe(true)
    expect.soft(await overflowing(page), 'nothing reaches past the screen edge').toEqual([])
  })
})

test('the Pricing page works without JavaScript: every plan, the table and the questions are there', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height }, baseURL })
  try {
    await warm(context, baseURL, '/pricing')
    const page = await context.newPage()
    await page.goto('/pricing', { waitUntil: 'load', timeout: 200_000 })
    await expect.soft(page.locator('article[data-plan]'), 'without JavaScript: one card per plan').toHaveCount(SEED_PLANS.length)
    for (const plan of SEED_PLANS) {
      await expect.soft(page.locator(`article[data-plan="${plan.code}"]`), `without JavaScript: ${plan.name} shows its price`).toContainText(formatInr(plan.price_paise))
    }
    await expect.soft(page.getByRole('region', { name: /Comparison of all plans/ }), 'without JavaScript: the comparison table is there').toBeVisible()
    const first = page.locator('#faq details').first()
    await first.locator('summary').click()
    await expect.soft(first, 'without JavaScript: a question still opens').toHaveAttribute('open', '')
    await expect.soft(page.locator('#faq summary h3').first(), 'without JavaScript: the questions are readable').toBeVisible()
    // the quick questions inside a card are plain <details> too: their answers are in the page, and a click still opens one
    // ("What is the Trial Pass?" gives the price; the video question comes first on the card, so the question is picked by name)
    const tile = page.locator('details#tq-trial_pass-what')
    await expect.soft(tile.locator('.tq-answer'), 'without JavaScript: the answer to a card question is in the page').toContainText(formatInr(planNamed('trial_pass').price_paise))
    await tile.locator('summary').click()
    await expect.soft(tile, 'without JavaScript: a card question still opens').toHaveAttribute('open', '')
    await expect.soft(tile.locator('.tq-answer'), 'without JavaScript: and its answer can be read').toBeVisible()
  } finally {
    await context.close()
  }
})
