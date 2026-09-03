// Phase B — Microphone + Camera Foundation regression tests (denial path).
//
// Two real-browser attempts were tried and abandoned here, in order, before
// landing on this approach — recorded so a future engineer doesn't retread
// the same dead ends:
//   1. No fake-device flag + no grant: headless Chromium reports zero
//      camera/mic devices at all, so getUserMedia rejects NotFoundError
//      (the "missing device" path) before permission is ever considered —
//      it does not exercise denial.
//   2. `--use-fake-device-for-media-stream` (a device exists) with no
//      fake-ui flag: a real permission prompt is needed, headless Chromium
//      has nothing to show it to, and — confirmed directly in this sandbox
//      — the getUserMedia promise simply hangs forever rather than denying.
//      `--use-fake-ui-for-media-stream=deny` was also tried and did not
//      resolve the hang in this Chromium build.
//
// Per this phase's own testing guidance ("where sandbox limitations prevent
// real hardware access, use controlled browser media fixtures only for
// automated tests, and clearly distinguish them from real-device
// acceptance"), this spec instead uses `page.addInitScript` to make
// `navigator.mediaDevices.getUserMedia` reject with a REAL `DOMException`
// named `NotAllowedError` — the exact error shape a genuine denial produces
// — before the real, unmodified application code (hooks/useMediaController.js
// → packages/media/browser-media-controller.js → DeviceCheckPanel.jsx) runs
// against it. This is a CONTROLLED BROWSER FIXTURE for one native API call,
// not a mock of anything this codebase owns — it exercises our real error
// classification and UI code against the real error type, and is explicitly
// NOT a substitute for a real-device manual acceptance pass (see the Phase B
// final report's "Known limitations" section).
import { test, expect } from '@playwright/test'

test('B/I/J. denied camera+mic access shows the required guidance text, never a raw browser error', async ({ page }) => {
  await page.addInitScript(() => {
    const denial = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = denial
    } else {
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: denial, enumerateDevices: async () => [] } })
    }
  })
  // See the sibling spec's header: this sandbox's DB-dependent analytics
  // beacon hangs for 20-30s with no MONGO_URL configured, which can flakily
  // stall page.goto(). Mocked here for the same reason — unrelated to what
  // this test actually exercises.
  await page.route('**/api/log/visit', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
  await page.goto('/mic-test')
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('device-check-camera-status')).not.toContainText('Camera ready')
  await expect(page.getByTestId('device-check-mic-status')).not.toContainText(/MIC READY|MIC ACTIVE/)

  const bodyText = await page.locator('[data-testid="device-check-panel"]').innerText()
  // The required, product-specified copy (§6 of the directive) — proves the
  // UI maps the denial to plain language, not a DOMException dump.
  expect(bodyText).toMatch(/access is required/i)
  expect(bodyText).not.toMatch(/NotAllowedError|DOMException|\[object/i)
})
