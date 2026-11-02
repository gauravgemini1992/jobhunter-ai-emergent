// The /interview start screen when the server refuses to start an interview because an allowance is used up (HTTP 402): the page
// must show the plain-words notice with the extra video interview offer and a link to the plans, never a raw "Failed" toast.
//
// The server is mocked with page.route (POST /api/interview/start), so this checks the real client code only:
// app/(dashboard)/interview/page.jsx -> lib/billing/limit-error.js -> components/billing/LimitReachedNotice.jsx.
// The 402 body itself is built and tested without a browser in tests/billing/interview-gate.test.mjs and
// tests/billing/limit-notice.test.mjs.
//
// RUNNING IT: /interview is behind Clerk sign-in, which this sandbox cannot complete. Run it against the stubbed-auth copy of the app:
//   E2E_PORT=3412 bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/interview-limit-notice.spec.js     (npm run test:e2e:interview-limit-notice)
// It skips itself when there is no sign-in, like the other dashboard specs.
import { test, expect } from '@playwright/test'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const SKIP_WHY = 'Needs sign-in: set CLERK_TESTING_TOKEN, or E2E_AUTH_BYPASS=1 with PLAYWRIGHT_BASE_URL pointing at the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).'

const FIRST_OF_NEXT_MONTH = (() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString() })()
const PACK = { code: 'voice_pack_1', name: 'Extra video interview', price_paise: 9900, price_label: '₹99', credits: 1 }

const VOICE_NOT_INCLUDED = {
  error: 'Video interviews are not part of your plan. You can add one interview for ₹99, or see the plans.', code: 'VOICE_NOT_INCLUDED', status: 402, limit_reached: true,
  feature: 'voice_interviews', mode: 'video', plan: 'free', limit: 0, used: 0, remaining: 0, resets_at: null, credits: 0,
  can_buy_voice_pack: true, voice_pack: PACK, upgrade_url: '/pricing', correlation_id: 'corr_test',
}
const TEXT_USED_UP = {
  error: 'You have used your typed interview for this month.', code: 'QUOTA_EXCEEDED', status: 402, limit_reached: true,
  feature: 'text_interviews', mode: 'text', plan: 'free', limit: 1, used: 1, remaining: 0, resets_at: FIRST_OF_NEXT_MONTH, credits: 0,
  can_buy_voice_pack: false, upgrade_url: '/pricing', correlation_id: 'corr_test',
}

async function prepare(page, body, status = 402) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nova.tour.dashboard-v3', 'done')
      localStorage.setItem('ncj_boot_completed_v1', '1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable: nothing to prepare */ }
  })
  const calls = []
  await page.route('**/api/interview/start', (route) => { calls.push(route.request().postDataJSON()); return route.fulfill({ status, json: body }) })
  return calls
}

test.describe('interview start refused because an allowance is used up', () => {
  test.skip(!CAN_RUN, SKIP_WHY)

  test('video on a plan without video interviews: the notice offers the Rs 99 interview and the plans, and no error toast', async ({ page }) => {
    const calls = await prepare(page, VOICE_NOT_INCLUDED)
    await page.goto('/interview')
    await page.getByRole('button', { name: 'Interview mode: Video' }).click()
    await page.getByRole('button', { name: /start video interview/i }).click()

    const notice = page.getByTestId('limit-reached-notice')
    await expect(notice).toBeVisible({ timeout: 15000 })
    await expect(notice).toHaveAttribute('data-code', 'VOICE_NOT_INCLUDED')
    await expect(notice).toContainText('Video interviews are not part of your plan')
    await expect(notice.getByRole('button', { name: /buy extra video interview/i })).toContainText('₹99')
    await expect(notice.getByRole('link', { name: /see plans/i })).toHaveAttribute('href', '/pricing')
    expect(calls).toHaveLength(1)
    expect(calls[0].mode).toBe('video')
    // The old behaviour was a red toast saying "Failed" (or the server sentence). Neither may appear.
    await expect(page.getByText(/^Failed$/)).toHaveCount(0)
    // The page is still the setup screen: nothing started.
    await expect(page.getByRole('button', { name: /start video interview/i })).toBeEnabled()
  })

  test('a typed interview used up: says so, gives the date the allowance starts again, no video interview offer; "Not now" closes it', async ({ page }) => {
    await prepare(page, TEXT_USED_UP)
    await page.goto('/interview')
    await page.getByRole('button', { name: 'Interview mode: Text' }).click()
    await page.getByRole('button', { name: /start text interview/i }).click()

    const notice = page.getByTestId('limit-reached-notice')
    await expect(notice).toBeVisible({ timeout: 15000 })
    await expect(notice).toHaveAttribute('data-code', 'QUOTA_EXCEEDED')
    await expect(notice).toContainText('You have used your typed interviews for this month')
    await expect(notice).toContainText('Your allowance starts again on')
    await expect(page.getByTestId('limit-usage')).toContainText('1 of 1 used this month')
    await expect(notice.getByRole('button', { name: /buy extra video interview/i })).toHaveCount(0)
    await notice.getByRole('button', { name: /not now/i }).click()
    await expect(notice).toHaveCount(0)
  })

  test('any other failure is still an ordinary error toast, not the notice', async ({ page }) => {
    await prepare(page, { error: 'Upload a resume first' }, 400)
    await page.goto('/interview')
    await page.getByRole('button', { name: 'Interview mode: Text' }).click()
    await page.getByRole('button', { name: /start text interview/i }).click()
    await expect(page.getByText('Upload a resume first')).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('limit-reached-notice')).toHaveCount(0)
  })
})
