// "Why is there a Record and a Submit-answer button in Video? Video is a complete interactive session with the
// avatar (the interviewer)." — regression tests, in a real browser.
//
// What was wrong: video mode showed the same answer controls as voice mode — "Answer by voice", "Stop mic", a big
// round mic button, "Submit answer", a "Submitting in 4s" countdown and the line "Recording. Press Submit when you are
// done" — a recorder with a camera bolted on. A video interview is a conversation: the interviewer asks, the
// microphone opens by itself, the candidate just talks, and the interviewer replies when they pause.
//
// These tests drive the real /interview page in VIDEO mode with the server's replies mocked (page.route), the browser's
// speech recogniser/synthesiser faked (so a test decides what is "heard" and when the recogniser drops out) and a real
// fake camera/mic device. They check what a candidate can see and what happens when they only talk:
//   - no Record button, no Submit button, no countdown; one calm status line instead
//   - the microphone opens by itself after the question (never while the interviewer talks) and comes back by itself
//   - live captions; the answer is sent after a pause that adapts (unfinished sentences and "let me think" wait longer,
//     "um" is never sent); the next question is spoken; a whole interview ends in the report without a single click
//   - when something goes wrong the candidate is never stranded: a recogniser that cannot be restarted, a send that
//     fails, a stale question, a browser that cannot listen at all, a blocked microphone, speech that never ends
//   - the few controls that remain work: Repeat the question, Type instead / Back to voice, Pause / Resume
//
// What they cannot prove: how well a REAL microphone and recogniser behave (headless Chromium has neither). That is
// checked by hand on a real device; see docs/interview-answer-flow.md ("Video mode is a conversation").
//
// RUNNING THEM: /interview is behind Clerk sign-in, which this sandbox cannot complete. Like the other interview
// specs these run only when sign-in is available: set CLERK_TESTING_TOKEN, OR set E2E_AUTH_BYPASS=1 and point
// PLAYWRIGHT_BASE_URL at a server whose sign-in is stubbed. `bash scripts/e2e/stubbed-auth-harness.sh <spec>` builds
// exactly that (a throwaway copy of the app with Clerk replaced by a stub; the real app is never touched).
// Set E2E_SCREENSHOT_DIR to also save a picture of the key screens.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const SKIP_WHY = 'Needs sign-in: set CLERK_TESTING_TOKEN, or E2E_AUTH_BYPASS=1 with PLAYWRIGHT_BASE_URL pointing at the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).'
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''

test.use({
  viewport: { width: 1366, height: 768 }, // a normal laptop window: everything the candidate needs must be on screen
  launchOptions: {
    executablePath: '/opt/pw-browsers/chromium',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
})

const Q = [
  { id: 'q1', question: 'Q1: Walk me through the hardest production incident you owned.', is_follow_up: false },
  { id: 'q2', question: 'Q2: You mentioned a rollback. What exactly did you roll back, and why then?', is_follow_up: true },
  { id: 'q3', question: 'Q3: Tell me about a time you pushed back on a deadline.', is_follow_up: false },
  { id: 'q4', question: 'Q4: How did you decide what to cut from that scope?', is_follow_up: true },
]
const full = (q) => ({ ...q, competency_id: 'x', competency_label: 'X', interview_type: 'behavioral' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The server, in miniature: it knows which question is current, refuses an answer sent for any other one, and can be
// told to fail the next few evaluations or to move a question to a new id (a stale client).
function makeServer({ evalDelayMs = 0, completeDelayMs = 0, failEvaluate = 0, staleErrorOnce = false, count = Q.length, avatar = { available: false, provider: 'none', reason: 'off' } } = {}) {
  // `count` shortens the interview (the first `count` questions of Q) for tests that are about its beginning or its end.
  const QS = Q.slice(0, count)
  const state = { idx: 0, evaluates: [], accepted: [], completes: 0, gets: 0, failEvaluate, staleOnce: false, rotatedIds: {}, avatarSessions: 0, avatarSpeech: [], avatarReports: [] }
  const idOf = (i) => state.rotatedIds[i] || QS[i].id
  const session = () => ({
    id: 'sess-e2e-video', type: 'behavioral', difficulty: 'medium', target_role: 'Backend Engineer', target_company: null,
    questions: [], question_count_target: QS.length, mode: 'video',
    persona: { character: { id: 1, name: 'Amara O.' } },
    current_question: state.idx < QS.length ? { ...full(QS[state.idx]), id: idOf(state.idx) } : null,
    coverage: { total: QS.length, covered: state.idx, percent_covered: Math.round((state.idx / QS.length) * 100) },
    turn_state: { state: 'asking', description: 'Asking' },
    avatar,
  })
  const evalBody = () => ({
    overall_score: 70, verdict: 'strong',
    star_breakdown: { situation: { score: 70, comment: 'ok' }, task: { score: 70, comment: 'ok' }, action: { score: 70, comment: 'ok' }, result: { score: 70, comment: 'ok' } },
    dimensions: { clarity: { score: 70, comment: 'ok' }, specificity: { score: 70, comment: 'ok' }, impact: { score: 70, comment: 'ok' }, relevance: { score: 70, comment: 'ok' }, communication: { score: 70, comment: 'ok' } },
    strengths: ['clear'], improvements: ['more metrics'], improved_answer_outline: '- a',
  })
  async function install(page) {
    await page.route('**/api/**', async (route) => {
      const p = new URL(route.request().url()).pathname
      const method = route.request().method()
      if (p === '/api/interview/start') return route.fulfill({ json: session() })
      if (/\/api\/interview\/[^/]+\/evaluate$/.test(p)) {
        const body = JSON.parse(route.request().postData() || '{}')
        const call = { ...body, at: Date.now(), failed: false }
        state.evaluates.push(call)
        if (evalDelayMs) await sleep(evalDelayMs)
        if (state.failEvaluate > 0) {
          state.failEvaluate -= 1
          call.failed = true
          return route.fulfill({ status: 500, json: { error: 'The interviewer is busy right now' } })
        }
        if (staleErrorOnce && !state.staleOnce) {
          state.staleOnce = true
          call.failed = true
          state.rotatedIds[state.idx] = `${QS[state.idx].id}-fresh` // the server has moved to a new id for this question
          return route.fulfill({ status: 400, json: { error: 'Question not found' } })
        }
        if (body.questionId !== idOf(state.idx)) { call.failed = true; return route.fulfill({ status: 400, json: { error: 'Question not found' } }) }
        state.accepted.push({ questionId: body.questionId, answer: body.answer })
        state.idx += 1
        const done = state.idx >= QS.length
        return route.fulfill({
          json: {
            ...evalBody(), is_complete: done, next_question: done ? null : full({ ...QS[state.idx], id: idOf(state.idx) }),
            coverage: { total: QS.length, covered: state.idx, percent_covered: Math.round((state.idx / QS.length) * 100) },
            turn_state: { state: done ? 'complete' : 'asking', description: 'x' },
          },
        })
      }
      if (/\/api\/interview\/[^/]+\/complete$/.test(p)) {
        state.completes += 1
        if (completeDelayMs) await sleep(completeDelayMs)
        return route.fulfill({ json: { readiness_score: 72, dimensions: {}, top_gaps: [], strengths: [], summary: 'ok', next_steps: [], estimated_practice_minutes: 20 } })
      }
      if (/\/api\/interview\/[^/]+\/video-presence$/.test(p)) return route.fulfill({ json: { ok: true } })
      if (/\/api\/interview\/[^/]+\/avatar\/session$/.test(p)) { state.avatarSessions += 1; return route.fulfill({ status: 503, json: { error: 'The AI interviewer avatar is not configured yet.', code: 'avatar-unavailable' } }) }
      if (/\/api\/interview\/[^/]+\/avatar\/speech$/.test(p)) { state.avatarSpeech.push(route.request().postData() || ''); return route.fulfill({ status: 503, json: { error: 'no avatar here', code: 'avatar-unavailable' } }) }
      if (/\/api\/interview\/[^/]+\/avatar\/report$/.test(p)) { state.avatarReports.push(route.request().postData() || ''); return route.fulfill({ json: { ok: true } }) }
      if (/\/api\/interview\/[^/]+$/.test(p) && method === 'GET') { state.gets += 1; return route.fulfill({ json: session() }) }
      return route.fulfill({ json: {} })
    })
  }
  return { state, install }
}

// What the browser provides, faked so a test controls it:
//   window.__say(text, final)  the recogniser "hears" something (interim, or final with Chrome's leading space)
//   window.__endRec()          the browser ends the recogniser; the voice layer restarts it by itself (nothing to see)
//   window.__dropRec()         the browser ends it and refuses to restart it: the PAGE has to bring the microphone back
//   window.__failStarts = n    the next n calls to start() throw (a recogniser that will not start)
//   window.__spoken            every text the interviewer was asked to say, and window.__speechMs how long it takes
async function prepare(page, { speechMs = 400, noRecognition = false, denyMic = false, stuckMatch = '' } = {}) {
  // The first-visit welcome tour and cookie banner sit on top of the page and would swallow clicks.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nova.tour.dashboard-v3', 'done')
      localStorage.setItem('ncj_boot_completed_v1', '1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable: nothing to prepare */ }
  })
  await page.addInitScript((cfg) => {
    window.__recs = []
    window.__recStops = 0
    window.__failStarts = 0
    window.__spoken = []
    window.__speechMs = cfg.speechMs
    const live = () => [...window.__recs].reverse().find((r) => r.running)
    if (cfg.noRecognition) {
      window.SpeechRecognition = undefined
      window.webkitSpeechRecognition = undefined
    } else {
      class FakeRec {
        constructor() { this.continuous = false; this.interimResults = false; this.lang = 'en-US'; this.running = false; this.results = []; window.__recs.push(this) }
        start() {
          if (window.__failStarts > 0) { window.__failStarts -= 1; throw Object.assign(new Error('InvalidStateError'), { name: 'InvalidStateError' }) }
          if (this.running) throw Object.assign(new Error('InvalidStateError'), { name: 'InvalidStateError' })
          this.running = true
          setTimeout(() => this.onstart && this.onstart(), 10)
        }
        stop() { window.__recStops += 1; if (!this.running) return; this.running = false; setTimeout(() => this.onend && this.onend(), 5) }
        abort() { this.stop() }
      }
      window.SpeechRecognition = FakeRec
      window.webkitSpeechRecognition = FakeRec
    }
    window.__say = (text, final) => {
      const rec = live()
      if (!rec) return false
      const piece = final && rec.results.length ? ` ${text}` : text // later pieces arrive with a leading space, as in Chrome
      const r = [{ transcript: piece }]; r.isFinal = !!final
      if (final) rec.results.push(r)
      rec.onresult && rec.onresult({ resultIndex: final ? rec.results.length - 1 : rec.results.length, results: final ? rec.results : [...rec.results, r] })
      return true
    }
    window.__endRec = () => { const rec = live(); if (!rec) return false; rec.running = false; setTimeout(() => rec.onend && rec.onend(), 5); return true }
    window.__dropRec = () => { const rec = live(); if (!rec) return false; window.__failStarts = 1; rec.running = false; setTimeout(() => rec.onend && rec.onend(), 5); return true }
    // A speech synthesiser that takes real time to speak, and (for one test) one that never says it is finished.
    // `window.speechSynthesis` is a getter-only property, so a plain assignment is silently ignored: it has to be
    // replaced with defineProperty or the page talks to the browser's real (voiceless, headless) synthesiser.
    let timers = []
    const clear = () => { timers.forEach(clearTimeout); timers = [] }
    const fakeSynth = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [{ voiceURI: 'fake', name: 'Fake Voice', lang: 'en-US', default: true }],
      speak(utt) {
        window.__spoken.push(String(utt.text))
        fakeSynth.speaking = true
        timers.push(setTimeout(() => utt.onstart && utt.onstart(), 5))
        if (cfg.stuckMatch && String(utt.text).includes(cfg.stuckMatch)) return // never ends: a speech-synthesis quirk
        timers.push(setTimeout(() => { fakeSynth.speaking = false; utt.onend && utt.onend() }, window.__speechMs))
      },
      cancel() { clear(); fakeSynth.speaking = false }, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth, configurable: true, writable: true })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: function (t) { this.text = t }, configurable: true, writable: true })
    // A blocked microphone: audio-only requests (the microphone check and the recogniser's own) are refused, the camera
    // request that carries video along is not.
    if (cfg.denyMic && navigator.mediaDevices) {
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = (c) => ((c && c.audio && !c.video)
        ? Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }))
        : orig(c))
    }
  }, { speechMs, noRecognition, denyMic, stuckMatch })
}

// Mode cards only react once React has hydrated, so click until the card reports itself pressed.
async function chooseMode(page, label) {
  const btn = page.getByRole('button', { name: `Interview mode: ${label}` })
  await btn.waitFor({ state: 'visible', timeout: 60000 })
  for (let i = 0; i < 20; i++) {
    await btn.click()
    if ((await btn.getAttribute('aria-pressed')) === 'true') return
    await page.waitForTimeout(500)
  }
  throw new Error('mode card never became pressed (page not hydrated?)')
}

const qLocator = (page, i) => page.getByText(Q[i].question, { exact: false }).first()
const statusBox = (page) => page.getByTestId('conversation-status')
const expectPhase = (page, phase, timeout = 10000) => expect(statusBox(page), `the status line should say "${phase}"`).toHaveAttribute('data-phase', phase, { timeout })
const runningRecs = (page) => page.evaluate(() => window.__recs.filter((r) => r.running).length)
const spokenCount = (page, needle) => page.evaluate((n) => window.__spoken.filter((t) => t.includes(n)).length, needle)

async function shot(page, name) {
  if (!SHOT_DIR) return
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) })
}

// Page errors (a thrown exception in React or in a timer) fail the test that caused them.
function watchErrors(page) {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e && e.message ? e.message : e)))
  return errors
}

// Setup -> welcome (camera consent) -> "I'm ready" -> countdown -> the live interview with its first question.
async function startVideo(page, server, opts = {}) {
  await server.install(page)
  await prepare(page, opts)
  await page.goto('/interview', { waitUntil: 'domcontentloaded' })
  await chooseMode(page, 'Video')
  await expect(page.getByText(/there is nothing to record or submit/i), 'the setup card tells the candidate it is a conversation').toBeVisible()
  await page.getByRole('button', { name: /start video interview/i }).click()
  await page.getByRole('button', { name: /enable camera/i }).click()
  await expect(page.getByText(/there is nothing to press while we talk/i), 'the welcome screen explains how the conversation works').toBeVisible({ timeout: 15000 })
  const ready = page.getByRole('button', { name: /i'm ready/i })
  await expect(ready).toBeVisible({ timeout: 15000 })
  await ready.click()
  await expect(qLocator(page, 0)).toBeVisible({ timeout: 30000 }) // after the ~3 s countdown
}

async function waitForMic(page, timeout = 15000) {
  await expect.poll(() => runningRecs(page), { timeout, message: 'the microphone should open by itself after the question is spoken' }).toBeGreaterThan(0)
}

async function say(page, text, final = true) {
  const heard = await page.evaluate(([t, f]) => window.__say(t, f), [text, final])
  expect(heard, `a recogniser should be listening to hear: "${text}"`).toBe(true)
}

// One spoken sentence, the way a recogniser delivers it: interim words that grow, then the final result.
async function speakAnswer(page, text) {
  const words = text.split(' ')
  if (words.length > 4) await say(page, words.slice(0, 4).join(' '), false)
  await say(page, text, false)
  await say(page, text, true)
}

async function expectNoRecorderControls(page) {
  await expect(page.getByTestId('submit-answer'), 'no Submit button in a conversation').toHaveCount(0)
  await expect(page.getByTestId('auto-submit-countdown'), 'no "Submitting in 4s" countdown').toHaveCount(0)
  for (const name of [/answer by voice/i, /add more by voice/i, /stop mic/i, /start listening/i, /stop listening/i, /submit/i, /^record/i]) {
    await expect(page.getByRole('button', { name }), `no button called ${name}`).toHaveCount(0)
  }
  await expect(page.getByText(/press submit|submitting in|when you are done/i), 'no instructions about pressing buttons').toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Your answer' }), 'no typing box while talking').toHaveCount(0)
}

async function expectSubmitOnScreen(page) {
  const submit = page.getByTestId('submit-answer')
  await expect(submit).toBeVisible()
  const box = await submit.boundingBox()
  const vh = page.viewportSize().height
  expect(box.y, 'Submit must start inside the window').toBeGreaterThanOrEqual(0)
  expect(box.y + box.height, `Submit must be fully visible without scrolling on a ${vh}px-high window (was at ${Math.round(box.y + box.height)}px)`).toBeLessThanOrEqual(vh)
  return submit
}

test.describe('video interview is a conversation', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  // Whole interviews (several spoken questions, each with a real pause before it is sent) take longer than 30 s.
  test.describe.configure({ timeout: 90000 })

  test('no Record button, no Submit button, no countdown: one calm status line, a REC dot, and the few controls that remain', async ({ page }) => {
    const errors = watchErrors(page)
    const server = makeServer()
    await startVideo(page, server, { speechMs: 1500 })

    // The interviewer is asking: the microphone is closed and the status says who is talking.
    await expectPhase(page, 'interviewer_speaking')
    await expect(page.getByTestId('conversation-status-label')).toHaveText(/ is asking…$/)
    expect(await runningRecs(page), 'the microphone stays closed while the interviewer talks').toBe(0)
    await shot(page, 'video-1-interviewer-asking')

    // Then it is the candidate's turn, and the microphone has opened without anyone touching anything.
    await waitForMic(page)
    expect(await runningRecs(page), 'exactly one recogniser').toBe(1)
    await expectPhase(page, 'your_turn')
    await expect(page.getByTestId('conversation-status-label')).toHaveText('Your turn — I’m listening')
    await shot(page, 'video-2-your-turn')

    await expectNoRecorderControls(page)
    // What is there instead.
    await expect(page.getByTestId('conversation-orb')).toBeVisible()
    await expect(page.getByTestId('repeat-question')).toHaveText(/repeat the question/i)
    await expect(page.getByTestId('recording-indicator'), 'a small REC mark: recording is on, but there is nothing to press').toBeVisible()
    await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Type instead' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'End interview' })).toBeVisible()
    // Everything the candidate needs is inside a laptop window.
    for (const id of ['repeat-question', 'conversation-orb']) {
      const box = await page.getByTestId(id).boundingBox()
      expect(box.y + box.height, `${id} must be on screen without scrolling`).toBeLessThanOrEqual(page.viewportSize().height)
    }
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('a whole interview by talking alone: the microphone opens by itself, captions follow, answers are sent after a pause, the next question is spoken, the report appears', async ({ page }) => {
    test.setTimeout(150000)
    const errors = watchErrors(page)
    const server = makeServer({ evalDelayMs: 1200, completeDelayMs: 1500 })
    await startVideo(page, server, { speechMs: 1000 })
    const answers = [
      'I owned the incident from the first page to the postmortem and rolled back the release.',
      'We rolled back the schema migration because it locked the orders table under load.',
      'I pushed back by showing the risk in numbers and we cut the scope together.',
      'I ranked every feature by user impact and removed the ones that did not move the metric.',
    ]
    for (let i = 0; i < Q.length; i++) {
      await expect(qLocator(page, i)).toBeVisible()
      await expectPhase(page, 'interviewer_speaking')
      expect(await runningRecs(page), `Q${i + 1}: the microphone is closed while the interviewer talks`).toBe(0)
      await waitForMic(page)
      expect(await runningRecs(page), `Q${i + 1}: exactly one recogniser`).toBe(1)
      await expectPhase(page, 'your_turn')

      const words = answers[i].split(' ')
      await say(page, words.slice(0, 5).join(' '), false)
      await expectPhase(page, 'hearing_you')
      await expect(page.getByTestId('live-caption'), 'live captions show the words as they are heard').toContainText(words.slice(0, 5).join(' '))
      if (i === 0) await shot(page, 'video-3-hearing-you')
      await say(page, answers[i], false)
      await say(page, answers[i], true)
      const finishedAt = Date.now()
      await expect(page.getByTestId('live-caption')).toContainText(answers[i])
      // No click: after a pause the answer is sent and the status says it is being noted (a pen and three words: no spinner, no
      // request to wait). The phase is still called 'thinking' inside the page; what the candidate reads is 'Noting your answer'.
      await expectPhase(page, 'thinking', 12000)
      await expect(page.getByTestId('conversation-status-label')).toHaveText('Noting your answer')
      if (i === 0) await shot(page, 'video-4-noting-your-answer')
      await expect.poll(() => server.state.evaluates.length, { timeout: 12000 }).toBe(i + 1)
      const pause = server.state.evaluates[i].at - finishedAt
      expect(pause, `Q${i + 1}: a finished sentence is not sent before a natural pause (waited ${pause} ms)`).toBeGreaterThan(2000)
      expect(pause, `Q${i + 1}: and not left hanging (waited ${pause} ms)`).toBeLessThan(5000)
      expect(server.state.evaluates[i].answer, `Q${i + 1}: exactly what was said is sent, once`).toBe(answers[i])
      if (i < Q.length - 1) await expect(qLocator(page, i + 1)).toBeVisible({ timeout: 15000 })
    }
    await expectPhase(page, 'wrapping_up', 8000)
    await expect(page.getByRole('button', { name: /start another interview/i })).toBeVisible({ timeout: 30000 })
    expect(server.state.accepted.map((a) => a.questionId)).toEqual(['q1', 'q2', 'q3', 'q4'])
    expect(server.state.evaluates.length, 'every answer sent exactly once, no double sends').toBe(4)
    expect(server.state.completes).toBe(1)
    for (const q of Q) expect(await spokenCount(page, q.question), `${q.id} spoken exactly once`).toBe(1)
    expect(await runningRecs(page), 'the microphone is closed at the end').toBe(0)
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('the pause adapts: "um" and "let me think" are never sent, an unfinished sentence waits longer, new words keep the answer open', async ({ page }) => {
    test.setTimeout(120000)
    const server = makeServer()
    await startVideo(page, server)
    await waitForMic(page)

    // Fillers and stalling are not an answer: nothing is sent, and the status does not pretend it is hearing one.
    await say(page, 'um', true)
    await say(page, 'Hmm, good question, let me think', true)
    await page.waitForTimeout(3200) // longer than the normal pause
    expect(server.state.evaluates.length, '"um" and "let me think" are never sent').toBe(0)
    await expect(statusBox(page)).not.toHaveAttribute('data-phase', 'hearing_you')
    await expectPhase(page, 'take_your_time', 8000) // after six quiet seconds the interviewer says so, gently
    await expect(page.getByTestId('conversation-status-label')).toHaveText('Take your time…')

    // The real answer arrives: now the normal pause applies.
    await say(page, 'I would start by checking the deploy history.', true)
    const t1 = Date.now()
    await expectPhase(page, 'hearing_you')
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(1)
    const gap1 = server.state.evaluates[0].at - t1
    expect(gap1, `a finished sentence is sent after a natural pause (${gap1} ms)`).toBeGreaterThan(2000)
    expect(gap1).toBeLessThan(5000)
    expect(server.state.evaluates[0].answer, 'the whole spoken transcript is sent, fillers included (the report counts them)').toContain('deploy history')
    expect(server.state.evaluates[0].answer).toContain('um')

    // An unfinished sentence ("... and") waits longer than the normal pause, and what comes next is part of the answer.
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    await waitForMic(page)
    await say(page, 'I rolled back the release and', true)
    await page.waitForTimeout(3000) // past the normal 2.3 s pause, inside the 4 s allowed for an unfinished sentence
    expect(server.state.evaluates.length, 'a sentence that ends on "and" is not cut off').toBe(1)
    await say(page, 'wrote the postmortem.', true)
    const t2 = Date.now()
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(2)
    const gap2 = server.state.evaluates[1].at - t2
    expect(gap2, `a finished sentence is sent after a natural pause (${gap2} ms)`).toBeGreaterThan(2000)
    expect(server.state.evaluates[1].answer).toBe('I rolled back the release and wrote the postmortem.')
  })

  test('a very short answer ("No.") is a real answer and is sent; Ctrl+Enter sends right away for someone who does not want to wait', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server)
    await waitForMic(page)
    await say(page, 'No.', true)
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(1)
    expect(server.state.evaluates[0].answer).toBe('No.')

    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    await waitForMic(page)
    await say(page, 'We rolled back the schema migration and wrote it up.', true)
    const t0 = Date.now()
    await page.keyboard.press('Control+Enter')
    await expect.poll(() => server.state.evaluates.length, { timeout: 5000 }).toBe(2)
    expect(server.state.evaluates[1].at - t0, 'sent straight away, without waiting for the pause').toBeLessThan(1800)
    await page.waitForTimeout(3500) // the pause timer must not send it a second time
    expect(server.state.evaluates.length, 'sent once').toBe(2)
  })

  test('the recogniser stopping is not the end of the answer: the voice layer restarts it silently, and when it cannot the page brings the microphone back with the words so far', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server)
    await waitForMic(page)

    // (1) A normal end-of-session inside the browser: restarted by the voice layer, same recogniser, nothing to see.
    await say(page, 'First I rolled back the release', true)
    const recsBefore = await page.evaluate(() => window.__recs.length)
    await page.evaluate(() => window.__endRec())
    await waitForMic(page)
    expect(await page.evaluate(() => window.__recs.length), 'restarted inside the voice layer: no new recogniser needed').toBe(recsBefore)

    // (2) The browser gives up on it: the page brings the microphone back by itself and keeps what was said.
    await say(page, 'and then I wrote the', false)
    await expect(page.getByTestId('live-caption')).toContainText('and then I wrote the')
    await page.evaluate(() => window.__dropRec())
    await expect.poll(() => page.evaluate(() => window.__recs.length), { timeout: 10000, message: 'the page opens a fresh recogniser by itself' }).toBe(recsBefore + 1)
    await waitForMic(page)
    await expect(page.getByTestId('live-caption'), 'the words said before the drop-out are still there').toContainText('First I rolled back the release and then I wrote the')
    await expect(page.getByTestId('retry-mic'), 'a routine drop-out needs no button').toHaveCount(0)
    await say(page, 'postmortem.', true)
    await expect.poll(() => server.state.evaluates.length, { timeout: 12000 }).toBe(1)
    expect(server.state.evaluates[0].answer).toBe('First I rolled back the release and then I wrote the postmortem.')

    // (3) A drop-out while an answer is waiting to be sent must not swallow the answer.
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    await waitForMic(page)
    await speakAnswer(page, 'We rolled back the schema migration because it locked the orders table.')
    await page.evaluate(() => window.__dropRec())
    await expect.poll(() => server.state.evaluates.length, { timeout: 12000 }).toBe(2)
    expect(server.state.evaluates[1].answer).toBe('We rolled back the schema migration because it locked the orders table.')
    await expect(qLocator(page, 2)).toBeVisible({ timeout: 15000 })
  })

  test('a microphone that will not come back: after six tries the candidate is told plainly and gets one button, which works', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server, { speechMs: 1500 })
    await page.evaluate(() => { window.__failStarts = 1e9 }) // from now on the recogniser refuses to start
    await expectPhase(page, 'mic_stalled', 30000)
    await expect(page.getByTestId('conversation-status-label')).toHaveText('I cannot hear you right now')
    await expect(page.getByTestId('retry-mic')).toHaveText(/try the microphone again/i)
    await expect(page.getByText(/could not keep your microphone open/i)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Type instead' }), 'typing is always an option').toBeEnabled()
    await shot(page, 'video-5-mic-stalled')
    await expect(page.getByTestId('submit-answer'), 'still no Submit: the fix is the microphone or typing').toHaveCount(0)

    await page.evaluate(() => { window.__failStarts = 0 })
    await page.getByTestId('retry-mic').click()
    await waitForMic(page)
    await expectPhase(page, 'your_turn')
    await expect(page.getByTestId('retry-mic')).toHaveCount(0)
    await expect(page.getByText(/could not keep your microphone open/i)).toHaveCount(0)
    // And the conversation carries on.
    await speakAnswer(page, 'I owned the incident and rolled back the release.')
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
  })

  test('a failed send is retried by itself; after three failures one calm button appears and keeps the words', async ({ page }) => {
    test.setTimeout(120000)
    const server = makeServer({ failEvaluate: 3 })
    await startVideo(page, server)
    await waitForMic(page)
    const sentence = 'I rolled back the release and wrote the postmortem.'
    await speakAnswer(page, sentence)
    // attempt 1 fails -> "Trying again…" -> attempt 2 (2.5 s later) fails -> attempt 3 (5 s later) fails -> a button
    await expect(page.getByTestId('conversation-status-label')).toHaveText('Trying again…', { timeout: 15000 })
    await expect(page.getByTestId('retry-send')).toBeVisible({ timeout: 40000 })
    expect(server.state.evaluates.length, 'it tried three times by itself').toBe(3)
    await expectPhase(page, 'send_failed')
    await expect(page.getByTestId('conversation-status-label')).toHaveText('I could not send that')
    await expect(page.getByTestId('retry-send')).toHaveText(/try sending again/i)
    await expect(page.getByTestId('live-caption'), 'the words are still there').toContainText(sentence)
    expect(await runningRecs(page), 'the microphone does not reopen while an answer is waiting').toBe(0)
    await shot(page, 'video-6-send-failed')
    await page.getByTestId('retry-send').click()
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    expect(server.state.evaluates.length).toBe(4)
    expect(server.state.accepted[0].answer).toBe(sentence)
    await expect(page.getByTestId('retry-send')).toHaveCount(0)

    // One failure is not worth a button: it goes through on the second try.
    server.state.failEvaluate = 1
    await waitForMic(page)
    await speakAnswer(page, 'We rolled back the schema migration because it locked the orders table.')
    await expect(qLocator(page, 2)).toBeVisible({ timeout: 25000 })
    expect(server.state.evaluates.length).toBe(6)
    await expect(page.getByTestId('retry-send')).toHaveCount(0)
  })

  test('a stale question id is recovered without any Submit button: the interviewer asks again and the next answer goes through', async ({ page }) => {
    const server = makeServer({ staleErrorOnce: true })
    await startVideo(page, server)
    await waitForMic(page)
    await speakAnswer(page, 'My first attempt, sent against a question the server has already replaced.')
    await expect(page.getByText(/picked the interview back up/i)).toBeVisible({ timeout: 12000 })
    // The old words are dropped (nobody is there to press Submit); the question is asked again; the microphone reopens.
    await expect.poll(() => spokenCount(page, 'Q1:'), { timeout: 10000 }).toBe(2)
    await waitForMic(page)
    await expect(page.getByTestId('live-caption'), 'the old words are gone').not.toContainText('first attempt')
    await speakAnswer(page, 'This time it is against the current question, with a proper answer.')
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    expect(server.state.evaluates.map((e) => e.questionId)).toEqual(['q1', 'q1-fresh'])
  })

  test('Repeat the question: the microphone closes, the interviewer asks again, the microphone reopens by itself', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server, { speechMs: 800 })
    await waitForMic(page)
    expect(await spokenCount(page, 'Q1:')).toBe(1)
    await page.getByTestId('repeat-question').click()
    await expect.poll(() => spokenCount(page, 'Q1:'), { timeout: 5000 }).toBe(2)
    await expectPhase(page, 'interviewer_speaking', 5000)
    expect(await runningRecs(page), 'the microphone never listens to the interviewer').toBe(0)
    await waitForMic(page)
    await expectPhase(page, 'your_turn')
    await speakAnswer(page, 'I owned the incident and rolled back the release.')
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
  })

  test('Pause and Resume: nothing is heard or sent while paused, and words said before the pause are still sent afterwards', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server)
    await waitForMic(page)
    // Ends on "and", so the page allows 4 s before sending: plenty of time to press Pause first, and the wait below outlasts it.
    const sentence = 'I owned the incident and rolled back the release and'
    await speakAnswer(page, sentence)
    await page.getByRole('button', { name: 'Pause', exact: true }).click() // before the pause timer has fired
    await expectPhase(page, 'paused')
    await expect(page.getByTestId('conversation-status-label')).toHaveText('Paused')
    await expect(page.getByText('Interview paused')).toBeVisible()
    await shot(page, 'video-7-paused')
    await page.waitForTimeout(4500) // longer than the 4 s this sentence would wait: still nothing sent, the microphone stays closed
    expect(server.state.evaluates.length, 'nothing is sent while paused').toBe(0)
    expect(await runningRecs(page), 'the microphone stays closed while paused').toBe(0)
    await page.getByRole('button', { name: 'Resume' }).first().click()
    await waitForMic(page)
    await expect.poll(() => server.state.evaluates.length, { timeout: 12000 }).toBe(1)
    expect(server.state.evaluates[0].answer, 'the words from before the pause are sent, once').toBe(sentence)
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
  })

  test('Type instead and Back to voice: typing keeps its Submit button (on screen), and going back to voice resumes the conversation', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server)
    await waitForMic(page)
    await page.getByRole('button', { name: 'Type instead' }).click()
    const box = page.getByRole('textbox', { name: 'Your answer' })
    await expect(box, 'the typing box appears even though the microphone was just listening').toBeVisible({ timeout: 5000 })
    await expectPhase(page, 'typing')
    await expect(page.getByTestId('conversation-status-label')).toHaveText('Typing instead of speaking')
    await expect.poll(() => runningRecs(page)).toBe(0)
    const submit = await expectSubmitOnScreen(page)
    await shot(page, 'video-8-typing')
    await expect(submit).toBeDisabled()
    await box.fill('Typed: I rolled back the release and wrote the postmortem.')
    await expect(submit).toBeEnabled()
    await submit.click()
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    expect(server.state.accepted[0].answer).toBe('Typed: I rolled back the release and wrote the postmortem.')

    // Back to voice: no button to press for the microphone, it just opens.
    await page.getByRole('button', { name: 'Back to voice' }).first().click()
    await waitForMic(page)
    await expectPhase(page, 'your_turn')
    await expectNoRecorderControls(page)
    await speakAnswer(page, 'We rolled back the schema migration because it locked the orders table.')
    await expect(qLocator(page, 2)).toBeVisible({ timeout: 15000 })
    expect(server.state.accepted.length).toBe(2)
  })

  test('a browser that cannot listen at all: the candidate is told plainly, gets a typing box WITH a Submit button, and the interview still works', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server, { noRecognition: true })
    await expectPhase(page, 'typing')
    await expect(page.getByTestId('conversation-status-label')).toHaveText('Type your answer')
    await expect(page.getByText(/voice is not available here/i).first()).toBeVisible()
    expect(await runningRecs(page)).toBe(0)
    const box = page.getByRole('textbox', { name: 'Your answer' })
    await expect(box).toBeVisible()
    const submit = await expectSubmitOnScreen(page)
    await shot(page, 'video-9-voice-unavailable')
    await expect(submit).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Back to voice' }), 'there is no voice to go back to').toBeDisabled()
    await box.fill('Typed: I rolled back the release.')
    await expect(submit).toBeEnabled()
    await submit.click()
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    await page.getByRole('textbox', { name: 'Your answer' }).fill('Typed again: the migration locked the table.')
    await page.getByRole('textbox', { name: 'Your answer' }).press('Enter')
    await expect(qLocator(page, 2)).toBeVisible({ timeout: 15000 })
    expect(server.state.accepted.map((a) => a.questionId)).toEqual(['q1', 'q2'])
  })

  test('a blocked microphone: the same plain message and typing box with Submit, plus the usual microphone help', async ({ page }) => {
    const server = makeServer()
    await startVideo(page, server, { denyMic: true })
    await expectPhase(page, 'typing', 20000)
    await expect(page.getByText(/voice issue detected/i)).toBeVisible()
    const box = page.getByRole('textbox', { name: 'Your answer' })
    await expect(box).toBeVisible()
    const submit = await expectSubmitOnScreen(page)
    await shot(page, 'video-10-mic-blocked')
    expect(await runningRecs(page), 'no recogniser is started against a blocked microphone').toBe(0)
    await box.fill('Typed: I rolled back the release.')
    await submit.click()
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
  })

  test('speech that never finishes cannot hang the interview: after a generous wait the microphone opens anyway', async ({ page }) => {
    test.setTimeout(120000)
    const server = makeServer()
    await startVideo(page, server, { stuckMatch: 'Q1:' })
    await expectPhase(page, 'interviewer_speaking')
    const t0 = Date.now()
    await waitForMic(page, 45000)
    const waited = Date.now() - t0
    expect(waited, `it gives the interviewer a generous time to finish first (${waited} ms)`).toBeGreaterThan(13000)
    expect(waited).toBeLessThan(35000)
    await expectPhase(page, 'your_turn')
    await speakAnswer(page, 'I owned the incident and rolled back the release.')
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
  })

  test('a video interview with no avatar is introduced and closed by the plain voice, exactly as before', async ({ page }) => {
    const errors = watchErrors(page)
    const server = makeServer({ count: 1 })
    await server.install(page)
    await prepare(page, { speechMs: 300 })
    await page.goto('/interview', { waitUntil: 'domcontentloaded' })
    await chooseMode(page, 'Video')
    await page.getByRole('button', { name: /start video interview/i }).click()
    await page.getByRole('button', { name: /enable camera/i }).click()
    await expect(page.getByText(/there is nothing to press while we talk/i)).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Nova · Interview brief')).toBeVisible()
    await expect(page.getByRole('button', { name: /^mute nova$/i }), 'the mute button still names Nova').toBeVisible()
    await expect.poll(() => spokenCount(page, "Hello, I'm Nova"), { timeout: 10000, message: 'Nova reads the interview brief aloud' }).toBe(1)
    await page.getByRole('button', { name: /i'm ready/i }).click()
    await expect(qLocator(page, 0)).toBeVisible({ timeout: 30000 })
    await waitForMic(page)
    await speakAnswer(page, 'I owned the incident from the first page to the postmortem and rolled back the release.')
    await expect(page.getByRole('button', { name: /start another interview/i })).toBeVisible({ timeout: 45000 })
    expect(await spokenCount(page, 'That is a wrap'), 'the plain voice closes the interview, as it always has').toBe(1)
    expect([server.state.avatarSessions, server.state.avatarSpeech.length], 'no avatar was ever asked for').toEqual([0, 0])
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('an avatar that is offered but cannot start: the brief is the interviewer\'s (not read by a second voice), the plain voice takes over the questions and the goodbye, and no goodbye is requested from the avatar', async ({ page }) => {
    const errors = watchErrors(page)
    const server = makeServer({ count: 1, avatar: { character_id: 1, available: true, provider: 'simli' } })
    await server.install(page)
    await prepare(page, { speechMs: 300 })
    await page.goto('/interview', { waitUntil: 'domcontentloaded' })
    await chooseMode(page, 'Video')
    await page.getByRole('button', { name: /start video interview/i }).click()
    await page.getByRole('button', { name: /enable camera/i }).click()
    await expect(page.getByText(/there is nothing to press while we talk/i)).toBeVisible({ timeout: 15000 })
    await expect(page.getByText('Amara O. · Interview brief'), 'the brief belongs to the interviewer the candidate will meet').toBeVisible()
    await expect(page.getByText('Nova · Interview brief')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^mute interviewer$/i })).toBeVisible()
    await page.waitForTimeout(1500)
    expect(await spokenCount(page, "Hello, I'm Nova"), 'a different voice must not introduce itself before the interviewer does').toBe(0)
    await page.getByRole('button', { name: /i'm ready/i }).click()
    await expect(qLocator(page, 0)).toBeVisible({ timeout: 30000 })
    // the avatar is refused (503), so the plain voice asks the question, once, and the interview carries on
    await expect.poll(() => spokenCount(page, Q[0].question), { timeout: 20000, message: 'the question is still spoken by the plain voice' }).toBe(1)
    expect(server.state.avatarSessions, 'the avatar was tried once').toBe(1)
    await waitForMic(page)
    await speakAnswer(page, 'I owned the incident from the first page to the postmortem and rolled back the release.')
    await expect(page.getByRole('button', { name: /start another interview/i })).toBeVisible({ timeout: 45000 })
    expect(await spokenCount(page, 'That is a wrap'), 'with the avatar down, the plain voice says the goodbye').toBe(1)
    expect(server.state.avatarSpeech, 'and the avatar was never asked for any speech, goodbye included').toEqual([])
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('with the in-house face the interviewer has a name and the conversation is the same: nothing to press', async ({ page }) => {
    const server = makeServer({ evalDelayMs: 1200, avatar: { character_id: 1, available: true, provider: 'internal' } })
    await startVideo(page, server, { speechMs: 1200 })
    await expectPhase(page, 'interviewer_speaking')
    await expect(page.getByTestId('conversation-status-label')).toHaveText('Amara O. is asking…')
    await shot(page, 'video-11-internal-face-asking')
    await waitForMic(page)
    await expectPhase(page, 'your_turn')
    await expectNoRecorderControls(page)
    await speakAnswer(page, 'I owned the incident and rolled back the release.')
    await expectPhase(page, 'thinking', 12000)
    await expect(qLocator(page, 1)).toBeVisible({ timeout: 15000 })
    expect(server.state.accepted.map((a) => a.questionId)).toEqual(['q1'])
  })
})
