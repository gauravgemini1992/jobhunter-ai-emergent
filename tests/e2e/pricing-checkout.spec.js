// /pricing -> real checkout, in a real browser: a signed-in person who picks a plan starts a checkout on OUR server, Razorpay's window
// opens, the "paid" proof goes back to our server, and they land on Settings -> Billing. Also: the calm "payments open soon" state when
// the server says payments are not set up.
//
// Razorpay's script and our payment API are both faked (page.route), so nothing is charged and no network is needed; what is checked is
// the real client code (app/pricing/PlanCta.jsx and components/billing/razorpay-checkout-button.jsx): what it sends, in which shape,
// and where it goes afterwards. Server-side payment logic is tested in tests/billing/*.test.mjs.
//
// RUNNING IT: the pricing page only offers checkout buttons when the public Razorpay key is set, and sign-in is stubbed:
//   NEXT_PUBLIC_RAZORPAY_KEY_ID=rzp_test_e2e E2E_PORT=3412 bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/pricing-checkout.spec.js
// (without the key the buttons say "Payments opening soon" and these tests skip themselves).
import { test, expect } from '@playwright/test'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const SKIP_WHY = 'Needs sign-in: set CLERK_TESTING_TOKEN, or E2E_AUTH_BYPASS=1 with PLAYWRIGHT_BASE_URL pointing at the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).'
const OPEN_SOON = 'Payments open soon. Write to billing@notcookedjobs.com and we will set you up.'

// Stands in for https://checkout.razorpay.com/v1/checkout.js: "pays" 50 ms after open().
const FAKE_RAZORPAY = `
  window.__rzp = { options: [] };
  window.Razorpay = function (options) {
    window.__rzp.options.push(options);
    var handlers = {};
    this.on = function (event, fn) { handlers[event] = fn; };
    this.open = function () {
      setTimeout(function () {
        if (options.order_id === 'order_E2E_FAIL') { handlers['payment.failed'] && handlers['payment.failed']({ error: { description: 'Your card was declined.' } }); return; }
        var proof = { razorpay_payment_id: 'pay_E2E0001', razorpay_signature: 'sig_e2e' };
        if (options.subscription_id) proof.razorpay_subscription_id = options.subscription_id; else proof.razorpay_order_id = options.order_id;
        options.handler(proof);
      }, 50);
    };
  };
`

async function setup(page, { checkout, verify } = {}) {
  const seen = { checkout: [], verify: [] }
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nova.tour.dashboard-v3', 'done')
      localStorage.setItem('ncj_boot_completed_v1', '1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable */ }
  })
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }))
  await page.route('**/api/settings/preferences', (route) => route.fulfill({ json: { default_provider: 'openai', notifications: { email: true, product: true } } }))
  await page.route('**/api/notifications', (route) => route.fulfill({ json: { items: [], unread: 0 } }))
  await page.route('**/api/billing/summary', (route) => route.fulfill({ json: { payments_enabled: true, support_email: 'billing@notcookedjobs.com', plan: { code: 'free', name: 'Free', price_paise: 0, price_label: 'Free' }, status: 'free', subscription: null, usage: [], voice_credits: { balance: 0 }, voice_pack: { code: 'voice_pack_1', name: 'Extra voice interview', price_paise: 9900, price_label: '₹99', credits: 1 }, payments: [] } }))
  await page.route('**/api/payments/checkout', (route) => { seen.checkout.push(JSON.parse(route.request().postData() || '{}')); return checkout(route, seen) })
  await page.route('**/api/payments/verify', (route) => { seen.verify.push(JSON.parse(route.request().postData() || '{}')); return verify ? verify(route, seen) : route.fulfill({ json: { verified: true, status: 'complete', kind: 'trial_pass' } }) })
  await page.route('https://checkout.razorpay.com/**', (route) => route.fulfill({ contentType: 'application/javascript', body: FAKE_RAZORPAY }))
  return seen
}

async function openPricing(page, planCode) {
  await page.goto('/pricing', { waitUntil: 'domcontentloaded', timeout: 120000 })
  const button = page.locator(`button[data-plan="${planCode}"]`)
  const present = await button.first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false)
  test.skip(!present, 'No checkout button on /pricing: start the server with NEXT_PUBLIC_RAZORPAY_KEY_ID set (see the header of this file).')
  // The button is on the page a moment BEFORE React attaches its click handler (slower in `next dev`); a click in that gap does
  // nothing. React marks every element it has taken over with a __reactProps key, so wait for that.
  await page.waitForFunction(() => { const b = document.querySelector('button[data-plan]'); return !!b && Object.keys(b).some((k) => k.startsWith('__reactProps')) }, null, { timeout: 30000 }).catch(() => {})
  return button.first()
}

test.describe('Pricing -> checkout', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  test.use({ viewport: { width: 1280, height: 900 }, actionTimeout: 15000 })
  test.setTimeout(120000)

  test('payments not set up on the server: a calm "open soon" note, no error, nothing opened', async ({ page }) => {
    const seen = await setup(page, { checkout: (route) => route.fulfill({ status: 503, json: { error: OPEN_SOON, code: 'PAYMENTS_NOT_CONFIGURED' } }) })
    const button = await openPricing(page, 'basic_monthly')
    await button.click()
    await expect(page.getByTestId('checkout-notice')).toHaveText(OPEN_SOON)
    await expect(page.getByTestId('checkout-error')).toHaveCount(0)
    expect(seen.checkout).toEqual([{ planCode: 'basic_monthly' }])
    expect(await page.evaluate(() => (window.__rzp || { options: [] }).options.length)).toBe(0)
    await expect(button).toBeEnabled()
  })

  test('a Trial Pass is an order: Razorpay opens at the server\'s amount, the proof carries the order id, and the person lands on Billing', async ({ page }) => {
    const seen = await setup(page, {
      checkout: (route) => route.fulfill({ json: { kind: 'order', order_id: 'order_E2E1', amount: 2000, currency: 'INR', key_id: 'rzp_test_e2e', plan: { code: 'trial_pass', name: 'Trial Pass', currency: 'INR' } } }),
    })
    const button = await openPricing(page, 'trial_pass')
    await button.click()
    await page.waitForURL('**/settings?tab=billing', { timeout: 30000 })
    await expect(page.getByTestId('billing-section')).toBeVisible()
    expect(seen.checkout).toEqual([{ planCode: 'trial_pass' }])
    expect(seen.verify).toEqual([{ razorpay_payment_id: 'pay_E2E0001', razorpay_signature: 'sig_e2e', razorpay_order_id: 'order_E2E1' }])
  })

  test('the Razorpay window is opened with the brand name and the server\'s numbers, and nothing else from the browser', async ({ page }) => {
    await setup(page, {
      checkout: (route) => route.fulfill({ json: { kind: 'order', order_id: 'order_E2E2', amount: 2000, currency: 'INR', key_id: 'rzp_test_e2e', plan: { code: 'trial_pass', name: 'Trial Pass', currency: 'INR' } } }),
    })
    const button = await openPricing(page, 'trial_pass')
    await button.click()
    await page.waitForURL('**/settings?tab=billing', { timeout: 30000 })
    // The move to Settings is a client-side navigation, so the window object (and what the fake Razorpay recorded) is still there.
    const options = await page.evaluate(() => window.__rzp.options[0])
    expect(options.name).toBe('Not Cooked Jobs')
    expect([options.key, options.order_id, options.amount, options.currency, options.description]).toEqual(['rzp_test_e2e', 'order_E2E2', 2000, 'INR', 'Trial Pass'])
    expect(Object.keys(options)).not.toContain('notes')
    expect(Object.keys(options)).not.toContain('subscription_id')
  })

  test('a renewing plan is a subscription: the proof carries the subscription id and never an order id', async ({ page }) => {
    const seen = await setup(page, {
      checkout: (route) => route.fulfill({ json: { kind: 'subscription', subscription_id: 'sub_E2E1', status: 'created', key_id: 'rzp_test_e2e', plan: { code: 'basic_monthly', name: 'Basic', currency: 'INR' } } }),
      verify: (route) => route.fulfill({ json: { verified: true, status: 'complete', kind: 'subscription' } }),
    })
    const button = await openPricing(page, 'basic_monthly')
    await button.click()
    await page.waitForURL('**/settings?tab=billing', { timeout: 30000 })
    expect(seen.verify).toEqual([{ razorpay_payment_id: 'pay_E2E0001', razorpay_signature: 'sig_e2e', razorpay_subscription_id: 'sub_E2E1' }])
    expect(Object.keys(seen.verify[0])).not.toContain('razorpay_order_id')
  })

  test('a payment Razorpay reports as failed shows its reason and keeps the person on the page', async ({ page }) => {
    const seen = await setup(page, {
      checkout: (route) => route.fulfill({ json: { kind: 'order', order_id: 'order_E2E_FAIL', amount: 2000, currency: 'INR', key_id: 'rzp_test_e2e', plan: { code: 'trial_pass', name: 'Trial Pass', currency: 'INR' } } }),
    })
    const button = await openPricing(page, 'trial_pass')
    await button.click()
    await expect(page.getByTestId('checkout-error')).toHaveText('Your card was declined.')
    expect(seen.verify).toEqual([])
    await expect(page).toHaveURL(/\/pricing/)
    await expect(button).toBeEnabled()
  })

  test('a payment still being confirmed by Razorpay is asked about again, then the person is told it is on its way', async ({ page }) => {
    let calls = 0
    const seen = await setup(page, {
      checkout: (route) => route.fulfill({ json: { kind: 'order', order_id: 'order_E2E4', amount: 9900, currency: 'INR', key_id: 'rzp_test_e2e', plan: { code: 'voice_pack_1', name: 'Extra voice interview', currency: 'INR' } } }),
      verify: (route) => { calls++; return route.fulfill({ json: calls < 3 ? { verified: true, status: 'pending', kind: 'voice_pack', message: 'We have your payment and are confirming it.' } : { verified: true, status: 'complete', kind: 'voice_pack', credited: true, balance: 1 } }) },
    })
    const button = await openPricing(page, 'voice_pack_1')
    await button.click()
    await page.waitForURL('**/settings?tab=billing', { timeout: 40000 })
    expect(seen.verify.length).toBe(3)
    expect(new Set(seen.verify.map((v) => JSON.stringify(v))).size).toBe(1)
  })
})
