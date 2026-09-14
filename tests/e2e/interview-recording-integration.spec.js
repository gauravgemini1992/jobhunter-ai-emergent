// Phase F.1 — Canonical Interview Media Integration regression test.
//
// Verifies the ONE thing Phase F.1 actually changed: that a video-mode
// canonical /interview session opens a real, SEPARATE camera+mic recording
// stream (hooks/useInterviewRecording.js, wrapping the already-proven
// hooks/useMediaController.js), produces a real MediaRecorder video Blob
// plus a real parallel audio-only Blob, and uploads both through the
// EXISTING, unmodified /interview/recordings/upload and
// /interview/recordings/:id/audio routes once the interview completes —
// without ever touching hooks/useNovaVideo.js's own, separate preview
// stream/consent/countdown flow (untouched by this phase; see
// tests/e2e/video-presence.spec.js/voice-route-cleanup.spec.js for that
// surface's own coverage, unaffected here).
//
// Combines two already-proven, already-used patterns from this repo:
//   - voice-route-cleanup.spec.js's page.route() API-mocking + fake
//     SpeechRecognition/speechSynthesis approach, so this never depends on a
//     real authenticated user, a live AI backend, or a live Web Speech API
//     backend (headless Chromium has none).
//   - recording.spec.js's REAL fake-camera/mic Playwright launch flags
//     (--use-fake-device-for-media-stream/--use-fake-ui-for-media-stream),
//     so — UNLIKE voice-route-cleanup.spec.js — this test deliberately does
//     NOT stub navigator.mediaDevices.getUserMedia: both the preview stream
//     (useNovaVideo) and the recording stream (useInterviewRecording) get a
//     REAL fake MediaStream, and a REAL MediaRecorder produces REAL,
//     non-empty video/audio Blobs — never a fake/mock recording (Phase F.1
//     requirement 15).
//
// Never uses real user data, a live backend, or production — every network
// call this test makes is intercepted by page.route() and answered locally.
//
// LIMITATION, stated plainly rather than glossed over (same one
// tests/e2e/video-presence.spec.js already documents): `/interview` is
// Clerk-protected (middleware.js's isProtectedRoute), and this sandbox has
// no Clerk test-mode bypass configured — confirmed directly this phase: a
// real navigation to /interview here is redirected through Clerk's hosted
// handshake endpoint, which this sandbox's egress policy rejects outright
// (verified via a direct connectivity check, not inferred), so the
// navigation never completes. This is a PRE-EXISTING environment
// constraint, not something Phase F.1 introduced — the same run confirmed
// the already-existing, unmodified tests/e2e/voice-route-cleanup.spec.js
// fails identically in this exact sandbox for the identical reason. Per
// this repo's own established convention (video-presence.spec.js), this
// spec self-skips with a clear reason when no CLERK_TESTING_TOKEN is
// configured, rather than failing noisily on a navigation timeout that has
// nothing to do with the media/recording code under test. Wire up a Clerk
// testing token (https://clerk.com/docs/testing/playwright) in an
// environment whose egress allows reaching Clerk to actually execute this.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN
const SESSION_ID = 'sess-f1-1'

// Same fake SpeechRecognition/speechSynthesis stubs as
// voice-route-cleanup.spec.js (headless Chromium has no real Web Speech API
// backend) — but, unlike that spec, this deliberately leaves
// navigator.mediaDevices.getUserMedia REAL, so the fake-device launch flags
// below drive genuine getUserMedia()/MediaRecorder behavior for both the
// preview stream and the new recording stream.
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

// Fires a real Web-Speech-shaped final result on the most recently created
// fake recognition instance — the same event shape
// packages/voice/browser-provider.js's onresult handler expects
// (event.resultIndex / event.results[i].isFinal / event.results[i][0].transcript).
async function speakFinalAnswer(page, text) {
  await page.evaluate((t) => {
    const rec = (window.__fakeRecognitions || []).at(-1)
    if (!rec || !rec.onresult) return
    rec.onresult({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: t }, length: 1 }],
    })
  }, text)
}

async function mockInterviewApis(page) {
  const uploadRequests = []
  const audioUploadRequests = []

  // Part C rebuild (priority J) — the client is now driven entirely by
  // session.current_question / question_count_target / coverage / turn_state
  // (see interview.service.js's toPublicSessionView()) rather than a fixed
  // session.questions array + recommended_next_index. This single-question
  // fixture mirrors that real shape: one primary question, answered once,
  // and the orchestrator immediately reports is_complete so the existing
  // "answer -> complete()" assertions below still exercise the exact same
  // recording-lifecycle path.
  await page.route('**/api/interview/start', (route) => route.fulfill({
    json: {
      id: SESSION_ID,
      type: 'behavioral',
      difficulty: 'medium',
      target_role: null,
      target_company: null,
      questions: [],
      question_count_target: 1,
      current_question: { id: 'q1', question: 'Tell me about a time you solved a hard problem.', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', is_follow_up: false },
      coverage: { total: 1, covered: 0, partial: 0, weak: 0, unanswered: 1, percent_covered: 0 },
      turn_state: { state: 'INTRO', description: 'Getting started.' },
    },
  }))
  await page.route(`**/api/interview/${SESSION_ID}/video-presence`, (route) => route.fulfill({ json: { ok: true } }))
  await page.route(`**/api/interview/${SESSION_ID}/evaluate`, (route) => route.fulfill({
    json: {
      verdict: 'strong',
      is_complete: true,
      next_question: null,
      coverage: { total: 1, covered: 1, partial: 0, weak: 0, unanswered: 0, percent_covered: 100 },
      turn_state: { state: 'COMPLETE', description: 'Interview complete.' },
    },
  }))
  await page.route(`**/api/interview/${SESSION_ID}/complete`, (route) => route.fulfill({
    json: {
      readiness_score: 80,
      readiness_tier: 'Ready',
      verdict: 'Solid performance.',
      dimensions: {},
      top_gaps: [],
      coaching_plan: [],
      next_session_recommendation: null,
      confidence_booster: null,
    },
  }))
  // Phase F.1's actual integration point: these two routes already existed,
  // fully implemented and tested (Phase E/E.1/E.2), but were never called
  // from the UI before this phase. Fulfilling them here (rather than
  // letting a real dev server's Mongo-backed recording.service.js run)
  // keeps this test isolated and fast while still proving the CLIENT side
  // (useInterviewRecording.js) genuinely calls them with real Blob data.
  await page.route('**/api/interview/recordings/upload', async (route) => {
    uploadRequests.push(route.request())
    await route.fulfill({ json: { id: 'rec-f1-1', status: 'UPLOADED' } })
  })
  await page.route('**/api/interview/recordings/*/audio', async (route) => {
    audioUploadRequests.push(route.request())
    await route.fulfill({ json: { id: 'rec-f1-1', status: 'UPLOADED', audio_artifact: {} } })
  })

  return { uploadRequests, audioUploadRequests }
}

// NOTE: test.use({ launchOptions }) must be top-level in this Playwright
// version (declaring it inside a test.describe() forces a new worker and
// throws at collection time — confirmed this phase to be a PRE-EXISTING
// issue in this repo's own tests/e2e/video-presence.spec.js too, not
// something introduced here). So the Clerk-auth skip guard below is a
// per-test test.skip() call instead of a describe-level one.
test.use({
  launchOptions: {
    executablePath: '/opt/pw-browsers/chromium',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
})

test('video-mode /interview records real camera+mic via the separate recording stream and uploads through the existing routes', async ({ page }) => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /interview route — not configured in this environment, and this sandbox\'s egress policy rejects Clerk\'s handshake endpoint outright. See file header.')
  const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))

    await installFakeVoiceAPIs(page)
    const { uploadRequests, audioUploadRequests } = await mockInterviewApis(page)

    await page.goto('/interview')

    // ---- Setup: select Video mode, then start. (Sept 2026 Section 2 fix
    // replaced the old "Turn on camera" toggle + fixed "Start voice
    // interview" label with an explicit Interview Mode selector and a
    // mode-aware Start button — updated here to match.) ----
    await page.getByRole('button', { name: /interview mode: video/i }).click()
    await page.getByRole('button', { name: /start video interview/i }).click()

    // ---- Welcome: consent gate for the PREVIEW stream (useNovaVideo) —
    // completely separate from, and unaffected by, the recording stream this
    // test is really about. ----
    await page.getByRole('button', { name: /enable camera & mic/i }).click()
    const readyButton = page.getByRole('button', { name: /i'm ready/i })
    await expect(readyButton).toBeVisible({ timeout: 10000 })
    await readyButton.click()

    // Countdown plays, then beginQuestioning() runs — which is where
    // recording.requestAndStart() (the new Phase F.1 code) actually fires.
    await expect(page.getByText(/tell me about a time you solved a hard problem/i)).toBeVisible({ timeout: 10000 })

    // ---- Live phase: answer by voice (real fake SpeechRecognition), then
    // let the existing silence-based auto-submit carry the interview to
    // completion — exercising pause/resume of the recording stream along
    // the way. ----
    await expect(page.getByRole('button', { name: /stop listening/i })).toBeVisible({ timeout: 10000 })

    // Pause/resume: must not throw, and must mute/unmute the SEPARATE
    // recording stream's tracks (recording.setMuted) without stopping the
    // MediaRecorder itself (Phase F.1 requirement — mute, never stop).
    await page.getByRole('button', { name: /^pause$/i }).click()
    await page.waitForTimeout(300)
    // While paused, a second "Resume" control appears in the paused overlay
    // alongside the one in the actions bar — both call the same
    // resumeInterview() handler, so either is equivalent; `.first()` avoids
    // a strict-mode ambiguity between the two.
    await page.getByRole('button', { name: /^resume$/i }).first().click()

    // Re-arm listening after resume (resumeInterview() does not itself
    // restart the mic; the existing auto-start-mic effect below the pause
    // guard does once paused flips back to false) — give it a moment.
    await expect(page.getByRole('button', { name: /stop listening/i })).toBeVisible({ timeout: 10000 })

    await speakFinalAnswer(page, 'I once fixed a really tricky production outage under a lot of pressure.')

    // Silence-based auto-submit fires ~2.5s after the last transcript
    // update (see page.jsx's own silence-timer effect) → evaluate (mocked)
    // → this session's single question is now fully answered → complete()
    // runs, which is where the recording is stopped, finalized, and
    // uploaded.
    await expect(page.getByRole('heading', { name: /interview readiness/i })).toBeVisible({ timeout: 15000 })

    // ---- The actual Phase F.1 assertions: real recording data reached the
    // existing, unmodified upload routes. ----
    await expect.poll(() => uploadRequests.length, {
      timeout: 10000,
      message: 'the video recording must be uploaded through the existing /interview/recordings/upload route',
    }).toBeGreaterThan(0)

    const videoReq = uploadRequests[0]
    expect(videoReq.method()).toBe('POST')
    const videoBody = (await videoReq.postDataBuffer()) ?? Buffer.alloc(0)
    const videoBodyText = videoBody.toString('latin1')
    expect(videoBodyText, 'the upload must carry this session\'s real id').toContain(SESSION_ID)
    expect(videoBodyText, 'the upload must use the camera_mic recording mode').toContain('camera_mic')
    expect(videoBodyText, 'the upload must include a file part').toContain('filename=')
    expect(videoBody.length, 'a real MediaRecorder Blob must be a non-trivial number of bytes, never an empty stub').toBeGreaterThan(500)

    // The parallel, independent audio-only artifact (extractAudio: true) —
    // Phase F.1 requirement 7. Not asserted as strictly required (a real
    // encoder/timing edge case could in principle leave it absent) but is
    // expected to succeed in this real-fake-device environment.
    await expect.poll(() => audioUploadRequests.length, {
      timeout: 10000,
      message: 'the independent audio artifact should be uploaded via /interview/recordings/:id/audio',
    }).toBeGreaterThan(0)
    const audioBody = (await audioUploadRequests[0].postDataBuffer()) ?? Buffer.alloc(0)
    expect(audioBody.length, 'the audio artifact must also be a real, non-trivial Blob').toBeGreaterThan(200)

    // ---- restart(): only a hygiene reset (see the Phase F.1 plan's
    // call-site analysis) — must not throw and must return cleanly to the
    // setup phase. ----
    await page.getByRole('button', { name: /start another interview/i }).click()
    await expect(page.getByRole('heading', { name: /start a voice interview/i })).toBeVisible({ timeout: 10000 })

    expect(pageErrors, `no uncaught page errors should occur during the recording lifecycle: ${pageErrors.map((e) => e.message).join('; ')}`).toEqual([])
  })

  test('audio/text-mode /interview never calls the recording upload routes', async ({ page }) => {
    test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /interview route — not configured in this environment, and this sandbox\'s egress policy rejects Clerk\'s handshake endpoint outright. See file header.')
    // Phase F.1's user-confirmed scope: recording is enabled ONLY in
    // videoMode. This guards against an accidental regression that would
    // start recording (and burn a real getUserMedia grant + upload) for the
    // existing, unmodified audio/text interview flow.
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err))

    await installFakeVoiceAPIs(page)
    // This spec's flow never actually grants a mic (it stays in text mode),
    // so no real fake-device stream is needed here — a lightweight stub
    // mirroring voice-route-cleanup.spec.js's own pattern is enough.
    await page.addInitScript(() => {
      if (!navigator.mediaDevices) navigator.mediaDevices = {}
      navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] })
    })
    const { uploadRequests, audioUploadRequests } = await mockInterviewApis(page)

    await page.goto('/interview')
    // Sept 2026 Section 2 fix: "Use text instead" is now the Text card in the
    // explicit Interview Mode selector, and the Start button label follows
    // the selected mode.
    await page.getByRole('button', { name: /interview mode: text/i }).click()
    await page.getByRole('button', { name: /start text interview/i }).click()

    const readyButton = page.getByRole('button', { name: /i'm ready/i })
    await expect(readyButton).toBeVisible({ timeout: 10000 })
    await readyButton.click()

    await expect(page.getByText(/tell me about a time you solved a hard problem/i)).toBeVisible({ timeout: 10000 })
    await page.getByPlaceholder(/type your answer/i).fill('I once fixed a really tricky production outage under a lot of pressure.')
    await page.getByRole('button', { name: /^submit$/i }).click()

    await expect(page.getByRole('heading', { name: /interview readiness/i })).toBeVisible({ timeout: 15000 })

    // Give any stray async recording call a moment to have fired, then
    // assert it never did.
    await page.waitForTimeout(500)
    expect(uploadRequests.length).toBe(0)
    expect(audioUploadRequests.length).toBe(0)
    expect(pageErrors).toEqual([])
  })
