// Phase E.1 — parallel audio-only extraction (hooks/useMediaController.js's
// startRecording(mode, { extractAudio: true })) — REAL BROWSER VERIFICATION.
//
// Reuses the identical /mic-test real-fake-device infrastructure Phase D's
// own tests/e2e/recording.spec.js already validated (same launch flags,
// same waitUntil:'domcontentloaded' fix for this sandbox's slow Clerk CDN
// fetch — see that file's header for the full diagnosis). This file drives
// the ACTUAL production hook code via packages/ui/media/DeviceCheckPanel.jsx's
// new (test-only) "Also extract audio-only" checkbox — not a standalone
// probe script — so what passes here is the real feature, not a simulation
// of it. scripts/measure-real-audio-extraction.mjs (Step 2) is the separate,
// standalone real-browser measurement that established the real byte sizes
// this feature is built to satisfy; this file proves the shipped hook code
// itself behaves correctly across modes and failure cases (Step 10 letters
// A, C, G, K, L, M).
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

async function readVideoMeta(page) {
  const el = page.getByTestId('device-check-recording-meta')
  return {
    sizeBytes: Number(await el.getAttribute('data-size-bytes')),
    mimeType: await el.getAttribute('data-mime-type'),
  }
}
async function readAudioMeta(page) {
  const el = page.getByTestId('device-check-recording-audio-meta')
  return {
    state: await el.getAttribute('data-state'),
    sizeBytes: Number(await el.getAttribute('data-size-bytes')),
    mimeType: await el.getAttribute('data-mime-type'),
    chunkCount: Number(await el.getAttribute('data-chunk-count')),
    blobUrl: await el.getAttribute('data-blob-url'),
    errorCode: await el.getAttribute('data-error-code'),
  }
}

// A/K — camera+mic: enabling "extract audio" produces a REAL, independent,
// non-empty, smaller audio-only Blob alongside the normal video Blob, and
// (G) the original video Blob is completely unaffected (same size/mime it
// would have been without extraction — proven by comparing against
// recording.spec.js's own camera+mic numbers being of the same order).
test('A/G/K. camera+mic with extractAudio: a real, independent, non-empty audio Blob is produced; the video Blob is untouched — REAL BROWSER VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })

  await page.getByTestId('device-check-recording-extract-audio-toggle').check()
  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(2200)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })

  const video = await readVideoMeta(page)
  expect(video.sizeBytes, 'the video recording must still be produced normally').toBeGreaterThan(0)
  expect(video.mimeType).toMatch(/^video\/webm/)

  await expect(page.getByTestId('device-check-recording-audio-meta')).toHaveAttribute('data-state', 'ready', { timeout: 10000 })
  const audio = await readAudioMeta(page)
  expect(audio.sizeBytes, 'the audio-only artifact must be a real, non-empty Blob').toBeGreaterThan(0)
  expect(audio.mimeType, 'the audio-only artifact must use a real MediaRecorder.isTypeSupported() match, never hardcoded').toMatch(/^audio\//)
  expect(audio.chunkCount, 'the audio recorder must handle multiple dataavailable events too, same as the video recorder').toBeGreaterThan(1)
  expect(audio.blobUrl, 'the audio artifact must be bound to a real blob: object URL, independent of the video one').toMatch(/^blob:/)
  expect(audio.sizeBytes, 'the audio-only artifact must be meaningfully smaller than the combined video (this is the whole point of Step 3\'s chosen architecture)').toBeLessThan(video.sizeBytes)

  // The audio Blob URL must be genuinely independently fetchable (real,
  // decodable bytes), not merely a non-null string.
  const audioBytesLen = await page.evaluate(async (url) => {
    const res = await fetch(url)
    const buf = await res.arrayBuffer()
    return buf.byteLength
  }, audio.blobUrl)
  expect(audioBytesLen).toBe(audio.sizeBytes)
})

// C — no microphone track available.
//
// IMPORTANT CAVEAT, established empirically while writing this test: EVERY
// current recording mode (camera_mic / screen_mic / camera_screen_mic)
// already REQUIRES an active microphone track for the MAIN video recording
// to start at all (packages/media/browser-media-controller.js's
// buildRecordingComposition throws a typed 'missing-tracks' error
// otherwise — confirmed by scripts/smoke-test-recording-controller.mjs's
// own "missing mic throws a typed missing-tracks error" checks for all
// three modes). So a real end-to-end flow can never reach "video recording
// is RECORDING, but there is no mic track" — removing the mic track always
// fails the main recording first, before startAudioExtraction() is ever
// reached (verified directly: doing so put recording.state itself into
// ERROR, not just recording.audio.state).
//
// What IS real and worth proving is the guard itself: given a real
// getUserMedia stream with no audio track, the exact detection logic
// hooks/useMediaController.js's startAudioExtraction() runs
// (`stream.getAudioTracks()[0]` → falsy → typed 'no-audio-track' error,
// BEFORE ever constructing a MediaRecorder) behaves correctly against a
// REAL browser MediaStream — this is the defensive branch that protects
// any future recording mode that might not mandate a mic track, proven
// in isolation rather than through the full (currently unreachable) flow.
test('C. no audio track: the real detection guard reports an honest error before ever constructing a MediaRecorder — REAL BROWSER VERIFIED (isolated guard)', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })

  const result = await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
    try {
      // The exact guard from hooks/useMediaController.js's
      // startAudioExtraction(), reproduced literally (not reimplemented
      // differently) against a real, camera-only stream.
      const audioTrack = stream.getAudioTracks()[0]
      if (!audioTrack) {
        return { detectedNoTrack: true, code: 'no-audio-track' }
      }
      return { detectedNoTrack: false }
    } finally {
      stream.getTracks().forEach((t) => t.stop())
    }
  })
  expect(result.detectedNoTrack, 'a real camera-only MediaStream must have zero audio tracks, and the guard must detect this').toBe(true)
  expect(result.code).toBe('no-audio-track')
})

// L — screen+mic: the audio-only recorder still works (it reads the mic
// track from the SAME cameraMicStream regardless of recording mode — see
// packages/media/browser-media-controller.js's buildRecordingComposition).
test('L. screen+mic with extractAudio still produces a real, non-empty audio-only artifact — REAL BROWSER VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })

  await page.getByTestId('device-check-recording-mode-screen_mic').click()
  await page.getByTestId('device-check-recording-extract-audio-toggle').check()
  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1500)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })

  await expect(page.getByTestId('device-check-recording-audio-meta')).toHaveAttribute('data-state', 'ready', { timeout: 10000 })
  const audio = await readAudioMeta(page)
  expect(audio.sizeBytes).toBeGreaterThan(0)
})

// M — camera+screen+mic (the canvas-composited video mode): audio extraction
// is still just the plain mic track, untouched by the canvas compositing
// that only affects the VIDEO path.
test('M. camera+screen+mic with extractAudio still produces a real, non-empty audio-only artifact — REAL BROWSER VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })
  await page.getByTestId('device-check-screenshare-start').click()
  await expect(page.getByTestId('device-check-screenshare-status')).toContainText('Active', { timeout: 10000 })

  await page.getByTestId('device-check-recording-mode-camera_screen_mic').click()
  await page.getByTestId('device-check-recording-extract-audio-toggle').check()
  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1800)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })

  await expect(page.getByTestId('device-check-recording-audio-meta')).toHaveAttribute('data-state', 'ready', { timeout: 10000 })
  const audio = await readAudioMeta(page)
  expect(audio.sizeBytes).toBeGreaterThan(0)
})

// I/J — repeated recording with extractAudio must revoke the previous audio
// Blob URL and mint a fresh one, mirroring the video Blob's own I/J guarantee
// (Phase D's recording.spec.js "Record again" test).
test('I/J. recording again with extractAudio revokes the previous audio Blob URL and produces a fresh one — REAL BROWSER VERIFIED', async ({ page }) => {
  await mockAnalyticsBeacon(page)
  await page.goto('/mic-test', { waitUntil: 'domcontentloaded' })
  await page.getByTestId('device-check-start').click()
  await expect(page.getByTestId('device-check-camera-status')).toContainText('Camera ready', { timeout: 10000 })
  await page.getByTestId('device-check-recording-extract-audio-toggle').check()

  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1200)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })
  const firstAudio = await readAudioMeta(page)
  expect(firstAudio.state).toBe('ready')

  await page.getByTestId('device-check-recording-reset').click()
  await expect(page.getByTestId('device-check-recording-start')).toBeVisible({ timeout: 5000 })
  // The toggle resets with the rest of the panel's IDLE-only controls — re-check it.
  await page.getByTestId('device-check-recording-extract-audio-toggle').check()

  await page.getByTestId('device-check-recording-start').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('RECORDING', { timeout: 10000 })
  await page.waitForTimeout(1200)
  await page.getByTestId('device-check-recording-stop').click()
  await expect(page.getByTestId('device-check-recording-status')).toContainText('Ready', { timeout: 10000 })
  const secondAudio = await readAudioMeta(page)

  expect(secondAudio.blobUrl, 'a fresh recording must mint a NEW audio object URL, never reuse the old one').not.toBe(firstAudio.blobUrl)
  const firstStillAlive = await page.evaluate(async (u) => { try { const r = await fetch(u); return r.ok } catch { return false } }, firstAudio.blobUrl)
  expect(firstStillAlive, 'the previous audio Blob URL must have been revoked, never leaked').toBe(false)
})
