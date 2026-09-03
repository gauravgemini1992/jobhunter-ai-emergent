// Phase C — Screen Sharing regression test (denied/cancelled path).
//
// getDisplayMedia() genuinely does NOT distinguish "the user clicked
// Block/Deny" from "the user closed the native picker without choosing
// anything" — per the Screen Capture spec, BOTH reject with the exact same
// `NotAllowedError`. There is no way, in any browser, to tell these apart
// from the rejection alone (see browser-media-controller.js's
// classifyScreenShareError doc comment). So Phase C's directive items B
// ("permission denied") and C ("user cancels picker") are, at the API
// level, the SAME test — this file covers both with one fixture and one
// assertion, rather than pretending to fabricate a distinction the browser
// itself doesn't make.
//
// This uses the exact same `page.addInitScript` "controlled browser
// fixture" technique as tests/e2e/media-foundation-denied.spec.js, for the
// same reason: headless Chromium in this sandbox has no native picker UI to
// decline, so the only way to exercise the real NotAllowedError code path
// is to make the real API reject with the real exception shape. CODE
// VERIFIED, not REAL DESKTOP ACCEPTANCE — see screen-share.spec.js's header
// for what this sandbox can and cannot prove about the native picker.
import { test, expect } from '@playwright/test'

test('B/C. denied or cancelled screen-share access shows the required guidance text, never a raw browser error', async ({ page }) => {
  await page.addInitScript(() => {
    const denial = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getDisplayMedia = denial
    }
  })
  await page.route('**/api/log/visit', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.goto('/mic-test')
  await page.getByTestId('device-check-screenshare-start').click()

  const guidance = page.getByTestId('device-check-screenshare-guidance')
  await expect(guidance).toBeVisible({ timeout: 10000 })
  const text = await guidance.innerText()
  expect(text).toMatch(/cancelled/i)
  // Must never claim to know it was a deliberate "denial" specifically —
  // that would be a distinction the browser never actually gave us.
  expect(text.toLowerCase()).not.toMatch(/denied|blocked/)
  expect(text).not.toMatch(/NotAllowedError|DOMException|\[object/i)

  await expect(page.getByTestId('device-check-screenshare-status')).not.toContainText('Active')
})
