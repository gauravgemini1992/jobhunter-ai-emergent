// Phase 8 — Audio Interview Reliability regression test.
// Round 25 — interview-engine consolidation: retargeted from
// /mock-interview/browser (System 2's live Q&A loop) to /interview (System 1,
// now the sole canonical live-interview engine — see next.config.js's
// redirects() and docs/INTERVIEW_ENGINE_CONSOLIDATION.md). The underlying
// regression this guards against — a mic session getting torn down almost
// immediately after it starts because a cleanup effect fires on every
// re-render, not only on unmount — is a property of the shared
// hooks/useNovaVoice.js + packages/voice/browser-provider.js code both pages
// use, so the check still has real value; only the page it drives against
// (button labels, phase flow) has changed, because that's what intentionally
// changed. A second test below asserts the old route now redirects here
// instead of silently 404ing or reviving a second live engine.
//
// This does NOT and cannot verify real speech transcription accuracy —
// headless Chromium has no microphone and no real Web Speech API backend
// (see testing/interview-phase1-validation/06-known-limitations.md, a
// pre-existing, structural, documented limitation). What it DOES verify,
// with a controllable fake SpeechRecognition standing in for the browser
// API: that starting a mic session does not immediately stop itself.
//
// Network calls are mocked (page.route) so this never depends on a real
// authenticated user or a live backend; only the client-side React/hook
// code under test executes for real.
//
// LIMITATION, added Sept 2026 (this test itself predates the discovery,
// which is why this note — and the matching self-skip guard below — is
// being added only now; see tests/e2e/interview-recording-integration.spec.js
// and tests/e2e/video-presence.spec.js, which already document and guard
// against the identical issue): `/interview` is Clerk-protected
// (middleware.js's isProtectedRoute), and this sandbox has no Clerk
// test-mode bypass configured. Re-verified directly (Sept 2026): general
// egress to Clerk's infrastructure is NOT blocked (a direct
// `curl https://api.clerk.com/v1/health` returns a real 200 in well under a
// second), but the keyless-mode sign-in handshake this app falls back to
// with no configured keys never actually completes — a real Playwright
// navigation through it was given a 100-second timeout specifically to
// rule out "just slow", and it still never got past /sign-in. The first
// test below now self-skips with a clear reason when no
// CLERK_TESTING_TOKEN is configured, matching this repo's established
// convention, instead of failing noisily on a navigation hang that has
// nothing to do with the mic-lifecycle regression it actually guards
// against. The second test (route-redirect only, no protected content) is
// unaffected and still runs for real.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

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

    // getUserMedia mock — the live-interview flow calls this once (a
    // permission probe on "I'm ready — begin") before Speech Recognition
    // opens its own internal stream.
    if (!navigator.mediaDevices) navigator.mediaDevices = {}
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] })
  })
}

test('starting the mic on the canonical /interview live phase keeps listening (no self-stop regression)', async ({ page }) => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /interview route — not configured in this environment, and this sandbox cannot complete Clerk\'s keyless-mode sign-in handshake (confirmed hanging past a 100s timeout). See file header.')
  await installFakeVoiceAPIs(page)

  // Part C rebuild (priority J): the live page now renders from
  // session.current_question / question_count_target, not a fixed
  // session.questions array — see interview.service.js's
  // toPublicSessionView(). Mocked to match that real shape.
  await page.route('**/api/interview/start', (route) => route.fulfill({
    json: {
      id: 'sess-e2e-1',
      type: 'behavioral',
      difficulty: 'medium',
      target_role: null,
      target_company: null,
      questions: [],
      question_count_target: 1,
      current_question: { id: 'q1', question: 'Tell me about a time you solved a hard problem.', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', is_follow_up: false },
    },
  }))

  await page.goto('/interview')

  // Setup phase: default type ("Behavioral") is already selected — just start.
  await page.getByRole('button', { name: /start voice interview/i }).click()

  // Welcome phase: proceed to the live phase.
  const readyButton = page.getByRole('button', { name: /i'm ready/i })
  await expect(readyButton).toBeVisible({ timeout: 10000 })
  await readyButton.click()

  // Live phase: the question should render, and the mic should auto-start
  // shortly after Nova's (faked) TTS finishes speaking it.
  await expect(page.getByText(/tell me about a time you solved a hard problem/i)).toBeVisible({ timeout: 10000 })

  // Give the fake recognition's onstart (10ms), the real provider's
  // pre-start settle delay, and /interview's own auto-start-after-TTS delay
  // (700ms once TTS has been observed speaking, packages/voice/browser-
  // provider.js + app/(dashboard)/interview/page.jsx) time to fire.
  await expect(page.getByRole('button', { name: /stop listening/i })).toBeVisible({ timeout: 5000 })

  const startCount = await page.evaluate(() => window.__recognitionStartCount || 0)
  expect(startCount, 'recognition.start() should have fired for the auto-started mic').toBeGreaterThanOrEqual(1)

  const stopCountAtListening = await page.evaluate(() => window.__recognitionStopCount || 0)

  // Hold for a further margin — a spurious re-render/cleanup cycle (the bug
  // class this test guards against) would stop the recognition again within
  // this window, well before any real answer would be spoken.
  await page.waitForTimeout(500)

  const stopCountAfterHold = await page.evaluate(() => window.__recognitionStopCount || 0)
  expect(stopCountAfterHold, 'recognition.stop() must NOT fire from re-render churn right after the mic starts listening').toBe(stopCountAtListening)

  // The UI should still show "listening" — not have silently reverted to idle.
  await expect(page.getByRole('button', { name: /stop listening/i })).toBeVisible()
})

test('/mock-interview/browser redirects to the canonical /interview engine', async ({ page }) => {
  // Round 25 — interview-engine consolidation: this route used to be a
  // second, independently-live interview engine (services/interview/
  // intelligence.service.js's /api/interview/mock/* loop). It is now a
  // next.config.js redirect to /interview — the entire consolidation change
  // at the routing layer. The old page, its API routes, and its Mongo
  // documents are all still intact for compatibility/rollback; this test
  // only asserts that normal navigation no longer lands a user on a second
  // live engine.
  //
  // Sept 2026: this test looked unaffected by the Clerk limitation noted in
  // the file header (it passed twice in isolation), but running it back to
  // back with other specs in this same sandbox surfaced the same root cause
  // from a different angle — Clerk's keyless mode inserts an async
  // /clerk-sync-keyless?returnUrl=... redirect hop that races with this
  // assertion and can land on /sign-in instead of /interview. Since
  // /interview redirects to /sign-in when unauthenticated regardless (see
  // middleware.js), this assertion can never be made reliable without the
  // same Clerk test auth the other guarded test needs — so it gets the same
  // guard rather than staying a flaky pass-most-of-the-time test.
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) — /interview (the redirect target) is Clerk-protected and this sandbox cannot complete Clerk\'s keyless-mode sign-in handshake. See file header.')
  await page.goto('/mock-interview/browser')
  await expect(page).toHaveURL(/\/interview(?:$|[/?#])/)
})
