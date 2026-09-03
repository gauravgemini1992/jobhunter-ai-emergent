// Phase C — Screen Sharing regression tests (real capture path).
//
// Targets /mic-test for the same reason tests/e2e/media-foundation.spec.js
// does — it is NOT in middleware.js's Clerk-protected route matcher, so
// these are genuine, executed, unauthenticated browser tests, not
// "code verified only."
//
// IMPORTANT, stated honestly per the Phase C directive's own testing
// guidance (§12): this sandbox has no real physical desktop/display for a
// human to pick a window from, so a genuine end-to-end "human picks a
// window in the OS-native screen-share picker" pass is NOT possible here —
// that is REAL DESKTOP ACCEPTANCE, and this file is not that.
//
// What this file DOES exercise is more than a hand-written mock, though:
// Chromium's `--auto-select-desktop-capture-source=<title>` flag (combined
// with `--use-fake-ui-for-media-stream`) makes the REAL
// navigator.mediaDevices.getDisplayMedia() implementation auto-select a
// real (headless-synthesized) capture source instead of showing its native
// picker UI — confirmed empirically in this sandbox to return a genuine
// live MediaStreamTrack (kind: 'video', a real 'screen:...' deviceId,
// readyState: 'live') through the REAL, unmodified getDisplayMedia
// contract. So the tests below marked CODE VERIFIED (REAL CAPTURE) exercise
// this app's actual production code (browser-media-controller.js's
// requestScreenShare → hooks/useMediaController.js → DeviceCheckPanel.jsx)
// against a real getDisplayMedia() resolution and a real MediaStreamTrack —
// they are not testing a hand-rolled fake. They just don't prove a human
// successfully operated the native picker UI, which no headless sandbox can.
//
// `test.use({ launchOptions })` MUST be top-level in the file — same
// Playwright constraint documented in media-foundation.spec.js.
import { test, expect } from '@playwright/test'

test.use({
  launchOptions: {
    executablePath: '/opt/pw-browsers/chromium',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      // Auto-selects a real (headless-synthesized) capture source instead
      // of requiring a human to click through Chromium's native picker —
      // see this file's header for what this does and does not prove.
      '--auto-select-desktop-capture-source=Entire screen',
    ],
  },
})

// Same, unrelated pre-existing sandbox limitation as media-foundation.spec.js
// (no MONGO_URL here → the analytics beacon hangs 20-30s) — mocked for the
// same reason, not because anything under test touches it.
async function mockAnalyticsBeacon(page) {
  await page.route('**/api/log/visit', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
}

// A/D. getDisplayMedia success — real stream, real track, UI reflects Active.
test('A/D. sharing the screen grants a real stream and flips the UI to Active — CODE VERIFIED (REAL CAPTURE)', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })
  await expect(page.getByTestId('device-check-screenshare-video')).toBeVisible()

  const trackIsReal = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="device-check-screenshare-video"]')
    const track = el?.srcObject?.getVideoTracks?.()[0]
    return !!track && track.readyState === 'live' && track.kind === 'video'
  })
  expect(trackIsReal, 'the screenshare preview must be bound to a real, live video track').toBe(true)
})

// J. cleanup via our own "Stop sharing" control.
test('J. "Stop sharing" stops the real screen track and resets the UI — CODE VERIFIED (REAL CAPTURE)', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })

  const track = await page.evaluateHandle(() => document.querySelector('[data-testid="device-check-screenshare-video"]')?.srcObject?.getVideoTracks?.()[0])

  await page.getByTestId('device-check-screenshare-stop').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('⚠ Stopped', { timeout: 5000 })
  await expect(page.getByTestId('device-check-screenshare-video')).toHaveCount(0)

  const trackState = await page.evaluate((t) => t?.readyState, track)
  expect(trackState, 'the real MediaStreamTrack must actually be stopped, not just hidden in the UI').toBe('ended')

  // Our OWN stop must NEVER be reported as an integrity event — it is a
  // deliberate, expected action, not something to flag (§10 of the
  // directive: only unexpected/browser-native stops are integrity-relevant).
  const integrityAttr = await page.getByTestId('device-check-screenshare-integrity-event').getAttribute('data-event')
  expect(integrityAttr, 'stopping via our own control must not emit an integrity event').toBe('')
})

// H/I. restart after stop — no stale tracks, no duplicate/leaked streams.
test('H/I. Stop then Share again mints a fresh stream without leaking the old one — CODE VERIFIED (REAL CAPTURE)', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })
  const firstTrack = await page.evaluateHandle(() => document.querySelector('[data-testid="device-check-screenshare-video"]')?.srcObject?.getVideoTracks?.()[0])

  await page.getByTestId('device-check-screenshare-stop').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('⚠ Stopped', { timeout: 5000 })

  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })

  const firstTrackState = await page.evaluate((t) => t?.readyState, firstTrack)
  expect(firstTrackState, 'the pre-restart stream\'s track must be stopped, not left running').toBe('ended')

  const newTrackLive = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="device-check-screenshare-video"]')
    return el?.srcObject?.getVideoTracks?.()[0]?.readyState === 'live'
  })
  expect(newTrackLive, 'the new share after restart must be live').toBe(true)
})

// E/F/G. the browser's native "Stop sharing" control (or the shared source
// disappearing) ends the track externally — UI must go honestly to Stopped,
// AND a SCREEN_SHARE_STOPPED integrity event must be emitted (never on our
// own deliberate stop — see the J test above).
//
// As documented in media-foundation.spec.js: calling track.stop() would NOT
// fire the 'ended' EVENT (only .stop() changes readyState) — dispatching a
// real 'ended' Event directly on the track is the correct way to exercise
// "does our code react honestly when the browser tells us a track ended"
// without needing actual hardware/OS-level teardown.
test('E/F/G. the track ending externally (browser-native stop) flips the UI to Stopped and emits a SCREEN_SHARE_STOPPED integrity event — CODE VERIFIED (REAL CAPTURE)', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })

  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="device-check-screenshare-video"]')
    const track = el?.srcObject?.getVideoTracks?.()[0]
    track?.dispatchEvent(new Event('ended'))
  })

  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('⚠ Stopped', { timeout: 5000 })
  await expect(page.getByTestId('device-check-screenshare-video')).toHaveCount(0)

  const integrityAttr = await page.getByTestId('device-check-screenshare-integrity-event').getAttribute('data-event')
  expect(integrityAttr, 'an external track end must produce a SCREEN_SHARE_STOPPED integrity event').not.toBe('')
  const event = JSON.parse(integrityAttr)
  expect(event.type).toBe('SCREEN_SHARE_STOPPED')
  expect(event.source).toBe('browser_media')
  expect(event.reason).toBe('browser_native_stop')
  expect(typeof event.occurred_at).toBe('string')
  // §10: never a judgment of intent.
  expect(JSON.stringify(event).toLowerCase()).not.toMatch(/cheat/)
})

// K. browser API unavailable (older browser / unsupported context).
test('K. when getDisplayMedia does not exist, the UI says screen sharing isn\'t supported, never a raw error', async ({ page }) => {
  await page.addInitScript(() => {
    // `getDisplayMedia` lives on MediaDevices.prototype, not as an own
    // property of `navigator.mediaDevices` — `delete` on the instance is a
    // silent no-op there. Assigning `undefined` shadows the prototype
    // method with an own property, which is what actually makes
    // `!!navigator.mediaDevices.getDisplayMedia` (this app's real
    // hasDisplayMedia() check) evaluate to false, genuinely exercising the
    // "unsupported browser" code path rather than skipping it unnoticed.
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getDisplayMedia = undefined
    }
  })
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await expect(page.getByTestId('device-check-screenshare-panel')).toBeVisible()
  await expect(page.getByTestId('device-check-screenshare-start')).toBeDisabled()
  const bodyText = await page.getByTestId('device-check-screenshare-panel').innerText()
  expect(bodyText).toMatch(/does not support screen sharing/i)
  expect(bodyText).not.toMatch(/undefined is not a function|TypeError|\[object/i)
})
