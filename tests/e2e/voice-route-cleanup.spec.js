// Phase 8 — Audio Interview Reliability regression test.
//
// Reproduces, in a real (headless) browser running the REAL, unmodified
// production code (hooks/useNovaVoice.js, packages/voice/browser-provider.js,
// packages/ui/nova/NovaVoiceControls.jsx, app/(dashboard)/mock-interview/
// browser/page.jsx), the most severe bug found in the Phase 8 audit:
// VoiceRouteCleanup tore down an active mic session almost immediately after
// it started, because its cleanup effect was keyed on `[voice]` — a fresh
// object on every render — so React ran its "stop everything" cleanup on
// every re-render (including the very first one after startListen() begins
// listening), not only on unmount.
//
// This does NOT and cannot verify real speech transcription accuracy —
// headless Chromium has no microphone and no real Web Speech API backend
// (see testing/interview-phase1-validation/06-known-limitations.md, a
// pre-existing, structural, documented limitation). What it DOES verify,
// with a controllable fake SpeechRecognition standing in for the browser
// API: that starting a mic session does not immediately stop itself. That
// lifecycle bug — not transcription accuracy — is what was actually broken.
//
// Network calls are mocked (page.route) so this never depends on a real
// authenticated user or a live backend; only the client-side React/hook
// code under test executes for real.
import { test, expect } from '@playwright/test'

async function installFakeVoiceAPIs(page) {
  await page.addInitScript(() => {
    class FakeSpeechRecognition {
      constructor() {
        this.continuous = false
        this.interimResults = false
        this.lang = 'en-US'
        this.maxAlternatives = 1
        this.onstart = null
        this.onresult = null
        this.onerror = null
        this.onend = null
        window.__fakeRecognitions = window.__fakeRecognitions || []
        window.__fakeRecognitions.push(this)
      }
      start() {
        window.__recognitionStartCount = (window.__recognitionStartCount || 0) + 1
        setTimeout(() => { if (this.onstart) this.onstart() }, 10)
      }
      stop() {
        window.__recognitionStopCount = (window.__recognitionStopCount || 0) + 1
        setTimeout(() => { if (this.onend) this.onend() }, 5)
      }
      abort() { this.stop() }
    }
    window.SpeechRecognition = FakeSpeechRecognition
    window.webkitSpeechRecognition = FakeSpeechRecognition

    // Minimal speechSynthesis fake: enough that canSpeak resolves true and
    // the auto-speak-question effect resolves without throwing.
    window.speechSynthesis = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [],
      speak(utt) { setTimeout(() => { if (utt.onstart) utt.onstart(); if (utt.onend) utt.onend() }, 5) },
      cancel() {}, pause() {}, resume() {},
      addEventListener() {}, removeEventListener() {},
    }
    window.SpeechSynthesisUtterance = function (text) { this.text = text }

    // getUserMedia mock — startListen() calls this before creating
    // recognition (Phase 8 hardening: request permission before .start()).
    if (!navigator.mediaDevices) navigator.mediaDevices = {}
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] })
  })
}

test('starting the mic on the browser-voice mock interview keeps listening (VoiceRouteCleanup does not self-stop it)', async ({ page }) => {
  await installFakeVoiceAPIs(page)

  await page.route('**/api/resume/list', (route) => route.fulfill({
    json: { items: [{ id: 'r1', name: 'Test Resume', job_title: 'Engineer' }] },
  }))
  await page.route('**/api/interview/mock/start', (route) => route.fulfill({
    json: {
      session_id: 'sess-e2e-1', total_questions: 1, current_question: {
        id: 'q1', q: 'Tell me about a time you solved a hard problem.', expected_topics: [],
      },
    },
  }))

  await page.goto('/mock-interview/browser')

  // Setup phase: pick the mocked resume, start the (mocked) session.
  await page.locator('select').first().selectOption('r1')
  await page.getByRole('button', { name: /start interview/i }).click()

  // Live phase: the mic button should now be present.
  const micButton = page.getByRole('button', { name: /talk to/i })
  await expect(micButton).toBeVisible({ timeout: 10000 })

  const stopCountBeforeClick = await page.evaluate(() => window.__recognitionStopCount || 0)

  await micButton.click()

  // Give the fake recognition's onstart (10ms) and the real provider's
  // pre-start settle delay (50ms, packages/voice/browser-provider.js) time
  // to fire, plus a further margin for any spurious re-render/cleanup cycle
  // (the bug, when present, fires within a single React re-render, well
  // under this window).
  await page.waitForTimeout(500)

  const stopCountAfterClick = await page.evaluate(() => window.__recognitionStopCount || 0)
  const startCount = await page.evaluate(() => window.__recognitionStartCount || 0)

  expect(startCount, 'recognition.start() should have been called exactly once for a single mic tap').toBe(1)
  expect(stopCountAfterClick, 'recognition.stop() must NOT be called by VoiceRouteCleanup/re-render churn right after the mic starts listening — this is the Phase 8 regression').toBe(stopCountBeforeClick)

  // The UI should still show "listening" — not have silently reverted to idle.
  await expect(page.getByRole('button', { name: /stop listening/i })).toBeVisible()
})
