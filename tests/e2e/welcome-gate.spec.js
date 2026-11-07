// The one-time welcome step and the Settings "Your details" card, in a real browser.
//
// The server is mocked with page.route (GET/PUT /api/me/profile, PUT /api/me/details, PUT /api/me/consent), so this checks the real
// client code (packages/ui/welcome/*, mounted by app/(dashboard)/layout.jsx and app/(dashboard)/settings/page.jsx) and what it sends.
// What the server does with those requests is tested without a browser in tests/users/*.test.mjs.
//
// RUNNING IT: the dashboard is behind Clerk sign-in, which this sandbox cannot complete. Run it against the stubbed-auth copy of the app:
//   E2E_PORT=3412 E2E_SCREENSHOT_DIR=/some/folder bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/welcome-gate.spec.js
// (it skips itself when there is no sign-in, like the other dashboard specs). Set E2E_SCREENSHOT_DIR to also save pictures.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { TERMS_VERSION } from '../../services/users/consent-wording.js'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const SKIP_WHY = 'Needs sign-in: set CLERK_TESTING_TOKEN, or E2E_AUTH_BYPASS=1 with PLAYWRIGHT_BASE_URL pointing at the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).'
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''

const NOW = new Date().toISOString()
const OFFERS_VERSION = 'offers-2026-11-03'
const termsDone = { accepted: true, version: TERMS_VERSION, accepted_at: NOW, current_version: TERMS_VERSION }
const termsOwed = { accepted: false, version: null, accepted_at: null, current_version: TERMS_VERSION }

/** What GET /api/me/profile says about someone who still owes the welcome step. */
const owing = (over = {}) => ({
  needs_welcome: true, full_name: null, name_suggestion: 'Asha Verma', phone: null, email: 'asha@example.com',
  terms: termsOwed, offers: { granted: false, at: null, wording_version: null }, first_seen_at: NOW, last_seen_at: NOW, ...over,
})
/** ...and about someone who has done it and said yes to offers. */
const done = (over = {}) => ({
  needs_welcome: false, full_name: 'Asha Verma', name_suggestion: 'Asha Verma', phone: '+919876543210', email: 'asha@example.com',
  terms: termsDone, offers: { granted: true, at: NOW, wording_version: OFFERS_VERSION }, first_seen_at: NOW, last_seen_at: NOW, ...over,
})

// The server, in miniature. `state.profile` is what the next GET returns; the PUTs record what the page sent.
async function mockApi(page, state, { bootDone = true, tourDone = true } = {}) {
  await page.addInitScript(({ bootDone: b, tourDone: t }) => {
    try {
      if (t) localStorage.setItem('nova.tour.dashboard-v3', 'done'); else localStorage.removeItem('nova.tour.dashboard-v3')
      if (b) localStorage.setItem('ncj_boot_completed_v1', '1'); else localStorage.removeItem('ncj_boot_completed_v1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable: the overlays may show */ }
  }, { bootDone, tourDone })
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/settings/preferences', (route) => route.fulfill({ json: { default_provider: 'openai', notifications: { email: true, product: true } } }))
  await page.route('**/api/notifications', (route) => route.fulfill({ json: { items: [], unread: 0 } }))
  await page.route('**/api/me/profile', async (route) => {
    const req = route.request()
    if (req.method() === 'GET') {
      state.gets = (state.gets || 0) + 1
      if (state.getMode === 'hang') return // never answered: the page has to give up by itself
      if (state.getMode === 'error') return route.fulfill({ status: 500, json: { ok: false } })
      if (state.getMode === 'empty') return route.fulfill({ json: {} })
      return route.fulfill({ json: { ok: true, profile: state.profile } })
    }
    if (req.method() === 'PUT') {
      const body = req.postDataJSON()
      state.puts = [...(state.puts || []), body]
      if (state.putMode === 'fail') return route.fulfill({ status: 500, json: { ok: false } })
      if (state.putMode?.errors) return route.fulfill({ status: 400, json: { ok: false, errors: state.putMode.errors } })
      state.profile = done({ full_name: body.full_name, phone: body.phone ? `+91${String(body.phone).replace(/\D/g, '').slice(-10)}` : null, offers: { granted: body.offers_opt_in === true, at: NOW, wording_version: OFFERS_VERSION } })
      return route.fulfill({ json: { ok: true, profile: state.profile } })
    }
    return route.fallback()
  })
  await page.route('**/api/me/details', async (route) => {
    const body = route.request().postDataJSON()
    state.details = [...(state.details || []), body]
    if (state.detailsMode === 'fail') return route.fulfill({ status: 500, json: { ok: false } })
    if (state.detailsMode?.errors) return route.fulfill({ status: 400, json: { ok: false, errors: state.detailsMode.errors } })
    state.profile = { ...state.profile, full_name: body.full_name, phone: body.phone ? `+91${String(body.phone).replace(/\D/g, '').slice(-10)}` : null }
    return route.fulfill({ json: { ok: true, profile: state.profile } })
  })
  await page.route('**/api/me/consent', async (route) => {
    const body = route.request().postDataJSON()
    state.consents = [...(state.consents || []), body]
    if (state.consentMode === 'fail') return route.fulfill({ status: 500, json: { ok: false } })
    state.profile = { ...state.profile, offers: { granted: body.offers === true, at: NOW, wording_version: OFFERS_VERSION } }
    return route.fulfill({ json: { ok: true, profile: state.profile } })
  })
}

async function shot(page, name) {
  if (!SHOT_DIR) return
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: false })
}

const goto = (page, url) => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 })

// A page that renders on its own with only mocks behind it, and carries no tour or welcome copy of its own.
const QUIET_PAGE = '/settings?tab=appearance'

test.describe('The welcome step and Your details', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  test.describe.configure({ timeout: 180000 })

  test.describe('the welcome step', () => {
    test('asks a new person for their name and the Terms, and ticks nothing for them', async ({ page }) => {
      const state = { profile: owing() }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await expect(gate.getByRole('heading', { name: 'Before you start' })).toBeVisible()
      await expect(gate.getByLabel('Full name')).toHaveValue('Asha Verma') // from their sign-in name, to confirm or change
      await expect(gate.getByLabel(/Mobile number/)).toHaveValue('')
      await expect(gate.getByLabel(/Mobile number/)).toHaveAttribute('aria-required', 'true')
      await expect(gate.getByText('(optional)')).toHaveCount(0) // the number is required, so nothing beside it is called optional
      const terms = gate.getByRole('checkbox', { name: /I agree to the Terms of Service and the Privacy Policy/ })
      const offers = gate.getByRole('checkbox', { name: /Yes, send me occasional offers and product news by email/ })
      await expect(terms).toHaveAttribute('aria-checked', 'false')
      await expect(offers).toHaveAttribute('aria-checked', 'false')
      await expect(gate.getByText('This is optional, and I can turn it off at any time in Settings.')).toBeVisible()
      for (const [name, href] of [['Terms of Service', '/terms'], ['Privacy Policy', '/privacy']]) {
        const link = gate.getByRole('link', { name })
        await expect(link).toHaveAttribute('href', href)
        await expect(link).toHaveAttribute('target', '_blank')
        await expect(link).toHaveAttribute('rel', /noopener/)
      }
      await expect(gate.getByRole('button', { name: 'Continue', exact: true })).toBeEnabled()
      await expect(gate.getByRole('button', { name: /Sign out/ })).toBeVisible()
      expect(state.puts || []).toHaveLength(0)
      await shot(page, 'welcome-desktop')
    })

    test('opens in the middle of the screen and does not slide in from a corner', async ({ page }) => {
      // Look at where it is on the very first frame after it is added: a card that animates from the wrong anchor starts a few hundred pixels
      // off centre and slides across, which looks broken for a fifth of a second.
      await page.addInitScript(() => {
        const watch = new MutationObserver((_records, observer) => {
          const el = document.querySelector('[data-testid="welcome-gate"]')
          if (!el) return
          observer.disconnect()
          requestAnimationFrame(() => {
            const r = el.getBoundingClientRect()
            window.__gateFirstFrame = { dx: r.left + r.width / 2 - window.innerWidth / 2, dy: r.top + r.height / 2 - window.innerHeight / 2 }
          })
        })
        watch.observe(document, { childList: true, subtree: true })
      })
      const state = { profile: owing() }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      await expect(page.getByTestId('welcome-gate')).toBeVisible({ timeout: 90000 })
      await page.waitForFunction(() => !!window.__gateFirstFrame)
      const first = await page.evaluate(() => window.__gateFirstFrame)
      expect(Math.abs(first.dx)).toBeLessThan(60)
      expect(Math.abs(first.dy)).toBeLessThan(60)
    })

    test('cannot be closed with Escape or by clicking outside it', async ({ page }) => {
      const state = { profile: owing() }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await page.keyboard.press('Escape')
      await expect(gate).toBeVisible()
      await page.mouse.click(4, 4)
      await expect(gate).toBeVisible()
    })

    test('checks the form before sending anything, and says what to fix in plain words', async ({ page }) => {
      const state = { profile: owing({ name_suggestion: null }) }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      const name = gate.getByLabel('Full name')
      const phone = gate.getByLabel(/Mobile number/)
      const cont = gate.getByRole('button', { name: 'Continue', exact: true })

      await expect(name).toHaveValue('')
      await cont.click()
      await expect(gate.getByText('Please enter your full name.')).toBeVisible()
      await expect(name).toBeFocused()
      await expect(name).toHaveAttribute('aria-invalid', 'true')

      await name.fill('Asha 99')
      await expect(gate.getByText('Please enter your full name.')).toHaveCount(0) // the message goes as soon as they type
      await cont.click()
      await expect(gate.getByText(/Please use letters only in your name/)).toBeVisible()

      await name.fill('Asha Verma')
      await cont.click()
      // The mobile number is required too, so with it empty both problems are reported together and the cursor goes to the first one.
      await expect(gate.getByText('Please enter your mobile number with its country code, for example +91 98765 43210.')).toBeVisible()
      await expect(gate.getByText('Please tick the box to agree to the Terms of Service and Privacy Policy to continue.')).toBeVisible()
      await expect(phone).toBeFocused()
      await expect(phone).toHaveAttribute('aria-invalid', 'true')

      await phone.fill('98765 43210')
      await expect(gate.getByText(/Please enter your mobile number/)).toHaveCount(0) // the message goes as soon as they type
      await cont.click()
      await expect(gate.getByText('Please tick the box to agree to the Terms of Service and Privacy Policy to continue.')).toBeVisible()
      await expect(gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ })).toBeFocused()

      await gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await phone.fill('12345')
      await cont.click()
      await expect(gate.getByText(/Please enter a mobile number with its country code/)).toBeVisible()
      await expect(phone).toBeFocused()
      await shot(page, 'welcome-errors')

      expect(state.puts || [], 'nothing was sent while the form was wrong').toHaveLength(0)
      await expect(gate).toBeVisible()
    })

    test('sends the name, number and both ticks exactly as chosen, then closes and does not come back', async ({ page }) => {
      const state = { profile: owing() }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await gate.getByLabel('Full name').fill('Asha Verma')
      await gate.getByLabel(/Mobile number/).fill('98765 43210')
      await gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await gate.getByRole('checkbox', { name: /Yes, send me occasional offers/ }).click()
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate).toBeHidden({ timeout: 15000 })
      expect(state.puts).toEqual([{ full_name: 'Asha Verma', phone: '98765 43210', accept_terms: true, offers_opt_in: true }])

      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible({ timeout: 60000 })
      await expect.poll(() => state.gets).toBeGreaterThanOrEqual(2)
      await expect(page.getByTestId('welcome-gate')).toHaveCount(0)
    })

    test('the offers box is sent as false unless the person ticks it themselves', async ({ page }) => {
      const state = { profile: owing() }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await gate.getByLabel(/Mobile number/).fill('98765 43210')
      await gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate).toBeHidden({ timeout: 15000 })
      expect(state.puts).toEqual([{ full_name: 'Asha Verma', phone: '98765 43210', accept_terms: true, offers_opt_in: false }])
    })

    test('someone who left the number empty before is asked for it now, with their name already filled in, and nothing is sent without it', async ({ page }) => {
      const state = { profile: owing({ full_name: 'Asha Verma', phone: null }) }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await expect(gate.getByLabel('Full name')).toHaveValue('Asha Verma')
      await expect(gate.getByLabel(/Mobile number/)).toHaveValue('')
      await gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate.getByText('Please enter your mobile number with its country code, for example +91 98765 43210.')).toBeVisible()
      await expect(gate.getByLabel(/Mobile number/)).toBeFocused()
      expect(state.puts || [], 'nothing was sent without a number').toHaveLength(0)
      await gate.getByLabel(/Mobile number/).fill('98765 43210')
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate).toBeHidden({ timeout: 15000 })
      expect(state.puts).toEqual([{ full_name: 'Asha Verma', phone: '98765 43210', accept_terms: true, offers_opt_in: false }])
    })

    test('someone who agreed to offers earlier sees their own answer, but must agree to the Terms again', async ({ page }) => {
      const state = { profile: owing({ full_name: 'Asha Verma', offers: { granted: true, at: NOW, wording_version: OFFERS_VERSION } }) }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await expect(gate.getByRole('checkbox', { name: /Yes, send me occasional offers/ })).toHaveAttribute('aria-checked', 'true')
      await expect(gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ })).toHaveAttribute('aria-checked', 'false')
    })

    test("shows the server's own message under the field it belongs to, and stays open", async ({ page }) => {
      const state = { profile: owing(), putMode: { errors: { phone: 'That number could not be saved.' } } }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await gate.getByLabel(/Mobile number/).fill('+91 98765 43210') // fine for the browser's own check, so it is the server that answers
      await gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate.getByText('That number could not be saved.')).toBeVisible()
      await expect(gate.getByLabel(/Mobile number/)).toHaveAttribute('aria-invalid', 'true')
      expect(state.puts).toHaveLength(1)
      await expect(gate).toBeVisible()
    })

    test('if saving fails it says so, lets them try again or carry on for now, and asks again next time', async ({ page }) => {
      const state = { profile: owing(), putMode: 'fail' }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      await gate.getByLabel(/Mobile number/).fill('98765 43210')
      await gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate.getByText('We could not save that just now.')).toBeVisible()
      await shot(page, 'welcome-save-failed')

      state.putMode = 'ok' // the server is back: trying again works
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate).toBeHidden({ timeout: 15000 })

      // And the other way out: put it off for this page view. It is asked again the next time the app opens.
      state.profile = owing(); state.putMode = 'fail'
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByTestId('welcome-gate')).toBeVisible({ timeout: 60000 })
      await page.getByTestId('welcome-gate').getByLabel(/Mobile number/).fill('98765 43210')
      await page.getByTestId('welcome-gate').getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await page.getByTestId('welcome-gate').getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('button', { name: 'Continue without saving for now' }).click()
      await expect(page.getByTestId('welcome-gate')).toBeHidden()
      await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(page.getByTestId('welcome-gate')).toBeVisible({ timeout: 60000 })
    })

    for (const mode of ['error', 'empty']) {
      test(`fails open: when the profile cannot be loaded (${mode}), nobody is held up`, async ({ page }) => {
        const state = { profile: owing(), getMode: mode }
        await mockApi(page, state)
        await goto(page, QUIET_PAGE)
        await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible({ timeout: 90000 })
        await expect.poll(() => state.gets).toBeGreaterThanOrEqual(1)
        await page.waitForTimeout(1500)
        await expect(page.getByTestId('welcome-gate')).toHaveCount(0)
        await page.getByRole('button', { name: /Light/ }).click() // the page is usable, nothing covers it
      })
    }

    test('fails open: a request that never answers gives up by itself and nobody is held up', async ({ page }) => {
      test.setTimeout(120000)
      const state = { profile: owing(), getMode: 'hang' }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible({ timeout: 90000 })
      await page.waitForTimeout(9500) // longer than the eight seconds the page waits
      await expect(page.getByTestId('welcome-gate')).toHaveCount(0)
      await page.getByRole('button', { name: /Light/ }).click()
    })

    test('on a small phone it fits the screen, scrolls inside itself, and nothing sticks out sideways', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 })
      const state = { profile: owing() }
      await mockApi(page, state)
      await goto(page, QUIET_PAGE)
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 90000 })
      // Measure only once it has finished opening (it fades and zooms in for a fraction of a second, and must not slide in from a corner).
      await gate.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {}))))
      const box = await gate.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(320)
      expect(box.y + box.height).toBeLessThanOrEqual(568)
      const cont = gate.getByRole('button', { name: 'Continue', exact: true })
      await cont.scrollIntoViewIfNeeded()
      await expect(cont).toBeInViewport()
      // Only the welcome screen is judged. The Settings page behind it is a few pixels wider than a phone on every tab (its Room
      // wrapper uses -mx-6 inside a px-4 shell), which is not this screen's doing and is noted separately.
      expect(await gate.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      const stickOut = await gate.evaluate((root) => [...root.querySelectorAll('*')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 }).length)
      expect(stickOut).toBe(0)
      await shot(page, 'welcome-phone-320')
    })
  })

  test.describe('first visit: the order of things', () => {
    test('welcome step first, then the opening animation, then the guided tour', async ({ page }) => {
      const state = { profile: owing() }
      await mockApi(page, state, { bootDone: false, tourDone: false })
      await goto(page, '/dashboard')
      const gate = page.getByTestId('welcome-gate')
      await expect(gate).toBeVisible({ timeout: 120000 })

      // While the welcome step is open neither the animation nor the tour is on screen.
      await page.waitForTimeout(2500)
      await expect(page.getByRole('button', { name: /^Skip/ })).toHaveCount(0)
      await expect(page.getByRole('dialog', { name: /tour step/i })).toHaveCount(0)

      await gate.getByLabel(/Mobile number/).fill('98765 43210')
      await gate.getByRole('checkbox', { name: /I agree to the Terms of Service/ }).click()
      await gate.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(gate).toBeHidden({ timeout: 15000 })

      // Now the opening animation plays, and the tour still waits for it to end.
      const skip = page.getByRole('button', { name: /^Skip/ })
      await expect(skip).toBeVisible({ timeout: 15000 })
      await page.waitForTimeout(1500)
      await expect(page.getByRole('dialog', { name: /tour step/i })).toHaveCount(0)

      await skip.click()
      await expect(page.getByRole('dialog', { name: /tour step 1 of/i })).toBeVisible({ timeout: 30000 })
      await expect(page.getByTestId('welcome-gate')).toHaveCount(0)
    })

    test('someone who has nothing to fill in goes straight to the animation, as before', async ({ page }) => {
      const state = { profile: done() }
      await mockApi(page, state, { bootDone: false, tourDone: false })
      await goto(page, '/dashboard')
      await expect(page.getByRole('button', { name: /^Skip/ })).toBeVisible({ timeout: 120000 })
      await expect(page.getByTestId('welcome-gate')).toHaveCount(0)
    })
  })

  test.describe('Settings → Profile → Your details', () => {
    test('shows what is kept, and nothing can be changed by accident', async ({ page }) => {
      const state = { profile: done() }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card).toBeVisible({ timeout: 90000 })
      await expect(page.getByTestId('welcome-gate')).toHaveCount(0)
      await expect(page.getByTestId('your-details-email')).toHaveText('asha@example.com')
      await expect(card.getByLabel('Full name')).toHaveValue('Asha Verma')
      await expect(card.getByLabel(/Mobile number/)).toHaveValue('+919876543210')
      await expect(card.getByRole('button', { name: 'Save details' })).toBeDisabled() // nothing changed yet
      await expect(card.getByRole('switch', { name: /offers and product news/i })).toBeChecked()
      await expect(page.getByTestId('your-details-offers-note')).toContainText('You said yes on')
      await expect(page.getByTestId('your-details-terms')).toContainText('You agreed to the Terms of Service and Privacy Policy on')
      await shot(page, 'details-desktop')
    })

    test('saves a changed name and number', async ({ page }) => {
      const state = { profile: done() }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card).toBeVisible({ timeout: 90000 })
      await card.getByLabel('Full name').fill('Asha Rao Verma')
      await card.getByLabel(/Mobile number/).fill('98765 43211')
      await card.getByRole('button', { name: 'Save details' }).click()
      await expect(page.getByText('Your details are saved.')).toBeVisible()
      expect(state.details).toEqual([{ full_name: 'Asha Rao Verma', phone: '98765 43211' }])
      await expect(card.getByRole('button', { name: 'Save details' })).toBeDisabled() // saved, so nothing left to save
    })

    test('the number cannot be cleared: the card asks for it and sends nothing', async ({ page }) => {
      const state = { profile: done() }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card).toBeVisible({ timeout: 90000 })
      await expect(card.getByLabel(/Mobile number/)).toHaveAttribute('aria-required', 'true')
      await card.getByLabel(/Mobile number/).fill('')
      await card.getByRole('button', { name: 'Save details' }).click()
      await expect(card.getByText('Please enter your mobile number with its country code, for example +91 98765 43210.')).toBeVisible()
      await expect(card.getByLabel(/Mobile number/)).toHaveAttribute('aria-invalid', 'true')
      expect(state.details || [], 'nothing was sent').toHaveLength(0)
      await card.getByLabel(/Mobile number/).fill('+919876543210') // back to what it was: the message goes and Save is only for real changes
      await expect(card.getByText(/Please enter your mobile number/)).toHaveCount(0)
    })

    test('checks the details before sending, and shows the server message under the right field', async ({ page }) => {
      const state = { profile: done() }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card).toBeVisible({ timeout: 90000 })
      await card.getByLabel('Full name').fill('Asha 99')
      await card.getByRole('button', { name: 'Save details' }).click()
      await expect(card.getByText(/Please use letters only in your name/)).toBeVisible()
      expect(state.details || []).toHaveLength(0)

      state.detailsMode = { errors: { phone: 'That number could not be saved.' } }
      await card.getByLabel('Full name').fill('Asha Verma')
      await card.getByLabel(/Mobile number/).fill('+91 98765 43211') // passes the browser's own check, so the message is the server's
      await card.getByRole('button', { name: 'Save details' }).click()
      await expect(card.getByText('That number could not be saved.')).toBeVisible()
      expect(state.details).toHaveLength(1)
    })

    test('the offers switch turns it off and on, each time saved, and goes back if saving fails', async ({ page }) => {
      const state = { profile: done() }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card).toBeVisible({ timeout: 90000 })
      const toggle = card.getByRole('switch', { name: /offers and product news/i })

      await toggle.click()
      await expect(page.getByText('Offers and product news by email are switched off.')).toBeVisible()
      await expect(toggle).not.toBeChecked()
      await expect(page.getByTestId('your-details-offers-note')).toContainText('You said no on')

      await toggle.click()
      await expect(toggle).toBeChecked()
      expect(state.consents).toEqual([{ offers: false }, { offers: true }])

      state.consentMode = 'fail'
      await toggle.click()
      await expect(page.getByText('We could not save that just now. Please try again.')).toBeVisible()
      await expect(toggle).toBeChecked() // put back: it is still on, as the server has it
    })

    test('someone who has not answered is told so, and the Terms line says if they are still to be agreed', async ({ page }) => {
      // Shown to someone who put the welcome step off: no offers answer yet, and the current Terms not agreed. (needs_welcome is false here
      // only so the welcome step stays out of the way of what this test looks at; the card reads the same profile.)
      const state = { profile: done({ offers: { granted: false, at: null, wording_version: null }, terms: termsOwed }) }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card).toBeVisible({ timeout: 90000 })
      await expect(page.getByTestId('your-details-offers-note')).toHaveText('You have not answered this yet.')
      await expect(card.getByRole('switch', { name: /offers and product news/i })).not.toBeChecked()
      await expect(page.getByTestId('your-details-terms')).toContainText('You have not yet agreed to the current Terms of Service and Privacy Policy')
    })

    test('says so, and offers a retry, when the details cannot be loaded', async ({ page }) => {
      const state = { profile: done(), getMode: 'error' }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card.getByText('We could not load your details just now.')).toBeVisible({ timeout: 90000 })
      state.getMode = 'ok'
      await card.getByRole('button', { name: 'Try again' }).click()
      await expect(card.getByLabel('Full name')).toHaveValue('Asha Verma')
    })

    test('Notifications points to the offers choice, and the button opens it', async ({ page }) => {
      const state = { profile: done() }
      await mockApi(page, state)
      await goto(page, '/settings?tab=notifications')
      const pointer = page.getByTestId('offers-pointer')
      await expect(pointer).toBeVisible({ timeout: 90000 })
      await expect(pointer).toContainText('The switches above do not change it.')
      await pointer.getByRole('button', { name: 'Open Your details' }).click()
      await expect(page.getByTestId('your-details')).toBeVisible()
    })

    test('on a phone the card fits and nothing sticks out sideways', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      const state = { profile: done() }
      await mockApi(page, state)
      await goto(page, '/settings')
      const card = page.getByTestId('your-details')
      await expect(card).toBeVisible({ timeout: 90000 })
      const stickOut = await card.evaluate((root) => {
        const w = window.innerWidth
        return [...root.querySelectorAll('*')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 }).length
      })
      expect(stickOut).toBe(0)
      await shot(page, 'details-phone')
    })
  })

  // The profile photo picker, and the layout of the Profile tab around it. The stand-in for Clerk (scripts/e2e/stubs/clerk.js) keeps the
  // photo in memory like Clerk does, can be told to refuse a file (window.__stubPhotoMode), and draws Clerk's account box at Clerk's fixed
  // 880px by 704px, so a page that fails to make room for it is clipped here as it was for real people.
  test.describe('Settings → Profile → photo and layout', () => {
    // A real 1x1 picture, so the browser can draw what was chosen.
    const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const calls = (page) => page.evaluate(() => window.__stubPhotoCalls || [])

    async function openProfile(page, { mode } = {}) {
      const state = { profile: done() }
      await mockApi(page, state)
      if (mode) await page.addInitScript((m) => { window.__stubPhotoMode = m }, mode)
      await goto(page, '/settings')
      const photo = page.getByTestId('profile-photo')
      await expect(photo).toBeVisible({ timeout: 90000 })
      return photo
    }

    test('offers a photo picker with the same limits Clerk enforces, and no Remove button while there is no photo of their own', async ({ page }) => {
      const photo = await openProfile(page)
      await expect(photo.getByRole('button', { name: 'Upload photo' })).toBeEnabled()
      await expect(photo.getByRole('button', { name: 'Remove photo' })).toHaveCount(0)
      await expect(photo.getByText('JPG, PNG, GIF or WebP, up to 10 MB.')).toBeVisible()
      await expect(photo.getByTestId('profile-photo-input')).toHaveAttribute('accept', 'image/png,image/jpeg,image/gif,image/webp')
      await expect(photo.getByTestId('profile-photo-image')).toHaveAttribute('alt', 'Your profile photo')
      await expect(page.getByTestId('your-details').getByText('You can change your photo, name and mobile number here.')).toBeVisible()
      await shot(page, 'photo-none')
    })

    test('turns away a file that is not a picture, is too big, or is a HEIC photo, in plain words, and sends nothing', async ({ page }) => {
      const photo = await openProfile(page)
      const input = photo.getByTestId('profile-photo-input')
      const alert = photo.getByTestId('profile-photo-error')

      await input.setInputFiles({ name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
      await expect(alert).toHaveText('That file is not a picture we can use. Please choose a JPG, PNG, GIF or WebP image.')

      await input.setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1000 * 1000 + 1) })
      await expect(alert).toHaveText('That picture is larger than 10 MB. Please choose a smaller one.')

      await input.setInputFiles({ name: 'IMG_0001.heic', mimeType: 'image/heic', buffer: Buffer.from('x') })
      await expect(alert).toContainText('HEIC')
      await shot(page, 'photo-turned-away')

      expect(await calls(page), 'nothing reached Clerk').toEqual([])
      await expect(photo.getByRole('button', { name: 'Upload photo' })).toBeEnabled()
    })

    test('uploads a picture, shows it at once, and from then on offers Change photo and Remove photo', async ({ page }) => {
      const photo = await openProfile(page)
      await photo.getByTestId('profile-photo-input').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: TINY_PNG })
      await expect(page.getByText('Your photo is saved.')).toBeVisible()
      await expect(photo.getByTestId('profile-photo-image')).toHaveAttribute('src', /^data:image\/png;base64,/)
      await expect(photo.getByRole('button', { name: 'Change photo' })).toBeVisible()
      await expect(photo.getByRole('button', { name: 'Remove photo' })).toBeVisible()
      await expect(photo.getByRole('button', { name: 'Upload photo' })).toHaveCount(0)
      await expect(photo.getByTestId('profile-photo-error')).toHaveCount(0)
      expect(await calls(page)).toEqual([{ name: 'me.png', type: 'image/png', size: TINY_PNG.length }])
      await shot(page, 'photo-saved')
    })

    test('while a picture is on its way the buttons wait, so it cannot be sent twice', async ({ page }) => {
      const photo = await openProfile(page)
      await page.evaluate(() => { window.__stubPhotoDelay = 1500 }) // a slow Clerk, so there is time to look while it waits
      await photo.getByTestId('profile-photo-input').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: TINY_PNG })
      await expect(photo.getByRole('button', { name: /Saving/ })).toBeDisabled()
      await expect(photo.getByTestId('profile-photo-input')).toBeAttached()
      await expect(page.getByText('Your photo is saved.')).toBeVisible()
      expect((await calls(page)).length).toBe(1)
    })

    test('Remove photo asks Clerk to remove it, and goes back to Upload photo', async ({ page }) => {
      const photo = await openProfile(page)
      await photo.getByTestId('profile-photo-input').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: TINY_PNG })
      await expect(photo.getByRole('button', { name: 'Remove photo' })).toBeVisible()
      await photo.getByRole('button', { name: 'Remove photo' }).click()
      await expect(page.getByText('Your photo is removed.')).toBeVisible()
      await expect(photo.getByRole('button', { name: 'Upload photo' })).toBeVisible()
      await expect(photo.getByRole('button', { name: 'Remove photo' })).toHaveCount(0)
      await expect(photo.getByTestId('profile-photo-image')).toHaveAttribute('src', /^data:image\/svg\+xml/)
      expect(await calls(page)).toEqual([{ name: 'me.png', type: 'image/png', size: TINY_PNG.length }, { removed: true }])
    })

    for (const [mode, text] of [['too-big', 'That picture is larger than 10 MB.'], ['wrong-type', 'That file is not a picture we can use.']]) {
      test(`when Clerk itself refuses a file (${mode}) it says why in our words, and the old picture stays`, async ({ page }) => {
        const photo = await openProfile(page, { mode })
        await photo.getByTestId('profile-photo-input').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: TINY_PNG })
        await expect(photo.getByTestId('profile-photo-error')).toContainText(text)
        await expect(photo.getByRole('button', { name: 'Upload photo' })).toBeEnabled()
        await expect(photo.getByRole('button', { name: 'Remove photo' })).toHaveCount(0)
        expect((await calls(page)).length).toBe(1) // it was sent once, and Clerk said no
      })
    }

    test('when saving fails it says so and lets them try again, and a later choice clears the message', async ({ page }) => {
      const photo = await openProfile(page, { mode: 'fail' })
      const input = photo.getByTestId('profile-photo-input')
      await input.setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: TINY_PNG })
      await expect(photo.getByTestId('profile-photo-error')).toHaveText('We could not save your photo just now. Please try again.')
      await expect(page.getByText('Your photo is saved.')).toHaveCount(0)
      await page.evaluate(() => { window.__stubPhotoMode = 'ok' }) // the connection is back
      await input.setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: TINY_PNG }) // the same file again still counts as a choice
      await expect(page.getByText('Your photo is saved.')).toBeVisible()
      await expect(photo.getByTestId('profile-photo-error')).toHaveCount(0)
    })

    test('if the picture cannot be loaded, two letters stand in for it instead of a broken-image mark', async ({ page }) => {
      const photo = await openProfile(page)
      await page.evaluate(() => {
        const img = document.querySelector('[data-testid="profile-photo-image"]')
        if (img) img.dispatchEvent(new Event('error'))
      })
      await expect(photo.getByTestId('profile-photo-letters')).toHaveText('AV') // from the name on the profile, Asha Verma
      await expect(photo.getByTestId('profile-photo-image')).toHaveCount(0)
    })

    // The Profile tab used to be clipped on any window narrower than about 1500px, because Clerk's box is 880px wide. Judge every
    // control that sits at the right-hand edge of the panel, at the sizes people actually use.
    for (const [width, height] of [[1024, 768], [1185, 800], [1440, 900], [1920, 1080]]) {
      test(`at ${width}px wide nothing in the Profile tab is pushed past the edge of the window`, async ({ page }) => {
        await page.setViewportSize({ width, height })
        const photo = await openProfile(page)
        await expect(page.getByTestId('clerk-account-box')).toBeVisible()
        await expect(photo).toBeVisible()
        const measured = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth
          const pick = (sel) => { const el = document.querySelector(sel); if (!el) return { sel, found: false }; const r = el.getBoundingClientRect(); return { sel, found: true, right: Math.round(r.right), height: Math.round(r.height) } }
          return {
            vw,
            sideways: document.documentElement.scrollWidth - vw,
            controls: ['#details-name', '#details-phone', '#details-offers', '[data-testid="profile-photo"]', '[data-testid="clerk-account-box"]', '.cl-cardBox'].map(pick),
          }
        })
        for (const c of measured.controls) {
          expect(c.found, `${c.sel} is on the page`).toBe(true)
          expect(c.right, `${c.sel} ends inside the window (${measured.vw}px)`).toBeLessThanOrEqual(measured.vw)
        }
        expect(measured.sideways, 'the page does not scroll sideways').toBeLessThanOrEqual(0)
        // Clerk's box now takes the height of what is in it, not a fixed 704px with a tall empty space under it.
        const box = measured.controls.find((c) => c.sel === '.cl-cardBox')
        expect(box.height).toBeLessThan(400)
        await shot(page, `profile-tab-${width}`)
      })
    }

    test('on a phone the photo row and the Clerk box fit and nothing sticks out sideways', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      const photo = await openProfile(page)
      await expect(page.getByTestId('clerk-account-box')).toBeVisible()
      const stickOut = await page.evaluate(() => {
        const w = window.innerWidth
        return ['[data-testid="your-details"]', '[data-testid="clerk-account-box"]'].map((sel) => {
          const root = document.querySelector(sel)
          return [...root.querySelectorAll('*'), root].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 }).length
        })
      })
      expect(stickOut).toEqual([0, 0])
      await photo.getByRole('button', { name: 'Upload photo' }).scrollIntoViewIfNeeded()
      await expect(photo.getByRole('button', { name: 'Upload photo' })).toBeInViewport()
      await shot(page, 'photo-phone')
    })
  })

  // The Security tab used to have one button whose click just switched to the Profile tab: Clerk's account box there hides Clerk's own menu
  // (navbar: 'hidden'), so Clerk's Security page (password, devices) could not be reached at all. It now opens Clerk's window on that page.
  // The stand-in for Clerk records the call in window.__clerkOpened.
  test.describe('Settings → Security', () => {
    async function openSecurityTab(page) {
      await mockApi(page, { profile: done() })
      await goto(page, '/settings')
      await expect(page.getByTestId('your-details')).toBeVisible({ timeout: 90000 }) // the page is drawn and alive: a click before this is lost
      await page.getByRole('button', { name: 'Security', exact: true }).click()
      const open = page.getByTestId('security-open')
      await expect(open).toBeVisible({ timeout: 90000 })
      return open
    }

    test('the button asks Clerk to open its window on the Security page and the person stays on this tab', async ({ page }) => {
      const open = await openSecurityTab(page)
      await expect(page.getByText('Change your password and see the devices you are signed in on.')).toBeVisible()
      expect(await page.evaluate(() => window.__clerkOpened || []), 'nothing is opened before the click').toEqual([])
      await open.click()
      expect(await page.evaluate(() => window.__clerkOpened)).toEqual([{ __experimental_startPath: '/security' }])
      await expect(page.getByRole('heading', { name: 'Security', exact: true })).toBeVisible()
      await expect(page.getByTestId('clerk-account-box'), 'it did not jump to the Profile tab').toHaveCount(0)
      await shot(page, 'security-tab')
    })

    test('without Clerk\'s window the button falls back to the Profile tab instead of doing nothing', async ({ page }) => {
      const open = await openSecurityTab(page)
      await page.evaluate(() => { window.__stubNoClerkWindow = true })
      await open.click()
      await expect(page.getByTestId('clerk-account-box')).toBeVisible()
    })
  })
})
