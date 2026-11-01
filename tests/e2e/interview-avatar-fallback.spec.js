// Part C — REAL-TIME AI INTERVIEWER AVATAR: fallback/degradation regression
// tests.
//
// Targets the canonical /interview page in VIDEO mode — the only mode the
// avatar layer ever activates in (see app/(dashboard)/interview/page.jsx's
// `avatarActive = videoMode && avatar.available && avatar.status !== 'error'`).
// Every network call the avatar layer itself makes (POST .../avatar/session,
// POST .../avatar/speech) is mocked via page.route(). This deliberately does
// NOT attempt to mock simli-client's internal WebRTC/RTCPeerConnection
// machinery to simulate a "successful" avatar connection — that would be
// fragile to build reliably and would prove nothing about Simli's real
// rendering quality anyway, which only a genuine credentialed session can
// show (see hooks/useInterviewAvatar.js's own header for the real,
// ground-truthed simli-client@3.0.1 contract this app is built against).
// What IS genuinely, deterministically testable with ZERO WebRTC mocking —
// because connect()'s own try/catch sets status:'error' the moment the
// SESSION-MINT FETCH itself fails, well before `new SimliClient(...)` is
// ever constructed — is exactly what these two scenarios cover:
//
//   A. the avatar is unavailable from the very start of the session
//      (session.avatar.available === false) — TODAY's actual, honest,
//      expected default for every character (see services/interview/
//      avatar/character-assets.js — no reference asset is wired in yet).
//      Verifies video mode falls back to the pre-existing NovaAvatar +
//      browser-TTS presentation exactly as if Part C never existed, and
//      never even attempts to mint a (metered, billed) avatar session.
//
//   B. the avatar is reported available (session.avatar.available === true)
//      but the real-time session-mint call itself fails (mocked 503,
//      matching interview.service.js's real createAvatarSession() ->
//      'avatar-unavailable' contract exactly). Verifies graceful mid-flight
//      degradation: the live picture disappears, no avatar speech-prep call
//      is ever made, and — this is the regression guard — the interviewer's
//      question is still actually spoken via the browser-TTS fallback,
//      exactly once, rather than left silent or spoken twice.
//
// Scenario B is the regression test for a real bug found and fixed during
// this same validation pass (Sept 2026): the browser-TTS-skip effect used to
// consume its "already spoken" guard the INSTANT avatar.available was true —
// a static, session-level "this character has a configured asset" flag —
// before the live connection's outcome was even known. Since the avatar-
// speaking effect only ever actually speaks once avatar.status reaches
// 'ready'/'speaking', a failed connection meant NOTHING spoke that question,
// and because the guard was already gone, EVERY later question in the same
// interview went silent too — no avatar audio, no browser-TTS fallback,
// nothing telling the candidate why. See the fix itself (the browser-TTS-
// skip effect's comment, immediately above the avatar-speaking effect) in
// app/(dashboard)/interview/page.jsx for the full before/after.
//
// Camera/mic are REAL, via Chromium's fake-device flags (recording.spec.js's
// already-proven pattern) — Phase F.1 recording and the mic-permission probe
// both genuinely engage, exactly like a real video-mode interview. Speech
// Recognition/Synthesis are faked (voice-route-cleanup.spec.js's
// already-proven pattern), since headless Chromium has neither a real
// microphone transcription backend nor guaranteed TTS voices — extended here
// to also record which texts speechSynthesis.speak() was actually called
// with, so "the fallback genuinely spoke the question" is a real, checked
// assertion, not an assumption.
//
// LIMITATION, stated plainly rather than glossed over (same one
// tests/e2e/interview-recording-integration.spec.js and
// tests/e2e/video-presence.spec.js already document): `/interview` is
// Clerk-protected (middleware.js's isProtectedRoute), and this sandbox has
// no Clerk test-mode bypass configured. Re-verified directly while writing
// this spec (Sept 2026), not just inherited from that older comment: general
// egress to Clerk's infrastructure is NOT blocked (a direct
// `curl https://api.clerk.com/v1/health` returns a real 200 in well under a
// second), but the keyless-mode sign-in handshake this app falls back to
// with no configured keys never actually completes — a real Playwright
// navigation through it was given a 100-SECOND timeout (well beyond this
// repo's normal 30s) specifically to rule out "just slow", and it still
// never got past /sign-in. This is a PRE-EXISTING environment constraint,
// not something this spec (or the avatar layer) introduced — the same
// session confirmed the already-existing, unmodified
// tests/e2e/voice-route-cleanup.spec.js fails identically, for the
// identical reason, in this exact sandbox (see that file's own matching
// note). Per this repo's established convention, this spec self-skips with
// a clear reason when no CLERK_TESTING_TOKEN is configured, rather than
// failing noisily on a navigation hang that has nothing to do with the
// avatar fallback logic under test. Both scenarios below are otherwise
// code-complete and follow this repo's already-proven E2E patterns exactly
// (real fake-device flags + page.route() HTTP mocking) — wire up a Clerk
// testing token (https://clerk.com/docs/testing/playwright) in an
// environment whose egress can complete Clerk's handshake to actually
// execute them.
//
// UPDATE (1 Nov 2026): it also runs against the stubbed-auth harness, the same way the two sibling specs
// (interview-answer-submit, interview-video-conversation) do: `npm run test:e2e:interview-avatar-fallback`
// (E2E_AUTH_BYPASS=1 and a copy of the app in which sign-in is a local stub; see scripts/e2e/stubbed-auth-harness.sh).
// Before this, the whole file skipped itself in every environment that has no Clerk token, so the fallback that
// a candidate meets whenever the avatar cannot start (the plain voice reading the question) had never actually run.
// Scenario B now also checks that the page tells our server why the avatar failed (POST .../avatar/report).
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'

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

const QUESTION_TEXT = 'Describe a time you had to influence a decision without having formal authority.'
// the live interviewer's picture (packages/ui/interview/InterviewerAvatarStage.jsx; it carries no wording about what it is)
const AVATAR_VIDEO_SELECTOR = '[data-testid="interviewer-video"]'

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
    // the browser-TTS effect(s) resolve without throwing (same spirit as
    // voice-route-cleanup.spec.js's) — extended to record every text
    // actually spoken, so this suite can assert on it directly instead of
    // just assuming a speak() call succeeded silently.
    window.__speechSynthesisSpeakTexts = []
    // `window.speechSynthesis` is a getter-only property: a plain assignment is silently ignored, and the page then
    // talks to the browser's real (voiceless, headless) synthesiser, so nothing is ever recorded here. It has to be
    // replaced with defineProperty (the sibling specs do the same). This is why this suite once saw `speak()` as
    // never called even though the page was speaking.
    const fakeSynth = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [{ voiceURI: 'fake', name: 'Fake Voice', lang: 'en-US', default: true }],
      speak(utt) {
        window.__speechSynthesisSpeakTexts.push(String(utt?.text || ''))
        fakeSynth.speaking = true
        setTimeout(() => { if (utt.onstart) utt.onstart() }, 5)
        setTimeout(() => { fakeSynth.speaking = false; if (utt.onend) utt.onend() }, 30)
      },
      cancel() { fakeSynth.speaking = false }, pause() {}, resume() {},
      addEventListener() {}, removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth, configurable: true, writable: true })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: function (text) { this.text = text }, configurable: true, writable: true })
  })
}

function mockSession(avatar) {
  // Shape matches services/interview/interview.service.js's real
  // toPublicSessionView() output (confirmed by reading that function
  // directly), plus the `avatar` field this suite controls per-scenario.
  return {
    id: 'sess-e2e-avatar-1',
    type: 'behavioral',
    difficulty: 'medium',
    target_role: null,
    target_company: null,
    questions: [],
    question_count_target: 1,
    persona: { character: { id: 1, name: 'Amara O.' } },
    current_question: {
      id: 'q1',
      question: QUESTION_TEXT,
      competency_id: 'ownership',
      competency_label: 'Ownership',
      interview_type: 'behavioral',
      is_follow_up: false,
    },
    avatar,
  }
}

async function mockCommonRoutes(page, avatar) {
  // The first-visit welcome tour and cookie banner sit on top of the page and would swallow clicks (the sibling
  // specs, interview-video-conversation and interview-answer-submit, mark them as already seen the same way).
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nova.tour.dashboard-v3', 'done')
      localStorage.setItem('ncj_boot_completed_v1', '1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable: nothing to prepare */ }
  })
  await page.route('**/api/interview/start', (route) => route.fulfill({ json: mockSession(avatar) }))
  // Phase 9 video-presence beacon (handleEnableVideo) — fire-and-forget in
  // the real app (wrapped in .catch(() => {})), mocked cleanly here so this
  // suite never depends on a real authenticated backend.
  await page.route('**/api/interview/*/video-presence', (route) => route.fulfill({ json: { ok: true } }))
}

async function reachLiveVideoInterview(page) {
  await page.goto('/interview')

  await page.getByRole('button', { name: 'Interview mode: Video' }).click()
  await page.getByRole('button', { name: /start video interview/i }).click()

  // Welcome phase, video-consent gate — a REAL getUserMedia call against
  // Chromium's fake camera/mic device.
  await page.getByRole('button', { name: /enable camera/i }).click()

  const readyButton = page.getByRole('button', { name: /i'm ready/i })
  await expect(readyButton).toBeVisible({ timeout: 10000 })
  await readyButton.click()

  // Video mode plays an ~2.4s countdown (VideoCountdown seconds={3}) before
  // beginQuestioning() actually runs — it completes itself, no interaction
  // needed; the question becoming visible is proof the live phase (and,
  // inside it, the avatar-vs-NovaAvatar hero decision) has been reached.
  await expect(page.getByText(QUESTION_TEXT, { exact: false })).toBeVisible({ timeout: 15000 })
}

test('A. avatar unavailable from session start: video mode falls back to NovaAvatar + browser TTS, never mints an avatar session — REAL BROWSER VERIFIED (HTTP-mocked avatar/voice APIs, real fake camera+mic)', async ({ page }) => {
  test.skip(!HAS_TEST_AUTH, 'Needs sign-in to reach the protected /interview route: set CLERK_TESTING_TOKEN, or run it through the stubbed-auth harness (npm run test:e2e:interview-avatar-fallback). See file header.')
  await installFakeVoiceAPIs(page)

  let avatarSessionCalls = 0
  let avatarSpeechCalls = 0
  await page.route('**/api/interview/*/avatar/session', (route) => {
    avatarSessionCalls++
    return route.fulfill({ status: 599, json: { error: 'should never be called in this scenario' } })
  })
  await page.route('**/api/interview/*/avatar/speech', (route) => {
    avatarSpeechCalls++
    return route.fulfill({ status: 599, json: { error: 'should never be called in this scenario' } })
  })
  let avatarReportCalls = 0
  await page.route('**/api/interview/*/avatar/report', (route) => {
    avatarReportCalls++
    return route.fulfill({ json: { ok: true } })
  })

  // TODAY's real, honest, expected default for every character — see
  // resolveCharacterAsset(): no reference asset configured yet.
  await mockCommonRoutes(page, { character_id: 1, available: false, reason: 'no reference asset configured for this character yet', provider: 'simli' })

  await reachLiveVideoInterview(page)

  // The live interviewer's picture must never mount — avatarActive is false, so the
  // interview presents through the exact same NovaAvatar hero used by every
  // video-mode interview before Part C existed.
  await expect(page.locator(AVATAR_VIDEO_SELECTOR)).toHaveCount(0)

  // Give the browser-TTS-skip effect (and, if canSpeak was still
  // hydrating, its re-fire) time to settle, then check what actually
  // happened — no real backend/network calls are involved so this is a
  // generous, not a tight, margin.
  await page.waitForTimeout(1000)

  expect(avatarSessionCalls, 'POST .../avatar/session must never be called when session.avatar.available is false').toBe(0)
  expect(avatarSpeechCalls, 'POST .../avatar/speech must never be called when the avatar was never active').toBe(0)
  expect(avatarReportCalls, 'an avatar that was never meant to start has nothing to report').toBe(0)

  // The interviewer must still actually speak the question via the
  // pre-existing browser-TTS pipeline — video mode without an avatar must
  // not regress into a silent interview either.
  const speakTexts = await page.evaluate(() => window.__speechSynthesisSpeakTexts || [])
  expect(speakTexts.some((t) => t.includes('influence a decision')), `expected the question to be spoken via browser TTS; speak() was called with: ${JSON.stringify(speakTexts)}`).toBe(true)
})

test('B. avatar reported available but the real-time session mint fails: graceful degradation, no double audio, question still spoken (regression guard) — REAL BROWSER VERIFIED (HTTP-mocked avatar/voice APIs, real fake camera+mic)', async ({ page }) => {
  test.skip(!HAS_TEST_AUTH, 'Needs sign-in to reach the protected /interview route: set CLERK_TESTING_TOKEN, or run it through the stubbed-auth harness (npm run test:e2e:interview-avatar-fallback). See file header.')
  await installFakeVoiceAPIs(page)

  let avatarSessionCalls = 0
  let avatarSpeechCalls = 0
  await page.route('**/api/interview/*/avatar/session', (route) => {
    avatarSessionCalls++
    // Matches interview.service.js's REAL createAvatarSession() contract
    // exactly: an unconfigured/unavailable avatar throws code
    // 'avatar-unavailable', which the API route maps to HTTP 503.
    return route.fulfill({ status: 503, json: { error: 'The AI interviewer avatar is not configured yet.', code: 'avatar-unavailable' } })
  })
  await page.route('**/api/interview/*/avatar/speech', (route) => {
    avatarSpeechCalls++
    return route.fulfill({ status: 599, json: { error: 'should never be called — the avatar never reached ready/speaking' } })
  })
  // The page tells our server why the avatar failed (the server log is where this gets read; see
  // hooks/useInterviewAvatar.js `report`). Capture exactly what it sends.
  const avatarReports = []
  await page.route('**/api/interview/*/avatar/report', (route) => {
    try { avatarReports.push(JSON.parse(route.request().postData() || 'null')) } catch { avatarReports.push('unreadable') }
    return route.fulfill({ json: { ok: true } })
  })

  await mockCommonRoutes(page, { character_id: 1, available: true, provider: 'simli' })

  await reachLiveVideoInterview(page)

  // Mounting InterviewerAvatarStage IS the connect() trigger (see that
  // component's own header comment) — avatarActive starts true here (status
  // starts 'idle', which is not 'error'), so the picture mounts immediately and
  // a real mint attempt is made against the mocked route.
  //
  // Once the mint call fails, avatar.status -> 'error' is permanent for the
  // rest of the interview (no reconnect logic exists) and avatarActive
  // recomputes to false on the very next render — the picture must disappear.
  // This assertion structurally can only pass once the mocked fetch has
  // actually resolved, so it also proves the request happened.
  await expect(page.locator(AVATAR_VIDEO_SELECTOR)).toHaveCount(0, { timeout: 10000 })

  expect(avatarSessionCalls, 'the avatar session mint must have been genuinely attempted exactly once').toBe(1)
  expect(avatarSpeechCalls, 'POST .../avatar/speech must never be called when the avatar session mint itself failed').toBe(0)

  // Give the (now avatar.status-dependent) browser-TTS-skip effect a moment
  // to re-fire and actually call speak() before reading the results.
  await page.waitForTimeout(1000)

  // THE REGRESSION GUARD: before the Sept 2026 fix, the question would go
  // completely silent here — the browser-TTS guard was already consumed the
  // instant avatar.available was true, and the avatar pipeline never reached
  // 'ready' to speak it either. It must now actually be spoken via the
  // browser-TTS fallback — exactly once, never twice (no double audio).
  const speakTexts = await page.evaluate(() => window.__speechSynthesisSpeakTexts || [])
  const matchingCalls = speakTexts.filter((t) => t.includes('influence a decision'))
  expect(matchingCalls.length, `expected the question to be spoken exactly once via the browser-TTS fallback; speak() was called with: ${JSON.stringify(speakTexts)}`).toBe(1)

  // The refused session is reported to our server once, with its stage, status and code, and nothing about the
  // interview itself: not the question, not an answer.
  expect(avatarReports.length, `expected exactly one failure report; got ${JSON.stringify(avatarReports)}`).toBe(1)
  expect(avatarReports[0], 'the report names the stage, the HTTP status and the error code').toMatchObject({ stage: 'connect', status: 503, code: 'avatar-unavailable' })
  expect(JSON.stringify(avatarReports), 'a report never carries the question').not.toContain('influence a decision')
})
