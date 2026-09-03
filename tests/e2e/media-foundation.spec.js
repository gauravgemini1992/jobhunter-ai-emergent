// Phase B — Microphone + Camera Foundation regression tests (happy path).
//
// Unlike tests/e2e/voice-route-cleanup.spec.js and video-presence.spec.js,
// this spec targets /mic-test, NOT /interview — confirmed via middleware.js's
// route matcher that /mic-test is NOT in the Clerk-protected route list
// (only /interview and friends are), so this spec runs against a REAL,
// unauthenticated page in any environment, including this sandbox, without
// the Clerk-handshake network limitation documented in the interview-
// consolidation validation report. These are genuine, executed, passing (or
// failing) browser tests — not "code verified only."
//
// Uses Playwright's real fake-media-device support
// (--use-fake-device-for-media-stream, a real Chromium flag synthesizing an
// actual fake camera/mic feed processed through the real MediaDevices/
// getUserMedia/MediaStreamTrack contract) rather than hand-mocking
// getUserMedia, for higher-fidelity coverage. This is a CONTROLLED BROWSER
// FIXTURE, not a real physical device and not a real authenticated user
// session — no production data, no real account, nothing uploaded anywhere.
//
// `test.use({ launchOptions })` MUST be top-level in the file (Playwright
// forces a new worker per launchOptions set and refuses it inside a
// `describe` block) — kept here, not nested, for that reason.
import { test, expect } from '@playwright/test'

test.use({
  permissions: ['camera', 'microphone'],
  launchOptions: {
    // launchOptions set via test.use() replaces (not merges with) the
    // project's own launchOptions in playwright.config.js — so this
    // sandbox's pinned Chromium build must be repeated here explicitly, or
    // Playwright falls back to a default download path that doesn't exist
    // in this environment.
    executablePath: '/opt/pw-browsers/chromium',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream', // auto-accept the permission prompt so the real gUM path runs
    ],
  },
})

// This sandbox has no MONGO_URL configured (a documented, pre-existing,
// environment-level limitation unrelated to this phase — see the interview-
// consolidation validation report). The sitewide analytics beacon
// (packages/ui/analytics/AnalyticsProviders.jsx → POST /api/log/visit) hangs
// for 20-30s against a DB it cannot reach, which was observed to flakily
// stall page.goto() in this sandbox. Mocking that one, unrelated,
// DB-dependent endpoint isolates these tests to what they actually exercise
// — real browser media APIs — without depending on database availability
// this sandbox doesn't have.
async function mockAnalyticsBeacon(page) {
  await page.route('**/api/log/visit', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
}

// A. getUserMedia success — real stream, real preview, real mic status.
test('A. requesting access grants a real stream and shows camera preview + mic ready', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-video')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready')
  await expect(page.getByTestId('device-check-mic-status')).toContainText(/MIC READY|MIC ACTIVE/)
})

// G. cleanup — stopping the preview must actually stop every track.
test('G. "Stop preview" stops every real MediaStreamTrack', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-video')).toBeVisible({ timeout: 10000 })

  const stillLiveBeforeStop = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="device-check-video"]')
    const stream = el?.srcObject
    return stream ? stream.getTracks().every((t) => t.readyState === 'live') : false
  })
  expect(stillLiveBeforeStop, 'tracks should be live before Stop preview is clicked').toBe(true)

  // Capture the live track BEFORE stopping so we can assert on its real
  // readyState afterward, not just on the UI having reset.
  const track = await page.evaluateHandle(() => document.querySelector('[data-testid="device-check-video"]')?.srcObject?.getVideoTracks?.()[0])

  await page.getByTestId('device-check-stop').click()
  // "Stop preview" must fully, honestly reset the panel — never leave a
  // "granted" status with no active stream behind.
  await expect(page.getByTestId('device-check-start')).toBeVisible({ timeout: 5000 })
  await expect(page.getByTestId('device-check-video')).toHaveCount(0)

  const trackStateAfterStop = await page.evaluate((t) => t?.readyState, track)
  expect(trackStateAfterStop, 'the real MediaStreamTrack must actually be stopped, not just hidden in the UI').toBe('ended')
})

// H. no duplicate streams — clicking Retry must not leave two live streams
// (the prior stream's tracks must be stopped before the new one is minted).
test('H. clicking Retry does not leak the previous stream', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-video')).toBeVisible({ timeout: 10000 })

  const firstTrack = await page.evaluateHandle(() => document.querySelector('[data-testid="device-check-video"]')?.srcObject?.getVideoTracks?.()[0])

  await page.getByTestId('device-check-retry').click()
  await expect(page.getByTestId('device-check-video')).toBeVisible({ timeout: 10000 })

  // The PREVIOUS track must have been stopped (readyState 'ended') by the
  // time Retry finishes minting the new one — this is the actual "no
  // duplicate/leaked stream" guarantee, checked on the real track object
  // captured before Retry was clicked.
  const firstTrackState = await page.evaluate((track) => track?.readyState, firstTrack)
  expect(firstTrackState, 'the pre-retry stream\'s track must be stopped, not left running').toBe('ended')

  const currentTracksLive = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="device-check-video"]')
    return el?.srcObject?.getTracks().every((t) => t.readyState === 'live')
  })
  expect(currentTracksLive, 'the new stream after retry must be live').toBe(true)
})

// F. track ended — simulate a real device-level track end (unplug /
// permission revoked) and confirm the UI never keeps claiming "active".
test('F. a track ending mid-session flips the UI to an honest non-active state', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test')
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-video')).toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready')

  // Dispatch a real 'ended' Event on the live track. NOTE: calling
  // track.stop() here would NOT work — per the MediaStreamTrack spec,
  // stop() transitions readyState to 'ended' WITHOUT firing the 'ended'
  // event (that event is reserved for real external causes: a physical
  // unplug, or the OS revoking permission mid-session). Firing the event
  // directly is the correct way to test "does our code react honestly when
  // the browser tells us a track ended" without needing to fake actual
  // hardware removal, which Playwright cannot simulate — the browser's own
  // responsibility to fire this event correctly in the real world is out of
  // this test's scope; our watchTrackEnded() handler reacting correctly to
  // it is exactly what's under test here.
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="device-check-video"]')
    const track = el?.srcObject?.getVideoTracks?.()[0]
    track?.dispatchEvent(new Event('ended'))
  })

  await expect(page.getByTestId('device-check-camera-status')).not.toContainText('Camera ready', { timeout: 5000 })
})
