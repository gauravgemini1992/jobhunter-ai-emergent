// Settings -> Billing, in a real browser: the plan, "Cancel renewal" with its confirm step, the usage meters, the extra voice
// interview balance and buy button, the payment history, and how it all looks on a desktop and on a phone.
//
// The server is mocked with page.route (GET /api/billing/summary and the two payment POSTs), so this checks the real client code
// (components/billing/BillingSection.jsx and razorpay-checkout-button.jsx, mounted by app/(dashboard)/settings/page.jsx) and
// nothing else. What the summary numbers mean is tested without a browser in tests/billing/billing-summary.test.mjs.
//
// RUNNING IT: /settings is behind Clerk sign-in, which this sandbox cannot complete. Run it against the stubbed-auth copy of the
// app:   E2E_PORT=3411 E2E_SCREENSHOT_DIR=/some/folder bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/billing-section.spec.js
// (it skips itself when there is no sign-in, like the other dashboard specs). Set E2E_SCREENSHOT_DIR to also save pictures.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const SKIP_WHY = 'Needs sign-in: set CLERK_TESTING_TOKEN, or E2E_AUTH_BYPASS=1 with PLAYWRIGHT_BASE_URL pointing at the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).'
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''

const day = 86400e3
const iso = (days) => new Date(Date.now() + days * day).toISOString()
const FIRST_OF_NEXT_MONTH = (() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString() })()
const PACK = { code: 'voice_pack_1', name: 'Extra voice interview', price_paise: 9900, price_label: '₹99', credits: 1 }
const OPEN_SOON = 'Payments open soon. Write to billing@notcookedjobs.com and we will set you up.'

const meter = (key, label, used, limit, extra = {}) => ({ key, label, included: true, unlimited: false, used, limit, remaining: limit - used, resets_at: FIRST_OF_NEXT_MONTH, ...extra })
const PAID = {
  payments_enabled: true, support_email: 'billing@notcookedjobs.com',
  plan: { code: 'basic_monthly', name: 'Basic', price_paise: 20000, price_label: '₹200 a month', renewable: true, trial: false },
  status: 'active',
  subscription: { status: 'active', ends_at: iso(23), renews_at: iso(23), cancel_at_cycle_end: false, can_cancel: true },
  usage: [
    meter('ai_actions', 'AI actions', 112, 150),
    meter('text_interviews', 'Typed interviews', 2, 5),
    meter('voice_interviews', 'Voice and video interviews', 1, 1, { credits: 2 }),
    { key: 'job_search', label: 'Job searches', included: true, unlimited: true, used: 7, limit: null, remaining: null, resets_at: FIRST_OF_NEXT_MONTH },
    meter('pdf_export', 'PDF exports', 0, 10),
  ],
  voice_credits: { balance: 2 }, voice_pack: PACK,
  payments: [
    { payment_id: 'pay_QrT7xK2mNp4Vw1', date: iso(-7), plan_code: 'voice_pack_1', plan_name: 'Extra voice interview', amount_paise: 9900, amount_label: '₹99', status: 'captured', status_label: 'Paid', refunded_label: null },
    { payment_id: 'pay_QqA1bC9dEf3Gh2', date: iso(-7), plan_code: 'voice_pack_1', plan_name: 'Extra voice interview', amount_paise: 9900, amount_label: '₹99', status: 'refunded', status_label: 'Refunded', refunded_label: '₹99' },
    { payment_id: 'pay_QoZ5yX8wVu6Ts0', date: iso(-37), plan_code: 'basic_monthly', plan_name: 'Basic', amount_paise: 20000, amount_label: '₹200', status: 'captured', status_label: 'Paid', refunded_label: null },
  ],
}
const CANCELLING = { ...PAID, status: 'cancelling', subscription: { ...PAID.subscription, cancel_at_cycle_end: true, renews_at: null, can_cancel: false } }
const FREE = {
  payments_enabled: false, support_email: 'billing@notcookedjobs.com',
  plan: { code: 'free', name: 'Free', price_paise: 0, price_label: 'Free', renewable: false, trial: false },
  status: 'free', subscription: null,
  usage: [
    meter('ai_actions', 'AI actions', 4, 30),
    meter('text_interviews', 'Typed interviews', 1, 1),
    { key: 'voice_interviews', label: 'Voice and video interviews', included: false, unlimited: false, used: 0, limit: 0, remaining: 0, credits: 0 },
    meter('job_search', 'Job searches', 1, 5),
    meter('pdf_export', 'PDF exports', 0, 2),
  ],
  voice_credits: { balance: 0 }, voice_pack: PACK, payments: [],
}

// The server, in miniature. `state.summary` is what the next GET returns; the posts record what the page sent.
async function mockApi(page, state) {
  // A first visit shows Nova's welcome tour, the boot screen and the cookie banner over the page; mark them as already seen.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nova.tour.dashboard-v3', 'done')
      localStorage.setItem('ncj_boot_completed_v1', '1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable: the overlays may show */ }
  })
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/settings/preferences', (route) => route.fulfill({ json: { default_provider: 'openai', notifications: { email: true, product: true } } }))
  await page.route('**/api/notifications', (route) => route.fulfill({ json: { items: [], unread: 0 } }))
  await page.route('**/api/billing/summary', (route) => {
    state.summaryGets = (state.summaryGets || 0) + 1
    if (state.summaryFails) return route.fulfill({ status: 500, json: { error: 'We could not load your billing details.' } })
    return route.fulfill({ json: state.summary })
  })
  await page.route('**/api/payments/subscription/cancel', (route) => {
    state.cancelPosts = [...(state.cancelPosts || []), route.request().postData()]
    if (state.cancelFails) return route.fulfill({ status: 502, json: { ok: false, error: 'We could not cancel the renewal just now. Nothing has changed. Please try again, or write to billing@notcookedjobs.com.', code: 'CANCEL_FAILED' } })
    state.summary = CANCELLING
    return route.fulfill({ json: { ok: true, already: false, cancel_at_cycle_end: true, ends_at: PAID.subscription.ends_at } })
  })
  await page.route('**/api/payments/checkout', (route) => {
    state.checkoutPosts = [...(state.checkoutPosts || []), route.request().postData()]
    return route.fulfill({ status: 503, json: { error: OPEN_SOON, code: 'PAYMENTS_NOT_CONFIGURED' } })
  })
}

async function shot(page, name) {
  if (!SHOT_DIR) return
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: true })
}

async function open(page, state) {
  await mockApi(page, state)
  await page.goto('/settings?tab=billing', { waitUntil: 'domcontentloaded', timeout: 120000 })
  await expect(page.getByTestId('billing-section')).toBeVisible({ timeout: 60000 })
}

// Does the Billing section stick out sideways? Only the section is judged: the page around it (the dashboard's Room wrapper uses
// -mx-6 inside a px-4 shell) is a few pixels wider than a 390px phone on EVERY Settings tab, which is not this section's doing, so
// that is recorded as a note on the test instead. A failure names the elements that stick out.
async function sideScroll(page) {
  return page.evaluate(() => {
    const w = window.innerWidth
    const root = document.querySelector('[data-testid="billing-section"]')
    const outside = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 }
    const inside = [...root.querySelectorAll('*')].filter(outside).map((el) => `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ''}.${String(el.className).slice(0, 50)} right=${Math.round(el.getBoundingClientRect().right)}`)
    return {
      ok: inside.length === 0 && root.scrollWidth <= root.clientWidth + 1,
      innerWidth: w, pageScrollWidth: document.documentElement.scrollWidth, sectionScrollWidth: root.scrollWidth, sectionClientWidth: root.clientWidth, inside: inside.slice(0, 8),
    }
  })
}
const noSideScroll = async (page) => {
  const r = await sideScroll(page)
  if (r.pageScrollWidth > r.innerWidth + 1) test.info().annotations.push({ type: 'note', description: `the page around the section is ${r.pageScrollWidth - r.innerWidth}px wider than the screen (existing dashboard wrapper, not the Billing section)` })
  return r.ok ? true : JSON.stringify(r)
}

for (const vp of [{ name: 'desktop', width: 1366, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
  test.describe(`Settings -> Billing, ${vp.name}`, () => {
    test.skip(!CAN_RUN, SKIP_WHY)
    test.use({ viewport: { width: vp.width, height: vp.height }, actionTimeout: 15000 })
    test.setTimeout(90000)
    const phone = vp.name === 'phone'

    test('a paid plan: plan, renewal date, meters, extra voice interviews, buy button and history', async ({ page }) => {
      const state = { summary: PAID }
      await open(page, state)

      await expect(page.getByTestId('plan-name')).toHaveText('Basic')
      await expect(page.getByTestId('plan-price')).toHaveText('₹200 a month')
      await expect(page.getByTestId('plan-status')).toHaveText('Active')
      await expect(page.getByTestId('plan-sentence')).toContainText(/^Renews on \d{1,2} \w+ \d{4}\.$/)
      await expect(page.getByRole('button', { name: 'Cancel renewal', exact: true })).toBeVisible()

      await expect(page.getByTestId('meter-ai_actions-value')).toHaveText('112 of 150 used')
      await expect(page.getByTestId('meter-text_interviews-value')).toHaveText('2 of 5 used')
      await expect(page.getByTestId('meter-voice_interviews-value')).toHaveText('1 of 1 used')
      await expect(page.getByTestId('meter-job_search-value')).toHaveText('Unlimited')
      const voiceBar = page.getByTestId('meter-voice_interviews').getByRole('progressbar')
      await expect(voiceBar).toHaveAttribute('aria-valuenow', '1')
      await expect(voiceBar).toHaveAttribute('aria-valuemax', '1')
      await expect(page.getByTestId('meter-voice_interviews')).toContainText('2 extra interviews in your account')
      await expect(page.getByTestId('usage-resets')).toContainText(/^Allowances start again on 1 \w+ \d{4} \(UTC\)\.$/)

      await expect(page.getByTestId('credit-balance')).toHaveText('2')
      await expect(page.getByRole('button', { name: 'Buy extra voice interview, ₹99', exact: true })).toBeEnabled()
      await expect(page.getByTestId('billing-credits')).toContainText('within 7 days')

      if (phone) {
        await expect(page.getByTestId('history-list')).toBeVisible()
        await expect(page.getByTestId('history-table')).toBeHidden()
        await expect(page.getByTestId('history-item')).toHaveCount(3)
      } else {
        await expect(page.getByTestId('history-table')).toBeVisible()
        await expect(page.getByTestId('history-list')).toBeHidden()
        await expect(page.getByTestId('history-row')).toHaveCount(3)
      }
      await expect(page.getByTestId('billing-history')).toContainText('pay_QrT7xK2mNp4Vw1')
      await expect(page.getByTestId('billing-history')).toContainText('Refunded (₹99)')
      await expect(page.getByTestId('billing-history')).toContainText('₹200')

      await shot(page, `billing-${vp.name}-paid`)
      expect(await noSideScroll(page), 'the page does not scroll sideways').toBe(true)
      if (phone) {
        for (const name of ['Cancel renewal', 'Buy extra voice interview, ₹99']) {
          const box = await page.getByRole('button', { name, exact: true }).boundingBox()
          expect(box.x).toBeGreaterThanOrEqual(0)
          expect(box.x + box.width, `${name} fits the screen`).toBeLessThanOrEqual(vp.width)
        }
      }
    })

    test('Cancel renewal asks first; "Keep my plan" sends nothing; confirming cancels the renewal only and the plan shows as ending', async ({ page }) => {
      const state = { summary: PAID }
      await open(page, state)

      await page.getByRole('button', { name: 'Cancel renewal', exact: true }).click()
      const confirm = page.getByTestId('cancel-confirm')
      await expect(confirm).toBeVisible()
      await expect(confirm).toContainText('You keep your plan until')
      await expect(confirm).toContainText('We will not charge you again after that')
      await shot(page, `billing-${vp.name}-cancel-confirm`)

      await page.getByTestId('cancel-confirm-no').click()
      await expect(confirm).toBeHidden()
      await expect(page.getByRole('button', { name: 'Cancel renewal', exact: true })).toBeVisible()
      expect(state.cancelPosts || [], 'nothing was sent').toEqual([])

      await page.getByRole('button', { name: 'Cancel renewal', exact: true }).click()
      await page.getByTestId('cancel-confirm-yes').click()
      await expect(page.getByTestId('plan-status')).toHaveText('Renewal cancelled')
      await expect(page.getByTestId('plan-sentence')).toContainText('Your Basic plan stays until')
      await expect(page.getByTestId('plan-sentence')).toContainText('Nothing is taken after that.')
      await expect(page.getByRole('button', { name: 'Cancel renewal', exact: true })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/pricing')
      expect(state.cancelPosts.length).toBe(1)
      expect(JSON.parse(state.cancelPosts[0])).toEqual({})
      await shot(page, `billing-${vp.name}-cancelled`)
    })

    test('if cancelling fails the person is told plainly and the plan is unchanged', async ({ page }) => {
      const state = { summary: PAID, cancelFails: true }
      await open(page, state)
      await page.getByRole('button', { name: 'Cancel renewal', exact: true }).click()
      await page.getByTestId('cancel-confirm-yes').click()
      await expect(page.getByTestId('cancel-error')).toContainText('Nothing has changed')
      await expect(page.getByTestId('plan-status')).toHaveText('Active')
      await expect(page.getByTestId('cancel-confirm')).toBeVisible()
    })

    test('the Free plan: no cancel button, voice not included, payments opening soon, no history yet', async ({ page }) => {
      const state = { summary: FREE }
      await open(page, state)
      await expect(page.getByTestId('plan-name')).toHaveText('Free')
      await expect(page.getByTestId('plan-status')).toHaveText('Free')
      await expect(page.getByRole('button', { name: 'Cancel renewal' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/pricing')
      await expect(page.getByTestId('meter-voice_interviews-value')).toHaveText('Not included')
      await expect(page.getByTestId('meter-voice_interviews').getByRole('progressbar')).toHaveCount(0)
      await expect(page.getByTestId('meter-text_interviews-value')).toHaveText('1 of 1 used')
      await expect(page.getByTestId('credit-balance')).toHaveText('0')
      await expect(page.getByTestId('buy-disabled')).toBeDisabled()
      await expect(page.getByTestId('billing-credits')).toContainText('billing@notcookedjobs.com')
      await expect(page.getByTestId('history-empty')).toBeVisible()
      await shot(page, `billing-${vp.name}-free`)
      expect(await noSideScroll(page)).toBe(true)
    })

    test('buying when the server says payments are not set up shows a calm note, not an error', async ({ page }) => {
      const state = { summary: PAID }
      await open(page, state)
      await page.getByRole('button', { name: 'Buy extra voice interview, ₹99', exact: true }).click()
      await expect(page.getByTestId('checkout-notice')).toHaveText(OPEN_SOON)
      await expect(page.getByTestId('checkout-error')).toHaveCount(0)
      expect(JSON.parse(state.checkoutPosts[0])).toEqual({ planCode: 'voice_pack_1' })
      await expect(page.getByRole('button', { name: 'Buy extra voice interview, ₹99', exact: true })).toBeEnabled()
      await shot(page, `billing-${vp.name}-payments-soon`)
    })

    test('if the details cannot be loaded there is a plain message and Try again works', async ({ page }) => {
      const state = { summary: PAID, summaryFails: true }
      await open(page, state)
      await expect(page.getByTestId('billing-error')).toContainText('We could not load your billing details')
      state.summaryFails = false
      await page.getByRole('button', { name: 'Try again' }).click()
      await expect(page.getByTestId('billing-plan')).toBeVisible()
    })
  })
}

test.describe('Settings -> Billing, navigation', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  test.use({ viewport: { width: 1366, height: 900 }, actionTimeout: 15000 })
  test.setTimeout(90000)

  test('Billing is one of the Settings tabs and opens from the tab list as well as from ?tab=billing', async ({ page }) => {
    const state = { summary: PAID }
    await mockApi(page, state)
    await page.goto('/settings', { waitUntil: 'domcontentloaded', timeout: 120000 })
    const tab = page.getByRole('button', { name: 'Billing', exact: true })
    await expect(tab).toBeVisible({ timeout: 60000 })
    await expect(page.getByTestId('billing-section')).toHaveCount(0)
    // The tab list is on the page as soon as the server sends it, a moment BEFORE React has attached its click handlers (slower
    // in `next dev`). A click in that gap does nothing, so click again until the section shows up.
    await expect(async () => {
      await tab.click()
      await expect(page.getByTestId('billing-plan')).toBeVisible({ timeout: 3000 })
    }).toPass({ timeout: 45000 })
  })
})
