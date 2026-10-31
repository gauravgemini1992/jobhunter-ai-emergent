// "After the first question there is no way to submit" — regression tests, in a real browser.
//
// What was wrong (reproduced in this browser before the fix):
//   - Voice mode had NO Submit button. Moving on depended entirely on a "pause for 2.5 seconds" timer, and that
//     timer was cancelled by every re-render of the page (the live mic meter re-renders it ~10 times a second), so
//     the candidate finished answering and the page simply sat there.
//   - Text mode only had a one-line input with a tiny "Submit" link.
//   - The bottom control bar was below the fold on a normal laptop screen (its parent clips overflow, so the
//     "sticky" bar never stuck).
//   - Switching to typing while the mic was still listening left no input box and no stop button.
//   - A reply from the server without a next question ended the interview on the spot.
//
// These tests drive the real /interview page with the server's replies mocked (page.route) and the browser's speech
// recogniser/synthesiser faked, and a real fake camera/mic device. They check what a candidate can actually see and
// press: the Submit button is on screen (inside a 1366x768 laptop window), it works in text and voice mode, the
// pause timer submits by itself, and a bad reply from the server cannot strand the candidate.
//
// RUNNING THEM: /interview is behind Clerk sign-in, and (see interview-avatar-fallback.spec.js's header) this
// sandbox cannot complete Clerk's handshake. So, like the other interview specs, these run only when sign-in is
// available: set CLERK_TESTING_TOKEN, OR set E2E_AUTH_BYPASS=1 and point PLAYWRIGHT_BASE_URL at a server whose
// sign-in is stubbed. `bash scripts/e2e/stubbed-auth-harness.sh` builds exactly that (a throwaway copy of the app
// with Clerk replaced by a stub; the real app and its config are never touched).
import { test, expect } from '@playwright/test'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const SKIP_WHY = 'Needs sign-in: set CLERK_TESTING_TOKEN, or E2E_AUTH_BYPASS=1 with PLAYWRIGHT_BASE_URL pointing at the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).'

test.use({
  viewport: { width: 1366, height: 768 }, // a normal laptop window: Submit must be visible without scrolling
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

// The server, in miniature: it knows which question is current and refuses an answer sent for any other one.
function makeServer({ evalDelayMs = 0, completeDelayMs = 0, dropNextQuestionOnce = false, staleErrorOnce = false } = {}) {
  const state = { idx: 0, evaluates: [], completes: 0, gets: 0, droppedOnce: false, staleOnce: false, rotatedIds: {} }
  const idOf = (i) => state.rotatedIds[i] || Q[i].id
  const session = (mode) => ({
    id: 'sess-e2e-submit', type: 'behavioral', difficulty: 'medium', target_role: 'Backend Engineer', target_company: null,
    questions: [], question_count_target: 4, mode,
    persona: { character: { id: 1, name: 'Amara O.' } },
    current_question: state.idx < Q.length ? { ...full(Q[state.idx]), id: idOf(state.idx) } : null,
    coverage: { total: 4, covered: state.idx, percent_covered: Math.round((state.idx / 4) * 100) },
    turn_state: { state: 'asking', description: 'Asking' },
    avatar: { available: false, provider: 'none', reason: 'off' },
  })
  const evalBody = () => ({
    overall_score: 70, verdict: 'strong',
    star_breakdown: { situation: { score: 70, comment: 'ok' }, task: { score: 70, comment: 'ok' }, action: { score: 70, comment: 'ok' }, result: { score: 70, comment: 'ok' } },
    dimensions: { clarity: { score: 70, comment: 'ok' }, specificity: { score: 70, comment: 'ok' }, impact: { score: 70, comment: 'ok' }, relevance: { score: 70, comment: 'ok' }, communication: { score: 70, comment: 'ok' } },
    strengths: ['clear'], improvements: ['more metrics'], improved_answer_outline: '- a',
  })
  async function install(page, mode) {
    await page.route('**/api/**', async (route) => {
      const p = new URL(route.request().url()).pathname
      const method = route.request().method()
      if (p === '/api/interview/start') return route.fulfill({ json: session(mode) })
      if (/\/api\/interview\/[^/]+\/evaluate$/.test(p)) {
        const body = JSON.parse(route.request().postData() || '{}')
        state.evaluates.push(body)
        if (evalDelayMs) await new Promise((r) => setTimeout(r, evalDelayMs))
        if (staleErrorOnce && !state.staleOnce) {
          state.staleOnce = true
          state.rotatedIds[state.idx] = `${Q[state.idx].id}-fresh` // the server has moved to a new id for this question
          return route.fulfill({ status: 400, json: { error: 'Question not found' } })
        }
        if (body.questionId !== idOf(state.idx)) return route.fulfill({ status: 400, json: { error: 'Question not found' } })
        state.idx += 1
        const done = state.idx >= Q.length
        if (dropNextQuestionOnce && !state.droppedOnce && !done) {
          state.droppedOnce = true
          return route.fulfill({ json: { ...evalBody(), is_complete: false, next_question: null, coverage: null, turn_state: null } })
        }
        return route.fulfill({
          json: {
            ...evalBody(), is_complete: done, next_question: done ? null : full({ ...Q[state.idx], id: idOf(state.idx) }),
            coverage: { total: 4, covered: state.idx, percent_covered: Math.round((state.idx / 4) * 100) },
            turn_state: { state: done ? 'complete' : 'asking', description: 'x' },
          },
        })
      }
      if (/\/api\/interview\/[^/]+\/complete$/.test(p)) {
        state.completes += 1
        if (completeDelayMs) await new Promise((r) => setTimeout(r, completeDelayMs))
        return route.fulfill({ json: { readiness_score: 72, dimensions: {}, top_gaps: [], strengths: [], summary: 'ok', next_steps: [], estimated_practice_minutes: 20 } })
      }
      if (/\/api\/interview\/[^/]+\/video-presence$/.test(p)) return route.fulfill({ json: { ok: true } })
      if (/\/api\/interview\/[^/]+$/.test(p) && method === 'GET') { state.gets += 1; return route.fulfill({ json: session(mode) }) }
      return route.fulfill({ json: {} })
    })
  }
  return { state, install }
}

async function prepare(page) {
  // The first-visit welcome tour and cookie banner sit on top of the page and would swallow clicks.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nova.tour.dashboard-v3', 'done')
      localStorage.setItem('ncj_boot_completed_v1', '1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable: nothing to prepare */ }
  })
  // A speech recogniser we control (what was "heard" and when), and a speech synthesiser that takes real time to speak.
  await page.addInitScript(() => {
    window.__recs = []
    class FakeRec {
      constructor() { this.continuous = false; this.interimResults = false; this.lang = 'en-US'; this.running = false; this.results = []; window.__recs.push(this) }
      start() { if (this.running) throw Object.assign(new Error('InvalidStateError'), { name: 'InvalidStateError' }); this.running = true; setTimeout(() => this.onstart && this.onstart(), 10) }
      stop() { window.__recStops = (window.__recStops || 0) + 1; if (!this.running) return; this.running = false; setTimeout(() => this.onend && this.onend(), 5) }
      abort() { this.stop() }
    }
    window.SpeechRecognition = FakeRec
    window.webkitSpeechRecognition = FakeRec
    window.__say = (text, final) => {
      const rec = [...window.__recs].reverse().find((r) => r.running)
      if (!rec) return false
      const r = [{ transcript: text }]; r.isFinal = !!final
      if (final) rec.results.push(r)
      rec.onresult && rec.onresult({ resultIndex: final ? rec.results.length - 1 : rec.results.length, results: final ? rec.results : [...rec.results, r] })
      return true
    }
    window.speechSynthesis = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [{ voiceURI: 'fake', name: 'Fake Voice', lang: 'en-US', default: true }],
      speak(utt) { window.speechSynthesis.speaking = true; setTimeout(() => utt.onstart && utt.onstart(), 5); setTimeout(() => { window.speechSynthesis.speaking = false; utt.onend && utt.onend() }, 400) },
      cancel() { window.speechSynthesis.speaking = false }, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
    }
    window.SpeechSynthesisUtterance = function (t) { this.text = t }
  })
}

// Mode cards only react once React has hydrated, so click until the card reports itself pressed.
async function chooseMode(page, label) {
  if (label === 'Voice') await chooseMode(page, 'Text') // voice is the default: flipping away and back proves hydration
  const btn = page.getByRole('button', { name: `Interview mode: ${label}` })
  await btn.waitFor({ state: 'visible', timeout: 60000 })
  for (let i = 0; i < 20; i++) {
    await btn.click()
    if ((await btn.getAttribute('aria-pressed')) === 'true') return
    await page.waitForTimeout(500)
  }
  throw new Error('mode card never became pressed (page not hydrated?)')
}

async function startLive(page, server, mode) {
  await server.install(page, mode)
  await prepare(page)
  await page.goto('/interview', { waitUntil: 'domcontentloaded' })
  await chooseMode(page, mode === 'text' ? 'Text' : 'Voice')
  await page.getByRole('button', { name: mode === 'text' ? /start text interview/i : /start voice interview/i }).click()
  await page.getByRole('button', { name: /i'm ready/i }).click()
  await expect(page.getByText(Q[0].question, { exact: false }).first()).toBeVisible({ timeout: 20000 })
}

async function waitForMic(page) {
  await expect.poll(() => page.evaluate(() => (window.__recs || []).some((r) => r.running)), { timeout: 12000, message: 'the microphone should start listening by itself after the question is spoken' }).toBe(true)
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

test.describe('answering and moving on', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  // Whole interviews (several spoken questions, each with a real pause before it submits) take longer than the
  // 30s default.
  test.describe.configure({ timeout: 90000 })

  test('text mode: Submit button is on screen and moves through every question, by button and by Enter', async ({ page }) => {
    const server = makeServer()
    await startLive(page, server, 'text')
    for (let i = 0; i < Q.length; i++) {
      await expect(page.getByText(Q[i].question, { exact: false }).first()).toBeVisible()
      const submit = await expectSubmitOnScreen(page)
      await expect(submit, 'nothing typed yet: nothing to submit').toBeDisabled()
      const box = page.getByRole('textbox', { name: 'Your answer' })
      await expect(box).toBeVisible()
      await box.fill(`Answer ${i + 1}: I owned it, rolled back the release and wrote the postmortem.`)
      await expect(submit).toBeEnabled()
      if (i % 2 === 0) await submit.click()
      else await box.press('Enter')
    }
    await expect(page.getByRole('button', { name: /start another interview/i })).toBeVisible({ timeout: 20000 })
    expect(server.state.evaluates.map((e) => e.questionId)).toEqual(['q1', 'q2', 'q3', 'q4'])
    expect(server.state.completes).toBe(1)
  })

  test('voice mode: stopping talking submits by itself after the pause, with a visible countdown, on every question', async ({ page }) => {
    const server = makeServer()
    await startLive(page, server, 'voice')
    for (let i = 0; i < Q.length - 1; i++) {
      await expect(page.getByText(Q[i].question, { exact: false }).first()).toBeVisible()
      await waitForMic(page)
      await page.evaluate(() => window.__say('I owned the incident and rolled back', false))
      await page.evaluate(() => window.__say('I owned the incident and rolled back the release then wrote the postmortem', true))
      await expect(page.getByTestId('auto-submit-countdown'), 'the candidate can see that submitting is about to happen').toBeVisible({ timeout: 3000 })
      await expect(page.getByText(Q[i + 1].question, { exact: false }).first(), `Q${i + 1} should submit itself after the pause`).toBeVisible({ timeout: 12000 })
    }
    expect(server.state.evaluates.map((e) => e.questionId)).toEqual(['q1', 'q2', 'q3'])
  })

  test('voice mode: the Submit button works while still listening, and sends the words not yet finalised too', async ({ page }) => {
    const server = makeServer()
    await startLive(page, server, 'voice')
    await waitForMic(page)
    const submit = await expectSubmitOnScreen(page)
    await expect(submit).toBeDisabled()
    await page.evaluate(() => window.__say('First I rolled back the release', true))
    await page.evaluate(() => window.__say('then I wrote the postmortem', false))
    await expect(submit).toBeEnabled()
    await expect(submit).toContainText(/submit answer/i)
    await submit.click()
    await expect(page.getByText(Q[1].question, { exact: false }).first()).toBeVisible({ timeout: 12000 })
    expect(server.state.evaluates[0].answer).toBe('First I rolled back the release then I wrote the postmortem')
    expect(await page.evaluate(() => window.__recStops || 0), 'submitting stops the microphone').toBeGreaterThan(0)
  })

  test('voice mode: speaking again during the countdown keeps the answer open instead of cutting it off', async ({ page }) => {
    const server = makeServer()
    await startLive(page, server, 'voice')
    await waitForMic(page)
    await page.evaluate(() => window.__say('I owned the incident and rolled back the release', true))
    await expect(page.getByTestId('auto-submit-countdown')).toBeVisible({ timeout: 3000 })
    await page.waitForTimeout(2500)
    await page.evaluate(() => window.__say('and then I wrote the postmortem', true))
    await page.waitForTimeout(2500) // more than the original deadline: it must NOT have submitted
    expect(server.state.evaluates.length, 'new speech restarts the pause').toBe(0)
    await expect(page.getByText(Q[1].question, { exact: false }).first()).toBeVisible({ timeout: 12000 })
    expect(server.state.evaluates[0].answer).toContain('wrote the postmortem')
  })

  test('voice mode: switching to typing while the mic is on stops the mic and shows the answer box', async ({ page }) => {
    const server = makeServer()
    await startLive(page, server, 'voice')
    await waitForMic(page)
    await page.getByRole('button', { name: 'Type instead' }).click()
    const box = page.getByRole('textbox', { name: 'Your answer' })
    await expect(box, 'the typing box must appear even though the mic was listening a moment ago').toBeVisible({ timeout: 5000 })
    expect(await page.evaluate(() => window.__recStops || 0)).toBeGreaterThan(0)
    await box.fill('Typed after switching: I rolled back the release.')
    await (await expectSubmitOnScreen(page)).click()
    await expect(page.getByText(Q[1].question, { exact: false }).first()).toBeVisible({ timeout: 12000 })
  })

  test('a reply with no usable next question does not end the interview: the page re-reads the session and carries on', async ({ page }) => {
    const server = makeServer({ dropNextQuestionOnce: true })
    await startLive(page, server, 'text')
    await page.getByRole('textbox', { name: 'Your answer' }).fill('Answer one with enough words to count.')
    await page.getByTestId('submit-answer').click()
    await expect(page.getByText(Q[1].question, { exact: false }).first()).toBeVisible({ timeout: 12000 })
    expect(server.state.gets, 'it re-read the session from the server').toBeGreaterThan(0)
    expect(server.state.completes, 'and did NOT end the interview').toBe(0)
  })

  test('a stale question id is recovered: the draft is kept, the question is refreshed, and one more Submit works', async ({ page }) => {
    const server = makeServer({ staleErrorOnce: true })
    await startLive(page, server, 'text')
    const box = page.getByRole('textbox', { name: 'Your answer' })
    await box.fill('My answer that must not be lost.')
    await page.getByTestId('submit-answer').click()
    await expect(page.getByText(/reloaded your interview/i)).toBeVisible({ timeout: 8000 })
    await expect(box, 'the candidate does not have to type it again').toHaveValue('My answer that must not be lost.')
    await page.getByTestId('submit-answer').click()
    await expect(page.getByText(Q[1].question, { exact: false }).first()).toBeVisible({ timeout: 12000 })
    expect(server.state.evaluates.map((e) => e.questionId)).toEqual(['q1', 'q1-fresh'])
  })

  test('while the report is being built the last question stays on screen (the page used to go blank)', async ({ page }) => {
    const server = makeServer({ completeDelayMs: 2500 })
    await startLive(page, server, 'text')
    for (let i = 0; i < Q.length; i++) {
      await expect(page.getByText(Q[i].question, { exact: false }).first()).toBeVisible()
      await page.getByRole('textbox', { name: 'Your answer' }).fill(`Answer ${i + 1} with enough words to count.`)
      await page.getByTestId('submit-answer').click()
    }
    await expect(page.getByText(Q[3].question, { exact: false }).first(), 'the last question is still there while wrapping up').toBeVisible()
    await expect(page.getByText(/wrapping up your interview report/i).first()).toBeVisible({ timeout: 5000 })
    await expect(page.getByRole('button', { name: /start another interview/i })).toBeVisible({ timeout: 20000 })
  })

  test('a slow evaluation cannot be submitted twice', async ({ page }) => {
    const server = makeServer({ evalDelayMs: 1500 })
    await startLive(page, server, 'text')
    await page.getByRole('textbox', { name: 'Your answer' }).fill('Answer one with enough words to count.')
    const submit = page.getByTestId('submit-answer')
    await submit.click()
    await expect(submit).toBeDisabled()
    await expect(submit).toContainText(/submitting/i)
    await expect(page.getByText(Q[1].question, { exact: false }).first()).toBeVisible({ timeout: 12000 })
    expect(server.state.evaluates.length).toBe(1)
  })
})
