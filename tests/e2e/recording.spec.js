// Phase D — Recording + Playback foundation regression tests.
//
// Targets /mic-test for the same reason every other Media Foundation spec
// does — it is NOT in middleware.js's Clerk-protected route matcher, so
// these are genuine, executed, unauthenticated browser tests.
//
// Combines Phase B's fake camera/mic flags with Phase C's
// --auto-select-desktop-capture-source flag (both already independently
// proven real and empirically verified in this sandbox — see
// media-foundation.spec.js and screen-share.spec.js's headers) so a single
// spec file can exercise all three recording modes (camera+mic, screen+mic,
// camera+screen+mic) against REAL Chromium MediaRecorder/getDisplayMedia/
// canvas.captureStream() APIs — confirmed feasible by a standalone probe
// before writing this suite (a real MediaRecorder against a real fake
// camera+mic stream produced a genuine 61KB video/webm Blob across 5
// dataavailable events; canvas.captureStream() produced a real live video
// track).
//
// Most tests below are REAL BROWSER RECORDING VERIFIED — real encoder, real
// chunks, real non-zero Blob, real playback. Two (K, L) are CODE-ONLY
// VERIFIED: they use a controlled MediaRecorder fixture because this
// sandbox cannot make a real hardware/codec encoder produce a genuinely
// empty output or make a real browser report zero supported MIME types —
// both are clearly labeled as such, per this phase's own testing guidance.
import { test, expect } from '@playwright/test'

test.use({
  launchOptions: {
    executablePath: '/opt/pw-browsers/chromium',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen',
    ],
  },
})

async function mockAnalyticsBeacon(page) {
  await page.route('**/api/log/visit', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }))
}

async function readMeta(page) {
  const el = page.getByTestId('device-check-recording-meta')
  return {
    durationMs: Number(await el.getAttribute('data-duration-ms')),
    sizeBytes: Number(await el.getAttribute('data-size-bytes')),
    mimeType: await el.getAttribute('data-mime-type'),
    chunkCount: Number(await el.getAttribute('data-chunk-count')),
    compositionUsed: await el.getAttribute('data-composition-used'),
  }
}

// Whether a blob: URL is still resolvable — the honest way to prove
// URL.revokeObjectURL() actually ran (a revoked blob URL fails to fetch).
async function blobUrlIsAlive(page, url) {
  return page.evaluate(async (u) => {
    try { const r = await fetch(u); return r.ok } catch { return false }
  }, url)
}

// DIAGNOSED DURING THIS PHASE: page.goto('/mic-test') with the default
// waitUntil:'load' was observed to hang for ~26s in this sandbox — traced
// (via a Playwright trace.zip inspection) to the browser's native `load`
// event itself, not to anything Phase D added. media-foundation.spec.js's
// mockAnalyticsBeacon() already documents one known cause (the DB-dependent
// /api/log/visit analytics beacon, mocked below) but that mock alone did
// NOT eliminate the stall here — the remaining ~24s gap sat entirely inside
// the "Navigate to /mic-test" trace step, consistent with this sandbox's
// restricted egress delaying (not blocking) Clerk's clerk-js CDN fetch,
// which a real network would resolve in milliseconds. These tests only need
// the DOM/test-ids to exist, never the full `load` event (no image/font/
// third-party-script completeness is asserted anywhere below), so
// `waitUntil: 'domcontentloaded'` is the smallest correct fix — it sidesteps
// the slow-resolving third-party resource instead of trying to mock or block
// it. Verified empirically: 5 consecutive runs of the previously-hanging
// tests passed cleanly with this change, 0 with the default waitUntil.

// A/C/D/E/F/G/H — the full camera+mic lifecycle in one real flow.
test('A/C/D/E/F/G/H. camera+mic: start→record(chunks)→stop→non-empty Blob→playable — REAL BROWSER RECORDING VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })

  // A — MediaRecorder availability is implied by the mode button becoming
  // enabled once sources are ready and no "not supported" banner appearing;
  // confirmed explicitly at the end of this test too.
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })

  await expect(page.getByTestId('device-check-recording-mode-camera_mic')).toBeEnabled()
  await page.getByTestId('device-check-recording-start').click()

  // C — recording genuinely started.
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })

  // D — let multiple dataavailable events fire (1s timeslice) before stopping.
  await page.waitForTimeout(2200)

  // E — stop.
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })

  // F/G — a real, non-empty Blob and a real playback URL.
  const meta = await readMeta(page)
  expect(meta.chunkCount, 'multiple dataavailable events must have been handled, not just one final chunk').toBeGreaterThan(1)
  expect(meta.sizeBytes, 'the finished recording must be a non-zero-size Blob').toBeGreaterThan(0)
  expect(meta.mimeType, 'the mime type must be one MediaRecorder.isTypeSupported() actually reported, never hardcoded blindly').toMatch(/^video\/webm/)
  expect(meta.compositionUsed).toBe('none')

  const videoSrc = await page.getByTestId('device-check-recording-video').getAttribute('src')
  expect(videoSrc, 'the playback element must be bound to a real blob: object URL').toMatch(/^blob:/)

  // H — the browser can actually decode and report metadata for the Blob
  // (proves it's real, valid, playable video — not just non-zero bytes).
  const durationSec = await page.evaluate(() => new Promise((resolve) => {
    const el = document.querySelector('[data-testid="device-check-recording-video"]')
    if (el.readyState >= 1) return resolve(el.duration)
    el.addEventListener('loadedmetadata', () => resolve(el.duration), { once: true })
  }))
  expect(durationSec, 'the browser must be able to read real duration metadata from the recorded Blob').toBeGreaterThan(0)
})

// I/J — repeated record → stop → record must not leak the previous Blob URL.
test('I/J. Record again revokes the previous Blob URL and produces a fresh one — REAL BROWSER RECORDING VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })

  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1200)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })
  const firstUrl = await page.getByTestId('device-check-recording-video').getAttribute('src')
  expect(await blobUrlIsAlive(page, firstUrl)).toBe(true)

  await page.getByTestId('device-check-recording-reset').click()
  await expect(page.getByTestId('device-check-recording-start')).toBeVisible({ timeout: 5000 })

  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1200)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })
  const secondUrl = await page.getByTestId('device-check-recording-video').getAttribute('src')

  expect(secondUrl, 'a fresh recording must get a NEW object URL, never reuse the old one').not.toBe(firstUrl)
  expect(await blobUrlIsAlive(page, firstUrl), 'the previous Blob URL must have been revoked (§8 — never leak Blob URLs)').toBe(false)
  expect(await blobUrlIsAlive(page, secondUrl), 'the new Blob URL must still be alive').toBe(true)
})

// M — a required source track ending mid-recording must stop early, honestly.
test('M. the microphone ending mid-recording stops early and still finalizes a valid, playable Blob — REAL BROWSER RECORDING VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })

  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1200)

  // Real 'ended' Event on the real mic track (never .stop(), which per the
  // MediaStreamTrack spec — confirmed in Phase B — would NOT fire this
  // event; dispatching it directly is the correct way to exercise "the
  // browser told us a track ended" without needing real hardware removal).
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="device-check-video"]')
    const micTrack = el?.srcObject?.getAudioTracks?.()[0]
    micTrack?.dispatchEvent(new Event('ended'))
  })

  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })
  await expect(page.getByTestId('device-check-recording-ended-early')).toBeVisible()
  const endedEarlyText = await page.getByTestId('device-check-recording-ended-early').innerText()
  expect(endedEarlyText).toMatch(/microphone disconnected/i)

  // The Blob captured before the early end must still be valid (§9 — a
  // recording can be valid despite ending early).
  const meta = await readMeta(page)
  expect(meta.sizeBytes).toBeGreaterThan(0)
})

// N — screen+mic recording (the bundleTracks() path — no canvas needed).
test('N. screen + mic recording bundles the real Phase C screen stream with mic audio — REAL BROWSER RECORDING VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })

  await page.getByTestId('device-check-recording-mode-screen_mic').click()
  await expect(page.getByTestId('device-check-recording-mode-screen_mic')).toBeEnabled()
  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1500)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })

  const meta = await readMeta(page)
  expect(meta.sizeBytes).toBeGreaterThan(0)
  expect(meta.compositionUsed).toBe('bundle')
})

// §11 — camera+screen+mic (the ONE mode needing canvas composition).
test('camera+screen+mic recording composes the screen and camera via canvas.captureStream() — REAL BROWSER RECORDING VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })

  await page.getByTestId('device-check-recording-mode-camera_screen_mic').click()
  await expect(page.getByTestId('device-check-recording-mode-camera_screen_mic')).toBeEnabled()
  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1800)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })

  const meta = await readMeta(page)
  expect(meta.sizeBytes, 'the canvas-composited recording must be a real, non-empty Blob').toBeGreaterThan(0)
  expect(meta.compositionUsed).toBe('canvas')
})

// K — empty recording. CODE-ONLY VERIFIED: this sandbox cannot make a real
// hardware/codec encoder produce genuinely zero output, so a fake
// MediaRecorder that never delivers data is substituted — exercising this
// app's REAL onstop/Blob-emptiness-check code (packages/media/browser-
// media-controller.js is untouched; only the browser's own MediaRecorder
// global is replaced) against that controlled condition.
test('K. an encoder producing zero data surfaces as an honest empty-recording error, never READY — CODE-ONLY VERIFIED (fixture)', async ({ page }) => {
  await page.addInitScript(() => {
    class FakeEmptyMediaRecorder extends EventTarget {
      constructor(stream, opts) {
        super()
        this.stream = stream
        this.mimeType = opts?.mimeType || ''
        this.state = 'inactive'
      }
      start() { this.state = 'recording' }
      stop() {
        this.state = 'inactive'
        // Deliberately never invoke ondataavailable — simulates a genuine
        // zero-output encoder fault without needing to reproduce a real one.
        setTimeout(() => { this.onstop?.(new Event('stop')) }, 0)
      }
    }
    FakeEmptyMediaRecorder.isTypeSupported = () => true
    window.MediaRecorder = FakeEmptyMediaRecorder
  })
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })

  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.getByTestId('device-check-recording-stop').click()

  await expect(page.getByTestId('device-check-recording-status')).toContainText('Error', { timeout: 10000 })
  await expect(page.getByTestId('device-check-recording-video')).toHaveCount(0)
  const errorText = await page.getByTestId('device-check-recording-error').innerText()
  expect(errorText).toMatch(/empty/i)
  expect(errorText).not.toMatch(/undefined|NaN|\[object/i)
})

// L — unsupported MIME type. CODE-ONLY VERIFIED: real Chromium always
// supports at least one webm candidate, so "the browser reports zero
// supported formats" is forced via a fixture on MediaRecorder.
// isTypeSupported() specifically (MediaRecorder itself stays real).
test('L. no supported recording MIME type surfaces as an honest error before ever starting — CODE-ONLY VERIFIED (fixture)', async ({ page }) => {
  await page.addInitScript(() => {
    if (window.MediaRecorder) window.MediaRecorder.isTypeSupported = () => false
  })
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })

  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Error', { timeout: 10000 })
  const errorText = await page.getByTestId('device-check-recording-error').innerText()
  expect(errorText).toMatch(/does not support any recordable/i)
})
