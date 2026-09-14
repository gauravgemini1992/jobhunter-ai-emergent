// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 1 —
// microphone permission/recovery regression test.
//
// BUG FOUND (this investigation): app/(dashboard)/interview/page.jsx's
// beginQuestioning() used a raw, one-shot navigator.mediaDevices.
// getUserMedia() probe, stopped again immediately. On denial it showed
// exactly one toast and then STILL entered the live phase — voice.error
// (the field the live phase's recovery banner watches) was never set by
// this path, so the candidate landed on a screen that looked completely
// normal, with no persistent sign anything was wrong and no way to retry
// without leaving the page.
//
// FIX: beginQuestioning() now goes through hooks/useMicHealth.js, a thin
// wrapper around the already-tested hooks/useMediaController.js permission
// state machine. Its result now drives a PERSISTENT recovery banner in the
// live phase (Retry / Switch to typing / Run diagnostics), independent of
// whether useNovaVoice's own SpeechRecognition-side error ever fires.
//
// This spec exercises the REAL, unmodified production code (page.jsx,
// hooks/useMicHealth.js, hooks/useMediaController.js) in a real (headless)
// browser, using Chromium's own --use-fake-device-for-media-stream flag
// (synthesizes a genuine native fake mic MediaStream — real enough for
// getUserMedia/MediaRecorder/Web Audio AnalyserNode alike, unlike a
// hand-rolled getUserMedia mock, which real native browser stream consumers
// like AnalyserNode would likely reject) — the same technique already used
// by tests/e2e/video-presence.spec.js. Speech synthesis/recognition are
// faked (as tests/e2e/voice-route-cleanup.spec.js already does) purely so
// Nova's question-reading and the live transcript loop don't depend on a
// real TTS/STT backend; none of that faking touches the mic-permission
// code path under test here.
//
// LIMITATION, stated plainly: /interview sits behind Clerk (middleware.js).
// This sandbox's .env has empty Clerk keys, which does NOT make the route
// open — verified live (not assumed) that empty keys instead activate
// @clerk/nextjs's KEYLESS MODE (see node_modules/@clerk/nextjs/dist/.../
// server/keyless.d.ts), which tries to auto-provision a temporary dev Clerk
// instance over the network (observed hitting a real *.clerk.accounts.dev
// domain) — this sandbox's egress proxy cannot complete that exchange,
// which was observed producing inconsistent 200/404/sign-in-redirect-loop
// behavior across repeated navigations in the SAME run, not a clean,
// reliable "open" or "closed" state either way. Per this repo's existing
// precedent (tests/e2e/video-presence.spec.js) for a Clerk-gated route with
// no test-mode bypass configured, this spec self-skips with a clear reason
// rather than reporting a flaky pass/fail. In a real CI/dev environment
// with a Clerk testing token / authenticated storageState
// (https://clerk.com/docs/testing/playwright) or real publishable/secret
// keys (which disable keyless mode), this spec should run for real — it is
// checked in now so that coverage exists the moment that's true.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

// launchOptions is a worker-scoped fixture — Playwright refuses to override
// it inside test.describe() (reproduced live against this repo's pinned
// @playwright/test version; see tests/e2e/video-presence.spec.js's own
// header for the same constraint). Kept at file scope for that reason.
test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
})

async function installFakeSpeechAPIs(page) {
  await page.addInitScript(() => {
    class FakeSpeechRecognition {
      constructor() {
        this.continuous = false; this.interimResults = false; this.lang = 'en-US'; this.maxAlternatives = 1
        this.onstart = null; this.onresult = null; this.onerror = null; this.onend = null
      }
      start() { setTimeout(() => { if (this.onstart) this.onstart() }, 10) }
      stop() { setTimeout(() => { if (this.onend) this.onend() }, 5) }
      abort() { this.stop() }
    }
    window.SpeechRecognition = FakeSpeechRecognition
    window.webkitSpeechRecognition = FakeSpeechRecognition
    window.speechSynthesis = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [],
      speak(utt) { setTimeout(() => { if (utt.onstart) utt.onstart(); if (utt.onend) utt.onend() }, 5) },
      cancel() {}, pause() {}, resume() {},
      addEventListener() {}, removeEventListener() {},
    }
    window.SpeechSynthesisUtterance = function (text) { this.text = text }
  })
}

// Part C rebuild (priority J): the live page now renders from
// session.current_question / question_count_target, not a fixed
// session.questions array — see interview.service.js's
// toPublicSessionView(). Mocked to match that real shape.
async function mockStartRoute(page, sessionId = 'sess-mic-e2e') {
  await page.route('**/api/interview/start', (route) => route.fulfill({
    json: {
      id: sessionId, type: 'behavioral', difficulty: 'medium', target_role: null, target_company: null,
      questions: [], question_count_target: 1,
      current_question: { id: 'q1', question: 'Tell me about a challenging project.', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', is_follow_up: false },
    },
  }))
}

async function reachLivePhase(page) {
  await page.goto('/interview')
  await page.getByRole('button', { name: /start voice interview/i }).click()
  const readyButton = page.getByRole('button', { name: /i'm ready/i })
  await expect(readyButton).toBeVisible({ timeout: 10000 })
  await readyButton.click()
}

test.describe('mic permission recovery', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) or real Clerk keys to reach /interview deterministically — this sandbox has neither (empty keys activate Clerk\'s keyless mode, which itself depends on network access to *.clerk.accounts.dev that this sandbox\'s egress proxy cannot complete). See file header.')

  test('granted microphone: no false "blocked" banner, and the real mic-input indicator appears', async ({ page }) => {
    await installFakeSpeechAPIs(page)
    await mockStartRoute(page, 'sess-mic-granted')
    await reachLivePhase(page)

    await expect(page.getByText(/tell me about a challenging project/i)).toBeVisible({ timeout: 10000 })
    // The persistent recovery banner must never appear when the mic is fine.
    await expect(page.getByText(/voice issue detected/i)).toHaveCount(0)
    // The real, live mic-level indicator (hooks/useMicHealth.js, backed by a
    // genuine fake-device MediaStream) confirms the hardware is actually
    // live — not just "no error yet."
    await expect(page.getByText(/mic input detected/i)).toBeVisible({ timeout: 10000 })
  })

  test('denied microphone: a PERSISTENT recovery banner appears (not just a toast), with working Retry and Switch-to-typing', async ({ page, context }) => {
    await installFakeSpeechAPIs(page)
    await mockStartRoute(page, 'sess-mic-denied')
    await context.clearPermissions() // no grant at all -> getUserMedia rejects NotAllowedError
    await reachLivePhase(page)

    // The live phase must still be reachable (never blocked) — the question
    // renders even though the mic is blocked.
    await expect(page.getByText(/tell me about a challenging project/i)).toBeVisible({ timeout: 10000 })

    // Sept 2026 fix: this banner must be PERSISTENT (still there well after
    // any toast would have faded), driven by micHealth's real permission
    // state — not the old one-shot toast with nothing left to show for it.
    const banner = page.getByText(/voice issue detected/i)
    await expect(banner).toBeVisible({ timeout: 10000 })
    await page.waitForTimeout(4000) // long enough that a toast alone would be gone
    await expect(banner).toBeVisible()

    await expect(page.getByRole('button', { name: /retry mic/i })).toBeVisible()
    const switchToTyping = page.getByRole('button', { name: /switch to typing/i })
    await expect(switchToTyping).toBeVisible()
    await switchToTyping.click()
    // Switching to text mode must work immediately, no page reload needed.
    await expect(page.getByPlaceholder(/type your answer/i)).toBeVisible({ timeout: 5000 })
  })

  test('denied then fixed: clicking Retry after permission is granted clears the recovery banner', async ({ page, context }) => {
    await installFakeSpeechAPIs(page)
    await mockStartRoute(page, 'sess-mic-retry')
    await context.clearPermissions()
    await reachLivePhase(page)

    const banner = page.getByText(/voice issue detected/i)
    await expect(banner).toBeVisible({ timeout: 10000 })

    // Simulate the user fixing it in their browser's site settings.
    await context.grantPermissions(['microphone'])
    await page.getByRole('button', { name: /retry mic/i }).click()

    await expect(banner).toHaveCount(0, { timeout: 10000 })
    await expect(page.getByText(/mic input detected/i)).toBeVisible({ timeout: 10000 })
  })

  test('no microphone device at all: automatically falls back to text mode, no dead-end banner', async ({ page }) => {
    // This one scenario needs a hand-rolled override rather than the real
    // fake-device flag — there is no simple Chromium flag for "zero audio
    // input devices" while --use-fake-device-for-media-stream is active, and
    // this path never reaches attachLevelMeter()/AnalyserNode (beginQuestioning
    // returns to setTextMode(true) immediately on NotFoundError), so a plain
    // rejecting override is both sufficient and safe here.
    await page.addInitScript(() => {
      if (!navigator.mediaDevices) navigator.mediaDevices = {}
      navigator.mediaDevices.getUserMedia = async () => {
        const e = new Error('Requested device not found'); e.name = 'NotFoundError'; throw e
      }
    })
    await installFakeSpeechAPIs(page)
    await mockStartRoute(page, 'sess-mic-nodevice')
    await reachLivePhase(page)

    await expect(page.getByText(/tell me about a challenging project/i)).toBeVisible({ timeout: 10000 })
    // NotFoundError is a real hardware absence, not a recoverable "retry me"
    // state — the existing (pre-this-fix) behavior of auto-switching to text
    // mode is correct and must not regress into a dead-end banner instead.
    await expect(page.getByPlaceholder(/type your answer/i)).toBeVisible({ timeout: 5000 })
    await expect(page.getByText(/voice issue detected/i)).toHaveCount(0)
  })
})
