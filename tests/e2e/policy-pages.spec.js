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
//     yearly-versus-monthly notes, the extra voice interview) and the right payment state;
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
import { SEED_PLANS, VOICE_PACK, formatInr, planLimits, UNLIMITED, billingMode } from '../../services/entitlements/plan.catalog.js'
import { BUSINESS } from '../../packages/seo/business.js'

test.describe.configure({ timeout: 240_000 }) // the first request to each page compiles it, which is slow in `next dev`

const SHOTS_DIR = process.env.POLICY_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-policy-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })

const PAYMENTS_ON = Boolean((process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim())
// How the paid plans are sold decides what the pages say about renewals: the spec reads the same variable the harness gave the server.
const PASSES = billingMode() === 'passes'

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
async function overflowing(page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const found = []
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[role="region"][tabindex="0"]') || el.closest('.sr-only') || el.classList.contains('sr-only')) continue
      if (el.closest('nextjs-portal')) continue
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (box.right > width + 1 || box.left < -1) {
        const where = el.closest('header') ? 'header' : el.closest('footer') ? 'footer' : 'page'
        found.push(`${where}: <${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 60)}"> left=${Math.round(box.left)} right=${Math.round(box.right)} "${(el.textContent || '').trim().slice(0, 40)}"`)
      }
      if (found.length >= 8) break
    }
    return found
  })
}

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

        // the text keeps a readable line length, however wide the screen is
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
    await expect.soft(page.locator('#voice-pack'), 'refund: states the extra voice interview price').toContainText(formatInr(VOICE_PACK.price_paise))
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

// The home page, at desktop and phone width.
for (const vp of VIEWPORTS.filter((v) => v.name !== 'tablet')) {
  test.describe(`home page footer @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    // The home page is a film with no site chrome. A visitor, and a payment provider's reviewer, must still be able to reach the
    // pages a customer looks for before paying from the very first page, with no sign-in and without guessing a web address.
    test('the home page ends with a footer that leads to the policy pages and the cookie choices', async ({ page }) => {
      const where = `/ @ ${vp.name}`
      const { response } = await open(page, '/')
      expect.soft(response && response.status(), `${where}: HTTP status`).toBe(200)
      await rejectCookies(page)

      const footer = page.locator('footer')
      await expect(footer, `${where}: exactly one footer`).toHaveCount(1)
      await footer.scrollIntoViewIfNeeded()
      const wanted = [['Pricing', '/pricing'], ['Terms', '/terms'], ['Privacy', '/privacy'], ['Refunds', '/refund'], ['Delivery', '/shipping'], ['Contact', '/contact'], ['Cookies', '/cookies']]
      for (const [label, href] of wanted) {
        const link = footer.getByRole('link', { name: label, exact: true })
        await expect.soft(link, `${where}: the footer shows the "${label}" link`).toBeVisible()
        await expect.soft(link, `${where}: "${label}" leads to ${href}`).toHaveAttribute('href', href)
      }
      const settings = footer.getByTestId('cookie-settings-link')
      await expect.soft(settings, `${where}: the footer shows the "Cookie settings" button`).toBeVisible()

      // nothing in the footer is cut off at the side of the screen
      const outside = await footer.locator('a, button').evaluateAll((items) => items
        .map((el) => ({ text: (el.textContent || '').trim(), box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.left < -1 || box.right > document.documentElement.clientWidth + 1)
        .map(({ text }) => text))
      expect.soft(outside, `${where}: every footer link is inside the screen`).toEqual([])

      // a picture of the end of the page for a human to look at (the closing lines fade in, so give them time)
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
  })
}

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

for (const vp of VIEWPORTS) {
  test.describe(`pricing page @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('is drawn correctly', async ({ page }) => {
      const { response, problems } = await open(page, PRICING_PAGE.path)
      await rejectCookies(page)
      const where = `/pricing @ ${vp.name}`

      await checkCommon(page, PRICING_PAGE, vp, response, problems)

      // every section the other pages link to
      for (const id of ['plans', 'extra-voice-interview', 'compare', 'faq']) await expect.soft(page.locator(`#${id}`), `${where}: #${id} exists`).toBeAttached()

      // the payment state, whichever way this run was started
      const notice = page.getByRole('status')
      const buttons = page.locator('article[data-plan]:not([data-plan="free"]) button, #extra-voice-interview button')
      const paidCount = SEED_PLANS.filter((p) => p.price_paise > 0).length + 1 // the paid plans and the extra voice interview
      await expect.soft(buttons, `${where}: one button per paid item`).toHaveCount(paidCount)
      if (PAYMENTS_ON) {
        await expect.soft(notice, `${where}: no "payments opening soon" notice when a key is set`).toHaveCount(0)
        for (const plan of SEED_PLANS.filter((p) => p.price_paise > 0)) {
          await expect.soft(page.locator(`article[data-plan="${plan.code}"]`).getByRole('button', { name: `Choose ${plan.name}` }), `${where}: ${plan.name} offers checkout`).toBeEnabled()
        }
        await expect.soft(page.locator('#extra-voice-interview').getByRole('button', { name: `Buy for ${formatInr(VOICE_PACK.price_paise)}` }), `${where}: the extra voice interview offers checkout`).toBeEnabled()
      } else {
        await expect.soft(notice, `${where}: says payments are opening soon`).toContainText('Payments are opening soon')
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
      say(l.voiceInterviews === 0 ? /^No voice interviews/ : new RegExp(`^${l.voiceInterviews} voice interviews?\\b`), `${l.voiceInterviews} voice interviews`)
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

      // yearly plans: the monthly equivalent, the saving and the honest comparison with the monthly twin
      if (plan.duration_days === 365) {
        const twin = planNamed(plan.code.replace(/_yearly$/, '_monthly'))
        await expect.soft(card, `${plan.name}: monthly equivalent`).toContainText(`About ${formatInr(plan.price_paise / 12)} a month`)
        await expect.soft(card, `${plan.name}: saving against twelve monthly payments`).toContainText(`Costs ${formatInr(twin.price_paise * 12 - plan.price_paise)} less than twelve ${twin.name} payments.`)
        const lt = planLimits(twin)
        const same = usableAiActions(twin) === usable && lt.textInterviews === l.textInterviews && lt.voiceInterviews === l.voiceInterviews
        await expect.soft(card, `${plan.name}: compares its limits with ${twin.name}`).toContainText(same ? `Same monthly limits as ${twin.name}.` : `Lower monthly limits than ${twin.name}`)
      }
    }

    // the Free plan's real number, spelled out
    const free = planNamed('free')
    await expect.soft(page.locator('article[data-plan="free"]')).toContainText(`${usableAiActions(free)} AI actions a month`)

    // the extra voice interview
    const voice = page.locator('#extra-voice-interview')
    await expect.soft(voice, 'extra voice interview: name').toContainText(VOICE_PACK.name)
    await expect.soft(voice, 'extra voice interview: price').toContainText(formatInr(VOICE_PACK.price_paise))
    await expect.soft(voice, 'extra voice interview: one-time').toContainText('does not renew')
    await expect.soft(voice, 'extra voice interview: not transferable').toContainText('cannot be transferred')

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
      if (l.voiceInterviews === 0) await expect.soft(cell('Voice interviews'), `table: ${plan.name} has no voice interviews`).toContainText('Not included')
      else await expect.soft(cell('Voice interviews'), `table: ${plan.name} voice interviews`).toContainText(String(l.voiceInterviews))
      await expect.soft(cell('Resume builder, job tracker and analytics dashboard'), `table: ${plan.name} builder, tracker, analytics`).toContainText('Unlimited')
      await expect.soft(cell('Career coach'), `table: ${plan.name} career coach`).toContainText(has(plan, 'career_coach') ? 'Within AI actions' : 'Not included')
    }
    expect.soft(await region.locator('tbody tr').count(), 'table: at least ten rows').toBeGreaterThanOrEqual(10)
  })

  test('structured data and the FAQ match the catalog', async ({ page }) => {
    await open(page, '/pricing')
    const blocks = await page.$$eval('script[type="application/ld+json"]', (nodes) => nodes.map((n) => JSON.parse(n.textContent || 'null')))
    const nodes = blocks.flatMap((d) => (d && Array.isArray(d['@graph']) ? d['@graph'] : [d]))

    const products = nodes.filter((n) => n && n['@type'] === 'Product')
    expect.soft(products.length, 'structured data: one Product per plan, plus the extra voice interview').toBe(SEED_PLANS.length + 1)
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
    await expect.soft(voice.getByTestId('checkout-notice'), 'extra voice interview: the button says payments are not open yet').toContainText('Payments open soon')
    wanted.push(VOICE_PACK.code)

    expect(asked.map((body) => body.planCode), 'each click asked for exactly the plan it belongs to').toEqual(wanted)
  })
})
